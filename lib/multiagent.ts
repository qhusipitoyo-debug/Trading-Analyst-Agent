// Multi-agent swarm (terinspirasi pola moon-dev-ai-agents: agent terpisah per peran,
// saling berinteraksi). Bedanya: data kita pakai sumber riil NewsIntelegence + harga live.
//
// Alur (agent-to-agent handoff / bull-vs-bear debate):
//   1) MacroCalendarAgent    → makro (DXY/yield/Fed) + kalender event high-impact
//   2) SentimentFlowAgent    → sentimen & flow (Crypto F&G, goldDrivers, ETF flows)
//   3) TechnicalAgent        → harga + indikator (RSI/SMA/EMA/SR/volatilitas)
//   4) RiskDecisionAgent     → terima output 1-3, jalankan debat Bull vs Bear,
//                             cek konflik, keluarkan keputusan + skenario + invalidasi
//
// Semua angka berasal dari tool/data live. Tidak ada angka karangan.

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

export type DebateRound = { bull: string[]; bear: string[]; verdict: string };

export type DebateResult = {
  ok: true;
  symbol: string;
  name: string;
  generatedAt: string;
  dataFreshness: { newsintel: string | null; price: string };
  dataQuality: {
    priceSource: 'live' | 'simulated';
    priceFetchedAt: string;
    newsIntelAge: string | null;
    limitations: string[];
  };
  macro: AgentView; // (kompat) = macro+kalender
  sentiment: AgentView; // flow/sentimen
  technical: AgentView;
  risk: AgentView & {
    decision: 'BUY' | 'SELL' | 'NO-TRADE / WAIT';
    conflicts: string[];
    scenarios: { upside: string; downside: string; invalidation: string };
  };
  debate: DebateRound;
  consensus: string;
  sources: string[];
} | { ok: false; reason: string };

function clamp(n: number, a: number, b: number) { return Math.max(a, Math.min(b, n)); }
function fmt(n: number, d = 2): string {
  if (!Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Math.abs(n) < 2) return n.toFixed(4);
  return n.toFixed(d);
}
function pct(n: number): string { return `${n >= 0 ? '+' : ''}${fmt(n)}%`; }
function ageMin(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(m)) return null;
  return m < 60 ? `${m} menit lalu` : `${Math.floor(m / 60)}j ${m % 60}m lalu`;
}

type Ctx = { sentiment: any; calendar: any; dxy: any };

// 1) Macro + Calendar agent (ala moon-dev risk/funding context, tapi pakai NewsIntelegence)
function macroCalendarAgent(symbol: string, c: Ctx): AgentView {
  const points: string[] = [];
  let score = 0;
  const isGold = /XAU|GOLD/i.test(symbol);
  const isCrypto = /BTC|ETH/i.test(symbol);
  const drv = c.sentiment?.ok ? c.sentiment.drivers : null;
  const dxy = drv?.dxy ?? (c.dxy?.value ? { price: c.dxy.value, change5d: c.dxy.change5dPct } : null);

  if (dxy) {
    const up = (dxy.change5d ?? 0) > 0.2;
    const down = (dxy.change5d ?? 0) < -0.2;
    points.push(`DXY ${fmt(dxy.price)} (${pct(dxy.change5d ?? 0)} 5h) → ${up ? 'dollar kuat (tekanan risk/emas)' : down ? 'dollar lemah (dukung risk/emas)' : 'dollar netral'}`);
    if (isGold || isCrypto || /EURUSD|GBPUSD/i.test(symbol)) score += up ? -2 : down ? 2 : 0;
    else if (/USDJPY/i.test(symbol)) score += up ? 2 : down ? -2 : 0;
    else score += up ? -1 : down ? 1 : 0;
  } else points.push('DXY tidak tersedia.');

  if (drv?.yield) {
    const y = drv.yield;
    points.push(`US 10Y ${fmt(y.tenYr, 3)}% (riil ${fmt(y.realTenYr, 2)}%, Δ1h ${y.change1d ?? '-'})`);
    if (isGold) score += (y.change1d ?? 0) > 0.05 ? -1 : (y.change1d ?? 0) < -0.05 ? 1 : 0;
  }
  if (drv?.fed) {
    const f = drv.fed;
    points.push(`Fed implied ${fmt(f.impliedRate, 2)}%${f.latestCpi ? ` · CPI terakhir ${f.latestCpi.actual} (F ${f.latestCpi.forecast}, surprise ${f.latestCpi.surprise ?? 0})` : ''}`);
  }

  const events = c.calendar?.ok ? (c.calendar.events ?? []) : [];
  const soon = events.slice(0, 3);
  if (soon.length > 0) {
    points.push(`Event high-impact terdekat (WITA): ${soon.map((e: any) => `${e.country} ${e.event} (${e.dateWIB})`).join(' | ')}`);
    points.push('Menjelang rilis high-impact: spread/volatilitas bisa melebar → risiko spike.');
  } else {
    points.push('Tidak ada event high-impact terdekat terdeteksi (risiko event rendah).');
  }

  const bias: AgentView['bias'] = score >= 2 ? 'bullish' : score <= -2 ? 'bearish' : score === 0 ? 'neutral' : 'mixed';
  return { agent: 'MacroCalendarAgent', role: 'Makro & kalender (DXY, yield, Fed, event high-impact) — konteks NewsIntelegence', bias, confidence: clamp(45 + Math.abs(score) * 8, 35, 80), points };
}

// 2) Sentiment & Flow agent (ala moon-dev sentiment/whale/funding, dipetakan ke data NewsIntelegence)
function sentimentFlowAgent(symbol: string, c: Ctx): AgentView {
  const points: string[] = [];
  let score = 0;
  const isGold = /XAU|GOLD/i.test(symbol);
  const isCrypto = /BTC|ETH/i.test(symbol);
  const s = c.sentiment?.ok ? c.sentiment : null;
  const gd = s?.goldDrivers;
  const fg = s?.cryptoFearGreed;
  const flows = s?.drivers?.flows;

  if (isGold && gd) {
    points.push(`Gold Drivers: score ${gd.score} → ${gd.label} (yield ${gd.parts?.yield ?? 0}, DXY ${gd.parts?.dxy ?? 0}, fed ${gd.parts?.fed ?? 0}, flows ${gd.parts?.flows ?? 0})`);
    score += gd.score > 15 ? 2 : gd.score < -15 ? -2 : gd.score > 5 ? 1 : gd.score < -5 ? -1 : 0;
  } else if (gd) {
    points.push(`Gold Drivers (konteks risk): ${gd.score} → ${gd.label}`);
  }

  if (fg) {
    points.push(`Crypto Fear & Greed: ${fg.score} → ${fg.rating}`);
    if (isCrypto) {
      // fear ekstrem = sentimen lemah tapi potensi contrarian; kita tandai netral-negatif
      score += fg.score <= 20 ? -1 : fg.score >= 65 ? 1 : 0;
      if (fg.score <= 20) points.push('Sentimen sangat takut: tekanan jual bisa berlanjut, tapi rawan short-squeeze bila ada katalis.');
    }
  }

  if (flows) {
    points.push(`ETF flows: 1h ${pct(flows.etfChange1d ?? 0)} · 5h ${pct(flows.etfChange5d ?? 0)} · volume ratio ${flows.volumeRatio ?? '-'}`);
    if (isGold) score += (flows.etfChange5d ?? 0) > 0.5 ? 1 : (flows.etfChange5d ?? 0) < -0.5 ? -1 : 0;
  }

  if (points.length === 0) points.push('Data sentimen/flow tidak tersedia.');

  const bias: AgentView['bias'] = score >= 2 ? 'bullish' : score <= -2 ? 'bearish' : score === 0 ? 'neutral' : 'mixed';
  return { agent: 'SentimentFlowAgent', role: 'Sentimen & flow (Fear&Greed, goldDrivers, ETF flows) — ala sentiment/funding agent', bias, confidence: clamp(40 + Math.abs(score) * 10, 30, 78), points };
}

// 3) Technical agent (ala moon-dev chart/strategy agent, berbasis indikator riil)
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
  if (i.rsi14 <= 30) points.push('⚠️ RSI oversold — rawan pantulan, tapi tren bisa lanjut.');

  const bias: AgentView['bias'] = score >= 3 ? 'bullish' : score <= -3 ? 'bearish' : Math.abs(score) <= 1 ? 'neutral' : 'mixed';
  return { agent: 'TechnicalAgent', role: 'Teknikal/chart (harga, RSI, SMA/EMA, S/R, volatilitas)', bias, confidence: clamp(45 + Math.abs(score) * 6, 35, 82), points };
}

// 4) Risk/Decision agent — bull vs bear debate lalu keputusan (ala moon-dev risk+trading agent)
function riskDecisionAgent(symbol: string, macro: AgentView, sent: AgentView, tech: AgentView, snap: any, calendar: any): AgentView & {
  decision: 'BUY' | 'SELL' | 'NO-TRADE / WAIT';
  conflicts: string[];
  scenarios: { upside: string; downside: string; invalidation: string };
  debate: DebateRound;
} {
  const conflicts: string[] = [];
  const isGold = /XAU|GOLD/i.test(symbol);
  const isCrypto = /BTC|ETH/i.test(symbol);
  const bull: string[] = [];
  const bear: string[] = [];

  const pushSide = (v: AgentView) => {
    const line = `${v.agent}: ${v.bias} (${v.confidence}%)`;
    if (v.bias === 'bullish') bull.push(line);
    else if (v.bias === 'bearish') bear.push(line);
  };
  [macro, sent, tech].forEach(pushSide);

  // konflik antar-agent
  const biases = [macro.bias, sent.bias, tech.bias];
  const hasBull = biases.includes('bullish');
  const hasBear = biases.includes('bearish');
  if (hasBull && hasBear) conflicts.push(`Agen tidak sepakat: bull=[${bull.join(', ') || '-'}] vs bear=[${bear.join(', ') || '-'}].`);

  const dxyBull = macro.points.some((p) => /dollar kuat/i.test(p));
  const dxyBear = macro.points.some((p) => /dollar lemah/i.test(p));
  if (dxyBull && (isGold || isCrypto) && tech.bias === 'bullish') conflicts.push('DXY kuat menekan emas/crypto tapi teknikal bullish → rawan fake breakout.');
  if (dxyBear && (isGold || isCrypto) && tech.bias === 'bearish') conflicts.push('DXY lemah dukung emas/crypto tapi teknikal bearish → jangan lawan tren tanpa konfirmasi.');

  const events = calendar?.ok ? (calendar.events ?? []) : [];
  if (events.length > 0) conflicts.push('Event high-impact dekat → risiko spike/slippage; pertimbangkan tunggu rilis.');

  // skor keputusan
  const score = (v: AgentView) => (v.bias === 'bullish' ? 1 : v.bias === 'bearish' ? -1 : 0) * (v.confidence / 100);
  const net = score(macro) + score(sent) + score(tech);
  let decision: 'BUY' | 'SELL' | 'NO-TRADE / WAIT' = net > 0.35 ? 'BUY' : net < -0.35 ? 'SELL' : 'NO-TRADE / WAIT';
  const strongConflict = hasBull && hasBear && Math.abs(net) < 0.45;
  if (strongConflict) decision = 'NO-TRADE / WAIT';

  const rsi = snap.indicators?.rsi14 ?? 50;
  if (decision === 'BUY' && rsi >= 70) { decision = 'NO-TRADE / WAIT'; conflicts.push('RSI overbought: hindari BUY mengejar harga.'); }
  if (decision === 'SELL' && rsi <= 30) { decision = 'NO-TRADE / WAIT'; conflicts.push('RSI oversold: hindari SELL mengejar harga.'); }

  const i = snap.indicators;
  const up = fmt(i.resistance);
  const down = fmt(i.support);
  const scenarios = {
    upside: `Tembus & bertahan di atas resistance ${up} → skenario lanjut naik (konfirmasi volume/sesi).`,
    downside: `Pecah & bertahan di bawah support ${down} → skenario lanjut turun (risiko akselerasi).`,
    invalidation: decision === 'BUY'
      ? `Invalidasi BUY jika tutup kembali di bawah support ${down} / SMA20 ${fmt(i.sma20)}.`
      : decision === 'SELL'
        ? `Invalidasi SELL jika tutup kembali di atas resistance ${up} / SMA20 ${fmt(i.sma20)}.`
        : `Tunggu break range ${down}–${up} dengan konfirmasi; invalidasi = kembali ke dalam range.`,
  };

  const confBase = Math.round((macro.confidence + sent.confidence + tech.confidence) / 3);
  const confidence = clamp(confBase - conflicts.length * 7 + (decision === 'NO-TRADE / WAIT' ? -5 : 5), 25, 85);
  const verdict = decision === 'NO-TRADE / WAIT'
    ? 'Tidak ada keunggulan jelas / ada konflik → tunggu konfirmasi.'
    : `Mayoritas condong ${decision} (net ${net.toFixed(2)}), tetap patuhi invalidasi.`;

  return {
    agent: 'RiskDecisionAgent',
    role: 'Risk & keputusan (debat Bull vs Bear dari 3 agent, lalu keputusan + invalidasi) — ala moon-dev risk agent',
    bias: decision === 'BUY' ? 'bullish' : decision === 'SELL' ? 'bearish' : 'neutral',
    confidence,
    points: [
      `Keputusan: ${decision} (confidence ${confidence}%) — gabungan Macro + Sentiment/Flow + Teknikal.`,
      `Harga sekarang: ${fmt(snap.price)} ${snap.currency}.`,
      conflicts.length ? `Konflik/risiko: ${conflicts.length} terdeteksi.` : 'Tidak ada konflik mayor; tetap pakai invalidation.',
      'Kunci posisi (lockTradePlan) hanya jika skenario & invalidasi cocok dengan rencana Anda.',
    ],
    decision,
    conflicts,
    scenarios,
    debate: { bull, bear, verdict },
  };
}

export async function runAgentDebate(symbolText: string): Promise<DebateResult> {
  try {
    const symbol = symbolText || 'BTCUSDT';
    const [snap, sentimentData, calendar, dxy] = await Promise.all([
      getMarketSnapshot(symbol),
      getNewsIntelligence('sentiment').catch(() => null),
      getNewsIntelligence('calendar', { limit: 5, highOnly: true }).catch(() => null),
      getDollarContext().catch(() => null),
    ]);

    const ctx: Ctx = { sentiment: sentimentData, calendar, dxy };
    const macro = macroCalendarAgent(snap.symbol, ctx);
    const sentiment = sentimentFlowAgent(snap.symbol, ctx);
    const technical = technicalAgent(snap);
    const risk = riskDecisionAgent(snap.symbol, macro, sentiment, technical, snap, calendar);

    // Keterbatasan data → bagian validitas analisis (jujur, bukan klaim pasti)
    const limitations: string[] = [];
    if (snap.source === 'simulated') {
      limitations.push('Harga/indikator SIMULASI karena sumber live gagal — kesimpulan teknikal kurang valid.');
    } else {
      limitations.push('Harga dari API publik gratis (bisa delay, bukan data berlisensi).');
    }
    if (snap.assetClass === 'forex' || snap.assetClass === 'index') {
      limitations.push('Forex/indeks memakai data HARIAN (bukan intraday) — kurang cocok untuk scalping.');
    }
    if (snap.assetClass === 'index' && snap.symbol !== 'SPX') {
      limitations.push('NewsIntelegence hanya menyediakan index US500; konteks index ini terbatas.');
    }
    if (!(sentimentData as any)?.ok) {
      limitations.push('Sentimen NewsIntelegence tidak tersedia saat analisa.');
    }
    if (calendar?.ok && Array.isArray((calendar as any).events) && (calendar as any).events.length > 0) {
      limitations.push('Ada event high-impact terdekat — volatilitas bisa membatalkan skenario.');
    }

    const consensus =
      `Macro: ${macro.bias} (${macro.confidence}%) · Sentimen/Flow: ${sentiment.bias} (${sentiment.confidence}%) · ` +
      `Teknikal: ${technical.bias} (${technical.confidence}%) → Risk: ${risk.decision} (${risk.confidence}%). ` +
      (risk.conflicts.length ? `Konflik: ${risk.conflicts[0]}` : 'Tidak ada konflik mayor.');

    return {
      ok: true,
      symbol: snap.symbol,
      name: snap.name,
      generatedAt: new Date().toISOString(),
      dataFreshness: { newsintel: ageMin((sentimentData as any)?.generatedAt), price: snap.fetchedAt },
      dataQuality: {
        priceSource: snap.source,
        priceFetchedAt: snap.fetchedAt,
        newsIntelAge: ageMin((sentimentData as any)?.generatedAt),
        limitations,
      },
      macro,
      sentiment,
      technical,
      risk,
      debate: risk.debate,
      consensus,
      sources: [
        'NewsIntelegence (qhusipitoyo-debug.github.io/NewsIntelegence) — sentimen/goldDrivers/flow/kalender (riil)',
        `Harga/indikator: ${snap.source} (${snap.symbol})`,
        'DXY: konteks dolar (ECB/keranjang ICE) bila tersedia',
        'Pola swarm terinspirasi: moon-dev-ai-agents (risk/sentiment/chart agents, dipetakan ke data riil).',
      ],
    };
  } catch (e: any) {
    return { ok: false, reason: `Gagal menjalankan debat agent: ${e?.message ?? e}` };
  }
}
