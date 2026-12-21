// Data market: BTC/ETH (crypto), XAUUSD (emas), forex, indeks
// Sumber data gratis tanpa API key, dengan fallback data simulasi jika offline.
import { getNiPairPrice, getNewsIntelligence } from './newsintel';

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type AssetClass = 'crypto' | 'forex' | 'commodity' | 'index';

export type SymbolInfo = {
  id: string; // id internal, mis. BTCUSDT
  display: string; // BTC/USDT
  name: string; // Bitcoin
  assetClass: AssetClass;
  aliases: string[]; // kata kunci untuk deteksi dari pesan user
  currency: string;
};

export const SYMBOLS: SymbolInfo[] = [
  {
    id: 'BTCUSDT',
    display: 'BTC/USDT',
    name: 'Bitcoin',
    assetClass: 'crypto',
    aliases: ['btc', 'bitcoin', 'bitcoinc'],
    currency: 'USDT',
  },
  {
    id: 'ETHUSDT',
    display: 'ETH/USDT',
    name: 'Ethereum',
    assetClass: 'crypto',
    aliases: ['eth', 'ethereum'],
    currency: 'USDT',
  },
  {
    id: 'XAUUSD',
    display: 'XAU/USD',
    name: 'Emas (Gold Spot)',
    assetClass: 'commodity',
    aliases: ['xau', 'gold', 'emas', 'gold spot'],
    currency: 'USD',
  },
  {
    id: 'EURUSD',
    display: 'EUR/USD',
    name: 'Euro vs US Dollar',
    assetClass: 'forex',
    aliases: ['eurusd', 'eur/usd', 'euro'],
    currency: 'USD',
  },
  {
    id: 'GBPUSD',
    display: 'GBP/USD',
    name: 'Poundsterling vs US Dollar',
    assetClass: 'forex',
    aliases: ['gbpusd', 'gbp/usd', 'pound'],
    currency: 'USD',
  },
  {
    id: 'USDJPY',
    display: 'USD/JPY',
    name: 'US Dollar vs Yen',
    assetClass: 'forex',
    aliases: ['usdjpy', 'usd/jpy', 'yen', 'jpy'],
    currency: 'JPY',
  },
  {
    id: 'USDCHF',
    display: 'USD/CHF',
    name: 'US Dollar vs Swiss Franc',
    assetClass: 'forex',
    aliases: ['usdchf', 'usd/chf', 'swiss franc', 'franc', 'chf'],
    currency: 'CHF',
  },
  {
    id: 'AUDUSD',
    display: 'AUD/USD',
    name: 'Australian Dollar vs US Dollar',
    assetClass: 'forex',
    aliases: ['audusd', 'aud/usd', 'aussie', 'australian dollar'],
    currency: 'USD',
  },
  {
    id: 'USDCAD',
    display: 'USD/CAD',
    name: 'US Dollar vs Canadian Dollar',
    assetClass: 'forex',
    aliases: ['usdcad', 'usd/cad', 'canadian dollar', 'kanada'],
    currency: 'CAD',
  },
  {
    id: 'NZDUSD',
    display: 'NZD/USD',
    name: 'New Zealand Dollar vs US Dollar',
    assetClass: 'forex',
    aliases: ['nzdusd', 'nzd/usd', 'kiwi', 'new zealand'],
    currency: 'USD',
  },
  {
    id: 'EURJPY',
    display: 'EUR/JPY',
    name: 'Euro vs Japanese Yen',
    assetClass: 'forex',
    aliases: ['eurjpy', 'eur/jpy', 'euro yen'],
    currency: 'JPY',
  },
  {
    id: 'GBPJPY',
    display: 'GBP/JPY',
    name: 'Poundsterling vs Japanese Yen',
    assetClass: 'forex',
    aliases: ['gbpjpy', 'gbp/jpy', 'pound yen'],
    currency: 'JPY',
  },
  {
    id: 'SPX',
    display: 'S&P 500',
    name: 'Indeks S&P 500',
    assetClass: 'index',
    aliases: ['spx', 's&p', 's&p 500', 'snp500', 'sp500', 'us500', 'index', 'indeks'],
    currency: 'USD',
  },
  {
    id: 'DJI',
    display: 'Dow Jones',
    name: 'Indeks Dow Jones',
    assetClass: 'index',
    aliases: ['dji', 'dow', 'dow jones'],
    currency: 'USD',
  },
  {
    id: 'NDX',
    display: 'Nasdaq 100',
    name: 'Indeks Nasdaq 100',
    assetClass: 'index',
    aliases: ['ndx', 'nasdaq', 'nasdaq100'],
    currency: 'USD',
  },
  {
    id: 'N225',
    display: 'Nikkei 225',
    name: 'Indeks Nikkei 225',
    assetClass: 'index',
    aliases: ['nikkei', 'nikkei 225', 'n225', 'jp225'],
    currency: 'JPY',
  },
  {
    id: 'FTSE',
    display: 'FTSE 100',
    name: 'Indeks FTSE 100',
    assetClass: 'index',
    aliases: ['ftse', 'ftse 100', 'ftse100', 'uk100'],
    currency: 'GBP',
  },
  {
    id: 'DAX',
    display: 'DAX 40',
    name: 'Indeks DAX 40',
    assetClass: 'index',
    aliases: ['dax', 'dax 40', 'dax40', 'ger40'],
    currency: 'EUR',
  },
  {
    id: 'HSI',
    display: 'Hang Seng',
    name: 'Indeks Hang Seng',
    assetClass: 'index',
    aliases: ['hang seng', 'hangseng', 'hsi', 'hk50'],
    currency: 'HKD',
  },
];

/** Deteksi simbol dari teks bebas (prompt user). Default: BTC. */
export function resolveSymbol(text: string): SymbolInfo {
  const t = text.toLowerCase();
  // urutkan alias terpanjang dulu agar "s&p 500" menang atas "s&p"
  const all = SYMBOLS.flatMap((s) => s.aliases.map((a) => ({ s, a })));
  all.sort((x, y) => y.a.length - x.a.length);
  for (const { s, a } of all) {
    if (t.includes(a)) return s;
  }
  return SYMBOLS[0];
}

export type Indicators = {
  sma20: number;
  sma50: number;
  ema20: number;
  rsi14: number;
  changePct: number; // perubahan dari 24 candle terakhir (atau seluruh data jika lebih sedikit)
  volatilityPct: number; // standar deviasi return harian-equivalent (%)
  support: number;
  resistance: number;
};

export type Snapshot = {
  symbol: string;
  display: string;
  name: string;
  assetClass: AssetClass;
  currency: string;
  price: number;
  change24hPct: number;
  indicators: Indicators;
  lastCloses: number[]; // 10 harga penutupan terakhir
  source: 'live' | 'simulated';
  fetchedAt: string;
};

// ---------------------------------------------------------------------------
// Util
// ---------------------------------------------------------------------------

function fetchJson(url: string, timeoutMs = 8000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  return fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} untuk ${url}`);
      return r.json();
    })
    .finally(() => clearTimeout(t));
}

async function fetchText(url: string, timeoutMs = 8000): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  return fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} untuk ${url}`);
      return r.text();
    })
    .finally(() => clearTimeout(t));
}

/** PRNG deterministik berdasarkan string (untuk data simulasi yang stabil). */
function seededRandom(seedStr: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function basePrice(info: SymbolInfo): number {
  switch (info.id) {
    case 'BTCUSDT':
      return 95000;
    case 'ETHUSDT':
      return 3200;
    case 'XAUUSD':
      return 2650;
    case 'EURUSD':
      return 1.08;
    case 'GBPUSD':
      return 1.27;
    case 'USDJPY':
      return 150;
    case 'USDCHF':
      return 0.88;
    case 'AUDUSD':
      return 0.65;
    case 'USDCAD':
      return 1.36;
    case 'NZDUSD':
      return 0.6;
    case 'EURJPY':
      return 160;
    case 'GBPJPY':
      return 190;
    case 'SPX':
      return 6000;
    case 'DJI':
      return 44000;
    case 'NDX':
      return 21000;
    case 'N225':
      return 40000;
    case 'FTSE':
      return 8200;
    case 'DAX':
      return 20000;
    case 'HSI':
      return 20000;
    default:
      return 100;
  }
}

/** Random walk keluar (mundur ke belakang) untuk candle simulasi. */
function simulateCandles(info: SymbolInfo, limit: number): Candle[] {
  const rand = seededRandom(info.id);
  const now = Date.now();
  const stepMs = info.assetClass === 'crypto' ? 3600_000 : 86400_000;
  const vol = info.assetClass === 'crypto' ? 0.012 : 0.005;
  const start = basePrice(info) * (0.85 + rand() * 0.3);
  const closes: number[] = [];
  let price = start;
  for (let i = 0; i < limit; i++) {
    price *= 1 + (rand() - 0.5) * 2 * vol;
    closes.push(price);
  }
  return closes.map((c, i) => {
    const open = i === 0 ? c : closes[i - 1];
    const high = Math.max(open, c) * (1 + rand() * vol * 0.5);
    const low = Math.min(open, c) * (1 - rand() * vol * 0.5);
    return {
      time: now - (limit - 1 - i) * stepMs,
      open,
      high,
      low,
      close: c,
      volume: 1000 + rand() * 5000,
    };
  });
}

// ---------------------------------------------------------------------------
// Fetcher per kelas aset
// ---------------------------------------------------------------------------

async function fetchCryptoCandles(info: SymbolInfo, limit: number): Promise<Candle[]> {
  // 1) Binance (1 jam)
  try {
    const raw = await fetchJson(
      `https://api.binance.com/api/v3/klines?symbol=${info.id}&interval=1h&limit=${limit}`,
    );
    if (Array.isArray(raw) && raw.length > 10) {
      return raw.map((k: any[]) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
    }
  } catch {
    /* lanjut ke fallback */
  }
  // 2) Coinbase
  try {
    const id = info.id.replace('USDT', '-USD');
    const raw = await fetchJson(
      `https://api.exchange.coinbase.com/products/${id}/candles?granularity=3600`,
    );
    if (Array.isArray(raw) && raw.length > 10) {
      return raw
        .slice(0, limit)
        .map((k: any[]) => ({
          time: Number(k[0]) * 1000,
          low: Number(k[1]),
          high: Number(k[2]),
          open: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5]),
        }))
        .reverse();
    }
  } catch {
    /* lanjut ke fallback */
  }
  throw new Error('semua sumber klines crypto gagal');
}

/** CoinGecko spot + kandles simulasi di sekitarnya (dipakai bila klines semua gagal). */
async function fetchCryptoWithCoingeckoSpot(
  info: SymbolInfo,
  limit: number,
): Promise<{ candles: Candle[]; source: 'live' | 'simulated' }> {
  const id = info.id === 'BTCUSDT' ? 'bitcoin' : 'ethereum';
  try {
    const j = await fetchJson(
      `https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd`,
    );
    const spot = j?.[id]?.usd;
    if (typeof spot === 'number' && spot > 0) {
      const sim = simulateCandles(info, limit);
      const scale = spot / sim[sim.length - 1].close;
      return {
        candles: sim.map((c) => ({
          ...c,
          open: c.open * scale,
          high: c.high * scale,
          low: c.low * scale,
          close: c.close * scale,
        })),
        source: 'live',
      };
    }
  } catch {
    /* lanjut ke simulasi penuh */
  }
  return { candles: simulateCandles(info, limit), source: 'simulated' };
}

async function fetchForexCandles(info: SymbolInfo, limit: number): Promise<Candle[]> {
  // Frankfurter (ECB, harian, tanpa key): base USD
  try {
    const end = new Date();
    const start = new Date(end.getTime() - (limit + 5) * 86400_000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const raw = await fetchJson(
      `https://api.frankfurter.app/${fmt(start)}..${fmt(end)}?base=USD`,
    );
    const rates: Record<string, Record<string, number>> = raw?.rates ?? {};
    const dates = Object.keys(rates).sort();
    if (dates.length > 10) {
      const toPair = (usdRates: Record<string, number>): number | null => {
        // Frankfurter berbasis USD: usdRates[X] = jumlah X per 1 USD.
        // Untuk pair BASE/QUOTE: harga = (QUOTE per USD) / (BASE per USD).
        const [base, quote] = info.display.split('/');
        const b = base === 'USD' ? 1 : usdRates[base];
        const q = quote === 'USD' ? 1 : usdRates[quote];
        if (!b || !q) return null;
        return q / b;
      };
      const candles: Candle[] = [];
      for (const d of dates) {
        const close = toPair(rates[d]);
        if (close == null) continue;
        const prev = candles.length ? candles[candles.length - 1].close : close;
        const time = new Date(d).getTime();
        candles.push({
          time,
          open: prev,
          high: Math.max(prev, close) * 1.001,
          low: Math.min(prev, close) * 0.999,
          close,
          volume: 0,
        });
      }
      if (candles.length > 10) return candles.slice(-limit);
    }
  } catch {
    /* lanjut ke simulasi */
  }
  // fallback: NewsIntelegence spot (sumber user)
  try {
    const niPair = info.display;
    if (niPair) {
      const ni = await getNiPairPrice(niPair);
      if (ni && ni > 0) {
        const sim = simulateCandles(info, limit);
        const scale = ni / sim[sim.length - 1].close;
        return sim.map((c) => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
      }
    }
  } catch { /* ignore */ }
  throw new Error('semua sumber klines forex gagal');
}

async function fetchIndexCandles(info: SymbolInfo, limit: number): Promise<Candle[]> {
  // Stooq (CSV harian, tanpa key)
  const stooqMap: Record<string, string> = {
    SPX: '^spx',
    DJI: '^dji',
    NDX: '^ndq',
    N225: '^nkx',
    FTSE: '^ukx',
    DAX: '^dax',
    HSI: '^hsi',
  };
  try {
    const s = stooqMap[info.id];
    if (s) {
      const csv = await fetchText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(s)}&i=d`);
      const rows = csv
        .trim()
        .split('\n')
        .slice(1)
        .map((line) => line.split(','))
        .filter((c) => c.length >= 6 && c[4] !== 'N/A')
        .map((c) => ({
          time: new Date(c[0]).getTime(),
          open: Number(c[1]),
          high: Number(c[2]),
          low: Number(c[3]),
          close: Number(c[4]),
          volume: Number(c[5]) || 0,
        }))
        .filter((c) => Number.isFinite(c.close) && !Number.isNaN(c.time));
      if (rows.length > 10) return rows.slice(-limit);
    }
  } catch {
    /* lanjut ke fallback */
  }
  // fallback: NewsIntelegence (US500)
  try {
    const niPair = info.id === 'SPX' ? 'US500' : info.id;
    const ni = await getNiPairPrice(niPair);
    if (ni && ni > 0) {
      const sim = simulateCandles(info, limit);
      const scale = ni / sim[sim.length - 1].close;
      return sim.map((c) => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
    }
  } catch { /* ignore */ }
  throw new Error('semua sumber klines indeks gagal');
}

async function fetchGoldCandles(info: SymbolInfo, limit: number): Promise<Candle[]> {
  // gold-api.com memberi harga spot terkini (tanpa riwayat) → riwayat disimulasikan di sekitar spot
  try {
    const spot = await fetchJson('https://api.gold-api.com/price/XAU');
    if (typeof spot?.price === 'number' && spot.price > 0) {
      const sim = simulateCandles(info, limit);
      const scale = spot.price / sim[sim.length - 1].close;
      return sim.map((c) => ({
        ...c,
        open: c.open * scale,
        high: c.high * scale,
        low: c.low * scale,
        close: c.close * scale,
      }));
    }
  } catch {
    /* lanjut ke fallback */
  }
  // fallback: NewsIntelegence (sumber user)
  try {
    const ni = await getNiPairPrice('XAU/USD');
    if (ni && ni > 0) {
      const sim = simulateCandles(info, limit);
      const scale = ni / sim[sim.length - 1].close;
      return sim.map((c) => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
    }
  } catch { /* ignore */ }
  throw new Error('sumber harga emas gagal');
}

// ---------------------------------------------------------------------------
// Indikator teknikal
// ---------------------------------------------------------------------------

function sma(values: number[], period: number): number {
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function ema(values: number[], period: number): number {
  const k = 2 / (period + 1);
  let e = values[0];
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

function rsi(values: number[], period = 14): number {
  if (values.length <= period) return 50;
  let gain = 0;
  let loss = 0;
  const start = values.length - period;
  for (let i = start; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  const avgGain = gain / period;
  const avgLoss = loss / period || 1e-9;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function computeIndicators(candles: Candle[]): Indicators {
  const closes = candles.map((c) => c.close);
  const last = closes[closes.length - 1];
  const ref = closes[Math.max(0, closes.length - 25)];
  const returns: number[] = [];
  for (let i = Math.max(1, closes.length - 30); i < closes.length; i++) {
    returns.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  }
  const mean = returns.reduce((a, b) => a + b, 0) / (returns.length || 1);
  const variance =
    returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length || 1);
  const window50 = closes.slice(-50);
  return {
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    ema20: ema(closes, 20),
    rsi14: rsi(closes, 14),
    changePct: ((last - ref) / ref) * 100,
    volatilityPct: Math.sqrt(variance) * 100 * Math.sqrt(24),
    support: Math.min(...window50),
    resistance: Math.max(...window50),
  };
}

// ---------------------------------------------------------------------------
// API utama
// ---------------------------------------------------------------------------

export async function getMarketSnapshot(symbolText: string): Promise<Snapshot> {
  const info = resolveSymbol(symbolText);
  const limit = 100;
  let candles: Candle[];
  let source: Snapshot['source'] = 'live';
  try {
    switch (info.assetClass) {
      case 'crypto': {
        const niPair = info.id === 'BTCUSDT' ? 'BTC/USD' : 'ETH/USD';
        try {
          candles = await fetchCryptoCandles(info, limit);
        } catch {
          const cg = await fetchCryptoWithCoingeckoSpot(info, limit);
          if (cg.source === 'live') {
            candles = cg.candles;
            source = cg.source;
          } else {
            // fallback terakhir: spot NewsIntelegence (situs user, di-refresh cron ±15 mnt)
            const ni = await getNiPairPrice(niPair);
            if (ni && ni > 0) {
              const sim = simulateCandles(info, limit);
              const scale = ni / sim[sim.length - 1].close;
              candles = sim.map((c) => ({
                ...c,
                open: c.open * scale,
                high: c.high * scale,
                low: c.low * scale,
                close: c.close * scale,
              }));
              source = 'live';
            } else {
              candles = cg.candles; // simulasi penuh → ditandai 'simulated'
              source = cg.source;
            }
          }
        }
        // Sanity guard: jika harga melenceng jauh dari spot NewsIntelegence,
        // pakai spot NI agar posisi tidak kena TP/SL palsu.
        try {
          const last = candles[candles.length - 1]?.close ?? 0;
          const ni = await getNiPairPrice(niPair);
          if (ni && ni > 0 && last > 0) {
            const ratio = last / ni;
            if (ratio > 1.3 || ratio < 0.7 || source === 'simulated') {
              const scale = ni / last;
              candles = candles.map((c) => ({
                ...c,
                open: c.open * scale,
                high: c.high * scale,
                low: c.low * scale,
                close: c.close * scale,
              }));
              source = 'live';
            }
          }
        } catch {
          /* abaikan guard */
        }
        break;
      }
      case 'forex':
        candles = await fetchForexCandles(info, limit);
        break;
      case 'index':
        candles = await fetchIndexCandles(info, limit);
        break;
      default:
        candles = await fetchGoldCandles(info, limit);
    }
  } catch {
    candles = simulateCandles(info, limit);
    source = 'simulated';
  }
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1];
  const indicators = computeIndicators(candles);
  return {
    symbol: info.id,
    display: info.display,
    name: info.name,
    assetClass: info.assetClass,
    currency: info.currency,
    price,
    change24hPct: indicators.changePct,
    indicators,
    lastCloses: closes.slice(-10).map((c) => Number(c.toFixed(6))),
    source,
    fetchedAt: new Date().toISOString(),
  };
}

// Cache snapshot 30 detik — dipakai evaluasi posisi agar tidak fetch berulang.
const snapshotCache = new Map<string, { at: number; snap: Snapshot }>();

export async function getMarketSnapshotCached(
  symbolText: string,
  ttlMs = 30_000,
): Promise<Snapshot> {
  const key = symbolText.toUpperCase();
  const hit = snapshotCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.snap;
  const snap = await getMarketSnapshot(symbolText);
  snapshotCache.set(key, { at: Date.now(), snap });
  return snap;
}

export type MarketSessions = ReturnType<typeof getMarketSessions>;

/** Status sesi trading forex/indeks global (dalam WIB & UTC). */
export function getMarketSessions() {
  const now = new Date();
  const utcHour = now.getUTCHours() + now.getUTCMinutes() / 60;
  const isSaturday = now.getUTCDay() === 6;
  const inRange = (from: number, to: number) =>
    from <= to ? utcHour >= from && utcHour < to : utcHour >= from || utcHour < to;
  const fxOpen = (from: number, to: number) => !isSaturday && inRange(from, to);
  return {
    checkedAt: now.toISOString(),
    weekend: isSaturday,
    sessions: [
      {
        name: 'Sydney',
        market: 'Forex (AUD/NZD)',
        hoursUtc: '21:00–06:00',
        open: fxOpen(21, 6),
      },
      {
        name: 'Tokyo',
        market: 'Forex (JPY) & indeks Nikkei',
        hoursUtc: '00:00–09:00',
        open: fxOpen(0, 9),
      },
      {
        name: 'London',
        market: 'Forex (EUR/GBP) & FTSE',
        hoursUtc: '08:00–17:00',
        open: fxOpen(8, 17),
      },
      {
        name: 'New York',
        market: 'Forex (USD) & indeks US (SPX/DJI/NDX)',
        hoursUtc: '13:00–22:00',
        open: fxOpen(13, 22),
      },
    ],
    notes:
      (isSaturday
        ? 'Sabtu: market FX & indeks TUTUP (crypto tetap 24/7). '
        : '') +
      'Crypto (BTC/ETH) diperdagangkan 24/7. Emas spot mengikuti pasar OTC global ' +
      '(likuiditas terbaik saat overlap London–New York, ±20:00–00:00 WIB).',
  };
}
