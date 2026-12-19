// Konteks makro & mikro untuk agen:
//   1. Kalender ekonomi mingguan (ForexFactory via faireconomy — gratis, tanpa key)
//   2. Berita/katalis topik bebas (Google News RSS — gratis, tanpa key)
//
// Jika salah satu sumber gagal diakses, fungsi mengembalikan { ok: false, reason }
// agar agen bisa jujur menyebut data tidak tersedia (tidak mengarang).

export type MacroEvent = {
  title: string;
  country: string;
  dateISO: string;
  dateWIB: string;
  impact: 'High' | 'Medium' | 'Low';
  forecast: string;
  previous: string;
};

export type CalendarResult =
  | { ok: true; events: MacroEvent[]; source: string; note: string }
  | { ok: false; reason: string };

export type NewsItem = { title: string; published: string; source: string };

export type NewsResult =
  | { ok: true; topic: string; items: NewsItem[]; source: string; note: string }
  | { ok: false; reason: string };

async function getJson(url: string, timeoutMs = 9000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// Cache kalender: sukses 10 menit, gagal 60 detik (hindari 429 rate-limit).
const calCache = new Map<string, { at: number; ok: boolean; result: CalendarResult }>();

async function getText(url: string, timeoutMs = 9000): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#\d+;/g, '');
}

function toWib(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

/** Kalender ekonomi minggu ini; default hanya event High impact yang akan datang. */
export async function getEconomicCalendar(options?: {
  impact?: 'High' | 'all';
  limit?: number;
}): Promise<CalendarResult> {
  const impactFilter = options?.impact ?? 'High';
  const limit = options?.limit ?? 12;

  const cacheKey = `${impactFilter}:${limit}`;
  const cached = calCache.get(cacheKey);
  if (cached && Date.now() - cached.at < (cached.ok ? 600_000 : 60_000)) {
    return cached.result;
  }
  const remember = (result: CalendarResult): CalendarResult => {
    calCache.set(cacheKey, { at: Date.now(), ok: result.ok, result });
    return result;
  };

  try {
    let raw = await getJson('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
    if (!Array.isArray(raw)) throw new Error('shape aneh');

    const now = Date.now();
    const filterAndMap = (arr: any[]): MacroEvent[] =>
      arr
        .filter((e: any) => {
          if (!e?.date || !e?.title) return false;
          if (impactFilter === 'High' && e.impact !== 'High') return false;
          const t = new Date(e.date).getTime();
          return Number.isFinite(t) && t >= now - 3600_000; // sudah lewat 1 jam ke belakang
        })
        .sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime())
        .slice(0, limit)
        .map((e: any) => ({
          title: String(e.title),
          country: String(e.country ?? '-'),
          dateISO: String(e.date),
          dateWIB: toWib(e.date),
          impact: (e.impact ?? 'Low') as MacroEvent['impact'],
          forecast: e.forecast ? String(e.forecast) : '-',
          previous: e.previous ? String(e.previous) : '-',
        }));

    let events = filterAndMap(raw);
    let lookahead = false;
    if (events.length === 0) {
      // akhir pekan / minggu sudah habis → lihat minggu depan
      try {
        const next = await getJson('https://nfs.faireconomy.media/ff_calendar_nextweek.json');
        if (Array.isArray(next)) {
          events = filterAndMap(next);
          lookahead = events.length > 0;
        }
      } catch {
        /* tetap kosong */
      }
    }

    return remember({
      ok: true,
      events,
      source: 'ForexFactory (faireconomy.media)',
      note:
        events.length === 0
          ? 'Tidak ada event High-impact tersisa minggu ini (atau akhir pekan — market FX tutup).'
          : (lookahead ? 'Minggu depan: ' : '') +
            'Event High-impact berpotensi menggerakkan USD, DXY, emas, dan indeks US secara tajam.',
    });
  } catch (e: any) {
    return remember({ ok: false, reason: `Kalender ekonomi gagal diakses: ${e?.message ?? e}` });
  }
}

/** Cari berita/topik via Google News RSS (default: katalis IPO Anthropic). */
export async function getNewsImpact(options?: { topic?: string }): Promise<NewsResult> {
  const topic = options?.topic?.trim() || 'Anthropic IPO';
  try {
    const q = encodeURIComponent(topic);
    const xml = await getText(
      `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`,
    );
    const items: NewsItem[] = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/g;
    const titleRe = /<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/;
    const dateRe = /<pubDate>([\s\S]*?)<\/pubDate>/;
    const sourceRe = /<source[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/source>/;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(xml)) && items.length < 8) {
      const block = m[1];
      const title = block.match(titleRe)?.[1]?.trim();
      const date = block.match(dateRe)?.[1]?.trim();
      if (!title) continue;
      items.push({
        title: decodeXml(title),
        published: date ?? '-',
        source: decodeXml(block.match(sourceRe)?.[1]?.trim() ?? 'Google News'),
      });
    }
    if (items.length === 0) {
      return { ok: true, topic, items: [], source: 'Google News', note: 'Tidak ada hasil untuk topik itu.' };
    }
    return {
      ok: true,
      topic,
      items,
      source: 'Google News RSS',
      note:
        'Judul berita terbaru — gunakan sebagai sinyal sentimen/katalis mikro, konfirmasikan ' +
        'dengan data market sebelum mengambil keputusan.',
    };
  } catch (e: any) {
    return { ok: false, reason: `Ambil berita "${topic}" gagal: ${e?.message ?? e}` };
  }
}
