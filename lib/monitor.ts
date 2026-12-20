// Cron monitor 24/7: evaluasi posisi terkunci terhadap harga live + cek event
// high-impact mendatang, lalu kirim notifikasi (Telegram/webhook/email).
// State dedupe disimpan di KV (persisten) atau file lokal/tmp.

import fs from 'node:fs';
import path from 'node:path';
import { listPlansWithStatus, type PlanStatus, type TradePlan } from './tradeplan';
import { getNewsIntelligence } from './newsintel';
import { notificationChannels, sendNotification, type ChannelResult } from './notify';

const IS_VERCEL = !!process.env.VERCEL;
const DATA_DIR = IS_VERCEL ? path.join('/tmp', 'trading-agent') : path.join(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'notify-state.json');
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const KV_KEY = process.env.NOTIFY_STATE_KV_KEY || 'trading-agent:notify-state';
const hasKV = !!(KV_URL && KV_TOKEN);

type NotifyState = {
  // status terakhir yang sudah diproses per plan id
  plans: Record<string, { status: PlanStatus; at: string }>;
  // event yang sudah diingatkan: key -> alertedAt ISO
  events: Record<string, string>;
  updatedAt?: string;
};

function emptyState(): NotifyState {
  return { plans: {}, events: {} };
}

function normalizeState(v: any): NotifyState {
  if (!v || typeof v !== 'object') return emptyState();
  return {
    plans: v.plans && typeof v.plans === 'object' ? v.plans : {},
    events: v.events && typeof v.events === 'object' ? v.events : {},
    updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : undefined,
  };
}

async function readState(): Promise<NotifyState> {
  if (hasKV) {
    try {
      const r = await fetch(`${KV_URL}/get/${encodeURIComponent(KV_KEY)}`, {
        headers: { Authorization: `Bearer ${KV_TOKEN}` },
        cache: 'no-store',
      });
      if (r.ok) {
        const j: any = await r.json();
        const val = j?.result;
        if (val) {
          const parsed = typeof val === 'string' ? JSON.parse(val) : val;
          return normalizeState(parsed);
        }
      }
    } catch {
      /* fallback ke file */
    }
  }
  try {
    if (fs.existsSync(STATE_FILE)) {
      return normalizeState(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
    }
  } catch {
    /* ignore */
  }
  return emptyState();
}

async function writeState(state: NotifyState): Promise<void> {
  if (hasKV) {
    try {
      await fetch(`${KV_URL}/set/${encodeURIComponent(KV_KEY)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(JSON.stringify(state)),
      });
    } catch {
      /* lanjut tulis file */
    }
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    /* read-only env — abaikan */
  }
}

const STATUS_LABEL: Record<PlanStatus, string> = {
  'waiting-entry': 'Menunggu entry',
  active: 'Aktif',
  'tp1-hit': 'TP1 tercapai',
  'tp2-hit': 'TP2 tercapai',
  'sl-hit': 'SL tersentuh',
  expired: 'Kedaluwarsa',
};

function fmtNum(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Math.abs(n) < 2) return n.toFixed(4);
  return n.toFixed(2);
}

function wita(d: Date): string {
  try {
    return d.toLocaleString('id-ID', {
      timeZone: 'Asia/Makassar',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString();
  }
}

function planAlertText(p: TradePlan, prev?: PlanStatus): string {
  let what: string;
  if (p.closed) {
    what =
      p.closedReason === 'sl'
        ? 'SL tersentuh — DITUTUP'
        : p.closedReason === 'tp2'
          ? 'TP2 tercapai — DITUTUP'
          : p.closedReason === 'expired'
            ? 'KEDALUWARSA — ditutup'
            : `${STATUS_LABEL[p.status]} — ditutup`;
  } else if (p.status === 'tp1-hit') {
    what = 'TP1 tercapai (posisi tetap aktif menuju TP2)';
  } else if (p.status === 'active' && prev === 'waiting-entry') {
    what = 'Entry tersentuh — posisi AKTIF';
  } else {
    what = STATUS_LABEL[p.status];
  }
  const price = p.closed ? p.closedPrice ?? p.lastPrice : p.lastPrice;
  const priceTxt = price != null ? ` @ ${fmtNum(price)}` : '';
  const change =
    prev && prev !== p.status
      ? ` (${STATUS_LABEL[prev] ?? prev} → ${STATUS_LABEL[p.status] ?? p.status})`
      : '';
  const levels = `Entry ${fmtNum(p.entry)} · SL ${fmtNum(p.sl)} · TP1 ${fmtNum(
    p.tp1,
  )} · TP2 ${fmtNum(p.tp2)}`;
  const expiry =
    p.expiresAt && !p.closed ? ` · expiry ${wita(new Date(p.expiresAt))} WITA` : '';
  return [
    `• #${p.id} ${p.direction.toUpperCase()} ${p.display} — ${what}${priceTxt}${change}`,
    `  ${levels}${expiry}`,
  ].join('\n');
}

export type MonitorAlert = { kind: 'plan' | 'event'; id: string; text: string };

export type MonitorResult = {
  ok: boolean;
  checkedAt: string;
  dryRun: boolean;
  plans: { total: number; active: number; closed: number };
  events: { upcoming: number; withinLead: number; leadMinutes: number };
  alerts: MonitorAlert[];
  message: string;
  channels: string[];
  notifications: ChannelResult[];
  stateUpdated: boolean;
  errors: string[];
};

/**
 * Jalankan satu siklus monitor.
 * - dryRun: hitung alert & susun pesan, TANPA kirim notifikasi / mengubah state.
 */
export async function runMonitor(opts?: {
  dryRun?: boolean;
  leadMinutes?: number;
}): Promise<MonitorResult> {
  const dryRun = !!opts?.dryRun;
  const checkedAt = new Date();
  const errors: string[] = [];

  const envLead = Number(process.env.EVENT_LEAD_MINUTES);
  const rawLead = opts?.leadMinutes ?? (Number.isFinite(envLead) && envLead > 0 ? envLead : 60);
  const leadMinutes = Math.min(240, Math.max(5, Math.round(rawLead)));
  const leadMs = leadMinutes * 60_000;

  // 1) Evaluasi posisi terkunci (harga live, auto-close SL/TP2, auto-expire)
  let plans: TradePlan[] = [];
  try {
    plans = await listPlansWithStatus();
  } catch (e: any) {
    errors.push(`plans: ${e?.message ?? e}`);
  }

  const state = await readState();
  const nextPlans: NotifyState['plans'] = {};
  const alerts: MonitorAlert[] = [];

  for (const p of plans) {
    const prevEntry = state.plans[p.id];
    const prev = prevEntry?.status as PlanStatus | undefined;
    const changed = prev !== p.status;
    if (prevEntry) nextPlans[p.id] = prevEntry;
    if (changed) {
      // Plan baru (belum pernah tercatat): jangan spam status awal,
      // kecuali sudah langsung tertutup (SL/TP2/expired).
      const shouldAlert = prev !== undefined || p.closed;
      if (shouldAlert) {
        alerts.push({
          kind: 'plan',
          id: p.id,
          text: planAlertText(p, prev),
        });
      }
      nextPlans[p.id] = { status: p.status, at: checkedAt.toISOString() };
    }
  }

  // 2) Event ekonomi high-impact mendatang (NewsIntelegence)
  let upcomingCount = 0;
  let withinLead = 0;
  const nextEvents: NotifyState['events'] = { ...state.events };

  try {
    const cal: any = await getNewsIntelligence('calendar', { limit: 15, highOnly: true });
    if (!cal?.ok) {
      errors.push(`calendar: ${cal?.reason ?? 'gagal'}`);
    } else {
      const evs: any[] = Array.isArray(cal.events) ? cal.events : [];
      upcomingCount = evs.length;
      const nowMs = checkedAt.getTime();
      for (const e of evs) {
        const t = Date.parse(e.dateISO);
        if (!Number.isFinite(t)) continue;
        const msLeft = t - nowMs;
        // hanya event yang belum lewat (toleransi 5 menit) dan masuk jendela lead
        if (msLeft < -5 * 60_000 || msLeft > leadMs) continue;
        withinLead++;
        const key = `${e.dateISO}|${e.country}|${e.event}`;
        if (state.events[key]) continue;
        nextEvents[key] = checkedAt.toISOString();
        const mins = Math.max(0, Math.round(msLeft / 60_000));
        alerts.push({
          kind: 'event',
          id: key,
          text: `• ${e.dateWIB} WITA (±${mins} mnt lagi) — ${e.country} ${e.event} | F: ${e.forecast} · P: ${e.previous}`,
        });
      }
    }
  } catch (e: any) {
    errors.push(`calendar: ${e?.message ?? e}`);
  }

  // prune event state > 72 jam
  const nowMs = checkedAt.getTime();
  for (const [k, at] of Object.entries(nextEvents)) {
    const t = Date.parse(at);
    if (!Number.isFinite(t) || nowMs - t > 72 * 3600_000) delete nextEvents[k];
  }

  // 3) Susun pesan
  const planAlerts = alerts.filter((a) => a.kind === 'plan');
  const eventAlerts = alerts.filter((a) => a.kind === 'event');
  const parts: string[] = [];
  if (alerts.length > 0) {
    parts.push(`🔔 TRADING AGENT ALERT — ${wita(checkedAt)} WITA`);
    if (planAlerts.length > 0) {
      parts.push('', '📌 POSISI TERKUNCI', ...planAlerts.map((a) => a.text));
    }
    if (eventAlerts.length > 0) {
      parts.push(
        '',
        `📅 EVENT HIGH-IMPACT (≤ ${leadMinutes} menit lagi)`,
        ...eventAlerts.map((a) => a.text),
      );
    }
    parts.push('', 'Sumber: NewsIntelegence + harga live · bukan nasihat keuangan.');
  }
  const message = parts.join('\n');

  // 4) Kirim notifikasi (kecuali dryRun)
  const channels = notificationChannels();
  let notifications: ChannelResult[] = [];
  if (!dryRun && alerts.length > 0 && channels.length > 0) {
    const subject = `Trading Agent Alert: ${[
      planAlerts.length ? `${planAlerts.length} posisi` : '',
      eventAlerts.length ? `${eventAlerts.length} event high-impact` : '',
    ]
      .filter(Boolean)
      .join(' + ')}`;
    notifications = await sendNotification(message, subject);
    for (const r of notifications) {
      if (!r.ok) errors.push(`notify ${r.channel}: ${r.error ?? 'gagal'}`);
    }
  }

  // 5) Simpan state (hanya bila ada perubahan & bukan dryRun)
  const eventsChanged =
    Object.keys(nextEvents).length !== Object.keys(state.events).length ||
    Object.entries(nextEvents).some(([k, v]) => state.events[k] !== v);
  const plansChanged =
    Object.keys(nextPlans).length !== Object.keys(state.plans).length ||
    Object.entries(nextPlans).some(
      ([k, v]) => state.plans[k]?.status !== v.status || state.plans[k]?.at !== v.at,
    );
  let stateUpdated = false;
  if (!dryRun && (eventsChanged || plansChanged)) {
    await writeState({ plans: nextPlans, events: nextEvents, updatedAt: checkedAt.toISOString() });
    stateUpdated = true;
  }

  const active = plans.filter((p) => !p.closed).length;
  return {
    ok: errors.length === 0,
    checkedAt: checkedAt.toISOString(),
    dryRun,
    plans: { total: plans.length, active, closed: plans.length - active },
    events: { upcoming: upcomingCount, withinLead, leadMinutes },
    alerts,
    message,
    channels,
    notifications,
    stateUpdated,
    errors,
  };
}
