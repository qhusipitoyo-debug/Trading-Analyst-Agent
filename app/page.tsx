import Chat from '../components/Chat';
import LiveTicker from '../components/LiveTicker';
import PlansPanel from '../components/PlansPanel';
import NewsIntelBoard from '../components/NewsIntelBoard';
import { demoMode } from '../lib/agent';

export default function Home() {
  return (
    <div className="container">
      <header>
        <h1>📈 Trading Analyst Agent</h1>
        <p>
          Dibangun dengan Vercel AI SDK — <code>ToolLoopAgent</code> + tool calling
          untuk gold, BTC/ETH, forex &amp; indeks.
        </p>
      </header>

      <LiveTicker />

      <NewsIntelBoard />

      <PlansPanel />

      <Chat demoMode={demoMode} />

      <footer>
        ⚠️ Bukan nasihat keuangan. Data dari API publik (bukan data real-time
        berlisensi).
      </footer>
    </div>
  );
}
