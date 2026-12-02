import type { Metadata, Viewport } from 'next';
import { Archivo, Permanent_Marker } from 'next/font/google';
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

// Names on the party name tags, written in marker.
const marker = Permanent_Marker({
  subsets: ['latin'],
  weight: '400',
  display: 'swap',
  variable: '--font-permanent-marker',
});

export const metadata: Metadata = {
  title: 'Retards Against Sanity',
  description: 'A free party card game for terrible people. Play in your browser with friends.',
};

export const viewport: Viewport = {
  themeColor: '#2339e3',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${archivo.variable} ${marker.variable}`}>
      <body className="min-h-dvh font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
