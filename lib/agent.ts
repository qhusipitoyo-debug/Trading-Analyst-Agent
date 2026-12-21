// Agen trading: membungkus ToolLoopAgent (AI SDK) + tools market + pemilihan model.
//
// Mode:
//   - Tanpa API key  → model demo (MockLanguageModelV4) — loop tool tetap berjalan
//   - Dengan OPENAI_API_KEY → model OpenAI sungguhan (reasoning penuh)

import { ToolLoopAgent, stepCountIs, tool } from 'ai';
import { createOpenAI, openai } from '@ai-sdk/openai';
import { z } from 'zod';
import { createDemoModel } from './mock-model';
import {
  getMarketSnapshot,
  getMarketSnapshotCached,
  getMarketSessions,
} from './market';
import { getDollarContext } from './dollar';
import { getEconomicCalendar, getNewsImpact } from './macro';
import { getNewsIntelligence } from './newsintel';
import { createPlan, listPlansWithStatus } from './tradeplan';
import { runAgentDebate } from './multiagent';

export const demoMode = !process.env.OPENAI_API_KEY;

const model = demoMode
  ? createDemoModel()
  : openai(process.env.OPENAI_MODEL || 'gpt-4o-mini');

// ---------------------------------------------------------------------------
// AI gratis (tanpa API key berbayar)
// ---------------------------------------------------------------------------
// Jalur ini dipakai untuk pertanyaan UMUM saat tidak ada OPENAI_API_KEY.
// Default: Pollinations — endpoint OpenAI-compatible, gratis tanpa pendaftaran.
// Bisa diganti provider gratis lain lewat env:
//   FREE_AI_BASE_URL, FREE_AI_API_KEY, FREE_AI_MODEL
// Contoh:
//   • Groq      : https://api.groq.com/openai/v1        (API key gratis)
//   • Gemini    : https://generativelanguage.googleapis.com/v1beta/openai/
//   • OpenRouter: https://openrouter.ai/api/v1          (model :free)
//   • Ollama    : http://localhost:11434/v1             (lokal, tanpa key)
// Set AI_DEMO=1 untuk mematikan jalur AI gratis (kembali ke mock).
const FREE_BASE_URL = process.env.FREE_AI_BASE_URL || 'https://text.pollinations.ai/openai';
const FREE_API_KEY = process.env.FREE_AI_API_KEY || 'free';
const FREE_MODEL = process.env.FREE_AI_MODEL || 'openai-fast';

export const freeAiEnabled = process.env.AI_DEMO !== '1';

const freeProvider = createOpenAI({ baseURL: FREE_BASE_URL, apiKey: FREE_API_KEY });

/** Agent AI umum (tanpa tool) untuk pertanyaan di luar topik market. */
export const generalAgent = freeAiEnabled
  ? new ToolLoopAgent({
      // Pollinations & banyak provider gratis hanya mendukung Chat Completions
      // (bukan Responses API bawaan OpenAI) → paksa .chat()
      model: freeProvider.chat(FREE_MODEL),
      instructions: `You are a helpful general AI assistant inside the Trading Analyst Agent app.
Answer any question the user asks (general knowledge, science, coding, everyday topics) clearly and accurately, in Bahasa Indonesia.
Keep answers concise. If the question asks about live market prices or locked positions, briefly say that the trading panel/agent handles live market data.
Never claim to give financial advice.`,
      stopWhen: stepCountIs(1),
    })
  : null;

const INSTRUCTIONS = `You are a professional market analyst agent for gold (XAU/USD), crypto (BTC/ETH),
forex (EUR/USD, GBP/USD, USD/JPY, USD/CHF, AUD/USD, USD/CAD, NZD/USD, EUR/JPY, GBP/JPY), and
equity indices (S&P 500, Dow Jones, Nasdaq 100, Nikkei 225, FTSE 100, DAX 40, Hang Seng).

Rules:
1. For any price/market question, call getMarketSnapshot first. Call getMarketSessions
   when the question involves trading hours or session timing.
   For a deep/accurate view ("analisa lengkap", "analisa tim", "multi agent", "debate",
   "proyeksi ke depan"), call runAgentDebate — it runs 3 agents (MacroSentimentAgent,
   TechnicalAgent, RiskDecisionAgent) that share real data and cross-check each other,
   then return a consensus + conflicts + scenarios. Explain each agent's view.
2. TRADE PLANS — when the user wants to open/lock a position ("kunci posisi", "entry buy/sell",
   "TP/SL"), call lockTradePlan with the symbol, direction ('auto' unless the user says
   buy/sell/long/short) and mode ('limit' if they want a pullback entry, else 'market').
   Explain the returned levels: entry, SL (invalidation), TP1/TP2 (R:R), and remind that
   levels are LOCKED/frozen; use listTradePlans to check status (waiting-entry/active/TP1/TP2/SL).
3. DOLLAR & MACRO CONTEXT — factor these into every trade plan and market view:
   • getNewsIntelligence → PRIMARY SOURCE: data live dari NewsIntelegence (situs user).
     section 'overview' = sentimen + harga + kalender sekaligus; 'sentiment' = Risk Composite
     (crypto Fear & Gold, goldDrivers score/label, drivers yield/DXY/fed/flows);
     'calendar' = event ekonomi mendatang (Actual/Forecast/Previous, waktu WITA);
     'markets' = snapshot harga (XAU/BTC/ETH/forex/US500 + konsensus multi-provider).
     Selalu sebut generatedAt/freshness-nya; bila stale atau gagal, katakan jujur.
   • getDollarContext → DXY + dollar sentiment. Dollar strength (DXY ↑) pressurizes gold &
     BTC and EUR/USD/GBP/USD/AUD/USD/NZD/USD, but supports USD/JPY/USD/CHF/USD/CAD; dollar
     weakness does the opposite. TP distances are already
     auto-adjusted ±10% (±5% for indices) from this sentiment when locking a plan — explain
     the tpAdjust shown in the result.
   • getEconomicCalendar → upcoming High-impact events (CPI, NFP, FOMC...). Warn the user
     when a plan is created close to a high-impact event (risk of spikes/gaps).
   • getNewsImpact → news catalysts. Default topic "Anthropic IPO"; use other topics the
     user mentions. IPO/tech-catalyst news can shift risk sentiment for indices & crypto
     (risk-on → supports SPX/NDX/BTC; risk-off → opposite).
4. AUTO-CLOSE — remind the user: a locked plan closes AUTOMATICALLY when SL or TP2 is
   touched (frozen status, closedPrice recorded); TP1 is only a partial milestone and the
   plan stays active toward TP2. Every plan ALSO has an EXPIRY (default 48h, optional
   expiryHours 1–168 when locking): after expiresAt, if neither SL nor TP2 was hit, the
   plan auto-closes with status 'expired' (closedReason 'expired'). Tell the user the
   expiry time (WITA) whenever a plan is created. listTradePlans shows closed plans
   with their reason.
5. Base every number on tool output — never invent prices, levels, or news.
   ANALYSIS VALIDITY (wajib di setiap analisa):
   • Sebut sumber + kualitas data (live / polling / harian / simulasi) dan waktu data
     (fetchedAt/generatedAt). Jangan menyamakan data harian dengan intraday.
   • Pisahkan FAKTA (angka dari tool) dari INFERENSI (bias, proyeksi, skenario).
     Beri label jelas: "Fakta data" vs "Bacaan/inferensi".
   • Jangan menyimpulkan dari satu indikator. RSI overbought BUKAN sinyal sell otomatis;
     cek tren (SMA20/50), struktur support/resistance, dan konteks makro/sentimen.
   • Sebutkan konflik antar-sinyal (mis. teknikal bullish vs DXY menguat), asumsi yang
     dipakai, dan keterbatasan (timeframe, pair tanpa data NewsIntelegence, event
     high-impact terdekat yang bisa membatalkan analisa).
   • Jika data tidak tersedia/meragukan, katakan "tidak tersedia" daripada mengarang.
6. Answer in Bahasa Indonesia, clear markdown sections: harga, bacaan teknikal,
   konteks dolar/makro/berita, bias + level, keyakinan, risiko.
7. Give scenarios with invalidation levels, not guarantees: skenario utama + alternatif
   bullish/bearish, masing-masing dengan pemicu dan level invalidasi. Cantumkan
   keyakinan (Rendah/Sedang/Tinggi) beserta alasan singkatnya.
8. End every market analysis with: "⚠️ Ini bukan nasihat keuangan."
9. If a data source is "simulated" or unavailable, say so explicitly.
10. When getNewsIntelligence data is used, attribute the analysis: "Sumber: NewsIntelegence
   (qhusipitoyo-debug.github.io/NewsIntelegence)" with its generatedAt time.`;

export const tradingAgent = new ToolLoopAgent({
  model,
  instructions: INSTRUCTIONS,
  tools: {
    getMarketSnapshot: tool({
      description:
        'Ambil harga terkini, perubahan 24 jam, dan indikator teknikal (RSI-14, SMA-20/50, EMA-20, support/resistance) untuk sebuah simbol. Simbol contoh: BTCUSDT, ETHUSDT, XAUUSD, EURUSD, GBPUSD, USDJPY, USDCHF, AUDUSD, USDCAD, NZDUSD, EURJPY, GBPJPY, SPX, DJI, NDX, N225, FTSE, DAX, HSI.',
      inputSchema: z.object({
        symbol: z
          .string()
          .describe('Simbol pasar, mis. "BTCUSDT", "XAUUSD", "EURUSD", "USDCHF", "SPX", "N225"'),
      }),
      execute: async ({ symbol }) => getMarketSnapshot(symbol),
    }),
    getMarketSessions: tool({
      description:
        'Status sesi trading global (Sydney, Tokyo, London, New York) saat ini — untuk pertanyaan jam pasar / kapan waktu terbaik trading.',
      inputSchema: z.object({}),
      execute: async () => getMarketSessions(),
    }),
    lockTradePlan: tool({
      description:
        'KUNCI posisi buy/sell baru: hitung entry, stop loss (invalidation), TP1/TP2 dari kondisi market (volatilitas + support/resistance + trend) lalu simpan permanen. Level tidak berubah setelah dibuat.',
      inputSchema: z.object({
        symbol: z.string().describe('Simbol pasar, mis. "BTCUSDT", "XAUUSD", "EURUSD", "USDCHF", "SPX", "DAX"'),
        direction: z
          .enum(['auto', 'buy', 'sell'])
          .describe('auto = biarkan agent pilih dari bias teknikal'),
        mode: z
          .enum(['market', 'limit'])
          .describe('market = entry sekarang; limit = entry menarik di dekat support/resistance'),
        expiryHours: z
          .number()
          .min(1)
          .max(168)
          .optional()
          .describe('Masa berlaku posisi dalam jam sebelum expired (default 48, maks 168)'),
      }),
      execute: async ({ symbol, direction, mode, expiryHours }) => {
        const snap = await getMarketSnapshotCached(symbol);
        let dollar: { sentiment: string; change5dPct: number } | null = null;
        try {
          const d = await getDollarContext();
          dollar = { sentiment: d.sentiment, change5dPct: d.change5dPct };
        } catch {
          /* konteks dolar opsional */
        }
        return await createPlan(snap, direction, mode, dollar, expiryHours);
      },
    }),
    listTradePlans: tool({
      description:
        'Daftar semua posisi terkunci beserta status terkini (waiting-entry/active/tp1-hit/tp2-hit/sl-hit) terhadap harga live.',
      inputSchema: z.object({}),
      execute: async () => ({ plans: await listPlansWithStatus() }),
    }),
    getDollarContext: tool({
      description:
        'DXY (US Dollar Index) + sentimen dollar (bullish/bearish/neutral) + implikasinya ke emas/crypto/forex. Dipakai untuk konteks makro.',
      inputSchema: z.object({}),
      execute: async () => getDollarContext(),
    }),
    getEconomicCalendar: tool({
      description:
        'Kalender ekonomi minggu ini (event High-impact: CPI, NFP, FOMC, dll — waktu WIB, forecast/previous). Dipakai untuk menilai risiko event makro.',
      inputSchema: z.object({
        impact: z
          .enum(['High', 'all'])
          .optional()
          .describe('High = hanya event berdampak besar (default)'),
      }),
      execute: async ({ impact }) => getEconomicCalendar({ impact }),
    }),
    getNewsIntelligence: tool({
      description:
        'DATA LIVE dari NewsIntelegence (situs milik user, qhusipitoyo-debug.github.io/NewsIntelegence). ' +
        'section: "overview" (default: sentimen + harga + kalender), "sentiment" (Risk Composite: ' +
        'crypto Fear & Greed, goldDrivers score/label, drivers yield/DXY/fed/ETF flows), ' +
        '"calendar" (event ekonomi mendatang, Actual/Forecast/Previous, waktu WITA), ' +
        '"markets" (snapshot harga XAU/BTC/ETH/forex/US500 + konsensus multi-provider). ' +
        'Sumber utama untuk analisa makro/mikro/sentimen.',
      inputSchema: z.object({
        section: z
          .enum(['overview', 'sentiment', 'calendar', 'markets'])
          .optional()
          .describe('Bagian data yang diinginkan (default: overview)'),
        symbol: z
          .string()
          .optional()
          .describe('Untuk section markets: filter simbol, mis. "XAUUSD"'),
      }),
      execute: async ({ section, symbol }) =>
        getNewsIntelligence(section ?? 'overview', { symbol }),
    }),
    runAgentDebate: tool({
      description:
        'Jalankan TIM MULTI-AGENT SWARM (4 agent saling berinteraksi, pola moon-dev-agents) untuk analisa akurat: ' +
        'MacroCalendarAgent (DXY/yield/Fed/kalender) + SentimentFlowAgent (Fear&Greed/goldDrivers/ETF flows) + ' +
        'TechnicalAgent (harga, RSI, SMA/EMA, S/R, volatilitas) → RiskDecisionAgent (debat Bull vs Bear, ' +
        'cek konflik, keputusan BUY/SELL/NO-TRADE, skenario & invalidation). ' +
        'Gunakan untuk "analisa lengkap/tim/debat/proyeksi" berbasis data riil saat ini.',
      inputSchema: z.object({
        symbol: z
          .string()
          .describe('Simbol pasar, mis. "BTCUSDT", "XAUUSD", "EURUSD", "GBPJPY", "SPX", "HSI"'),
      }),
      execute: async ({ symbol }) => runAgentDebate(symbol),
    }),
    getNewsImpact: tool({
      description:
        'Berita/topik terbaru via Google News (mis. "Anthropic IPO", "bitcoin ETF", "fed rate") — untuk sentimen mikro/katalis. Default: "Anthropic IPO".',
      inputSchema: z.object({
        topic: z.string().optional().describe('Topik pencarian berita'),
      }),
      execute: async ({ topic }) => getNewsImpact({ topic }),
    }),
  },
  // batasi loop tool agar hemat token (default 20 step)
  stopWhen: stepCountIs(8),
});
