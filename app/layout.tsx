import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Trading Analyst Agent — AI SDK Demo',
  description:
    'Agen analisis market gold, BTC, forex & indeks yang dibangun dengan Vercel AI SDK (ToolLoopAgent).',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
