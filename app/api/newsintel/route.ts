// GET /api/newsintel — data gabungan NewsIntelegence untuk card di UI:
//   markets   : SEMUA pair (XAU/BTC/ETH/forex/US500, 13 pair)
//   sentiment : Risk Composite (crypto F&G, goldDrivers, drivers yield/DXY/fed/flows)
//   calendar  : 3 event high-impact berikutnya (WITA)
// Semua di-cache server-side oleh lib/newsintel.ts (60 dtk / 5 mnt).

import { getNewsIntelligence } from '../../../lib/newsintel';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [markets, sentiment, calendar] = await Promise.all([
    getNewsIntelligence('markets', { all: true }),
    getNewsIntelligence('sentiment'),
    getNewsIntelligence('calendar', { limit: 3, highOnly: true }),
  ]);

  const ok = markets.ok || sentiment.ok;
  return Response.json(
    {
      ok,
      source: 'https://qhusipitoyo-debug.github.io/NewsIntelegence',
      fetchedAt: new Date().toISOString(),
      markets,
      sentiment,
      calendar,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
