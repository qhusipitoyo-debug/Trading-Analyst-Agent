'use client';

import { useChat } from '@ai-sdk/react';
import { useState } from 'react';

const QUICK_PROMPTS = [
  'Analisis BTC sekarang',
  'Gimana kondisi Emas XAU/USD?',
  'EUR/USD hari ini bagaimana?',
  'S&P 500 lagi bullish gak?',
  'Kapan sesi London buka (WIB)?',
];

export default function Chat({ demoMode }: { demoMode: boolean }) {
  const { messages, sendMessage, status, error, stop } = useChat();
  const [input, setInput] = useState('');
  const busy = status === 'submitted' || status === 'streaming';

  function submit(text: string) {
    const value = text.trim();
    if (!value || busy) return;
    sendMessage({ text: value });
    setInput('');
  }

  return (
    <>
      {demoMode && (
        <div className="banner">
          <b>Mode demo (tanpa API key).</b> Model AI dijalankan oleh{' '}
          <code>MockLanguageModelV4</code>, tetapi <b>data market tetap data asli</b>{' '}
          dari API gratis (Binance/Coinbase, gold-api, Frankfurter, Stooq) — loop tool
          sungguhan berjalan. Tambahkan <code>OPENAI_API_KEY</code> di{' '}
          <code>.env.local</code> untuk beralih ke model LLM asli.
        </div>
      )}

      <div className="chips">
        {QUICK_PROMPTS.map((q) => (
          <button key={q} className="chip" onClick={() => submit(q)} disabled={busy}>
            {q}
          </button>
        ))}
      </div>

      <div className="messages">
        {messages.length === 0 && (
          <div className="status">
            Tanya apa saja tentang market — mis. &quot;analisis emas&quot;, &quot;BTC
            long atau short?&quot;, &quot;jam berapa sesi New York?&quot;
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} style={{ display: 'contents' }}>
            {m.parts.map((part, i) => {
              if (part.type === 'text') {
                return (
                  <div
                    key={i}
                    className={`msg ${m.role === 'user' ? 'user' : 'assistant'}`}
                  >
                    {part.text}
                  </div>
                );
              }
              if (part.type.startsWith('tool-')) {
                const p = part as any;
                const done = p.state === 'output-available';
                const label =
                  p.state === 'output-error'
                    ? `${p.toolName}: error`
                    : done
                      ? `${p.toolName}: data diterima ✓`
                      : `${p.toolName}: memanggil…`;
                return (
                  <div key={i} className="tool">
                    <span className="dot">⚙</span> {label}
                  </div>
                );
              }
              return null;
            })}
          </div>
        ))}
        {status === 'submitted' && (
          <div className="status">Agen sedang menganalisis…</div>
        )}
        {error && <div className="error">Error: {error.message}</div>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={busy ? 'Menunggu jawaban…' : 'Tulis pertanyaan market…'}
          disabled={busy}
        />
        {busy ? (
          <button type="button" onClick={() => stop()}>
            Stop
          </button>
        ) : (
          <button type="submit">Kirim</button>
        )}
      </form>
    </>
  );
}
