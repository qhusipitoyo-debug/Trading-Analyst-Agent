import { listPlansWithStatus } from '../../../lib/tradeplan';

// Daftar posisi terkunci + status terbaru terhadap harga live.
export async function GET() {
  const plans = await listPlansWithStatus();
  return Response.json({ plans });
}
