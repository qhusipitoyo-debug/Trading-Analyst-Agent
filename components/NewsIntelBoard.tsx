'use client';

// 🧠 Card "NewsIntelegence Market Board" — semua market dari
// https://qhusipitoyo-debug.github.io/NewsIntelegence
// Polling /api/newsintel tiap 60 detik (data situs di-refresh cron ±15 menit).

import { useEffect, useState } from 'react';

type Pair = {
  symbol: string;
  price: number;
  changePct: number | null;
  previousClose: number | null;
  source: string | null;
};

type Sentiment = {
  generatedAt: string | null;
  freshnessMenit: number | null;
  cryptoFearGreed: { score: number; rating: string } | null;
  goldDrivers: { score: number; label: string } | null;
  drivers: {
    dxy: { price: number; change5d: number } | null;
    yield: { tenYr: number; realTenYr: number } | null;
    fed: { impliedRate: number } | null;
    flows: { etfChange1d: number | null } | null;
  } | null;
};

type CalEvent = {
  dateWIB: string;
  country: string;
  event: string;
  forecast: string;
  previous: string;
  released: boolean;
  actual: string | null;
};

type Board = {
  ok: boolean;
  source: string;
  fetchedAt: string;
  markets:
    | { ok: true; pairs: Pair[]; generatedAt: string | null; freshnessMenit: number | null; source: string }
    | { ok: false; reason: string };
  sentiment: { ok: true } & Sentiment | { ok: false; reason: string };
  calendar: { ok: true; events: CalEvent[]; note?: string } | { ok: false; reason: string };
};

const GROUPS: { title: string; emoji: string; match: (s: string) => boolean }[] = [
  { title: 'Emas', emoji: '🥇', match: (s) => s.startsWith('XAU') },
  { title: 'Crypto', emoji: '🪙', match: (s) => s === 'BTC/USD' || s === 'ETH/USD' },
  {
    title: 'Forex',
    emoji: '💱',
    match: (s) =>
      ['EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'AUD/USD', 'USD/CAD', 'NZD/USD', 'GBP/JPY', 'EUR/JPY'].includes(s),
  },
  { title: 'Indeks', emoji: '📊', match: (s) => s === 'US500' },
];

const DIGITS: Record<string, number> = {
  'BTC/USD': 0,
  'ETH/USD': 2,
  'XAU/USD': 2,
  US500: 1,
};

function digits(sym: string, price: number): number {
  if (DIGITS[sym] != null) return DIGITS[sym];
  if (price < 10) return 5;
  if (price < 1000) return 3;
  return 2;
}

function fmt(n: number | null | undefined, d = 2): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
}

function ageText(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(m)) return '—';
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} menit lalu`;
  return `${Math.floor(m / 60)} jam lalu`;
}

const FGI = (score: number): { cls: string; label: string } => {
  if (score <= 25) return { cls: 'fear', label: 'Extreme Fear' };
  if (score <= 45) return { cls: 'fear', label: 'Fear' };
  if (score < 55) return { cls: 'neutral', label: 'Neutral' };
  if (score < 75) return { cls: 'greed', label: 'Greed' };
  return { cls: 'greed', label: 'Extreme Greed' };
};

export default function NewsIntelBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/newsintel', { cache: 'no-store' });
        const j = (await r.json()) as Board;
        if (alive) {
          setBoard(j);
          setError(j.ok ? null : 'Data NewsIntelegence gagal diambil');
        }
      } catch (e: any) {
        if (alive) setError(`Gagal memuat: ${e?.message ?? e}`);
      }
    };
    load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  if (error && !board) {
    return (
      <div className="ni-board ni-error">
        🧠 <b>NewsIntelegence</b> — {error}. Coba lagi nanti.{' '}
        <a href="https://qhusipitoyo-debug.github.io/NewsIntelegence" target="_blank" rel="noreferrer">
          Buka situs ↗
        </a>
      </div>
    );
  }

  if (!board) {
    return <div className="ni-board ni-loading">🧠 Memuat data NewsIntelegence…</div>;
  }

  const mkt = board.markets;
  const sen = board.sentiment;
  const cal = board.calendar;
  const pairs = mkt.ok ? mkt.pairs : [];
  const fresh = sen.ok ? sen.freshnessMenit : mkt.ok ? mkt.freshnessMenit : null;

  return (
    <div className="ni-board">
      {/* ---- Header ---- */}
      <div className="ni-head">
        <span className="ni-title">
          🧠 <b>NewsIntelegence</b> Market Board
        </span>
        <span className={`ni-fresh ${fresh != null && fresh > 20 ? 'stale' : ''}`}>
          {sen.ok && sen.generatedAt
            ? `data ${ageText(sen.generatedAt)}`
            : mkt.ok
              ? `data ${ageText(mkt.generatedAt)}`
              : '—'}
        </span>
        <a
          className="ni-link"
          href={board.source}
          target="_blank"
          rel="noreferrer"
          title="Sumber data: qhusipitoyo-debug.github.io/NewsIntelegence"
        >
          qhusipitoyo-debug.github.io/NewsIntelegence ↗
        </a>
      </div>

      {/* ---- Strip sentimen ---- */}
      {sen.ok && (
        <div className="ni-senti">
          {sen.cryptoFearGreed && (
            <div className={`ni-chip ${FGI(sen.cryptoFearGreed.score).cls}`}>
              <span className="ni-chip-k">Crypto F&amp;G</span>
              <span className="ni-chip-v">
                {sen.cryptoFearGreed.score} · {FGI(sen.cryptoFearGreed.score).label}
              </span>
            </div>
          )}
          {sen.goldDrivers && (
            <div
              className={`ni-chip ${
                sen.goldDrivers.score > 10 ? 'greed' : sen.goldDrivers.score < -10 ? 'fear' : 'neutral'
              }`}
            >
              <span className="ni-chip-k">Gold Drivers (XAU)</span>
              <span className="ni-chip-v">
                {sen.goldDrivers.score} · {sen.goldDrivers.label}
              </span>
            </div>
          )}
          {sen.drivers?.dxy && (
            <div className="ni-chip">
              <span className="ni-chip-k">DXY</span>
              <span className="ni-chip-v">
                {fmt(sen.drivers.dxy.price)}{' '}
                <i className={sen.drivers.dxy.change5d >= 0 ? 'up' : 'down'}>
                  ({sen.drivers.dxy.change5d >= 0 ? '+' : ''}
                  {fmt(sen.drivers.dxy.change5d)}% 5h)
                </i>
              </span>
            </div>
          )}
          {sen.drivers?.yield && (
            <div className="ni-chip">
              <span className="ni-chip-k">US 10Y</span>
              <span className="ni-chip-v">
                {fmt(sen.drivers.yield.tenYr, 3)}% <i>· riil {fmt(sen.drivers.yield.realTenYr, 2)}%</i>
              </span>
            </div>
          )}
          {sen.drivers?.fed && (
            <div className="ni-chip">
              <span className="ni-chip-k">Fed implied</span>
              <span className="ni-chip-v">{fmt(sen.drivers.fed.impliedRate, 2)}%</span>
            </div>
          )}
          {sen.drivers?.flows?.etfChange1d != null && (
            <div className="ni-chip">
              <span className="ni-chip-k">ETF flows 1h</span>
              <span className="ni-chip-v">
                <i className={sen.drivers.flows.etfChange1d >= 0 ? 'up' : 'down'}>
                  {sen.drivers.flows.etfChange1d >= 0 ? '+' : ''}
                  {fmt(sen.drivers.flows.etfChange1d)}%
                </i>
              </span>
            </div>
          )}
        </div>
      )}
      {sen.ok && <div className="ni-senti-time">Risk Composite per {ageText(sen.generatedAt)}</div>}

      {/* ---- Grid market per kelas aset ---- */}
      {!mkt.ok && <div className="ni-warn">⚠️ Harga pasar tidak tersedia: {mkt.reason}</div>}
      {mkt.ok && (
        <div className="ni-groups">
          {GROUPS.map((g) => {
            const list = pairs.filter((p) => g.match(p.symbol));
            if (list.length === 0) return null;
            return (
              <div className="ni-group" key={g.title}>
                <div className="ni-group-title">
                  {g.emoji} {g.title}
                </div>
                <div className="ni-cards">
                  {list.map((p) => {
                    const d = digits(p.symbol, p.price);
                    const chg = p.changePct;
                    return (
                      <div className="ni-card" key={p.symbol} title={`Sumber: ${p.source ?? '-'}`}>
                        <div className="ni-card-sym">{p.symbol}</div>
                        <div className="ni-card-price">{fmt(p.price, d)}</div>
                        <div className={`ni-card-chg ${chg == null ? '' : chg >= 0 ? 'up' : 'down'}`}>
                          {chg == null ? '—' : `${chg >= 0 ? '+' : ''}${fmt(chg)}%`}
                        </div>
                        <div className="ni-card-src">{p.source ?? 'NewsIntelegence'}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ---- Event high-impact berikutnya ---- */}
      {cal.ok && cal.events.length > 0 && (
        <div className="ni-events">
          <span className="ni-events-k">⏳ Event high-impact berikutnya (WITA):</span>
          {cal.events.map((e, i) => (
            <span className="ni-event" key={i}>
              <b>{e.dateWIB}</b> · {e.country} — {e.event}{' '}
              <i>
                (F: {e.forecast} | P: {e.previous}
                {e.released && e.actual ? ` | A: ${e.actual}` : ''})
              </i>
            </span>
          ))}
        </div>
      )}

      <div className="ni-foot">
        Sumber: NewsIntelegence (GitHub Pages, refresh ±15 menit) · auto-refresh tiap 60 detik ·
        {error ? ` ⚠️ ${error}` : ' ✓ tersinkron'}
      </div>
    </div>
  );
}
