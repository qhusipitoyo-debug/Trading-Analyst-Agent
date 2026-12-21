// Posisi "terkunci" (locked trade plan): level entry/TP/SL dihitung sekali dari
// kondisi market lalu DISIMPAN (file) — tidak berubah walau harga bergerak.
// Status (menunggu-entry / aktif / TP1 / TP2 / SL) dievaluasi ulang terhadap
// harga live setiap kali daftar posisi diminta.

import fs from 'node:fs';
import path from 'node:path';
import type { Snapshot } from './market';

export type Direction = 'buy' | 'sell';
export type Mode = 'market' | 'limit';
export type PlanStatus =
  | 'waiting-entry'
  | 'active'
  | 'tp1-hit'
  | 'tp2-hit'
  | 'sl-hit'
  | 'expired';

export type DollarInfo = { sentiment: string; change5dPct: number };

// Masa berlaku default posisi terkunci: 48 jam sejak dibuat.
export const DEFAULT_EXPIRY_HOURS = 48;

export type TradePlan = {
  id: string;
  symbol: string;
  display: string;
  name: string;
  direction: Direction;
  mode: Mode;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  rr1: number;
  rr2: number;
  status: PlanStatus;
  lastPrice: number | null;
  // auto-close: SL atau TP2 menyentuh → posisi ditutup permanen
  closed: boolean;
  closedAt: string | null;
  closedPrice: number | null;
  closedReason: 'sl' | 'tp2' | 'expired' | null;
  // masa berlaku: lewat waktu ini tanpa TP2/SL → posisi expired (ditutup)
  expiresAt: string | null;
  // pengali TP dari korelasi DXY (0.9 = rapat 10%, 1.1 = longgar 10%, null = tanpa adjust)
  tpAdjust: number | null;
  context: {
    rsi14: number;
    sma20: number;
    sma50: number;
    support: number;
    resistance: number;
    volatilityPct: number;
    bias: string;
    dollarSentiment: string | null;
  };
  rationale: string;
  createdAt: string;
  updatedAt: string;
};

// Penyimpanan (permanen-first):
//  1) Upstash/Vercel KV via REST (KV_REST_API_URL + KV_REST_API_TOKEN) — PERSISTEN online
//  2) Fallback file: lokal = .data/plans.json, Vercel = /tmp (ephemeral)
// Seed (data/seed-plans.json) dipakai sebagai data awal bila storage kosong.
const IS_VERCEL = !!process.env.VERCEL;
const DATA_DIR = IS_VERCEL ? path.join('/tmp', 'trading-agent') : path.join(process.cwd(), '.data');
const DATA_FILE = path.join(DATA_DIR, 'plans.json');
const SEED_FILE = path.join(process.cwd(), 'data', 'seed-plans.json');
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const KV_KEY = process.env.PLANS_KV_KEY || 'trading-agent:plans';
const hasKV = !!(KV_URL && KV_TOKEN);

// ---------------------------------------------------------------------------
// Level computation
// ---------------------------------------------------------------------------

function decimals(price: number): number {
  if (price >= 1000) return 2;
  if (price >= 100) return 3;
  if (price >= 10) return 4;
  return 5;
}

function r(price: number, n: number): number {
  const f = Math.pow(10, n);
  return Math.round(price * f) / f;
}

function autoDirection(snap: Snapshot): Direction {
  const i = snap.indicators;
  let score = 0;
  score += snap.price > i.sma20 ? 1 : -1;
  score += i.rsi14 > 55 ? 1 : i.rsi14 < 45 ? -1 : 0;
  score += i.changePct > 0 ? 1 : -1;
  return score >= 0 ? 'buy' : 'sell';
}

function biasLabel(snap: Snapshot): string {
  const i = snap.indicators;
  const up = snap.price > i.sma20 && i.sma20 > i.sma50;
  const down = snap.price < i.sma20 && i.sma20 < i.sma50;
  if (i.rsi14 >= 70) return 'overbought / momentum beli kuat';
  if (i.rsi14 <= 30) return 'oversold / momentum jual kuat';
  if (up) return 'uptrend (bullish)';
  if (down) return 'downtrend (bearish)';
  return 'sideways / mixed';
}

// ---------------------------------------------------------------------------
// Korelasi DXY → pengali TP
// ---------------------------------------------------------------------------
//
// Aset "inverse" (emas, BTC/ETH, EURUSD, GBPUSD): dollar kuat → tekanan harga,
//   jadi DXY bullish menyusutkan TP untuk BUY dan melonggarkan untuk SELL.
// Aset "same" (USDJPY): searah dengan dollar.
// Aset "weak" (indeks US): korelasi lemah → adjust hanya ±5% (bukan ±10%).

function dollarRelation(symbol: string): 'inverse' | 'same' | 'weak' {
  // USD sebagai base → searah dengan dollar
  if (symbol === 'USDJPY' || symbol === 'USDCHF' || symbol === 'USDCAD') return 'same';
  // indeks: korelasi ke dollar lemah (US maupun global)
  if (['SPX', 'DJI', 'NDX', 'N225', 'FTSE', 'DAX', 'HSI'].includes(symbol)) return 'weak';
  return 'inverse';
}

/** Pengali jarak TP: 1 = tanpa adjust, 0.9 = rapat 10%, 1.1 = longgar 10%. */
export function tpFactor(
  snap: Snapshot,
  direction: Direction,
  dollar: DollarInfo | null | undefined,
): number {
  if (!dollar) return 1;
  const sentiment = dollar.sentiment?.toLowerCase();
  if (sentiment !== 'bullish' && sentiment !== 'bearish') return 1;

  const rel = dollarRelation(snap.symbol);
  const k = rel === 'weak' ? 0.05 : 0.1;
  const dollarUp = sentiment === 'bullish';
  // apakah penguatan dollar MENDUKUNG arah posisi ini?
  const supportsDirection =
    rel === 'same' ? dollarUp === (direction === 'buy') : dollarUp === (direction === 'sell');

  return supportsDirection ? 1 + k : 1 - k;
}

/**
 * Hitung level posisi dari kondisi market:
 *   • buffer volatilitas σ = volatilityPct% × harga (jarak wajar pergerakan 24j)
 *   • SL di luar area invalidation (support/resistance) + buffer, dengan jarak minimum 0.8σ
 *   • TP1 = 1.5R (dibatasi agar tidak menembus lawan side tanpa breakout), TP2 = 2.5R
 *   • Mode limit: entry menarik di dekat support (buy) / resistance (sell)
 *   • DXY: jarak TP disesuaikan ±10% (±5% indeks) mengikuti sentimen dollar
 */
export function computeLevels(
  snap: Snapshot,
  directionInput: Direction | 'auto',
  mode: Mode,
  dollar?: DollarInfo | null,
): {
  direction: Direction;
  mode: Mode;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  rr1: number;
  rr2: number;
  sigma: number;
  tpAdjust: number | null;
} {
  const d = decimals(snap.price);
  const direction = directionInput === 'auto' ? autoDirection(snap) : directionInput;
  const price = snap.price;
  const sigma = (price * snap.indicators.volatilityPct) / 100;
  const { support, resistance } = snap.indicators;

  let entry = price;
  if (mode === 'limit') {
    if (direction === 'buy') {
      entry = Math.min(Math.max(support + 0.4 * sigma, price - 1.2 * sigma), price - 0.5 * sigma);
      if (entry >= price) entry = price - 0.5 * sigma;
    } else {
      entry = Math.max(Math.min(resistance - 0.4 * sigma, price + 1.2 * sigma), price + 0.5 * sigma);
      if (entry <= price) entry = price + 0.5 * sigma;
    }
  }
  entry = r(entry, d);

  let sl: number, tp1: number, tp2: number, risk: number;
  if (direction === 'buy') {
    sl = Math.min(support - 0.75 * sigma, entry - 0.8 * sigma);
    risk = entry - sl;
    tp1 = Math.min(entry + 1.5 * risk, resistance - 0.25 * sigma);
    if (tp1 <= entry + 0.3 * sigma) tp1 = entry + 1.0 * risk; // resistance terlalu dekat
    tp2 = entry + 2.5 * risk;
    if (tp2 <= tp1) tp2 = tp1 + risk;
  } else {
    sl = Math.max(resistance + 0.75 * sigma, entry + 0.8 * sigma);
    risk = sl - entry;
    tp1 = Math.max(entry - 1.5 * risk, support + 0.25 * sigma);
    if (tp1 >= entry - 0.3 * sigma) tp1 = entry - 1.0 * risk;
    tp2 = entry - 2.5 * risk;
    if (tp2 >= tp1) tp2 = tp1 - risk;
  }

  // korelasi DXY: rapatkan/longgarkan jarak TP mengikuti sentimen dollar
  const k = tpFactor(snap, direction, dollar);
  tp1 = entry + (tp1 - entry) * k;
  tp2 = entry + (tp2 - entry) * k;
  if (direction === 'buy') {
    if (tp1 <= entry + 0.1 * sigma) tp1 = entry + Math.max(0.5 * risk, 0.4 * sigma);
    if (tp2 <= tp1) tp2 = tp1 + 0.5 * risk;
  } else {
    if (tp1 >= entry - 0.1 * sigma) tp1 = entry - Math.max(0.5 * risk, 0.4 * sigma);
    if (tp2 >= tp1) tp2 = tp1 - 0.5 * risk;
  }

  sl = r(sl, d);
  tp1 = r(tp1, d);
  tp2 = r(tp2, d);

  const rr1 = Math.abs(tp1 - entry) / Math.max(risk, 1e-9);
  const rr2 = Math.abs(tp2 - entry) / Math.max(risk, 1e-9);

  return {
    direction,
    mode,
    entry,
    sl,
    tp1,
    tp2,
    rr1: Number(rr1.toFixed(2)),
    rr2: Number(rr2.toFixed(2)),
    sigma,
    tpAdjust: k !== 1 ? k : null,
  };
}

// ---------------------------------------------------------------------------
// Store (file JSON — selalu konsisten antar route)
// ---------------------------------------------------------------------------

function loadSeed(): TradePlan[] {
  try {
    if (!fs.existsSync(SEED_FILE)) return [];
    const arr = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
    if (!Array.isArray(arr)) return [];
    const now = Date.now();
    return (arr as TradePlan[]).map((p) => {
      if (!p.expiresAt || Date.parse(p.expiresAt) < now) {
        p.expiresAt = new Date(now + DEFAULT_EXPIRY_HOURS * 3600_000).toISOString();
      }
      if (p.closedReason === 'expired') {
        p.closed = false; p.closedAt = null; p.closedPrice = null; p.closedReason = null;
        p.status = p.mode === 'market' ? 'active' : 'waiting-entry';
      }
      return p;
    });
  } catch {
    return [];
  }
}

async function kvGet(): Promise<TradePlan[] | null> {
  if (!hasKV) return null;
  try {
    const r = await fetch(`${KV_URL}/get/${encodeURIComponent(KV_KEY)}`, {
      headers: { Authorization: `Bearer ${KV_TOKEN}` },
      cache: 'no-store',
    });
    if (!r.ok) return null;
    const j: any = await r.json();
    const val = j?.result;
    if (!val) return null;
    const arr = typeof val === 'string' ? JSON.parse(val) : val;
    return Array.isArray(arr) ? (arr as TradePlan[]) : null;
  } catch {
    return null;
  }
}

async function kvSet(plans: TradePlan[]): Promise<boolean> {
  if (!hasKV) return false;
  try {
    const r = await fetch(`${KV_URL}/set/${encodeURIComponent(KV_KEY)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(JSON.stringify(plans)),
    });
    return r.ok;
  } catch {
    return false;
  }
}

function readPlansFile(): TradePlan[] | null {
  try {
    if (!fs.existsSync(DATA_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return Array.isArray(parsed) ? (parsed as TradePlan[]) : null;
  } catch {
    return null;
  }
}

function writePlansFile(plans: TradePlan[]) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(plans, null, 2), 'utf8');
  } catch {
    /* read-only env — abaikan */
  }
}

async function readPlans(): Promise<TradePlan[]> {
  // 1) KV (persisten)
  if (hasKV) {
    const kv = await kvGet();
    if (kv && kv.length > 0) return migratePlans(kv);
  }
  // 2) file lokal/tmp
  let arr = readPlansFile();
  // 3) seed
  if (!arr || arr.length === 0) {
    const seed = loadSeed();
    if (seed.length > 0) {
      arr = seed;
      await writePlans(arr); // persist ke KV atau file
    } else {
      return [];
    }
  } else {
    arr = migratePlans(arr);
  }
  // kalau KV aktif tapi kosong, seed/file migrasi ke KV
  if (hasKV) await kvSet(arr);
  return arr;
}

function migratePlans(arr: TradePlan[]): TradePlan[] {
  let migrated = false;
  for (const p of arr) {
    if (p && (p as any).expiresAt === undefined) {
      const base = Date.parse(p.createdAt ?? '') || Date.now();
      (p as any).expiresAt = new Date(base + DEFAULT_EXPIRY_HOURS * 3600_000).toISOString();
      migrated = true;
    }
  }
  if (migrated) { void writePlans(arr); }
  return arr;
}

async function writePlans(plans: TradePlan[]) {
  if (hasKV) await kvSet(plans);
  writePlansFile(plans); // cache lokal/tmp juga (best-effort)
}

export function evaluateStatus(plan: TradePlan, price: number): PlanStatus {
  if (plan.closed) return plan.status; // sudah ditutup → status dibekukan
  const hit = plan.direction === 'buy';
  // prioritas: SL dulu (paling konservatif), lalu TP2, TP1
  if (hit ? price <= plan.sl : price >= plan.sl) return 'sl-hit';
  if (hit ? price >= plan.tp2 : price <= plan.tp2) return 'tp2-hit';
  if (hit ? price >= plan.tp1 : price <= plan.tp1) return 'tp1-hit';
  // masa berlaku habis → expired (dicek setelah level harga, sebelum status aktif)
  if (plan.expiresAt && Date.now() > Date.parse(plan.expiresAt)) return 'expired';
  if (plan.mode === 'market') return 'active';
  if (hit ? price <= plan.entry : price >= plan.entry) return 'active';
  return 'waiting-entry';
}

export type CreatePlanResult =
  | { ok: true; plan: TradePlan }
  | { ok: false; reason: string };

/** Buat posisi terkunci baru dari snapshot market. */
export async function createPlan(
  snap: Snapshot,
  directionInput: Direction | 'auto',
  mode: Mode,
  dollar: DollarInfo | null,
  expiryHours: number = DEFAULT_EXPIRY_HOURS,
): Promise<CreatePlanResult> {
  try {
    const lv = computeLevels(snap, directionInput, mode, dollar);
    const i = snap.indicators;
    const now = new Date().toISOString();
    const hours = Math.min(Math.max(Number(expiryHours) || DEFAULT_EXPIRY_HOURS, 1), 168);
    const expiresAt = new Date(Date.now() + hours * 3600_000).toISOString();
    const expiresWIB = new Date(expiresAt).toLocaleString('id-ID', {
      timeZone: 'Asia/Makassar',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const dxyLine = lv.tpAdjust
      ? ` TP disesuaikan ${lv.tpAdjust > 1 ? '+' : ''}${Math.round(
          (lv.tpAdjust - 1) * 100,
        )}% karena sentimen dolar ${dollar?.sentiment} terhadap ${
          dollarRelation(snap.symbol) === 'inverse'
            ? 'aset ini (korelasi negatif)'
            : dollarRelation(snap.symbol) === 'same'
              ? 'pasangan ini (korelasi searah)'
              : 'indeks ini (korelasi lemah)'
        }.`
      : '';

    const rationale = [
      `Entry ${lv.mode === 'market' ? 'market (harga kini)' : 'limit (menarik di area kunci)'} di ${lv.entry} ${snap.currency}.`,
      `SL ${lv.sl} ditempatkan di luar area invalidation (support ${i.support.toFixed(
        decimals(snap.price),
      )} / resistance ${i.resistance.toFixed(decimals(snap.price))}) dengan buffer volatilitas ±${i.volatilityPct.toFixed(2)}% (σ≈${lv.sigma.toFixed(
        decimals(snap.price),
      )}) — invalidasi setup jika tersentuh.`,
      `TP1 ${lv.tp1} (R:R ${lv.rr1}), TP2 ${lv.tp2} (R:R ${lv.rr2}) — target1.5R/2.5R yang dibatasi level lawan.${dxyLine}`,
      `Kondisi market: ${biasLabel(snap)}, RSI(14) ${i.rsi14.toFixed(1)}, harga ${
        snap.price > i.sma20 ? 'di atas' : 'di bawah'
      } SMA20.`,
      dollar
        ? `Sentimen dolar (${dollar.sentiment}) ikut dipertimbangkan — DXY 5 hari ${
            dollar.change5dPct >= 0 ? '+' : ''
          }${dollar.change5dPct.toFixed(2)}%.`
        : `Sentimen dolar tidak tersedia saat kunci.`,
      `Auto-close: posisi ditutup otomatis jika SL atau TP2 tersentuh (TP1 hanya penanda parsial). Masa berlaku ${hours} jam — kedaluwarsa ${expiresWIB} WIB bila belum kena SL/TP2.`,
    ].join(' ');

    const plan: TradePlan = {
      id: `P${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`,
      symbol: snap.symbol,
      display: snap.display,
      name: snap.name,
      direction: lv.direction,
      mode: lv.mode,
      entry: lv.entry,
      sl: lv.sl,
      tp1: lv.tp1,
      tp2: lv.tp2,
      rr1: lv.rr1,
      rr2: lv.rr2,
      status: lv.mode === 'market' ? 'active' : 'waiting-entry',
      lastPrice: snap.price,
      closed: false,
      closedAt: null,
      closedPrice: null,
      closedReason: null,
      expiresAt,
      tpAdjust: lv.tpAdjust,
      context: {
        rsi14: Number(i.rsi14.toFixed(1)),
        sma20: Number(i.sma20.toFixed(decimals(snap.price))),
        sma50: Number(i.sma50.toFixed(decimals(snap.price))),
        support: Number(i.support.toFixed(decimals(snap.price))),
        resistance: Number(i.resistance.toFixed(decimals(snap.price))),
        volatilityPct: Number(i.volatilityPct.toFixed(2)),
        bias: biasLabel(snap),
        dollarSentiment: dollar?.sentiment ?? null,
      },
      rationale,
      createdAt: now,
      updatedAt: now,
    };

    const plans = await readPlans();
    plans.push(plan);
    // simpan maksimal 20 posisi terbaru
    await writePlans(plans.slice(-20));
    return { ok: true, plan };
  } catch (e: any) {
    return { ok: false, reason: `Gagal membuat posisi: ${e?.message ?? e}` };
  }
}

/** Daftar posisi + status terbaru terhadap harga live (harga di-cache 30 detik). */
export async function listPlansWithStatus(): Promise<TradePlan[]> {
  const plans = await readPlans();
  if (plans.length === 0) return [];

  // harga per simbol (cache agar hemat request)
  const prices = new Map<string, number>();
  const { getMarketSnapshotCached } = await import('./market');
  for (const p of plans) {
    if (prices.has(p.symbol)) continue;
    try {
      const snap = await getMarketSnapshotCached(p.symbol);
      prices.set(p.symbol, snap.price);
    } catch {
      /* simbol gagal → pakai lastPrice lama */
    }
  }

  const now = new Date().toISOString();
  let changed = false;
  for (const p of plans) {
    if (p.closed) continue; // posisi sudah ditutup → beku
    const price = prices.get(p.symbol) ?? p.lastPrice;

    // AUTO-EXPIRE: masa berlaku habis → tutup permanen (tanpa perlu harga live)
    if (p.expiresAt && Date.now() > Date.parse(p.expiresAt)) {
      p.status = 'expired';
      p.closed = true;
      p.closedAt = now;
      p.closedPrice = price;
      p.closedReason = 'expired';
      p.updatedAt = now;
      changed = true;
      continue;
    }

    if (price == null) continue;
    const status = evaluateStatus(p, price);

    // AUTO-CLOSE: SL atau TP2 tersentuh → tutup permanen
    if (status === 'sl-hit' || status === 'tp2-hit') {
      p.status = status;
      p.closed = true;
      p.closedAt = now;
      p.closedPrice = price;
      p.closedReason = status === 'sl-hit' ? 'sl' : 'tp2';
      p.lastPrice = price;
      p.updatedAt = now;
      changed = true;
      continue;
    }

    if (status !== p.status || price !== p.lastPrice) {
      p.status = status;
      p.lastPrice = price;
      p.updatedAt = now;
      changed = true;
    }
  }
  if (changed) await writePlans(plans);
  return plans;
}
