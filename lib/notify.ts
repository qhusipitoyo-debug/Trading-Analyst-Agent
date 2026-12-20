// Notifikasi keluar untuk cron monitor: Telegram / webhook (Discord, Slack, dll) / email (Resend).
// Semua kanal OPSIONAL — aktif hanya jika env-nya diisi. Tidak ada env = tidak kirim apa pun.

export type ChannelResult = { channel: string; ok: boolean; error?: string };

/** Kanal mana saja yang terkonfigurasi dari env. */
export function notificationChannels(): string[] {
  const ch: string[] = [];
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) ch.push('telegram');
  if (process.env.NOTIFY_WEBHOOK_URL) ch.push('webhook');
  if (process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL_TO) ch.push('email');
  return ch;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function explain(e: any): string {
  const msg = e?.name === 'TimeoutError' ? 'timeout' : e?.message ?? String(e);
  return String(msg).slice(0, 200);
}

async function sendTelegram(text: string): Promise<ChannelResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN!;
  const chatIds = process.env.TELEGRAM_CHAT_ID!.split(',').map((s) => s.trim()).filter(Boolean);
  try {
    for (const chatId of chatIds) {
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: clip(text, 4000),
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(9000),
      });
      const j: any = await r.json().catch(() => null);
      if (!r.ok || j?.ok === false) {
        return {
          channel: 'telegram',
          ok: false,
          error: `HTTP ${r.status}${j?.description ? `: ${j.description}` : ''}`,
        };
      }
    }
    return { channel: 'telegram', ok: true };
  } catch (e: any) {
    return { channel: 'telegram', ok: false, error: explain(e) };
  }
}

async function sendWebhook(text: string): Promise<ChannelResult> {
  const url = process.env.NOTIFY_WEBHOOK_URL!;
  try {
    const isDiscord = /discord(app)?\.com/i.test(url);
    const payload = isDiscord
      ? { content: clip(text, 1900) }
      : { text: clip(text, 4000) };
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(9000),
    });
    if (!r.ok) {
      return { channel: 'webhook', ok: false, error: `HTTP ${r.status}` };
    }
    return { channel: 'webhook', ok: true };
  } catch (e: any) {
    return { channel: 'webhook', ok: false, error: explain(e) };
  }
}

async function sendEmail(text: string, subject: string): Promise<ChannelResult> {
  const key = process.env.RESEND_API_KEY!;
  const to = process.env.NOTIFY_EMAIL_TO!.split(',').map((s) => s.trim()).filter(Boolean);
  const from = process.env.NOTIFY_EMAIL_FROM || 'Trading Agent <onboarding@resend.dev>';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ from, to, subject, text }),
      signal: AbortSignal.timeout(9000),
    });
    if (!r.ok) {
      const j: any = await r.json().catch(() => null);
      return {
        channel: 'email',
        ok: false,
        error: `HTTP ${r.status}${j?.message ? `: ${j.message}` : ''}`,
      };
    }
    return { channel: 'email', ok: true };
  } catch (e: any) {
    return { channel: 'email', ok: false, error: explain(e) };
  }
}

/** Kirim teks ke semua kanal yang terkonfigurasi. Kanal gagal tidak menghentikan kanal lain. */
export async function sendNotification(
  text: string,
  subject = 'Trading Agent — Alert',
): Promise<ChannelResult[]> {
  const jobs: Promise<ChannelResult>[] = [];
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    jobs.push(sendTelegram(text));
  }
  if (process.env.NOTIFY_WEBHOOK_URL) jobs.push(sendWebhook(text));
  if (process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL_TO) {
    jobs.push(sendEmail(text, subject));
  }
  if (jobs.length === 0) return [];
  return Promise.all(jobs);
}
