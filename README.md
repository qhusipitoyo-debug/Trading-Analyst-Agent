# 📈 Trading Analyst Agent (Vercel AI SDK)

Contoh **agen AI untuk analisis market** — Emas (XAU/USD), Crypto (BTC/ETH),
Forex (EUR/USD, GBP/USD, USD/JPY, USD/CHF, AUD/USD, USD/CAD, NZD/USD, EUR/JPY, GBP/JPY), dan
Indeks (S&P 500, Dow Jones, Nasdaq 100, Nikkei 225, FTSE 100, DAX 40, Hang Seng) —
dibangun dengan [Vercel AI SDK](https://ai-sdk.dev) (`vercel/ai`).

## Menjalankan (lokal)

```bash
npm install
npm run dev
# buka http://localhost:3000
```

## Deploy ke Vercel (tampil online seperti localhost)
GitHub Pages **tidak bisa** menjalankan API route Next.js — pakai Vercel:

1. Buka https://vercel.com dan login dengan GitHub.
2. **Add New Project** → import repo `qhusipitoyo-debug/Trading-Analyst-Agent`.
3. Framework terdeteksi otomatis (**Next.js**). Klik **Deploy**.
4. (Opsional) Tambah env `OPENAI_API_KEY` di *Project Settings → Environment Variables* untuk mode LLM asli (tanpa key, mode demo tetap jalan).

> Penyimpanan posisi terkunci:
> - **Lokal**: `.data/plans.json` (persisten).
> - **Vercel tanpa KV**: fallback ke `/tmp` + seed contoh (tidak permanen).
> - **Vercel + KV (permanen, direkomendasikan)**: set env `KV_REST_API_URL` dan `KV_REST_API_TOKEN` (Upstash Redis / Vercel KV). App otomatis menyimpan & membaca posisi dari KV (tanpa ubah kode).
>
> Cara aktifkan (Vercel): Project → **Storage/Marketplace** → buat **Upstash Redis (KV)** → Connect ke project (env `KV_REST_API_URL` & `KV_REST_API_TOKEN` otomatis terisi) → Redeploy.

**Tanpa API key pun jalan.** Aplikasi otomatis mendeteksi:

| Kondisi | Model yang dipakai | Data market |
|---|---|---|
| Tanpa `OPENAI_API_KEY` | AI gratis untuk pertanyaan umum + `MockLanguageModelV4` untuk topik market | ✅ Tetap data asli (API gratis) |
| Dengan `OPENAI_API_KEY` | Model OpenAI sungguhan | ✅ Data asli |

## AI gratis (tanpa API key berbayar)

Chat tetap bisa menjawab pertanyaan umum tanpa biaya:

- **Topik market/posisi** (`analisis BTC`, `kunci posisi EURUSD`, `jam sesi London`, …)
  → agen trading dengan tool market sungguhan (model demo bila `OPENAI_API_KEY` kosong).
- **Pertanyaan umum** (`siapa presiden Indonesia?`, `apa itu inflasi?`, …)
  → LLM gratis tanpa tool (`generalAgent`), default ke **Pollinations**
  (`https://text.pollinations.ai/openai`, model `openai-fast`) — tanpa pendaftaran/key.

Konfigurasi (opsional, Vercel → Environment Variables):

| Env | Fungsi |
|---|---|
| `FREE_AI_BASE_URL` | Endpoint OpenAI-compatible (default `https://text.pollinations.ai/openai`) |
| `FREE_AI_API_KEY` | Key provider gratis (default `free`) |
| `FREE_AI_MODEL` | Nama model (default `openai-fast`) |
| `AI_DEMO=1` | Matikan jalur AI gratis → kembali ke mock sepenuhnya |

Provider gratis lain yang kompatibel: **Groq** (`https://api.groq.com/openai/v1`),
**Gemini** (`https://generativelanguage.googleapis.com/v1beta/openai/`),
**OpenRouter** (`https://openrouter.ai/api/v1`, pilih model `:free`), atau
**Ollama** lokal (`http://localhost:11434/v1`). Tanpa key, Pollinations membatasi
1 balasan per 45 detik per network; API key gratis atau provider di atas menghilangkan batas itu.

Untuk mengaktifkan model LLM asli (reasoning penuh, jawaban lebih adaptif):

```bash
cp .env.example .env.local
# isi OPENAI_API_KEY=sk-...
npm run dev
```

## Arsitektur — bagaimana agen bekerja

```
Browser (useChat, @ai-sdk/react)
   │  POST /api/chat  { messages }
   ▼
app/api/chat/route.ts
   │  createAgentUIStreamResponse({ agent, uiMessages })
   ▼
ToolLoopAgent (lib/agent.ts)  ◄── loop otomatis:
   │   1. model memutuskan memanggil tool
   │   2. SDK mengeksekusi tool
   │   3. hasil dikembalikan ke model → ulang sampai selesai
   ▼
Tools:
   • getMarketSnapshot  → harga + RSI/SMA/EMA/support/resistance
   • getMarketSessions  → status sesi Sydney/Tokyo/London/New York
   ▼
Data source (lib/market.ts, tanpa API key):
   • Crypto : Binance → fallback Coinbase → fallback simulasi
   • Emas   : gold-api.com (spot) + riwayat turunan
   • Forex  : Frankfurter/ECB (harian)
   • Indeks : Stooq (CSV harian)
```

### File utama

| File | Peran |
|---|---|
| `lib/agent.ts` | **Inti agen**: `ToolLoopAgent` + definisi `tool()` + instruksi/system prompt |
| `lib/market.ts` | Fetcher data market per kelas aset + indikator teknikal (RSI, SMA, EMA) |
| `lib/tradeplan.ts` | Kalkulasi level entry/SL/TP + store posisi terkunci (`.data/plans.json`) |
| `lib/dollar.ts` | DXY sintetis (keranjang ICE via kurs ECB) + sentimen dollar |
| `lib/macro.ts` | Kalender ekonomi (ForexFactory) + berita (Google News RSS) |
| `lib/newsintel.ts` | Fetcher **NewsIntelegence** (sentimen/kalender/pasar) + cache |
| `app/api/newsintel/route.ts` | Data gabungan untuk card UI (pasar + sentimen + kalender) |
| `lib/mock-model.ts` | Model demo `MockLanguageModelV4` — routing topik → tool, loop sungguhan |
| `app/api/chat/route.ts` | Endpoint streaming (SSE) ke browser |
| `app/api/plans/route.ts` | Daftar posisi + evaluasi status vs harga live |
| `components/Chat.tsx` | UI chat (`useChat`) dengan tampilan pemanggilan tool |
| `components/PlansPanel.tsx` | Panel posisi terkunci (polling tiap 5 detik) |
| `components/NewsIntelBoard.tsx` | 🧠 Card Market Board NewsIntelegence (polling 60 detik) |
| `components/LiveTicker.tsx` | Ticker live (WS Binance + fallback multi-sumber) |

## Live ticker (realtime)

Ticker di atas chat menampilkan 16 simbol dengan tingkat kebaruan berbeda
(dot berwarna = kualitas data, hover untuk keterangan):

| Simbol | Sumber | Kualitas |
|---|---|---|
| BTC/USDT, ETH/USDT | **WebSocket Binance** (miniTicker) → fallback REST Binance → CoinGecko → Coinbase | 🟢 live (tick-by-tick) |
| XAU/USD | gold-api.com, polling 30 detik | 🟡 polling |
| EUR/USD, USD/JPY, USD/CHF, AUD/USD, USD/CAD, NZD/USD, EUR/JPY, GBP/JPY | Frankfurter/ECB, polling 60 detik | 🔵 harian |
| S&P 500, Nikkei 225, FTSE 100, DAX 40, Hang Seng | Stooq, polling 60 detik | 🔵 harian |

Rantai WebSocket dicoba berurutan (masing-masing timeout 3,5 detik):
`stream.binance.com:9443` → `stream.binance.com:443` → `data-stream.binance.vision`
(mirror resmi Binance yang jarang kena geo-block). Jika semua gagal, otomatis
pindah ke REST polling, dan menandai chip sebagai **offline** bila semua sumber gagal.

## Fitur agen

### 🔒 Posisi terkunci (entry buy/sell + TP/SL)
Perintah: *"kunci posisi buy BTC"*, *"kunci posisi sell XAUUSD mode limit"*.

- Level dihitung dari **kondisi market**: volatilitas 24j (σ), support/resistance, trend & RSI
  - **SL** = di luar area invalidation (support/resistance) + buffer volatilitas, jarak min 0.8σ
  - **TP1 = 1.5R, TP2 = 2.5R** — dibatasi level lawan agar R:R tetap masuk akal
  - **Mode limit**: entry menarik di dekat support (buy) / resistance (sell)
- Level **dikunci permanen** di `.data/plans.json` — tidak bergerak walau harga berubah
- **Status live** (dievaluasi vs harga tiap 5 detik): `Menunggu entry → Aktif → TP1 / TP2 / SL`
- **🔒 Auto-close**: saat **SL atau TP2 tersentuh**, posisi **ditutup permanen**
  (`closedPrice`/`closedAt` dicatat, status dibekukan) → **toast di UI + notifikasi browser**
  (klik 🔔 untuk mengizinkan). TP1 hanya milestone parsial — posisi tetap menuju TP2
- **💵 DXY → level TP otomatis**: jarak TP disesuaikan **±10%** (±5% untuk indeks US)
  mengikuti sentimen dollar vs korelasi aset — emas/BTC/EURUSD (korelasi negatif), USDJPY
  (searah), indeks (lemah). Hasilnya ditampilkan sebagai `tpAdjust` + catatan di rationale
- Muncul sebagai panel kartu di atas chat (`GET /api/plans`)

### 💵 Konteks dolar (DXY)
DXY dihitung dari **keranjang resmi ICE** via kurs ECB (EUR 57,6% · JPY 13,6% · GBP 11,9% ·
CAD 9,1% · SEK 4,2% · CHF 3,6%) — plus sentimen bullish/bearish/neutral dari momentum 5/20 hari
dan implikasinya ke emas/crypto/forex. *(Stooq/DXY live diblokir → metode sintetis, jujur disebut
di catatan.)*

### 🧠 NewsIntelegence (sumber data utama live)
`getNewsIntelligence` mengambil data langsung dari situs Anda:
**https://qhusipitoyo-debug.github.io/NewsIntelegence** (file `data/*.json`, di-refresh cron ±15 menit, gratis tanpa key):

| Section | Data | File |
|---|---|---|
| `overview` (default) | Gabungan: sentimen + harga + event berikutnya | semua |
| `sentiment` | **Risk Composite**: crypto Fear & Greed, `goldDrivers` score/label (yield/DXY/fed/flows), implied rate Fed, ETF flows | `sentiment.json` |
| `calendar` | Event ekonomi mendatang (Actual/Forecast/Previous, waktu **WITA**, Importance 1–3) | `calendar.json` |
| `markets` | Snapshot harga XAU/BTC/ETH/forex/US500 + konsensus multi-provider + bar 1-menit | `markets.json` + `forex.json` + `indices.json` + `crypto.json` |

Setiap hasil menyertakan `generatedAt` + umur data (freshness) — bila stale/gagal, agen menyebutkannya
jujur. Analisa yang memakai data ini diberi atribusi *"Sumber: NewsIntelegence"*.

**🧠 Market Board (card UI)** — `components/NewsIntelBoard.tsx` + `GET /api/newsintel`:
panel di halaman utama yang menampilkan **semua 13 pair** NewsIntelegence (XAU, BTC, ETH, 9 forex,
US500) dikelompokkan per kelas aset, strip **Risk Composite** (Crypto F&G, Gold Drivers, DXY, US 10Y,
Fed implied, ETF flows), plus **3 event high-impact berikutnya** (WITA) — auto-refresh tiap 60 detik
dengan badge freshness & link ke situs sumber.

**📌 Overlay posisi di board** — posisi terkunci dari `/api/plans` ikut tampil **di dalam kartu
market yang sesuai** (pemetaan BTCUSDT→BTC/USD, XAUUSD→XAU/USD, ETHUSDT→ETH/USD, SPX→US500, dst.):
badge BUY/SELL + mode, **entry / SL / TP1 / TP2**, status live (Menunggu entry/Aktif/TP1/TP2/SL),
kartu ber-border biru bila punya posisi aktif, posisi ditutup tampil redup. Header menampilkan
jumlah posisi terkunci; posisi di luar pair board (mis. DJI/NDX) disebut di footer. Refresh 15 detik.

### 📅 Kalender makro & 📰 berita katalis
- `getEconomicCalendar` — event High-impact minggu ini (CPI, NFP, FOMC… dalam WIB, forecast &
  previous) dari ForexFactory; otomatis melihat **minggu depan** bila minggu ini sudah habis;
  cache 10 menit (hindari rate-limit 429)
- `getNewsImpact` — topik berita via Google News RSS, **default "Anthropic IPO"** — untuk menilai
  dampak katalis mikro ke sentimen risk-on/off indeks & crypto

### 🤝 Multi-Agent Swarm (terinspirasi moon-dev-ai-agents)
Tool `runAgentDebate` menjalankan 4 agent yang saling berinteraksi lewat data riil (pola peran
terinspirasi [moon-dev-ai-agents](https://github.com/yolojewjitsu/moon-dev-ai-agents): risk/sentiment/chart,
dipetakan ke sumber data kita):
1. **MacroCalendarAgent** — DXY/yield/Fed + kalender high-impact (NewsIntelegence)
2. **SentimentFlowAgent** — Crypto Fear&Greed, goldDrivers, ETF flows (NewsIntelegence)
3. **TechnicalAgent** — harga/RSI/SMA/EMA/SR/volatilitas
4. **RiskDecisionAgent** — debat Bull vs Bear, cek konflik, keputusan BUY/SELL/NO-TRADE + skenario + invalidasi

Hasilnya juga menyertakan `dataQuality` (harga live/simulasi + umur data NewsIntelegence) dan
daftar `limitations` (mis. forex/indeks memakai data harian, index selain US500 tanpa data
NewsIntelegence, event high-impact terdekat) agar validitas analisa transparan.

Semua angka dari tool live (bukan karangan). Trigger: *"Analisa tim multi-agent BTC (proyeksi)"*.

### Alur pertanyaan → tool (mode demo tanpa API key)
| Pertanyaan contoh | Tool yang dipanggil |
|---|---|
| "analisis BTC" | `getMarketSnapshot` + `getMarketSessions` |
| "kunci posisi buy BTC" | `lockTradePlan` + `getDollarContext` |
| "daftar posisi saya" | `listTradePlans` |
| "sentimen dolar / DXY" | `getDollarContext` |
| "event ekonomi minggu ini" | `getEconomicCalendar` |
| "dampak IPO Anthropic" | `getNewsImpact` |
| "sentimen pasar dari NewsIntelegence" | `getNewsIntelligence` (sentiment) |
| "kalender ekonomi dari NewsIntelegence" | `getNewsIntelligence` (calendar) |
| "harga pasar di NewsIntelegence" | `getNewsIntelligence` (markets) |
| "ringkasan data NewsIntelegence" | `getNewsIntelligence` (overview) |

## Contoh pertanyaan

- "Analisis BTC sekarang"
- "Emas XAU/USD lagi overbought gak?"
- "EUR/USD hari ini bagaimana?"
- "S&P 500 trend-nya bullish atau bearish?"
- "Kapan sesi London dan New York buka (WIB)?"
- "Kunci posisi buy BTC dengan TP dan SL" → membuat posisi terkunci
- "Kunci posisi sell XAUUSD mode limit"
- "Cek daftar posisi saya" → status TP/SL live
- "Gimana sentimen dolar dan DXY sekarang?"
- "Ada event ekonomi penting minggu ini gak?"
- "Gimana dampak berita IPO Anthropic?"
- "Gimana sentimen pasar dari NewsIntelegence?"
- "Kalender ekonomi dari NewsIntelegence dong"
- "Harga pasar di NewsIntelegence gimana?"
- "Beri aku ringkasan data NewsIntelegence lengkap"

## ⏰ Cron monitor 24/7 + notifikasi (real-time di latar belakang)

Tanpa cron, status posisi hanya dievaluasi saat ada yang membuka halaman. Dengan endpoint
`/api/cron/monitor`, server memantau **sendiri** walau tidak ada browser terbuka:

1. Semua posisi terkunci dievaluasi terhadap harga live → auto-close **SL/TP2**, **auto-expire**,
   dan perubahan status (`waiting-entry → active → tp1-hit → …`).
2. Event **High-impact** mendatang dari NewsIntelegence dicek; diingatkan bila rilis
   ≤ `EVENT_LEAD_MINUTES` (default 60 menit).
3. Notifikasi dikirim ke kanal yang env-nya diisi (Telegram / webhook / email).
4. State dedupe disimpan di KV (`trading-agent:notify-state`, atau `NOTIFY_STATE_KV_KEY`),
   fallback file lokal `.data/notify-state.json` — alert tidak dikirim dua kali.

### Env yang perlu diisi (Vercel → Project → Settings → Environment Variables)
| Env | Fungsi |
|---|---|
| `CRON_SECRET` | Rahasia endpoint. Vercel Cron otomatis mengirim `Authorization: Bearer <CRON_SECRET>`. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Notifikasi Telegram (buat bot via @BotFather; chat id bisa didapat dari @userinfobot). Bisa beberapa chat id dipisah koma. |
| `NOTIFY_WEBHOOK_URL` | Webhook generik (Discord/Slack/Google Chat/server sendiri). |
| `RESEND_API_KEY`, `NOTIFY_EMAIL_TO` (+ opsional `NOTIFY_EMAIL_FROM`) | Email via Resend. |
| `EVENT_LEAD_MINUTES` | Jendela peringatan event high-impact (5–240 menit, default 60). |

Minimal isi **satu** kanal notifikasi; tanpa kanal, cron tetap mengevaluasi posisi & menutup
posisi SL/TP2/expired, hanya tidak mengirim pesan.

### Jadwal
- `vercel.json` berisi cron harian `0 0 * * *` (aman untuk paket **Hobby** Vercel — Hobby hanya
  mengizinkan cron 1×/hari; ekspresi lebih rapat ditolak saat deploy).
- **Tiap 5 menit / tiap menit**:
  - Paket Vercel **Pro**: ubah `vercel.json` → `"schedule": "*/5 * * * *"` (atau `"* * * * *"`), redeploy.
  - Paket **Hobby**: pakai cron eksternal gratis (mis. cron-job.org) yang memanggil
    `https://<domain-anda>/api/cron/monitor?secret=<CRON_SECRET>` tiap 5 menit, atau
    `...&lead=60`.

### Tes / pratinjau
```bash
# pratinjau alert tanpa mengirim notifikasi & tanpa mengubah state
curl "https://<domain>/api/cron/monitor?dryRun=1&secret=<CRON_SECRET>"
# jalankan sungguhan (kirim notifikasi)
curl "https://<domain>/api/cron/monitor?secret=<CRON_SECRET>"
```
Respons JSON berisi `plans`, `events`, `alerts`, `message`, `notifications` (status per kanal),
`stateUpdated`, dan `errors`.

> Catatan: cron tetap berupa pengecekan berkala (bukan tick per detik). Semakin rapat jadwalnya
> (mis. tiap menit di Pro), semakin cepat TP/SL/expiry terdeteksi. Semua tetap bukan nasihat keuangan.

## Catatan

- Loop tool dibatasi `stopWhen: stepCountIs(4)` agar hemat token.
- Jika semua sumber data gagal (offline), tool menandai `source: "simulated"` dan
  agen akan menyebutnya secara eksplisit.
- **Ini bukan nasihat keuangan.** Data publik bukan data real-time berlisensi.

## Upgrade ide berikutnya

- Tambah tool: `placeOrder` (paper trading), `alertPrice`, `portfolio`
- Sambungkan ke Vercel AI Gateway (`AI_GATEWAY_API_KEY`) untuk 100+ model tanpa ganti kode
- Tambah `@ai-sdk/react` generative UI (chart React dari data tool)
