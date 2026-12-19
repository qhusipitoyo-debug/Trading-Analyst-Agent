import { createAgentUIStreamResponse } from 'ai';
import { tradingAgent } from '../../../lib/agent';

// Endpoint chat: menerima UI messages dari useChat() lalu menjalankan
// ToolLoopAgent (loop tool otomatis) dan streaming balasannya ke browser.
export async function POST(req: Request) {
  const { messages } = await req.json();

  return createAgentUIStreamResponse({
    agent: tradingAgent,
    uiMessages: messages,
  });
}
