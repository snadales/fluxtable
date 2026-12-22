import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: process.env.NEXT_PUBLIC_APP_NAME || 'FluxTable',
    short_name: process.env.NEXT_PUBLIC_APP_NAME || 'FluxTable',
    lang: 'es',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#F7F8FA',
    theme_color: '#1D5BD8',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
