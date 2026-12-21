'use client';

// Ticker harga live:
//   • BTC/ETH  : WebSocket Binance (miniTicker) → fallback REST Binance → fallback Coinbase
//   • Emas     : gold-api.com (polling 30 detik)
//   • Forex    : Frankfurter/ECB (polling 60 detik, data harian)
//   • Indeks   : Stooq (polling 60 detik, data harian)

import { useEffect, useState } from 'react';

type Quality = 'live' | 'poll' | 'daily' | 'offline';

type Quote = {
  label: string;
  price: number | null;
  changePct: number | null;
  quality: Quality;
  digits: number;
};

const QUALITY_LABEL: Record<Quality, string> = {
  live: 'Real-time via WebSocket (Binance)',
  poll: 'Polling berkala (bukan tick-by-tick)',
  daily: 'Data harian (bukan intraday)',
  offline: 'Sumber data gagal diakses',
};

const INITIAL: Record<string, Quote> = {
  BTCUSDT: { label: 'BTC/USDT', price: null, changePct: null, quality: 'live', digits: 0 },
  ETHUSDT: { label: 'ETH/USDT', price: null, changePct: null, quality: 'live', digits: 2 },
  XAUUSD: { label: 'XAU/USD', price: null, changePct: null, quality: 'poll', digits: 2 },
  EURUSD: { label: 'EUR/USD', price: null, changePct: null, quality: 'daily', digits: 4 },
  USDJPY: { label: 'USD/JPY', price: null, changePct: null, quality: 'daily', digits: 2 },
  USDCHF: { label: 'USD/CHF', price: null, changePct: null, quality: 'daily', digits: 4 },
  AUDUSD: { label: 'AUD/USD', price: null, changePct: null, quality: 'daily', digits: 4 },
  USDCAD: { label: 'USD/CAD', price: null, changePct: null, quality: 'daily', digits: 4 },
  NZDUSD: { label: 'NZD/USD', price: null, changePct: null, quality: 'daily', digits: 4 },
  EURJPY: { label: 'EUR/JPY', price: null, changePct: null, quality: 'daily', digits: 2 },
  GBPJPY: { label: 'GBP/JPY', price: null, changePct: null, quality: 'daily', digits: 2 },
  SPX: { label: 'S&P 500', price: null, changePct: null, quality: 'daily', digits: 1 },
  N225: { label: 'Nikkei 225', price: null, changePct: null, quality: 'daily', digits: 1 },
  FTSE: { label: 'FTSE 100', price: null, changePct: null, quality: 'daily', digits: 1 },
  DAX: { label: 'DAX 40', price: null, changePct: null, quality: 'daily', digits: 1 },
  HSI: { label: 'Hang Seng', price: null, changePct: null, quality: 'daily', digits: 1 },
};

const ORDER = Object.keys(INITIAL);

function fmt(n: number | null, digits: number): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

async function getJson(url: string, timeoutMs = 7000): Promise<any> {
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

async function getText(url: string, timeoutMs = 7000): Promise<string> {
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

export default function LiveTicker() {
  const [quotes, setQuotes] = useState<Record<string, Quote>>(INITIAL);

  const patch = (symbol: string, p: Partial<Quote>) =>
    setQuotes((q) => (q[symbol] ? { ...q, [symbol]: { ...q[symbol], ...p } } : q));

  // ---- BTC/ETH: WebSocket live (3 endpoint, bergantian) → fallback REST ----
  useEffect(() => {
    const WS_ENDPOINTS = [
      'wss://stream.binance.com:9443/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker',
      'wss://stream.binance.com:443/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker',
      // mirror resmi market-data Binance (sering tidak kena geo-block)
      'wss://data-stream.binance.vision/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker',
    ];

    let ws: WebSocket | null = null;
    let idx = 0;
    let gotData = false;
    let fallbackStarted = false;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;

    const markOffline = () => {
      patch('BTCUSDT', { quality: 'offline' });
      patch('ETHUSDT', { quality: 'offline' });
    };

    const startRestFallback = () => {
      if (fallbackStarted) return;
      fallbackStarted = true;

      const viaBinance = async () => {
        const url =
          'https://api.binance.com/api/v3/ticker/24hr?symbols=' +
          encodeURIComponent('["BTCUSDT","ETHUSDT"]');
        const rows = await getJson(url);
        if (!Array.isArray(rows)) throw new Error('bad shape');
        for (const r of rows) {
          patch(r.symbol, {
            price: Number(r.lastPrice),
            changePct: Number(r.priceChangePercent),
            quality: 'poll',
          });
        }
      };

      const viaCoinGecko = async () => {
        const j = await getJson(
          'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum' +
            '&vs_currencies=usd&include_24hr_change=true',
        );
        const map: Record<string, string> = { bitcoin: 'BTCUSDT', ethereum: 'ETHUSDT' };
        for (const [id, sym] of Object.entries(map)) {
          const row = j?.[id];
          if (typeof row?.usd !== 'number') throw new Error('no data');
          patch(sym, {
            price: row.usd,
            changePct: typeof row.usd_24h_change === 'number' ? row.usd_24h_change : null,
            quality: 'poll',
          });
        }
      };

      const viaCoinbase = async () => {
        const map: Record<string, string> = { BTCUSDT: 'BTC-USD', ETHUSDT: 'ETH-USD' };
        for (const [sym, id] of Object.entries(map)) {
          const s = await getJson(`https://api.exchange.coinbase.com/products/${id}/stats`);
          const last = Number(s.last);
          const open = Number(s.open);
          if (!Number.isFinite(last)) throw new Error('no data');
          patch(sym, {
            price: last,
            changePct: open ? ((last - open) / open) * 100 : null,
            quality: 'poll',
          });
        }
      };

      const tick = async () => {
        for (const src of [viaBinance, viaCoinGecko, viaCoinbase]) {
          try {
            await src();
            return;
          } catch {
            /* coba sumber berikutnya */
          }
        }
        markOffline();
      };
      tick();
      fallbackTimer = setInterval(tick, 5000);
    };

    const tryNextEndpoint = () => {
      if (gotData || fallbackStarted) return;
      if (idx >= WS_ENDPOINTS.length) {
        startRestFallback();
        return;
      }
      const url = WS_ENDPOINTS[idx++];
      try {
        ws = new WebSocket(url);
      } catch {
        tryNextEndpoint();
        return;
      }
      const current = ws;
      const timer = setTimeout(() => {
        if (gotData) return;
        current.onclose = null; // cegah dobel lanjut
        try {
          current.close();
        } catch {
          /* ignore */
        }
        tryNextEndpoint();
      }, 3500);

      current.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string);
          const d = msg?.data;
          if (!d?.s || !d?.c) return;
          gotData = true;
          clearTimeout(timer);
          const price = Number(d.c);
          const open = Number(d.o);
          patch(d.s, {
            price,
            changePct: open ? ((price - open) / open) * 100 : null,
            quality: 'live',
          });
        } catch {
          /* abaikan pesan rusak */
        }
      };
      current.onerror = () => {
        /* tunggu onclose / timer */
      };
      current.onclose = () => {
        clearTimeout(timer);
        if (!gotData) tryNextEndpoint();
      };
    };

    tryNextEndpoint();

    return () => {
      if (fallbackTimer) clearInterval(fallbackTimer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Emas: polling 30 detik ----
  useEffect(() => {
    const tick = async () => {
      try {
        const j = await getJson('https://api.gold-api.com/price/XAU');
        if (typeof j?.price === 'number') {
          patch('XAUUSD', { price: j.price, quality: 'poll' });
        }
      } catch {
        /* biarkan nilai terakhir */
      }
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Forex (ECB) + indeks (Stooq): data harian ----
  useEffect(() => {
    const tick = async () => {
      // Forex: Frankfurter berbasis USD → harga pair BASE/QUOTE = QUOTE / BASE
      try {
        const j = await getJson('https://api.frankfurter.app/latest?base=USD');
        const r = j?.rates ?? {};
        const PAIRS: Record<string, [string, string]> = {
          EURUSD: ['EUR', 'USD'],
          USDJPY: ['USD', 'JPY'],
          USDCHF: ['USD', 'CHF'],
          AUDUSD: ['AUD', 'USD'],
          USDCAD: ['USD', 'CAD'],
          NZDUSD: ['NZD', 'USD'],
          EURJPY: ['EUR', 'JPY'],
          GBPJPY: ['GBP', 'JPY'],
        };
        for (const [sym, [base, quote]] of Object.entries(PAIRS)) {
          const b = base === 'USD' ? 1 : r[base];
          const q = quote === 'USD' ? 1 : r[quote];
          if (b && q) patch(sym, { price: q / b, quality: 'daily' });
        }
      } catch {
        /* ignore */
      }
      // Indeks: CSV harian Stooq (paralel, tiap simbol punya fallback sendiri)
      const INDEX_STOOQ: Record<string, string> = {
        SPX: '^spx',
        N225: '^nkx',
        FTSE: '^ukx',
        DAX: '^dax',
        HSI: '^hsi',
      };
      await Promise.all(
        Object.entries(INDEX_STOOQ).map(async ([sym, code]) => {
          try {
            const csv = await getText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(code)}&i=d`);
            const rows = csv
              .trim()
              .split('\n')
              .slice(1)
              .map((l) => l.split(','))
              .filter((c) => c.length >= 5 && Number.isFinite(Number(c[4])))
              .map((c) => Number(c[4]));
            if (rows.length >= 2) {
              const last = rows[rows.length - 1];
              const prev = rows[rows.length - 2];
              patch(sym, {
                price: last,
                changePct: prev ? ((last - prev) / prev) * 100 : null,
                quality: 'daily',
              });
            }
          } catch {
            /* biarkan nilai terakhir */
          }
        }),
      );
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="ticker">
      {ORDER.map((key) => {
        const q = quotes[key];
        const chg = q.changePct;
        return (
          <div className="ticker-item" key={key} title={QUALITY_LABEL[q.quality]}>
            <span className={`tdot ${q.quality}`} />
            <span className="t-label">{q.label}</span>
            <span className="t-price">{fmt(q.price, q.digits)}</span>
            <span className={`t-chg ${chg == null ? '' : chg >= 0 ? 'up' : 'down'}`}>
              {chg == null ? '' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`}
            </span>
          </div>
        );
      })}
    </div>
  );
}
