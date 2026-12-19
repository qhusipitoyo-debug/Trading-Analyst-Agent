// Model demo (MockLanguageModelV4 dari `ai/test`) — dipakai jika belum ada API key.
// Model "palsu" ini tetap menjalankan loop tool SUNGGUHAN:
//   langkah 1: memilih tool berdasarkan topik pertanyaan (posisi/DXY/makro/berita/market)
//   langkah 2: membaca hasil tool lalu menyusun jawaban terformat.
// Data yang dianalisis TETAP data asli dari API gratis.

import { MockLanguageModelV4 } from 'ai/test';
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from '@ai-sdk/provider';
import { resolveSymbol } from './market';

const USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 150, noCache: 150, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 100, text: 100, reasoning: undefined },
};

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function lastUserText(options: LanguageModelV4CallOptions): string {
  for (let i = options.prompt.length - 1; i >= 0; i--) {
    const msg = options.prompt[i];
    if (msg.role === 'user') {
      return msg.content
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
    }
  }
  return '';
}

function hasToolResults(options: LanguageModelV4CallOptions): boolean {
  return options.prompt.some((m) => m.role === 'tool' && m.content.length > 0);
}

function findToolResult(options: LanguageModelV4CallOptions, name: string): any {
  for (const m of options.prompt) {
    if (m.role !== 'tool') continue;
    for (const part of m.content) {
      if (part.type === 'tool-result' && part.toolName === name) {
        const out = part.output as { type: string; value?: unknown };
        return out.type === 'json' || out.type === 'text' ? out.value : null;
      }
    }
  }
  return null;
}

function fmt(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Math.abs(n) < 2) return n.toFixed(4);
  return n.toFixed(digits);
}

// ---------------------------------------------------------------------------
// Routing topik → tool (langkah 1)
// ---------------------------------------------------------------------------

type Route = 'trade' | 'list' | 'dollar' | 'macro' | 'news' | 'market';

function routeOf(text: string): Route {
  const t = text.toLowerCase();
  if (/daftar posisi|posisi saya|list posisi|cek posisi|open posisi|posisi terkunci/.test(t))
    return 'list';
  if (/kunci|lock|entry|\bbuy\b|\bsell\b|\blong\b|\bshort\b|take profit|stop loss|\btp\b|\bsl\b|posisi/.test(t))
    return 'trade';
  if (/ipo|anthropic|berita|\bnews\b|headline/.test(t)) return 'news';
  if (/ekonomi|kalender|event|cpi|fomc|nfp|inflasi|suku bunga|makro|macro/.test(t)) return 'macro';
  if (/dolar|dollar|dxy/.test(t)) return 'dollar';
  return 'market';
}

function buildToolCalls(text: string): LanguageModelV4Content[] {
  const t = text.toLowerCase();
  switch (routeOf(text)) {
    case 'list':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_list',
          toolName: 'listTradePlans',
          input: '{}',
        },
      ];
    case 'trade': {
      const direction = /\bsell\b|\bshort\b/.test(t)
        ? 'sell'
        : /\bbuy\b|\blong\b/.test(t)
          ? 'buy'
          : 'auto';
      const mode = /\blimit\b/.test(t) ? 'limit' : 'market';
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_plan',
          toolName: 'lockTradePlan',
          input: JSON.stringify({
            symbol: resolveSymbol(text).id,
            direction,
            mode,
          }),
        },
        {
          type: 'tool-call',
          toolCallId: 'c_dollar',
          toolName: 'getDollarContext',
          input: '{}',
        },
      ];
    }
    case 'news':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_news',
          toolName: 'getNewsImpact',
          input: JSON.stringify({
            topic: /anthropic/.test(t) ? 'Anthropic IPO' : 'bitcoin crypto market',
          }),
        },
      ];
    case 'macro':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_macro',
          toolName: 'getEconomicCalendar',
          input: JSON.stringify({ impact: 'High' }),
        },
      ];
    case 'dollar':
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_dxy',
          toolName: 'getDollarContext',
          input: '{}',
        },
      ];
    default:
      return [
        {
          type: 'tool-call',
          toolCallId: 'c_snap',
          toolName: 'getMarketSnapshot',
          input: JSON.stringify({ symbol: resolveSymbol(text).id }),
        },
        {
          type: 'tool-call',
          toolCallId: 'c_sess',
          toolName: 'getMarketSessions',
          input: '{}',
        },
      ];
  }
}

// ---------------------------------------------------------------------------
// Penyusun jawaban (langkah 2)
// ---------------------------------------------------------------------------

function verdictFrom(s: any): { trend: string; bias: string; note: string } {
  const i = s.indicators;
  const above = s.price > i.sma20;
  const above50 = s.price > i.sma50;
  const golden = i.sma20 > i.sma50;
  let trend = 'datar/sideways';
  if (above && above50 && golden) trend = 'uptrend (bullish)';
  else if (!above && !above50 && !golden) trend = 'downtrend (bearish)';
  else if (above !== above50) trend = 'berpotensi pembalikan (mixed)';

  let bias = 'netral';
  if (i.rsi14 >= 70) bias = 'overbought — hati-hati koreksi';
  else if (i.rsi14 <= 30) bias = 'oversold — berpotensi pantulan';
  else if (i.rsi14 >= 55) bias = 'bullish (momentum masih ke atas)';
  else if (i.rsi14 <= 45) bias = 'bearish (momentum masih ke bawah)';

  const note = golden
    ? 'SMA20 di atas SMA50 (golden-cross) — tekanan beli dominan.'
    : 'SMA20 di bawah SMA50 (death-cross) — tekanan jual dominan.';
  return { trend, bias, note };
}

function buildAnalysis(snapshot: any, sessions: any): string {
  const v = verdictFrom(snapshot);
  const i = snapshot.indicators;
  const openSessions =
    sessions?.sessions?.filter((s: any) => s.open).map((s: any) => s.name).join(', ') ||
    'tidak ada';
  const src = snapshot.source === 'live' ? 'live' : 'simulasi (offline)';
  return [
    `📊 **Analisis ${snapshot.name} (${snapshot.display})** — mode demo (tanpa API key)`,
    '',
    `**Harga:** ${fmt(snapshot.price)} ${snapshot.currency}  |  **24j:** ${
      i.changePct >= 0 ? '+' : ''
    }${fmt(i.changePct)}%  |  **Sumber data:** ${src}`,
    '',
    '**Indikator teknikal:**',
    `- RSI(14): ${fmt(i.rsi14, 1)} → ${v.bias}`,
    `- SMA20: ${fmt(i.sma20)} | SMA50: ${fmt(i.sma50)} | EMA20: ${fmt(i.ema20)}`,
    `- Harga ${snapshot.price > i.sma20 ? 'di atas' : 'di bawah'} SMA20 → ${v.trend}`,
    `- Volatilitas: ±${fmt(i.volatilityPct)}% (24j) | Support: ${fmt(
      i.support,
    )} | Resistance: ${fmt(i.resistance)}`,
    '',
    `**Kesimpulan:** ${v.trend} jangka pendek. ${v.note}`,
    '',
    `**Sesi pasar terbuka sekarang:** ${openSessions}`,
    '',
    '💡 *Untuk analisis berbasis LLM yang lebih adaptif, tambahkan `OPENAI_API_KEY` di `.env.local`.*',
    '',
    '⚠️ *Ini bukan nasihat keuangan. Trading berisiko tinggi — lakukan riset mandiri.*',
  ].join('\n');
}

const PLAN_STATUS: Record<string, string> = {
  'waiting-entry': 'Menunggu entry',
  active: 'Aktif',
  'tp1-hit': '✅ TP1 tercapai',
  'tp2-hit': '✅ TP2 tercapai',
  'sl-hit': '❌ SL tersentuh',
};

function formatPlan(p: any): string {
  if (!p) return '';
  const long = p.direction === 'buy';
  const head = [
    `📋 **Posisi Terkunci #${p.id} — ${long ? 'BUY' : 'SELL'} ${p.display} (${
      p.mode === 'limit' ? 'limit' : 'market'
    })**`,
    '',
    `- **Entry:** ${fmt(p.entry)} | **SL:** ${fmt(p.sl)} (R:R 1:${p.rr1})`,
    `- **TP1:** ${fmt(p.tp1)} (R:R 1:${p.rr1}) | **TP2:** ${fmt(p.tp2)} (R:R 1:${p.rr2})`,
    `- **Status:** ${p.closed ? '🔒 DITUTUP' : PLAN_STATUS[p.status] ?? p.status} · Harga kini: ${
      p.lastPrice != null ? fmt(p.lastPrice) : '-'
    }`,
  ];
  if (p.closed) {
    head.push(
      `- **Auto-close:** ${p.closedReason === 'sl' ? 'SL tersentuh' : 'TP2 tercapai'} @ ${fmt(
        p.closedPrice ?? 0,
      )} pada ${p.closedAt}`,
    );
  }
  head.push(
    `- **Kondisi saat kunci:** ${p.context?.bias ?? '-'}, RSI ${
      p.context?.rsi14 ?? '-'
    }, sentimen dolar: ${p.context?.dollarSentiment ?? 'n/a'}${
      p.tpAdjust && Math.abs(p.tpAdjust - 1) > 0.001
        ? `, TP disesuaikan ${p.tpAdjust > 1 ? '+' : ''}${Math.round(
            (p.tpAdjust - 1) * 100,
          )}% oleh DXY`
        : ''
    }`,
    '',
    `> ${p.rationale}`,
    '',
    p.closed
      ? 'Posisi sudah **ditutup otomatis** — buat posisi baru bila ingin setup berikutnya.'
      : '🔒 **Level dikunci permanen** (tidak ikut bergerak). Auto-close saat SL/TP2 tersentuh. Tanya "daftar posisi" untuk cek status terkini.',
  );
  return head.join('\n');
}

function formatDollar(d: any): string {
  if (!d || d.error) return `💵 Konteks dolar tidak tersedia (${d?.reason ?? 'error'}).`;
  return [
    `💵 **Konteks Dolar — DXY ${fmt(d.value)}** (per ${d.asOf})`,
    `- Sentimen dollar: **${d.sentiment.toUpperCase()}** | 5 hari: ${
      d.change5dPct >= 0 ? '+' : ''
    }${fmt(d.change5dPct)}% | 20 hari: ${d.change20dPct >= 0 ? '+' : ''}${fmt(d.change20dPct)}%`,
    `- Seri 10 hari: ${d.seriesLast10.join(' → ')}`,
    '',
    `**Implikasi:** ${d.implication}`,
    '',
    `*${d.note}*`,
  ].join('\n');
}

function formatCalendar(cal: any): string {
  if (!cal?.ok) return `📅 Kalender makro tidak tersedia (${cal?.reason ?? 'error'}).`;
  if (cal.events.length === 0) return `📅 **Kalender makro:** ${cal.note}`;
  const lines = cal.events.map(
    (e: any) =>
      `- **${e.dateWIB}** · ${e.country} — ${e.title} (F: ${e.forecast} | P: ${
        e.previous
      }) [${e.impact}]`,
  );
  return [
    '📅 **Kalender Makro — Event High-impact (WIB)**',
    '',
    ...lines,
    '',
    `**Implikasi:** ${cal.note}`,
    '',
    `*Sumber: ${cal.source}*`,
  ].join('\n');
}

function formatNews(n: any): string {
  if (!n?.ok) return `📰 Berita tidak tersedia (${n?.reason ?? 'error'}).`;
  if (n.items.length === 0) return `📰 Tidak ada hasil berita untuk "${n.topic}".`;
  const lines = n.items.map((it: any, i: number) => `${i + 1}. ${it.title} — *${it.source}*`);
  return [
    `📰 **Berita Terbaru: "${n.topic}"**`,
    '',
    ...lines,
    '',
    `**Implikasi:** ${n.note}`,
    '',
    `*Sumber: ${n.source}*`,
  ].join('\n');
}

function formatPlans(res: any): string {
  const plans = res?.plans ?? [];
  if (plans.length === 0) {
    return [
      '📋 **Daftar Posisi Terkunci:** belum ada.',
      '',
      'Contoh perintah: *"kunci posisi buy BTC"* atau *"kunci posisi sell XAUUSD limit"*.',
    ].join('\n');
  }
  const lines = plans.map(
    (p: any) =>
      `- #${p.id} **${p.direction.toUpperCase()} ${p.display}** (${p.mode}) — Entry ${fmt(
        p.entry,
      )} / SL ${fmt(p.sl)} / TP1 ${fmt(p.tp1)} → **${PLAN_STATUS[p.status] ?? p.status}** (harga ${fmt(
        p.lastPrice ?? 0,
      )})${p.closed ? ` 🔒 ditutup ${p.closedReason === 'sl' ? '(SL)' : '(TP2)'}` : ''}`,
  );
  return ['📋 **Daftar Posisi Terkunci**', '', ...lines].join('\n');
}

function buildFinal(options: LanguageModelV4CallOptions): string {
  const sections: string[] = [];

  const planRes = findToolResult(options, 'lockTradePlan');
  const dollar = findToolResult(options, 'getDollarContext');
  const calendar = findToolResult(options, 'getEconomicCalendar');
  const news = findToolResult(options, 'getNewsImpact');
  const listRes = findToolResult(options, 'listTradePlans');
  const snapshot = findToolResult(options, 'getMarketSnapshot');
  const sessions = findToolResult(options, 'getMarketSessions');

  if (planRes) {
    sections.push(
      planRes.ok === false
        ? `⚠️ Gagal mengunci posisi: ${planRes.reason}`
        : formatPlan(planRes.plan),
    );
    if (dollar) sections.push(formatDollar(dollar));
  } else if (listRes) {
    sections.push(formatPlans(listRes));
  } else if (news) {
    sections.push(formatNews(news));
  } else if (calendar) {
    sections.push(formatCalendar(calendar));
  } else if (dollar) {
    sections.push(formatDollar(dollar));
  } else if (snapshot) {
    sections.push(buildAnalysis(snapshot, sessions));
  } else {
    sections.push('Maaf, data tidak tersedia. Coba lagi ya.');
  }

  return sections.join('\n\n---\n\n');
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

function contentFor(options: LanguageModelV4CallOptions): LanguageModelV4Content[] {
  return hasToolResults(options)
    ? [{ type: 'text', text: buildFinal(options) }]
    : buildToolCalls(lastUserText(options));
}

/** Buat model demo. Mode streaming dipakai oleh ToolLoopAgent untuk UI. */
export function createDemoModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    provider: 'demo',
    modelId: 'demo-trading-analyst',
    doStream: async (options: LanguageModelV4CallOptions) => {
      const content = contentFor(options);
      const isFinal = content[0].type === 'text';

      const parts: LanguageModelV4StreamPart[] = [
        { type: 'stream-start', warnings: [] },
        { type: 'response-metadata', modelId: 'demo-trading-analyst' },
      ];

      if (isFinal) {
        const text = (content[0] as { type: 'text'; text: string }).text;
        parts.push({ type: 'text-start', id: 't1' });
        const chunks = text.match(/[\s\S]{1,24}/g) ?? [];
        const stream = new ReadableStream<LanguageModelV4StreamPart>({
          async start(controller) {
            for (const p of parts) controller.enqueue(p);
            for (const chunk of chunks) {
              controller.enqueue({ type: 'text-delta', id: 't1', delta: chunk });
              await sleep(10);
            }
            controller.enqueue({ type: 'text-end', id: 't1' });
            controller.enqueue({
              type: 'finish',
              usage: USAGE,
              finishReason: { unified: 'stop', raw: undefined },
            });
            controller.close();
          },
        });
        return { stream };
      }

      for (const c of content) parts.push(c as LanguageModelV4StreamPart);
      parts.push({
        type: 'finish',
        usage: USAGE,
        finishReason: { unified: 'tool-calls', raw: undefined },
      });
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      });
      return { stream };
    },
    doGenerate: async (options: LanguageModelV4CallOptions) => {
      const content = contentFor(options);
      const isFinal = content[0].type === 'text';
      return {
        content,
        finishReason: isFinal
          ? { unified: 'stop', raw: undefined }
          : { unified: 'tool-calls', raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    },
  });
}
