'use client';

// Panel "Posisi Terkunci" — polling /api/plans tiap 5 detik.
// • Level (entry/SL/TP) beku; status berubah mengikuti harga live.
// • AUTO-CLOSE: saat SL/TP2 tersentuh, posisi ditutup permanen → toast +
//   browser notification (jika izin diberikan).
// • TP1 = milestone parsial (posisi tetap aktif menuju TP2).

import { useEffect, useRef, useState } from 'react';

type Plan = {
  id: string;
  display: string;
  direction: 'buy' | 'sell';
  mode: 'market' | 'limit';
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  rr1: number;
  rr2: number;
  status: 'waiting-entry' | 'active' | 'tp1-hit' | 'tp2-hit' | 'sl-hit' | 'expired';
  lastPrice: number | null;
  closed: boolean;
  closedAt: string | null;
  closedPrice: number | null;
  closedReason: 'sl' | 'tp2' | 'expired' | null;
  expiresAt: string | null;
  tpAdjust: number | null;
  context: { bias: string; dollarSentiment: string | null };
  rationale: string;
  createdAt: string;
};

const STATUS_LABEL: Record<Plan['status'], string> = {
  'waiting-entry': 'Menunggu entry',
  active: 'Aktif',
  'tp1-hit': 'TP1 ✓ (parsial)',
  'tp2-hit': 'TP2 ✓',
  'sl-hit': 'SL ✗',
  expired: '⏳ Expired',
};

/** Sisa masa berlaku → "sisa 11j 30m" / "kedaluwarsa". */
function remainText(expiresAt: string | null): string {
  if (!expiresAt) return '';
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'kedaluwarsa';
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  return h >= 24 ? `${Math.floor(h / 24)}h ${h % 24}j` : `${h}j ${m}m`;
}

type Toast = { key: number; tone: 'ok' | 'bad' | 'info'; text: string };

function fmt(n: number): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: n >= 1000 ? 2 : n <= 10 ? 4 : 3,
    maximumFractionDigits: n >= 1000 ? 2 : n <= 10 ? 4 : 3,
  });
}

function notify(title: string, body: string) {
  if (typeof window === 'undefined') return;
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
    } catch {
      /* ignore */
    }
  }
}

export default function PlansPanel() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [perm, setPerm] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  );
  const prevRef = useRef<Record<string, { status: string; closed: boolean }>>({});
  const toastId = useRef(0);

  const pushToast = (tone: Toast['tone'], text: string) => {
    const key = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { key, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.key !== key)), 9000);
  };

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/plans', { cache: 'no-store' });
        const j = await r.json();
        if (!alive || !Array.isArray(j.plans)) return;

        // deteksi transisi → notifikasi
        const prev = prevRef.current;
        for (const p of j.plans as Plan[]) {
          const before = prev[p.id];
          if (!before) continue;
          if (p.closed && !before.closed) {
            const isSl = p.closedReason === 'sl';
            const isExp = p.closedReason === 'expired';
            const text = isSl
              ? `🔴 SL ${p.direction.toUpperCase()} ${p.display} (#${p.id}) tersentuh @ ${fmt(
                  p.closedPrice ?? 0,
                )} — posisi DITUTUP`
              : isExp
                ? `⏳ Masa berlaku habis — ${p.direction.toUpperCase()} ${p.display} (#${p.id}) EXPIRED, posisi ditutup otomatis`
                : `🟢 TP2 ${p.direction.toUpperCase()} ${p.display} (#${
                    p.id
                  }) tercapai @ ${fmt(p.closedPrice ?? 0)} — posisi DITUTUP (profit target)`;
            pushToast(isSl ? 'bad' : isExp ? 'info' : 'ok', text);
            notify(
              isSl ? 'Stop Loss tersentuh' : isExp ? 'Posisi expired' : 'TP2 tercapai',
              text,
            );
          } else if (
            p.status === 'tp1-hit' &&
            before.status !== 'tp1-hit' &&
            !p.closed
          ) {
            const text = `🟡 TP1 ${p.direction.toUpperCase()} ${p.display} (#${
              p.id
            }) tercapai @ ${fmt(p.lastPrice ?? 0)} — lanjut menuju TP2`;
            pushToast('info', text);
            notify('TP1 tercapai', text);
          }
        }
        const nextPrev: Record<string, { status: string; closed: boolean }> = {};
        for (const p of j.plans as Plan[]) {
          nextPrev[p.id] = { status: p.status, closed: p.closed };
        }
        prevRef.current = nextPrev;
        setPlans(j.plans as Plan[]);
      } catch {
        /* abaikan */
      }
    };
    load();
    const id = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  if (plans.length === 0) return null;

  const closedCount = plans.filter((p) => p.closed).length;

  return (
    <div className="plans">
      <div className="plans-title">
        🔒 Posisi Terkunci (level beku · status live · auto-close SL/TP2)
        {closedCount > 0 && <span className="plans-closed-count"> · {closedCount} ditutup</span>}
        {perm !== 'granted' && perm !== 'unsupported' && (
          <button
            className="bell"
            onClick={async () => {
              if (!('Notification' in window)) return;
              const res = await Notification.requestPermission();
              setPerm(res);
              if (res === 'granted') notify('Notifikasi aktif', 'TP/SL akan dilaporkan di sini.');
            }}
            title="Aktifkan notifikasi browser untuk peringatan TP/SL"
          >
            🔔 Aktifkan notifikasi
          </button>
        )}
      </div>
      <div className="plans-scroll">
        {plans.map((p) => {
          const closedLabel =
            p.closedReason === 'sl'
              ? 'Ditutup · SL ✗'
              : p.closedReason === 'expired'
                ? 'Ditutup · ⏳ Expired'
                : 'Ditutup · TP2 ✓';
          const remain = p.closed ? '' : remainText(p.expiresAt);
          return (
            <div className={`plan ${p.direction} ${p.closed ? 'closed' : ''}`} key={p.id}>
              <div className="plan-head">
                <span className={`badge ${p.direction}`}>
                  {p.direction.toUpperCase()} {p.display}
                </span>
                <span
                  className={`badge status ${
                    p.closed
                      ? p.closedReason === 'sl'
                        ? 'sl-hit'
                        : p.closedReason === 'expired'
                          ? 'expired'
                          : 'tp2-hit'
                      : p.status
                  }`}
                >
                  {p.closed ? closedLabel : STATUS_LABEL[p.status]}
                </span>
                <span className="plan-id">#{p.id}</span>
              </div>
              <div className="plan-levels">
                <span>
                  Entry <b>{fmt(p.entry)}</b>
                </span>
                <span className="sl">
                  SL <b>{fmt(p.sl)}</b>
                </span>
                <span className="tp">
                  TP1 <b>{fmt(p.tp1)}</b>
                </span>
                <span className="tp">
                  TP2 <b>{fmt(p.tp2)}</b>
                </span>
              </div>
              <div className="plan-meta">
                {p.mode === 'limit' ? 'Limit' : 'Market'} · R:R 1:{p.rr1} / 1:{p.rr2} ·{' '}
                {p.closed
                  ? `tutup @ ${fmt(p.closedPrice ?? 0)}`
                  : p.lastPrice != null
                    ? `harga kini ${fmt(p.lastPrice)}`
                    : '—'}{' '}
                · {p.context.bias}
                {p.context.dollarSentiment ? ` · $ ${p.context.dollarSentiment}` : ''}
                {p.tpAdjust && Math.abs(p.tpAdjust - 1) > 0.001
                  ? ` · TP ${p.tpAdjust > 1 ? '+' : '−'}${Math.round(Math.abs(p.tpAdjust - 1) * 100)}% (DXY)`
                  : ''}
                {p.closed
                  ? p.closedReason === 'expired'
                    ? ' · ⏳ kedaluwarsa'
                    : ''
                  : remain
                    ? ` · ⏳ sisa ${remain}`
                    : ''}
              </div>
            </div>
          );
        })}
      </div>

      <div className="toasts">
        {toasts.map((t) => (
          <div className={`toast ${t.tone}`} key={t.key}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
