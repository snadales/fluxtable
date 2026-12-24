import type { Metadata, Viewport } from 'next';
import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './globals.css';
import { EnvBanner } from '@/components/env-banner';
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
      <body className="min-h-screen bg-bg text-ink antialiased">
        <RegisterPwa />
        <EnvBanner />
        {children}
      </body>
    </html>
  );
}
