import type { Metadata, Viewport } from 'next';
import './globals.css';
import { RegisterPwa } from '@/components/pwa/register';

const appName = process.env.NEXT_PUBLIC_APP_NAME || 'FluxTable';
const appOrg = process.env.NEXT_PUBLIC_APP_ORG ? ` | ${process.env.NEXT_PUBLIC_APP_ORG}` : '';
const tagline = process.env.NEXT_PUBLIC_APP_TAGLINE || 'Plataforma de Datos & BI';

export const metadata: Metadata = {
  title: `${appName} · ${tagline}${appOrg}`,
  description: 'Plataforma unificada de datos colaborativos, analytics y dashboards de alto rendimiento',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: appName },
  icons: {
    apple: '/apple-touch-icon.png',
    icon: process.env.NEXT_PUBLIC_APP_FAVICON_URL || '/favicon.svg',
  },
};

export const viewport: Viewport = { themeColor: '#1D5BD8', viewportFit: 'cover' };

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-bg text-ink antialiased">
        <RegisterPwa />
        {children}
      </body>
    </html>
  );
}
