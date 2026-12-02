import type { Metadata, Viewport } from 'next';
import { Archivo } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';

// One family, used expressively: the width axis runs from condensed labels
// to the ultra-expanded wordmark.
const archivo = Archivo({
  subsets: ['latin'],
  display: 'swap',
  axes: ['wdth'],
  variable: '--font-archivo',
});

export const metadata: Metadata = {
  title: 'Retards Against Sanity',
  description: 'A free party card game for terrible people. Play in your browser with friends.',
};

export const viewport: Viewport = {
  themeColor: '#2340e8',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={archivo.variable}>
      <body className="min-h-dvh font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
