// Model demo (MockLanguageModelV4 dari `ai/test`) — dipakai jika belum ada API key.
// Model "palsu" ini tetap menjalankan loop tool SUNGGUHAN:
//   langkah 1: memilih tool berdasarkan topik pertanyaan (posisi/DXY/makro/berita/market)
//   langkah 2: membaca hasil tool lalu menyusun jawaban terformat.
// Data yang dianalisis TETAP data asli dari API gratis.

import { MockLanguageModelV4 } from 'ai/test';
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from '@ai-sdk/provider';
import { resolveSymbol } from './market';

/** Paksa deteksi simbol dari kata kunci eksplisit (anti-default-BTC). */
function resolveSymbolExplicit(text: string): string {
  const t = (text || '').toLowerCase();
  // urutan penting: cek pair spesifik dulu
  if (/\b(xauusd|xau\/usd|xau|gold|emas)\b/.test(t) || t.includes('xau')) return 'XAUUSD';
  if (/\b(eurusd|eur\/usd|euro)\b/.test(t) || t.includes('eur/usd')) return 'EURUSD';
  if (/\b(gbpusd|gbp\/usd|pound|sterling|cable)\b/.test(t) || t.includes('gbp/usd')) return 'GBPUSD';
  if (/\b(usdjpy|usd\/jpy|yen)\b/.test(t) || t.includes('usd/jpy')) return 'USDJPY';
  if (/\b(usdcad|usd\/cad)\b/.test(t)) return 'USDCAD';
  if (/\b(audusd|aud\/usd)\b/.test(t)) return 'AUDUSD';
  if (/\b(nzdusd|nzd\/usd)\b/.test(t)) return 'NZDUSD';
  if (/\b(usdchf|usd\/chf|franc)\b/.test(t)) return 'USDCHF';
  if (/\b(gbpjpy|gbp\/jpy)\b/.test(t)) return 'GBPJPY';
  if (/\b(eurjpy|eur\/jpy)\b/.test(t)) return 'EURJPY';
  if (/\b(spx|s&p|sp500|us500|snp500|nasdaq|ndx|dow|dji|index|indeks|s&p 500)\b/.test(t)) return /\b(dji|dow)\b/.test(t) ? 'DJI' : /\b(ndx|nasdaq)\b/.test(t) ? 'NDX' : 'SPX';
  if (/\b(ethusd|eth\/usd|ethusdt|eth|ethereum)\b/.test(t)) return 'ETHUSDT';
  if (/\b(btcusd|btc\/usd|btcusdt|btc|bitcoin)\b/.test(t)) return 'BTCUSDT';
  // fallback ke resolver bawaan
  const r = resolveSymbol(text || '');
  return r?.id || 'BTCUSDT';
}

const USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 150, noCache: 150, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 100, text: 100, reasoning: undefined },
};

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function lastUserText(options: LanguageModelV4CallOptions): string {
  const pick = (v: any): string => {
    if (typeof v === 'string') return v;
    if (!v) return '';
    if (Array.isArray(v)) return v.map(pick).filter(Boolean).join('\n');
    if (typeof v.text === 'string') return v.text;
    if (typeof v.content === 'string') return v.content;
    if (Array.isArray(v.content)) return v.content.map(pick).filter(Boolean).join('\n');
    if (Array.isArray(v.parts)) return v.parts.map(pick).filter(Boolean).join('\n');
    return '';
  };
  for (let i = options.prompt.length - 1; i >= 0; i--) {
    const msg = options.prompt[i] as any;
    if (msg.role === 'user') {
      const text = pick(msg.content).trim() || (typeof msg.content === 'string' ? msg.content : '');
      if (text) return text;
    }
  }
  // fallback: scan semua message non-tool
  for (let i = options.prompt.length - 1; i >= 0; i--) {
    const msg = options.prompt[i] as any;
    if (msg.role === 'tool' || msg.role === 'system') continue;
    const text = pick(msg.content).trim();
    if (text) return text;
  }
  return '';
}

/**
 * Index pesan user TERAKHIR di prompt, atau -1.
 * Penting: riwayat chat ikut dikirim ulang oleh useChat, jadi hasil tool dari
 * giliran sebelumnya TIDAK boleh dipakai untuk menjawab pertanyaan baru.
 */
function lastUserIndex(options: LanguageModelV4CallOptions): number {
  for (let i = options.prompt.length - 1; i >= 0; i--) {
    if (options.prompt[i].role === 'user') return i;
  }
  return -1;
}

/** Potongan prompt setelah pesan user terakhir = giliran (turn) yang sedang berjalan. */
function currentTurn(options: LanguageModelV4CallOptions) {
  const idx = lastUserIndex(options);
  return idx >= 0 ? options.prompt.slice(idx + 1) : options.prompt;
}

/** Apakah giliran SEKARANG sudah punya hasil tool (bukan hasil tool turn lama). */
function hasToolResults(options: LanguageModelV4CallOptions): boolean {
  return currentTurn(options).some(
    (m) => m.role === 'tool' && m.content.length > 0,
  );
}

/** Ambil hasil tool terbaru HANYA dari giliran sekarang. */
function findToolResult(options: LanguageModelV4CallOptions, name: string): any {
  const turn = currentTurn(options);
  for (let i = turn.length - 1; i >= 0; i--) {
    const m = turn[i];
    if (!Array.isArray(m.content)) continue;
    for (let j = m.content.length - 1; j >= 0; j--) {
      const part = m.content[j] as any;
      if (part?.type === 'tool-result' && part.toolName === name) {
        const out = part.output as { type: string; value?: unknown };
        return out && (out.type === 'json' || out.type === 'text') ? out.value : null;
      }
    }
  }
  return null;
}

function fmt(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Math.abs(n) < 2) return n.toFixed(4);
  return n.toFixed(digits);
}

// ---------------------------------------------------------------------------
// Routing topik → tool (langkah 1)
// ---------------------------------------------------------------------------

type Route = 'trade' | 'list' | 'dollar' | 'macro' | 'news' | 'intel' | 'debate' | 'sessions' | 'market';

// Kata kunci ASET/harga (bukan kata umum seperti "kondisi"/"analisis")
const ASSET_RE =
  /\b(emas|gold|xau|btc|bitcoin|eth|ethereum|eurusd|gbpusd|usdjpy|usdcad|audusd|nzdusd|usdchf|gbpjpy|eurjpy|eur|gbp|jpy|spx|s&p|nasdaq|dow|index|indeks|harga|price|chart|kripto|crypto)\b/;

export function routeOf(text: string): Route {
  const t = (text || '').toLowerCase();
  const asksAsset = ASSET_RE.test(t);

  if (/daftar posisi|posisi saya|list posisi|cek posisi|open posisi|posisi terkunci/.test(t))
    return 'list';
  if (/kunci|lock|entry|\bbuy\b|\bsell\b|\blong\b|\bshort\b|take profit|stop loss|\btp\b|\bsl\b|posisi/.test(t))
    return 'trade';
  if (/\btim\b|multi.?agent|debat|debate|proyeksi|akurat|lengkap|kolaborasi|interaksi/.test(t))
    return 'debate';

  // pertanyaan jam/sesi pasar (hanya jika memang soal jam/sesi, bukan kondisi aset)
  const asksSession = /jam (buka|tutup|trading)|kapan (buka|tutup)|market open|market close|jam trading/.test(t)
    || (/overlap/.test(t) && /sesi|session|london|new york|tokyo|sydney/.test(t))
    || (/\b(london|new york|tokyo|sydney)\b/.test(t) && /buka|tutup|jam|kapan|sesi|session/.test(t))
    || (/\b(sesi|session)\b/.test(t) && !asksAsset);
  if (asksSession) return 'sessions';

  // NewsIntelegence
  if (/newsintele|intele|komposit|risk.?sentiment|fear.?(and|&).?greed|gold.?driver|sentimen pasar|makro.?mikro|sumber data/.test(t))
    return 'intel';
  if (/\bipo\b|anthropic|berita|\bnews\b|headline/.test(t)) return 'news';
  if (/ekonomi|kalender|event|cpi|fomc|nfp|inflasi|suku bunga/.test(t) || (/\bmakro\b|\bmacro\b/.test(t) && !asksAsset))
    return 'macro';
  if (/dolar|dollar|dxy/.test(t) && !asksAsset) return 'dollar';
  return 'market';
}

/**
 * Apakah pesan sebaiknya ditangani agen trading (punya tool market/posisi)?
 * Route selain 'market' selalu trading; route 'market' hanya jika menyebut aset/harga.
 * Pertanyaan umum ("siapa presiden Indonesia?") → false → dijawab AI gratis.
 */
export function isTradingTopic(text: string): boolean {
  const t = (text || '').toLowerCase();
  return routeOf(t) !== 'market' || ASSET_RE.test(t);
}

function buildToolCalls(text: string): LanguageModelV4Content[] {
  const t = text.toLowerCase();
  switch (routeOf(text)) {
    case 'list':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_list',
          toolName: 'listTradePlans',
          input: '{}',
        },
      ];
    case 'trade': {
      const direction = /\bsell\b|\bshort\b/.test(t)
        ? 'sell'
        : /\bbuy\b|\blong\b/.test(t)
          ? 'buy'
          : 'auto';
      const mode = /\blimit\b/.test(t) ? 'limit' : 'market';
      // masa berlaku opsional: "expired 24 jam" / "berlaku 3 hari"
      const jm = t.match(/(\d+)\s*(jam|hour|hours)/);
      const dm = t.match(/(\d+)\s*(hari|day|days)/);
      const expiryHours = jm
        ? Number(jm[1])
        : dm
          ? Number(dm[1]) * 24
          : undefined;
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_plan',
          toolName: 'lockTradePlan',
          input: JSON.stringify({
            symbol: resolveSymbolExplicit(text),
            direction,
            mode,
            ...(expiryHours ? { expiryHours } : {}),
          }),
        },
        {
          type: 'tool-call',
          toolCallId: 'c_dollar',
          toolName: 'getDollarContext',
          input: '{}',
        },
      ];
    }
    case 'debate':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_debate',
          toolName: 'runAgentDebate',
          input: JSON.stringify({ symbol: resolveSymbolExplicit(text) }),
        },
      ];
    case 'sessions':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_sess',
          toolName: 'getMarketSessions',
          input: '{}',
        },
      ];
    case 'intel': {
      // pilih section berdasarkan kata kunci — jika topik campur → overview
      const wantsSent = /sentimen|fear|greed|driver|komposit|risk/.test(t);
      const wantsCal = /kalender|event|rilis|release|\bcpi\b|\bnfp\b|\bfomc\b/.test(t);
      const wantsMkt = /harga|quote|kurs|forex|emas|btc|eth|\bmarket\b/.test(t);
      const section = wantsSent && !wantsCal && !wantsMkt
        ? 'sentiment'
        : wantsCal && !wantsSent && !wantsMkt
          ? 'calendar'
          : wantsMkt && !wantsSent && !wantsCal
            ? 'markets'
            : 'overview';
      // symbol hanya jika user menyebut aset eksplisit (jangan default ke BTC)
      const explicit = text.match(
        /\b(XAUUSD|XAU|GOLD|EMAS|BTCUSDT|BTC|ETHUSDT|ETH|EURUSD|GBPUSD|USDJPY|US500|SPX|DJI|NDX)\b/i,
      );
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_intel',
          toolName: 'getNewsIntelligence',
          input: JSON.stringify({
            section,
            ...(explicit ? { symbol: resolveSymbol(text).id } : {}),
          }),
        },
      ];
    }
    case 'news':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_news',
          toolName: 'getNewsImpact',
          input: JSON.stringify({
            topic: /anthropic/.test(t) ? 'Anthropic IPO' : 'bitcoin crypto market',
          }),
        },
      ];
    case 'macro':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_macro',
          toolName: 'getEconomicCalendar',
          input: JSON.stringify({ impact: 'High' }),
        },
      ];
    case 'dollar':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_dxy',
          toolName: 'getDollarContext',
          input: '{}',
        },
      ];
    default: {
      // deteksi simbol eksplisit agar tidak jatuh ke default BTC
      const sym = resolveSymbolExplicit(text);
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_snap',
          toolName: 'getMarketSnapshot',
          input: JSON.stringify({ symbol: sym }),
        },
        {
          type: 'tool-call',
          toolCallId: 'c_sess',
          toolName: 'getMarketSessions',
          input: '{}',
        },
      ];
    }
  }
}

// ---------------------------------------------------------------------------
// Penyusun jawaban (langkah 2)
// ---------------------------------------------------------------------------

function verdictFrom(s: any): { trend: string; bias: string; note: string } {
  const i = s.indicators;
  const above = s.price > i.sma20;
  const above50 = s.price > i.sma50;
  const golden = i.sma20 > i.sma50;
  let trend = 'datar/sideways';
  if (above && above50 && golden) trend = 'uptrend (bullish)';
  else if (!above && !above50 && !golden) trend = 'downtrend (bearish)';
  else if (above !== above50) trend = 'berpotensi pembalikan (mixed)';

  let bias = 'netral';
  if (i.rsi14 >= 70) bias = 'overbought — hati-hati koreksi';
  else if (i.rsi14 <= 30) bias = 'oversold — berpotensi pantulan';
  else if (i.rsi14 >= 55) bias = 'bullish (momentum masih ke atas)';
  else if (i.rsi14 <= 45) bias = 'bearish (momentum masih ke bawah)';

  const note = golden
    ? 'SMA20 di atas SMA50 (golden-cross) — tekanan beli dominan.'
    : 'SMA20 di bawah SMA50 (death-cross) — tekanan jual dominan.';
  return { trend, bias, note };
}

function buildAnalysis(snapshot: any, sessions: any): string {
  const v = verdictFrom(snapshot);
  const i = snapshot.indicators;
  const openSessions =
    sessions?.sessions?.filter((s: any) => s.open).map((s: any) => s.name).join(', ') ||
    'tidak ada';
  const src = snapshot.source === 'live' ? 'live' : 'simulasi (offline)';
  return [
    `📊 **Analisis ${snapshot.name} (${snapshot.display})** — mode demo (tanpa API key)`,
    '',
    `**Harga:** ${fmt(snapshot.price)} ${snapshot.currency}  |  **24j:** ${
      i.changePct >= 0 ? '+' : ''
    }${fmt(i.changePct)}%  |  **Sumber data:** ${src}`,
    '',
    '**Indikator teknikal:**',
    `- RSI(14): ${fmt(i.rsi14, 1)} → ${v.bias}`,
    `- SMA20: ${fmt(i.sma20)} | SMA50: ${fmt(i.sma50)} | EMA20: ${fmt(i.ema20)}`,
    `- Harga ${snapshot.price > i.sma20 ? 'di atas' : 'di bawah'} SMA20 → ${v.trend}`,
    `- Volatilitas: ±${fmt(i.volatilityPct)}% (24j) | Support: ${fmt(
      i.support,
    )} | Resistance: ${fmt(i.resistance)}`,
    '',
    `**Kesimpulan:** ${v.trend} jangka pendek. ${v.note}`,
    '',
    `**Sesi pasar terbuka sekarang:** ${openSessions}`,
    '',
    '💡 *Untuk analisis berbasis LLM yang lebih adaptif, tambahkan `OPENAI_API_KEY` di `.env.local`.*',
    '',
    '⚠️ *Ini bukan nasihat keuangan. Trading berisiko tinggi — lakukan riset mandiri.*',
  ].join('\n');
}

const PLAN_STATUS: Record<string, string> = {
  'waiting-entry': 'Menunggu entry',
  active: 'Aktif',
  'tp1-hit': '✅ TP1 tercapai',
  'tp2-hit': '✅ TP2 tercapai',
  'sl-hit': '❌ SL tersentuh',
  expired: '⏳ Kedaluwarsa',
};

/** Sisa masa berlaku posisi → teks singkat ("sisa 11j 30m" / "kedaluwarsa"). */
function remainText(expiresAt: string | null | undefined): string {
  if (!expiresAt) return '';
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'kedaluwarsa';
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  return h >= 24 ? `${Math.floor(h / 24)}h ${h % 24}j` : `${h}j ${m}m`;
}

function expWib(iso: string | null | undefined): string {
  if (!iso) return '-';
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

function formatPlan(p: any): string {
  if (!p) return '';
  const long = p.direction === 'buy';
  const head = [
    `📋 **Posisi Terkunci #${p.id} — ${long ? 'BUY' : 'SELL'} ${p.display} (${
      p.mode === 'limit' ? 'limit' : 'market'
    })**`,
    '',
    `- **Entry:** ${fmt(p.entry)} | **SL:** ${fmt(p.sl)} (R:R 1:${p.rr1})`,
    `- **TP1:** ${fmt(p.tp1)} (R:R 1:${p.rr1}) | **TP2:** ${fmt(p.tp2)} (R:R 1:${p.rr2})`,
    `- **Status:** ${p.closed ? '🔒 DITUTUP' : PLAN_STATUS[p.status] ?? p.status} · Harga kini: ${
      p.lastPrice != null ? fmt(p.lastPrice) : '-'
    }`,
  ];
  if (p.closed) {
    head.push(
      `- **Auto-close:** ${
        p.closedReason === 'sl'
          ? 'SL tersentuh'
          : p.closedReason === 'tp2'
            ? 'TP2 tercapai'
            : '⏳ masa berlaku habis (expired)'
      } @ ${fmt(p.closedPrice ?? 0)} pada ${p.closedAt}`,
    );
  }
  head.push(
    `- **Masa berlaku:** ${p.expiresAt ? `${remainText(p.expiresAt)} (kedaluwarsa ${expWib(p.expiresAt)} WIB)` : 'tidak ada'}${p.closed ? '' : remainText(p.expiresAt) === 'kedaluwarsa' ? ' — ⚠️ sudah lewat, posisi akan ditutup' : ''}`,
  );
  head.push(
    `- **Kondisi saat kunci:** ${p.context?.bias ?? '-'}, RSI ${
      p.context?.rsi14 ?? '-'
    }, sentimen dolar: ${p.context?.dollarSentiment ?? 'n/a'}${
      p.tpAdjust && Math.abs(p.tpAdjust - 1) > 0.001
        ? `, TP disesuaikan ${p.tpAdjust > 1 ? '+' : ''}${Math.round(
            (p.tpAdjust - 1) * 100,
          )}% oleh DXY`
        : ''
    }`,
    '',
    `> ${p.rationale}`,
    '',
    p.closed
      ? 'Posisi sudah **ditutup otomatis** — buat posisi baru bila ingin setup berikutnya.'
      : '🔒 **Level dikunci permanen** (tidak ikut bergerak). Auto-close saat SL/TP2 tersentuh. Tanya "daftar posisi" untuk cek status terkini.',
  );
  return head.join('\n');
}

function formatDollar(d: any): string {
  if (!d || d.error) return `💵 Konteks dolar tidak tersedia (${d?.reason ?? 'error'}).`;
  return [
    `💵 **Konteks Dolar — DXY ${fmt(d.value)}** (per ${d.asOf})`,
    `- Sentimen dollar: **${d.sentiment.toUpperCase()}** | 5 hari: ${
      d.change5dPct >= 0 ? '+' : ''
    }${fmt(d.change5dPct)}% | 20 hari: ${d.change20dPct >= 0 ? '+' : ''}${fmt(d.change20dPct)}%`,
    `- Seri 10 hari: ${d.seriesLast10.join(' → ')}`,
    '',
    `**Implikasi:** ${d.implication}`,
    '',
    `*${d.note}*`,
  ].join('\n');
}

function formatCalendar(cal: any): string {
  if (!cal?.ok) return `📅 Kalender makro tidak tersedia (${cal?.reason ?? 'error'}).`;
  if (cal.events.length === 0) return `📅 **Kalender makro:** ${cal.note}`;
  const lines = cal.events.map(
    (e: any) =>
      `- **${e.dateWIB}** · ${e.country} — ${e.title} (F: ${e.forecast} | P: ${
        e.previous
      }) [${e.impact}]`,
  );
  return [
    '📅 **Kalender Makro — Event High-impact (WIB)**',
    '',
    ...lines,
    '',
    `**Implikasi:** ${cal.note}`,
    '',
    `*Sumber: ${cal.source}*`,
  ].join('\n');
}

function formatNews(n: any): string {
  if (!n?.ok) return `📰 Berita tidak tersedia (${n?.reason ?? 'error'}).`;
  if (n.items.length === 0) return `📰 Tidak ada hasil berita untuk "${n.topic}".`;
  const lines = n.items.map((it: any, i: number) => `${i + 1}. ${it.title} — *${it.source}*`);
  return [
    `📰 **Berita Terbaru: "${n.topic}"**`,
    '',
    ...lines,
    '',
    `**Implikasi:** ${n.note}`,
    '',
    `*Sumber: ${n.source}*`,
  ].join('\n');
}

function formatNewsIntel(res: any): string {
  if (!res?.ok) return `🧠 NewsIntelegence tidak tersedia (${res?.reason ?? 'error'}).`;
  const gen = res.generatedAt ? new Date(res.generatedAt).toLocaleString('id-ID') : '-';
  const fresh =
    res.freshnessMenit != null ? ` · data ${res.freshnessMenit} menit lalu` : '';
  const head = `🧠 **NewsIntelegence — ${res.section.toUpperCase()}** _(per ${gen}${fresh})_`;

  if (res.section === 'sentiment') {
    const fg = res.cryptoFearGreed;
    const gd = res.goldDrivers;
    const d = res.drivers ?? {};
    return [
      head,
      '',
      fg ? `- **Crypto Fear & Greed:** ${fg.score} → *${fg.rating}*` : '- Crypto F&G: n/a',
      gd
        ? `- **Gold Drivers (XAU):** score **${gd.score}** → *${gd.label}*` +
          (gd.parts
            ? ` (yield ${gd.parts.yield} · DXY ${gd.parts.dxy} · fed ${gd.parts.fed} · flows ${gd.parts.flows})`
            : '')
        : '- Gold Drivers: n/a',
      d.yield ? `- **US 10Y yield:** ${fmt(d.yield.tenYr, 3)}% (1h ${d.yield.change1d ?? '-'} · riil ${d.yield.realTenYr}%)` : null,
      d.dxy ? `- **DXY:** ${fmt(d.dxy.price)} (1h ${d.dxy.change1d ?? '-'}% · 5h ${d.dxy.change5d ?? '-'}%)` : null,
      d.fed ? `- **Fed implied rate:** ${fmt(d.fed.impliedRate, 2)}%${d.fed.latestCpi ? ` · CPI terakhir ${d.fed.latestCpi.actual} (F ${d.fed.latestCpi.forecast})` : ''}` : null,
      d.flows ? `- **ETF flows:** 1h ${d.flows.etfChange1d ?? '-'}% · 5h ${d.flows.etfChange5d ?? '-'}% · volume ratio ${d.flows.volumeRatio ?? '-'}` : null,
      '',
      `**Implikasi:** goldDrivers ${gd?.label ?? '-'} → bias fundamental XAU; crypto F&G ${fg?.rating ?? '-'} → sentimen risk appetite crypto.`,
      '',
      `*Sumber: ${res.source}*`,
    ]
      .filter((x) => x !== null)
      .join('\n');
  }

  if (res.section === 'calendar') {
    const events = res.events ?? [];
    if (events.length === 0) return `${head}\n\n${res.note ?? 'Tidak ada event mendatang.'}`;
    const lines = events.map(
      (e: any) =>
        `- **${e.dateWIB}** · ${e.country} [imp ${e.importance}] ${e.event} — F: ${e.forecast} | P: ${e.previous}${e.released ? ` | **A: ${e.actual}**` : ' *(belum rilis)*'}`,
    );
    return [
      head,
      '',
      ...lines,
      '',
      `**Catatan:** ${res.note ?? ''}`,
      `*Sumber: ${res.source}*`,
    ].join('\n');
  }

  if (res.section === 'markets') {
    const lines = (res.pairs ?? []).map(
      (p: any) =>
        `- **${p.symbol}:** ${fmt(p.price)} (${p.changePct >= 0 ? '+' : ''}${fmt(p.changePct)}%) — *${p.source ?? '-'}*`,
    );
    return [
      head,
      '',
      ...lines,
      '',
      res.staleAfterSec ? `*Data dianggap stale setelah ${Math.round(res.staleAfterSec / 60)} menit. Sumber: ${res.source}*` : `*Sumber: ${res.source}*`,
    ].join('\n');
  }

  // overview
  const h = res.headline ?? {};
  const lines = (res.prices ?? []).map(
    (p: any) => `  • ${p.symbol}: ${fmt(p.price)} (${p.changePct >= 0 ? '+' : ''}${fmt(p.changePct)}%)`,
  );
  const next = (res.nextHighImpact ?? []).map(
    (e: any) => `  • ${e.dateWIB} · ${e.country} — ${e.event} (F: ${e.forecast} | P: ${e.previous})`,
  );
  return [
    head,
    '',
    '**Sentimen:**',
    h.cryptoFearGreed
      ? `  • Crypto F&G: ${h.cryptoFearGreed.score} → ${h.cryptoFearGreed.rating}`
      : null,
    h.goldDrivers
      ? `  • Gold Drivers: ${h.goldDrivers.score} → ${h.goldDrivers.label}`
      : null,
    h.dxy ? `  • DXY: ${fmt(h.dxy.price)} (${h.dxy.change5d >= 0 ? '+' : ''}${fmt(h.dxy.change5d)}% 5 hari)` : null,
    h.yield10y ? `  • US 10Y: ${fmt(h.yield10y.tenYr, 3)}% (riil ${h.yield10y.realTenYr}%)` : null,
    h.fed ? `  • Fed implied: ${fmt(h.fed.impliedRate, 2)}%` : null,
    '',
    '**Harga:**',
    ...lines,
    '',
    next.length > 0 ? '**Event high-impact berikutnya:**' : null,
    ...next,
    '',
    `*${res.note ?? ''}* Sumber: ${res.source}`,
  ]
    .filter((x) => x !== null)
    .join('\n');
}

function formatPlans(res: any): string {
  const plans = res?.plans ?? [];
  if (plans.length === 0) {
    return [
      '📋 **Daftar Posisi Terkunci:** belum ada.',
      '',
      'Contoh perintah: *"kunci posisi buy BTC"* atau *"kunci posisi sell XAUUSD limit"*.',
    ].join('\n');
  }
  const lines = plans.map(
    (p: any) =>
      `- #${p.id} **${p.direction.toUpperCase()} ${p.display}** (${p.mode}) — Entry ${fmt(
        p.entry,
      )} / SL ${fmt(p.sl)} / TP1 ${fmt(p.tp1)} → **${PLAN_STATUS[p.status] ?? p.status}** (harga ${fmt(
        p.lastPrice ?? 0,
      )})${p.closed ? ` 🔒 ditutup ${p.closedReason === 'sl' ? '(SL)' : p.closedReason === 'tp2' ? '(TP2)' : '(expired)'}` : p.expiresAt ? ` · ⏳ ${remainText(p.expiresAt)}` : ''}`,
  );
  return ['📋 **Daftar Posisi Terkunci**', '', ...lines].join('\n');
}

function formatDebate(r: any): string {
  if (!r?.ok) return `⚠️ Debat agent gagal: ${r?.reason ?? 'error'}`;
  const lines: string[] = [];
  lines.push(`## 🤝 Analisa Tim Multi-Agent (Swarm) — ${r.name} (${r.symbol})`);
  const q = r.dataQuality;
  if (q) {
    lines.push(
      `_Kualitas data: harga ${q.priceSource} @ ${q.priceFetchedAt ?? '-'} · NewsIntelegence ${q.newsIntelAge ?? '-'}_`,
    );
    if (q.limitations?.length) {
      lines.push('_Keterbatasan (validitas analisis):_');
      for (const l of q.limitations) lines.push(`- ⚠️ ${l}`);
    }
  } else {
    lines.push(`_Data riil: harga ${r.dataFreshness?.price ?? '-'} · NewsIntelegence ${r.dataFreshness?.newsintel ?? '-'}_`);
  }
  lines.push('');
  const render = (v: any) => {
    if (!v) return;
    lines.push(`### ${v.agent} — ${v.bias.toUpperCase()} (confidence ${v.confidence}%)`);
    lines.push(`_${v.role}_`);
    for (const p of v.points ?? []) lines.push(`- ${p}`);
    lines.push('');
  };
  render(r.macro);
  render(r.sentiment);
  render(r.technical);

  // bull vs bear round (agent-to-agent)
  if (r.debate) {
    lines.push(`### Debat Bull vs Bear (agent saling cek)`);
    lines.push(`- 🐂 Bull: ${(r.debate.bull?.length ? r.debate.bull.join(' | ') : 'tidak ada')}`);
    lines.push(`- 🐻 Bear: ${(r.debate.bear?.length ? r.debate.bear.join(' | ') : 'tidak ada')}`);
    lines.push(`- ⚖️ Verdict: ${r.debate.verdict}`);
    lines.push('');
  }

  // risk
  const v = r.risk;
  lines.push(`### ${v.agent} — KEPUTUSAN: **${v.decision}** (confidence ${v.confidence}%)`);
  lines.push(`_${v.role}_`);
  for (const p of v.points ?? []) lines.push(`- ${p}`);
  if (v.conflicts?.length) {
    lines.push('- **Konflik/risiko:**');
    for (const c of v.conflicts) lines.push(`  - ⚠️ ${c}`);
  }
  if (v.scenarios) {
    lines.push(`- **Skenario naik:** ${v.scenarios.upside}`);
    lines.push(`- **Skenario turun:** ${v.scenarios.downside}`);
    lines.push(`- **Invalidasi:** ${v.scenarios.invalidation}`);
  }
  lines.push('');
  lines.push(`**Konsensus:** ${r.consensus}`);
  lines.push('');
  lines.push(`_Sumber: ${(r.sources ?? []).join(' | ')}_`);
  lines.push('');
  lines.push('⚠️ *Ini bukan nasihat keuangan. Keputusan final tetap di tangan Anda; gunakan manajemen risiko.*');
  return lines.join('\n');
}

function formatSessions(s: any): string {
  if (!s?.sessions) return 'Sesi pasar tidak tersedia.';
  const open = s.sessions.filter((x: any) => x.open).map((x: any) => x.name).join(', ') || 'tidak ada';
  const lines = (s.sessions || []).map((x: any) =>
    `- **${x.name}** (${x.market}) — ${x.hoursUtc} UTC → ${x.open ? '🟢 BUKA' : '⚪ tutup'}`
  );
  return [
    `🕒 **Sesi Trading Global** _(dicek ${new Date(s.checkedAt).toLocaleString('id-ID')})_`,
    '',
    ...lines,
    '',
    `**Sedang buka:** ${open}`,
    s.weekend ? '⚠️ Akhir pekan: market forex/indeks tutup. Crypto tetap 24/7.' : '',
    `_${s.notes ?? ''}_`,
  ].filter(Boolean).join('\n');
}

function buildFinal(options: LanguageModelV4CallOptions): string {
  const sections: string[] = [];

  const planRes = findToolResult(options, 'lockTradePlan');
  const dollar = findToolResult(options, 'getDollarContext');
  const calendar = findToolResult(options, 'getEconomicCalendar');
  const news = findToolResult(options, 'getNewsImpact');
  const intel = findToolResult(options, 'getNewsIntelligence');
  const debate = findToolResult(options, 'runAgentDebate');
  const listRes = findToolResult(options, 'listTradePlans');
  const snapshot = findToolResult(options, 'getMarketSnapshot');
  const sessions = findToolResult(options, 'getMarketSessions');

  if (debate) {
    sections.push(formatDebate(debate));
  } else if (planRes) {
    sections.push(
      planRes.ok === false
        ? `⚠️ Gagal mengunci posisi: ${planRes.reason}`
        : formatPlan(planRes.plan),
    );
    if (dollar) sections.push(formatDollar(dollar));
    if (intel) sections.push(formatNewsIntel(intel));
  } else if (listRes) {
    sections.push(formatPlans(listRes));
    if (intel) sections.push(formatNewsIntel(intel));
  } else if (intel) {
    sections.push(formatNewsIntel(intel));
  } else if (news) {
    sections.push(formatNews(news));
  } else if (calendar) {
    sections.push(formatCalendar(calendar));
  } else if (dollar) {
    sections.push(formatDollar(dollar));
  } else if (snapshot) {
    sections.push(buildAnalysis(snapshot, sessions));
  } else if (sessions) {
    sections.push(formatSessions(sessions));
  } else {
    sections.push('Maaf, data tidak tersedia. Coba lagi ya.');
  }

  return sections.join('\n\n---\n\n');
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

function contentFor(options: LanguageModelV4CallOptions): LanguageModelV4Content[] {
  return hasToolResults(options)
    ? [{ type: 'text', text: buildFinal(options) }]
    : buildToolCalls(lastUserText(options));
}

/** Buat model demo. Mode streaming dipakai oleh ToolLoopAgent untuk UI. */
export function createDemoModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    provider: 'demo',
    modelId: 'demo-trading-analyst',
    doStream: async (options: LanguageModelV4CallOptions) => {
      const content = contentFor(options);
      const isFinal = content[0].type === 'text';

      const parts: LanguageModelV4StreamPart[] = [
        { type: 'stream-start', warnings: [] },
        { type: 'response-metadata', modelId: 'demo-trading-analyst' },
      ];

      if (isFinal) {
        const text = (content[0] as { type: 'text'; text: string }).text;
        parts.push({ type: 'text-start', id: 't1' });
        const chunks = text.match(/[\s\S]{1,24}/g) ?? [];
        const stream = new ReadableStream<LanguageModelV4StreamPart>({
          async start(controller) {
            for (const p of parts) controller.enqueue(p);
            for (const chunk of chunks) {
              controller.enqueue({ type: 'text-delta', id: 't1', delta: chunk });
              await sleep(10);
            }
            controller.enqueue({ type: 'text-end', id: 't1' });
            controller.enqueue({
              type: 'finish',
              usage: USAGE,
              finishReason: { unified: 'stop', raw: undefined },
            });
            controller.close();
          },
        });
        return { stream };
      }

      for (const c of content) parts.push(c as LanguageModelV4StreamPart);
      parts.push({
        type: 'finish',
        usage: USAGE,
        finishReason: { unified: 'tool-calls', raw: undefined },
      });
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      });
      return { stream };
    },
    doGenerate: async (options: LanguageModelV4CallOptions) => {
      const content = contentFor(options);
      const isFinal = content[0].type === 'text';
      return {
        content,
        finishReason: isFinal
          ? { unified: 'stop', raw: undefined }
          : { unified: 'tool-calls', raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    },
  });
}
