// Multi-agent (tim analis): 3 peran saling berinteraksi lewat data riil.
//
// Alur (agent-to-agent handoff):
//   1) MacroSentimentAgent  → baca NewsIntelegence (sentimen, DXY/yield/Fed/flows, kalender)
//   2) TechnicalAgent       → baca snapshot harga + indikator
//   3) RiskDecisionAgent    → menerima output (1)+(2), cek konflik, beri keputusan & skenario
//
// Semua angka berasal dari tool/data live. Tidak ada angka karangan.
// Bekerja tanpa API key (deterministik). Saat dipakai dengan LLM asli, hasil ini
// tetap jadi "ground truth" yang bisa diringkas LLM.

import { getMarketSnapshot } from './market';
import { getDollarContext } from './dollar';
import { getNewsIntelligence } from './newsintel';

export type AgentView = {
  agent: string;
  role: string;
  bias: 'bullish' | 'bearish' | 'neutral' | 'mixed';
  confidence: number; // 0-100
  points: string[];
};

export type DebateResult = {
  ok: true;
  symbol: string;
  name: string;
  generatedAt: string;
  dataFreshness: { newsintel: string | null; price: string };
  macro: AgentView;
  technical: AgentView;
  risk: AgentView & {
    decision: 'BUY' | 'SELL' | 'NO-TRADE / WAIT';
    conflicts: string[];
    scenarios: { upside: string; downside: string; invalidation: string };
  };
  consensus: string;
  sources: string[];
} | { ok: false; reason: string };

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function fmt(n: number, d = 2): string {
  if (!Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Math.abs(n) < 2) return n.toFixed(4);
  return n.toFixed(d);
}

function pct(n: number): string {
  return `${n >= 0 ? '+' : ''}${fmt(n)}%`;
}

function ageMin(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(m)) return null;
  return m < 60 ? `${m} menit lalu` : `${Math.floor(m / 60)}j ${m % 60}m lalu`;
}

type MacroInput = {
  sentiment: any;
  overview: any;
  calendar: any;
  dxy: any;
};

function macroAgent(symbol: string, m: MacroInput): AgentView {
  const points: string[] = [];
  let score = 0; // + bullish untuk aset risk/emas sesuai konteks, kita sesuaikan per simbol
  const s = m.sentiment?.ok ? m.sentiment : null;
  const gd = s?.goldDrivers;
  const fg = s?.cryptoFearGreed;
  const drv = s?.drivers;
  const dxy = drv?.dxy ?? (m.dxy?.value ? { price: m.dxy.value, change5d: m.dxy.change5dPct } : null);

  const isGold = /XAU|GOLD/i.test(symbol);
  const isCrypto = /BTC|ETH/i.test(symbol);
  const isUsdPair = /USD/i.test(symbol) && !/XAU|BTC|ETH/i.test(symbol); // forex

  if (dxy) {
    const up = (dxy.change5d ?? 0) > 0.2;
    const down = (dxy.change5d ?? 0) < -0.2;
    points.push(`DXY ${fmt(dxy.price)} (${pct(dxy.change5d ?? 0)} 5h) → ${up ? 'dollar kuat' : down ? 'dollar lemah' : 'dollar netral'}`);
    if (isGold || isCrypto) score += up ? -2 : down ? 2 : 0;
    else if (/EURUSD|GBPUSD/i.test(symbol)) score += up ? -2 : down ? 2 : 0;
    else if (/USDJPY/i.test(symbol)) score += up ? 2 : down ? -2 : 0;
    else score += up ? -1 : down ? 1 : 0; // indeks: risk-off saat dollar kuat
  } else {
    points.push('DXY tidak tersedia.');
  }

  if (drv?.yield) {
    const y = drv.yield;
    points.push(`US 10Y ${fmt(y.tenYr, 3)}% (riil ${fmt(y.realTenYr, 2)}%, Δ1h ${y.change1d ?? '-'})`);
    if (isGold) score += (y.change1d ?? 0) > 0 ? -1 : (y.change1d ?? 0) < 0 ? 1 : 0; // yield naik tekan emas
  }
  if (drv?.fed) {
    const f = drv.fed;
    points.push(`Fed implied ${fmt(f.impliedRate, 2)}%${f.latestCpi ? ` · CPI terakhir ${f.latestCpi.actual} (F ${f.latestCpi.forecast})` : ''}`);
  }
  if (drv?.flows && isGold) {
    const fl = drv.flows;
    points.push(`ETF flows 1h ${pct(fl.etfChange1d ?? 0)} · 5h ${pct(fl.etfChange5d ?? 0)}`);
    score += (fl.etfChange5d ?? 0) > 0 ? 1 : (fl.etfChange5d ?? 0) < 0 ? -1 : 0;
  }

  if (isGold && gd) {
    points.push(`Gold Drivers: score ${gd.score} → ${gd.label} (yield ${gd.parts?.yield ?? 0}, DXY ${gd.parts?.dxy ?? 0}, fed ${gd.parts?.fed ?? 0}, flows ${gd.parts?.flows ?? 0})`);
    score += gd.score > 10 ? 2 : gd.score < -10 ? -2 : 0;
  }
  if (isCrypto && fg) {
    points.push(`Crypto Fear & Greed: ${fg.score} → ${fg.rating}`);
    // extreme fear bisa contrarian, tapi kita tandai risiko sentimen
    score += fg.score <= 25 ? -1 : fg.score >= 60 ? 1 : 0;
  }

  // kalender high-impact dekat = risiko
  const events = m.calendar?.ok ? (m.calendar.events ?? []) : [];
  const soon = events.slice(0, 3);
  if (soon.length > 0) {
    points.push(`Event high-impact terdekat: ${soon.map((e: any) => `${e.country} ${e.event} (${e.dateWIB})`).join('; ')}`);
  } else {
    points.push('Tidak ada event high-impact terdekat yang terdeteksi.');
  }

  const bias: AgentView['bias'] = score >= 2 ? 'bullish' : score <= -2 ? 'bearish' : score === 0 ? 'neutral' : 'mixed';
  const confidence = clamp(45 + Math.abs(score) * 8, 35, 80);
  return {
    agent: 'MacroSentimentAgent',
    role: 'Makro & sentimen (NewsIntelegence: DXY/yield/Fed/flows, goldDrivers, F&G, kalender)',
    bias,
    confidence,
    points,
  };
}

function technicalAgent(snap: any): AgentView {
  const i = snap.indicators;
  const points: string[] = [];
  let score = 0;
  const above20 = snap.price > i.sma20;
  const above50 = snap.price > i.sma50;
  const golden = i.sma20 > i.sma50;
  score += above20 ? 1 : -1;
  score += above50 ? 1 : -1;
  score += golden ? 1 : -1;
  score += i.rsi14 >= 55 ? 1 : i.rsi14 <= 45 ? -1 : 0;
  score += i.changePct > 0 ? 1 : -1;

  points.push(`Harga ${fmt(snap.price)} ${snap.currency} (${pct(i.changePct)} 24j)`);
  points.push(`RSI(14) ${fmt(i.rsi14, 1)} · SMA20 ${fmt(i.sma20)} · SMA50 ${fmt(i.sma50)} · EMA20 ${fmt(i.ema20)}`);
  points.push(`Struktur: ${above20 ? 'di atas' : 'di bawah'} SMA20, ${above50 ? 'di atas' : 'di bawah'} SMA50, ${golden ? 'golden-cross' : 'death-cross'}`);
  points.push(`Support ${fmt(i.support)} · Resistance ${fmt(i.resistance)} · Volatilitas ±${fmt(i.volatilityPct)}%`);
  if (i.rsi14 >= 70) points.push('⚠️ RSI overbought — risiko koreksi, jangan kejar harga.');
  if (i.rsi14 <= 30) points.push('⚠️ RSI oversold — risiko pantulan, tapi tren bisa lanjut turun.');

  const bias: AgentView['bias'] = score >= 3 ? 'bullish' : score <= -3 ? 'bearish' : Math.abs(score) <= 1 ? 'neutral' : 'mixed';
  const confidence = clamp(45 + Math.abs(score) * 6, 35, 82);
  return {
    agent: 'TechnicalAgent',
    role: 'Teknikal (harga, RSI, SMA/EMA, S/R, volatilitas)',
    bias,
    confidence,
    points,
  };
}

function riskAgent(symbol: string, macro: AgentView, tech: AgentView, snap: any, calendar: any): AgentView & {
  decision: 'BUY' | 'SELL' | 'NO-TRADE / WAIT';
  conflicts: string[];
  scenarios: { upside: string; downside: string; invalidation: string };
} {
  const conflicts: string[] = [];
  const isGold = /XAU|GOLD/i.test(symbol);
  const isCrypto = /BTC|ETH/i.test(symbol);

  // konflik arah
  if ((macro.bias === 'bullish' && tech.bias === 'bearish') || (macro.bias === 'bearish' && tech.bias === 'bullish')) {
    conflicts.push(`Konflik arah: Macro ${macro.bias} vs Teknikal ${tech.bias} → tunggu konfirmasi.`);
  }
  // konflik umum: DXY bullish vs buy gold/crypto (diambil dari poin macro)
  const dxyBull = macro.points.some((p) => /dollar kuat/i.test(p));
  const dxyBear = macro.points.some((p) => /dollar lemah/i.test(p));
  if (dxyBull && (isGold || isCrypto) && tech.bias === 'bullish') {
    conflicts.push('DXY menguat menekan emas/crypto, tapi teknikal bullish → risiko fake breakout; butuh konfirmasi.');
  }
  if (dxyBear && (isGold || isCrypto) && tech.bias === 'bearish') {
    conflicts.push('DXY melemah mendukung emas/crypto, tapi teknikal bearish → jangan lawan tren tanpa konfirmasi.');
  }
  // event high-impact dekat
  const events = calendar?.ok ? (calendar.events ?? []) : [];
  const hasHighSoon = events.length > 0;
  if (hasHighSoon) conflicts.push('Ada event high-impact dekat (kalender) → volatilitas/spike; pertimbangkan NO-TRADE menjelang rilis.');

  // keputusan
  let decision: 'BUY' | 'SELL' | 'NO-TRADE / WAIT' = 'NO-TRADE / WAIT';
  const agreeBull = macro.bias === 'bullish' && (tech.bias === 'bullish' || tech.bias === 'mixed');
  const agreeBear = macro.bias === 'bearish' && (tech.bias === 'bearish' || tech.bias === 'mixed');
  const strongConflict = (macro.bias === 'bullish' && tech.bias === 'bearish') || (macro.bias === 'bearish' && tech.bias === 'bullish');

  if (!strongConflict && agreeBull) decision = 'BUY';
  else if (!strongConflict && agreeBear) decision = 'SELL';
  else decision = 'NO-TRADE / WAIT';

  // overbought/oversold guard
  const rsi = snap.indicators?.rsi14 ?? 50;
  if (decision === 'BUY' && rsi >= 70) { decision = 'NO-TRADE / WAIT'; conflicts.push('RSI overbought: hindari BUY mengejar harga.'); }
  if (decision === 'SELL' && rsi <= 30) { decision = 'NO-TRADE / WAIT'; conflicts.push('RSI oversold: hindari SELL mengejar harga.'); }

  const i = snap.indicators;
  const entryRef = fmt(snap.price);
  const up = fmt(i.resistance);
  const down = fmt(i.support);
  const scenarios = {
    upside: `Tembus & bertahan di atas resistance ${up} → skenario lanjut naik (target berikutnya area lanjutan, konfirmasi volume/sesi).`,
    downside: `Pecah & bertahan di bawah support ${down} → skenario lanjut turun (risiko akselerasi).`,
    invalidation: decision === 'BUY'
      ? `Invalidasi BUY jika tutup kembali di bawah support ${down} / di bawah SMA20 ${fmt(i.sma20)}.`
      : decision === 'SELL'
        ? `Invalidasi SELL jika tutup kembali di atas resistance ${up} / di atas SMA20 ${fmt(i.sma20)}.`
        : `Tunggu harga keluar dari range ${down}–${up} dengan konfirmasi; invalidasi = kembali ke dalam range.`,
  };

  const confBase = Math.round((macro.confidence + tech.confidence) / 2);
  const confidence = clamp(confBase - conflicts.length * 8 + (decision === 'NO-TRADE / WAIT' ? -5 : 5), 25, 85);

  const points = [
    `Keputusan: ${decision} (confidence ${confidence}%) — berdasarkan gabungan macro + teknikal.`,
    `Referensi harga sekarang: ${entryRef} ${snap.currency}.`,
    conflicts.length ? `Konflik/risiko terdeteksi: ${conflicts.length}.` : 'Tidak ada konflik mayor; tetap pakai invalidation.',
    'Gunakan kunci posisi (lockTradePlan) hanya jika setuju dengan skenario & invalidasi.',
  ];

  return {
    agent: 'RiskDecisionAgent',
    role: 'Risk & keputusan (menggabungkan output Macro + Technical, cek konflik, skenario)',
    bias: decision === 'BUY' ? 'bullish' : decision === 'SELL' ? 'bearish' : 'neutral',
    confidence,
    points,
    decision,
    conflicts,
    scenarios,
  };
}

export async function runAgentDebate(symbolText: string): Promise<DebateResult> {
  try {
    const symbol = symbolText || 'BTCUSDT';
    const [snap, sent, overview, calendar, dxy] = await Promise.all([
      getMarketSnapshot(symbol),
      getNewsIntelligence('sentiment').catch(() => null),
      getNewsIntelligence('overview').catch(() => null),
      getNewsIntelligence('calendar', { limit: 5, highOnly: true }).catch(() => null),
      getDollarContext().catch(() => null),
    ]);

    const macro = macroAgent(snap.symbol, { sentiment: sent, overview, calendar, dxy });
    const technical = technicalAgent(snap);
    const risk = riskAgent(snap.symbol, macro, technical, snap, calendar);

    const consensus =
      `Macro: ${macro.bias} (${macro.confidence}%) · Teknikal: ${technical.bias} (${technical.confidence}%) ` +
      `→ Risk: ${risk.decision} (${risk.confidence}%). ` +
      (risk.conflicts.length ? `Konflik: ${risk.conflicts[0]}` : 'Tidak ada konflik mayor.');

    return {
      ok: true,
      symbol: snap.symbol,
      name: snap.name,
      generatedAt: new Date().toISOString(),
      dataFreshness: {
        newsintel: ageMin((sent as any)?.generatedAt ?? (overview as any)?.generatedAt),
        price: snap.fetchedAt,
      },
      macro,
      technical,
      risk,
      consensus,
      sources: [
        'NewsIntelegence (qhusipitoyo-debug.github.io/NewsIntelegence) — sentimen/kalender/makro',
        `Harga/indikator: ${snap.source} (${snap.symbol})`,
        'DXY: konteks dolar (ECB/keranjang ICE) bila tersedia',
      ],
    };
  } catch (e: any) {
    return { ok: false, reason: `Gagal menjalankan debat agent: ${e?.message ?? e}` };
  }
}
