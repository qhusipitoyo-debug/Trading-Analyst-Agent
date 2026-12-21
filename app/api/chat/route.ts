import { createAgentUIStreamResponse } from 'ai';
import { generalAgent, tradingAgent } from '../../../lib/agent';
import { isTradingTopic } from '../../../lib/mock-model';

// Endpoint chat: menerima UI messages dari useChat() lalu menjalankan agent.
// Tanpa OPENAI_API_KEY:
//   • topik market/posisi → agen trading (tool market sungguhan, model demo)
//   • pertanyaan umum     → AI gratis (generalAgent, tanpa tool)
type UIPart = { type?: string; text?: string };
type UIMessageLike = { role?: string; parts?: UIPart[]; content?: string };

function textOf(m: UIMessageLike): string {
  if (Array.isArray(m.parts)) {
    return m.parts
      .filter((p) => p.type === 'text')
      .map((p) => p.text ?? '')
      .join(' ');
  }
  return typeof m.content === 'string' ? m.content : '';
}

function lastUserText(messages: UIMessageLike[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') return textOf(messages[i]);
  }
  return '';
}

/** Buang part tool/file dari riwayat agar aman dikirim ke model tanpa tool. */
function textOnlyMessages(messages: UIMessageLike[]): UIMessageLike[] {
  return messages
    .map((m) => ({
      ...m,
      parts: (m.parts ?? []).filter((p) => p.type === 'text' && (p.text ?? '').trim() !== ''),
    }))
    .filter((m) => (m.parts?.length ?? 0) > 0);
}

export async function POST(req: Request) {
  const { messages } = await req.json();
  const list: UIMessageLike[] = Array.isArray(messages) ? messages : [];
  const text = lastUserText(list);

  const useGeneral =
    generalAgent != null && !process.env.OPENAI_API_KEY && !isTradingTopic(text);

  if (useGeneral && generalAgent) {
    return createAgentUIStreamResponse({
      agent: generalAgent,
      uiMessages: textOnlyMessages(list),
      onError: (error) => {
        console.error('[generalAgent] AI gratis gagal:', error);
        return (
          'AI gratis sedang tidak tersedia (limit/kuota provider). Coba lagi sebentar, ' +
          'atau isi FREE_AI_BASE_URL/FREE_AI_MODEL dengan provider gratis lain ' +
          '(Groq, Gemini, OpenRouter, atau Ollama lokal).'
        );
      },
    });
  }

  return createAgentUIStreamResponse({
    agent: tradingAgent,
    uiMessages: messages,
  });
}
