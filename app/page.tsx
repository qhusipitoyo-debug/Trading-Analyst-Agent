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

      <div className="main-grid">
        <div className="col-data">
          <NewsIntelBoard />
          <PlansPanel />
        </div>

        <aside className="col-chat">
          <div className="chat-panel">
            <div className="chat-panel-head">
              <span className="chat-panel-title">🤖 Agent AI Chat</span>
              <span className="chat-panel-sub">Analisa market · posisi · makro/sentimen</span>
            </div>
            <Chat demoMode={demoMode} />
          </div>
        </aside>
      </div>

      <footer>
        <span className="footer-warn">⚠️ BUKAN NASIHAT KEUANGAN</span>
        <span className="footer-meta">DATA: NEWSINTELEGENCE + API PUBLIK · BUILD v6-CYBER</span>
      </footer>
    </div>
  );
}
