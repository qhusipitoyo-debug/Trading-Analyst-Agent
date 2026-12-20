import { runMonitor } from '../../../../lib/monitor';

// Cron monitor 24/7:
//   GET/POST /api/cron/monitor            → evaluasi posisi + event, kirim notifikasi
//   GET/POST /api/cron/monitor?dryRun=1   → pratinjau alert tanpa kirim / tanpa ubah state
//   opsional: ?lead=60 (menit sebelum event high-impact)
//
// Auth:
//   - Jika env CRON_SECRET diisi: wajib header "Authorization: Bearer <CRON_SECRET>"
//     atau query "?secret=<CRON_SECRET>" (Vercel Cron otomatis mengirim header Bearer).
//   - Jika CRON_SECRET kosong: hanya diizinkan dari Vercel Cron (header x-vercel-cron)
//     atau localhost.

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const secret = process.env.CRON_SECRET || '';

  if (secret) {
    const auth = req.headers.get('authorization') || '';
    const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    const given = bearer || url.searchParams.get('secret') || '';
    if (given !== secret) {
      return Response.json(
        {
          ok: false,
          error:
            'Unauthorized. Kirim header "Authorization: Bearer <CRON_SECRET>" atau ?secret=<CRON_SECRET>.',
        },
        { status: 401 },
      );
    }
  } else {
    const fromVercelCron = !!req.headers.get('x-vercel-cron');
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (!fromVercelCron && !isLocal) {
      return Response.json(
        {
          ok: false,
          error:
            'CRON_SECRET belum diset. Tambahkan env CRON_SECRET di Vercel, lalu panggil endpoint dengan header "Authorization: Bearer <secret>" atau ?secret=<secret>.',
        },
        { status: 401 },
      );
    }
  }

  const dryRun =
    url.searchParams.get('dryRun') === '1' || url.searchParams.get('preview') === '1';
  const leadParam = url.searchParams.get('lead');
  const leadMinutes =
    leadParam != null && Number.isFinite(Number(leadParam)) ? Number(leadParam) : undefined;

  try {
    const result = await runMonitor({ dryRun, leadMinutes });
    return Response.json(result);
  } catch (e: any) {
    return Response.json(
      { ok: false, error: `Monitor gagal: ${e?.message ?? e}` },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
