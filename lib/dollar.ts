// DXY (US Dollar Index) + sentimen dollar.
//
// Stooq/endpoint DXY live diblokir → hitung DXY sintetis dari kurs ECB
// (Frankfurter, gratis tanpa key) memakai formula keranjang resmi ICE:
//
//   DXY = 50.14348112 × (EURUSD)^-0.576 × (USDJPY)^0.136 × (GBPUSD)^-0.119
//              × (USDCAD)^0.091 × (USDSEK)^0.042 × (USDCHF)^0.036
//
// Frankfurter memberi kurs dengan base USD (USD→X), sehingga:
//   EURUSD = 1/rate.EUR , GBPUSD = 1/rate.GBP , sisanya langsung.

export type DollarSentiment = 'bullish' | 'bearish' | 'neutral';

export type DxySnapshot = {
  value: number;
  change5dPct: number;
  change20dPct: number;
  sentiment: DollarSentiment;
  implication: string;
  seriesLast10: number[];
  source: 'ecb-basket';
  asOf: string;
  note: string;
};

function dxyFromRates(r: Record<string, number>): number | null {
  const { EUR, JPY, GBP, CAD, SEK, CHF } = r;
  if (!EUR || !JPY || !GBP || !CAD || !SEK || !CHF) return null;
  return (
    50.14348112 *
    Math.pow(EUR, 0.576) * // (1/EURUSD)^0.576... lihat catatan di atas
    Math.pow(JPY, 0.136) *
    Math.pow(GBP, 0.119) *
    Math.pow(CAD, 0.091) *
    Math.pow(SEK, 0.042) *
    Math.pow(CHF, 0.036)
  );
}

function fmt(n: number, d = 2) {
  return n.toFixed(d);
}

function describe(sentiment: DollarSentiment): string {
  switch (sentiment) {
    case 'bullish':
      return (
        'Dollar menguat (DXY bullish) → umumnya MENEKAN emas (XAU/USD) dan crypto (BTC/ETH, ' +
        'korelasi negatif), serta melemahkan EUR/USD & GBP/USD. Pertimbangkan bias sell pada ' +
        'komoditas/crypto atau waspada short pada pair USD-majemuk.'
      );
    case 'bearish':
      return (
        'Dollar melemah (DXY bearish) → umumnya MENDUKUNG emas & crypto, dan menguatkan ' +
        'EUR/USD, GBP/USD. Waspada news makro AS yang bisa membalik arah.'
      );
    default:
      return (
        'DXY tidak membentuk tren jelas → dollar netral; faktor lain (yield, risk sentiment, ' +
        'kalender makro) lebih dominan menggerakkan market.'
      );
  }
}

async function getJson(url: string, timeoutMs = 8000): Promise<any> {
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

/** Ambil konteks DXY + sentimen dollar (riwayat ±40 hari dari ECB). */
export async function getDollarContext(): Promise<DxySnapshot> {
  const end = new Date();
  const start = new Date(end.getTime() - 45 * 86400_000);
  const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
  const to = 'EUR,JPY,GBP,CAD,SEK,CHF';

  let ratesByDate: Record<string, Record<string, number>> = {};
  try {
    const j = await getJson(
      `https://api.frankfurter.app/${fmtDate(start)}..${fmtDate(end)}?base=USD&to=${to}`,
    );
    ratesByDate = j?.rates ?? {};
  } catch {
    // fallback: nilai terkini saja
    const j = await getJson(`https://api.frankfurter.app/latest?base=USD&to=${to}`);
    if (j?.rates) ratesByDate = { [j.date]: j.rates };
  }

  const dates = Object.keys(ratesByDate).sort();
  const series: { date: string; value: number }[] = [];
  for (const d of dates) {
    const v = dxyFromRates(ratesByDate[d]);
    if (v != null && Number.isFinite(v)) series.push({ date: d, value: v });
  }
  if (series.length === 0) {
    throw new Error('Gagal menghitung DXY dari kurs ECB');
  }

  const value = series[series.length - 1].value;
  const pick = (back: number) => series[Math.max(0, series.length - 1 - back)].value;
  const pct = (a: number, b: number) => ((a - b) / b) * 100;

  const change5dPct = series.length >= 6 ? pct(value, pick(5)) : 0;
  const change20dPct = series.length >= 21 ? pct(value, pick(20)) : 0;

  let sentiment: DollarSentiment = 'neutral';
  if (change5dPct > 0.2 && change20dPct >= 0) sentiment = 'bullish';
  else if (change5dPct < -0.2 && change20dPct <= 0) sentiment = 'bearish';

  return {
    value,
    change5dPct,
    change20dPct,
    sentiment,
    implication: describe(sentiment),
    seriesLast10: series.slice(-10).map((s) => Number(s.value.toFixed(3))),
    source: 'ecb-basket',
    asOf: series[series.length - 1].date,
    note:
      `DXY sintetis dihitung dari kurs ECB (keranjang ICE) — bukan tick live. ` +
      `Perubahan 5 hari: ${change5dPct >= 0 ? '+' : ''}${fmt(change5dPct)}%, ` +
      `20 hari: ${change20dPct >= 0 ? '+' : ''}${fmt(change20dPct)}%.`,
  };
}
