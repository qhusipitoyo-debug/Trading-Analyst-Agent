// NewsIntelegence — sumber data live milik user:
//   https://qhusipitoyo-debug.github.io/NewsIntelegence
//
// File JSON yang dipublish di GitHub Pages (di-refresh cron ±15 menit):
//   data/sentiment.json  (2 KB)   — Risk Composite: crypto F&G, drivers
//                                   (yield/DXY/fed/flows), goldDrivers score/label
//   data/calendar.json   (500 KB) — kalender ekonomi (Importance 1–3, Actual/Forecast/Previous)
//   data/markets.json    (630 KB) — snapshot pasar: forex, XAU, BTC, ETH, US500 + bar 1-menit
//   data/forex.json      (7 KB)   — kuotasi forex multi-provider (OANDA anchor + konsensus)
//   data/indices.json    (0.2 KB) — indeks (US500)
//   data/crypto.json     (0.2 KB) — BTC/ETH
//
// Semua gratis, tanpa key. File besar (calendar/markets) di-cache 5 menit;
// file kecil (sentiment/forex/...) di-cache 60 detik. Jika gagal → { ok: false, reason }.

export type NiSection = 'overview' | 'sentiment' | 'calendar' | 'markets';

export type NewsIntelResult =
  | { ok: true; section: NiSection; [k: string]: unknown }
  | { ok: false; reason: string };

const BASE = (
  process.env.NEWSINTEL_BASE_URL || 'https://qhusipitoyo-debug.github.io/NewsIntelegence/data'
).replace(/\/$/, '');

// ---------------------------------------------------------------------------
// Fetch + cache
// ---------------------------------------------------------------------------

type CacheEntry = { at: number; ok: boolean; data: any };
const cache = new Map<string, CacheEntry>();

function ttlFor(file: string): number {
  // file besar → 5 menit; file kecil → 60 detik; gagal → 60 detik
  return file === 'calendar.json' || file === 'markets.json' ? 300_000 : 60_000;
}

async function getNi(file: string): Promise<any> {
  const hit = cache.get(file);
  const ttl = ttlFor(file);
  if (hit && Date.now() - hit.at < ttl) {
    if (!hit.ok) throw new Error('cache gagal (percobaan sebelumnya)');
    return hit.data;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await fetch(`${BASE}/${file}`, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    cache.set(file, { at: Date.now(), ok: true, data });
    return data;
  } catch (e: any) {
    cache.set(file, { at: Date.now(), ok: false, data: null });
    throw e;
  } finally {
    clearTimeout(t);
  }
}

function toWita(iso: string): string {
  try {
    return new Date(iso).toLocaleString('id-ID', {
      timeZone: 'Asia/Makassar',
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

function ageMinutes(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.round((Date.now() - t) / 60_000);
}

// ---------------------------------------------------------------------------
// Section: sentiment (Risk Composite)
// ---------------------------------------------------------------------------

async function sentimentSection() {
  const s = await getNi('sentiment.json');
  const d = s?.drivers ?? {};
  const g = s?.goldDrivers ?? {};
  return {
    generatedAt: s?.generatedAt ?? null,
    freshnessMenit: ageMinutes(s?.generatedAt),
    cryptoFearGreed: s?.crypto
      ? { score: s.crypto.score, rating: s.crypto.rating }
      : null,
    goldDrivers: {
      score: g.score ?? null,
      label: g.label ?? null,
      parts: g.parts ?? null,
      weights: g.weights ?? null,
      missing: missingSafe(g.missing),
    },
    drivers: {
      yield: d.yield
        ? {
            tenYr: d.yield.tenYr,
            change1d: d.yield.tenYrChange1d,
            realTenYr: d.yield.realTenYr,
            date: d.yield.date,
          }
        : null,
      dxy: d.dxy
        ? { price: d.dxy.price, change1d: d.dxy.change1d, change5d: d.dxy.change5d, z: d.dxy.z }
        : null,
      fed: d.fed
        ? {
            impliedRate: d.fed.impliedRate,
            change1d: d.fed.change1d,
            latestCpi: d.fed.inflation?.latest ?? null,
          }
        : null,
      flows: d.flows
        ? {
            etfChange1d: d.flows.etfChange1d,
            etfChange5d: d.flows.etfChange5d,
            volumeRatio: d.flows.volumeRatio,
          }
        : null,
    },
    source: 'NewsIntelegence · data/sentiment.json',
  };
}

function missingSafe(v: any) {
  return Array.isArray(v) ? v : [];
}

// ---------------------------------------------------------------------------
// Section: calendar (event mendatang)
// ---------------------------------------------------------------------------

async function calendarSection(limit = 10, highOnly = true) {
  const evs = await getNi('calendar.json');
  if (!Array.isArray(evs)) throw new Error('calendar.json shape aneh');
  const now = Date.now();
  const upcoming = evs
    .filter((e: any) => {
      const t = new Date(e.Date).getTime();
      if (!Number.isFinite(t) || t < now - 3600_000) return false;
      if (highOnly && Number(e.Importance) < 3) return false;
      return true;
    })
    .sort((a: any, b: any) => new Date(a.Date).getTime() - new Date(b.Date).getTime())
    .slice(0, limit)
    .map((e: any) => ({
      dateISO: e.Date,
      dateWIB: toWita(e.Date),
      country: e.Country,
      event: e.Event,
      importance: e.Importance, // 3 = high, 2 = medium, 1 = low
      forecast: e.Forecast || '-',
      previous: e.Previous || '-',
      actual: e.Actual || null, // null = belum rilis
      released: Boolean(e.Actual),
    }));

  return {
    highOnly,
    events: upcoming,
    totalUpcomingHigh: evs.filter(
      (e: any) =>
        Number(e.Importance) >= 3 &&
        new Date(e.Date).getTime() >= now - 3600_000,
    ).length,
    source: 'NewsIntelegence · data/calendar.json',
    note:
      upcoming.length === 0
        ? 'Tidak ada event high-impact mendatang dalam data (atau akhir pekan — market FX tutup).'
        : 'Pra-rilis: harga bisa choppy/NO TRADE; gunakan Forecast vs Previous sebagai skenario, bukan arah.',
  };
}

// ---------------------------------------------------------------------------
// Section: markets (snapshot harga)
// ---------------------------------------------------------------------------

const NI_SYMBOL_MAP: Record<string, string> = {
  XAUUSD: 'XAU/USD',
  'XAU/USD': 'XAU/USD',
  GOLD: 'XAU/USD',
  BTCUSD: 'BTC/USD',
  'BTC/USD': 'BTC/USD',
  BTCUSDT: 'BTC/USD',
  ETHUSD: 'ETH/USD',
  'ETH/USD': 'ETH/USD',
  ETHUSDT: 'ETH/USD',
  EURUSD: 'EUR/USD',
  'EUR/USD': 'EUR/USD',
  GBPUSD: 'GBP/USD',
  'GBP/USD': 'GBP/USD',
  USDJPY: 'USD/JPY',
  'USD/JPY': 'USD/JPY',
  USDCHF: 'USD/CHF',
  'USD/CHF': 'USD/CHF',
  AUDUSD: 'AUD/USD',
  'AUD/USD': 'AUD/USD',
  USDCAD: 'USD/CAD',
  'USD/CAD': 'USD/CAD',
  NZDUSD: 'NZD/USD',
  'NZD/USD': 'NZD/USD',
  GBPJPY: 'GBP/JPY',
  'GBP/JPY': 'GBP/JPY',
  EURJPY: 'EUR/JPY',
  'EUR/JPY': 'EUR/JPY',
  US500: 'US500',
  SPX: 'US500',
};

async function marketsSection(symbol?: string, all = false) {
  const [m, fx, idx, cry] = await Promise.all([
    getNi('markets.json'),
    getNi('forex.json').catch(() => null),
    getNi('indices.json').catch(() => null),
    getNi('crypto.json').catch(() => null),
  ]);
  const pairs = m?.pairs ?? {};

  const keyPairs = [
    'XAU/USD',
    'BTC/USD',
    'ETH/USD',
    'EUR/USD',
    'GBP/USD',
    'USD/JPY',
    'USD/CHF',
    'AUD/USD',
    'USD/CAD',
    'NZD/USD',
    'GBP/JPY',
    'EUR/JPY',
    'US500',
  ];
  const wanted = symbol ? NI_SYMBOL_MAP[symbol.toUpperCase().replace(/[\s/]/g, '')] ?? symbol : null;

  const pick = (k: string) => {
    const p = pairs[k];
    if (!p) return null;
    return {
      symbol: k,
      price: p.price,
      changePct: p.changePct ?? null,
      previousClose: p.previousClose ?? null,
      source: p.source ?? null,
    };
  };

  const list = all
    ? Object.keys(pairs).map(pick).filter(Boolean)
    : (wanted && pairs[wanted] ? [wanted] : keyPairs)
        .map(pick)
        .filter(Boolean);

  return {
    generatedAt: m?.generatedAt ?? null,
    freshnessMenit: ageMinutes(m?.generatedAt),
    staleAfterSec: m?.staleAfterSec ?? null,
    pairs: list,
    forexConsensus: fx?.quotes
      ? Object.fromEntries(
          Object.entries(fx.quotes as Record<string, any>).map(([k, v]) => [
            k,
            { price: v.price, consensus: v.consensus, changePct: v.changePct },
          ]),
        )
      : null,
    indices: Array.isArray(idx?.items) ? idx.items : null,
    crypto: cry?.pairs ? { pairs: cry.pairs, changePct: cry.changePct } : null,
    source: m?.source ?? 'NewsIntelegence · data/markets.json',
  };
}

// ---------------------------------------------------------------------------
// Overview (gabungan — default)
// ---------------------------------------------------------------------------

async function overviewSection() {
  const [sent, cal, mkt] = await Promise.all([
    sentimentSection(),
    calendarSection(5, true).catch(() => null),
    marketsSection(),
  ]);

  const d = (sent as any).drivers;
  return {
    generatedAt: (sent as any).generatedAt,
    freshnessMenit: (sent as any).freshnessMenit,
    headline: {
      cryptoFearGreed: (sent as any).cryptoFearGreed,
      goldDrivers: (sent as any).goldDrivers,
      dxy: d?.dxy ?? null,
      yield10y: d?.yield ?? null,
      fed: d?.fed ?? null,
      flows: d?.flows ?? null,
    },
    prices: (mkt as any).pairs,
    nextHighImpact: cal ? (cal as any).events : null,
    note:
      'Snapshot gabungan NewsIntelegence (sentimen + harga + kalender). ' +
      'Semua angka apa adanya dari data — jangan mengarang angka lain.',
    source: 'NewsIntelegence (qhusipitoyo-debug.github.io/NewsIntelegence)',
  };
}

/**
 * Harga spot pasangan dari NewsIntelegence (markets.json) — dipakai sebagai
 * fallback terakhir bila Binance/CoinBase/CoinGecko gagal diakses.
 */
export async function getNiPairPrice(pair: string): Promise<number | null> {
  try {
    const m = await getNi('markets.json');
    const p = m?.pairs?.[pair];
    return typeof p?.price === 'number' && Number.isFinite(p.price) ? p.price : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tool entry point
// ---------------------------------------------------------------------------

/** Ambil data live dari NewsIntelegence. */
export async function getNewsIntelligence(
  section: NiSection = 'overview',
  options?: { symbol?: string; all?: boolean; limit?: number; highOnly?: boolean },
): Promise<NewsIntelResult> {
  try {
    switch (section) {
      case 'sentiment':
        return { ok: true, section, ...(await sentimentSection()) };
      case 'calendar':
        return {
          ok: true,
          section,
          ...(await calendarSection(options?.limit ?? 12, options?.highOnly ?? false)),
        };
      case 'markets':
        return {
          ok: true,
          section,
          ...(await marketsSection(options?.symbol, options?.all ?? false)),
        };
      case 'overview':
      default:
        return { ok: true, section: 'overview', ...(await overviewSection()) };
    }
  } catch (e: any) {
    return {
      ok: false,
      reason: `NewsIntelegence (${section}) gagal diakses: ${e?.message ?? e}`,
    };
  }
}
