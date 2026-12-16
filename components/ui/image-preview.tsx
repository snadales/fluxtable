'use client';

import React, { useState } from 'react';
import { X, ChevronLeft, ChevronRight, ExternalLink, Image as ImageIcon } from 'lucide-react';

const IMG_EXT_RE = /\.(?:jpe?g|png|webp|gif|avif|svg)(?:\?.*)?$/i;
const IMG_CDN_RE = /(?:cdnx\.jumpseller\.com\/.+\/image\/|mlstatic\.com\/|cdn\.shopify\.com\/|images\.unsplash\.com\/|\/thumb\/\d+\/\d+)/i;
const IMG_FIELD_RE = /(?:imagen|foto|photo|image|avatar|logo|portada|gallery|galeria)/i;

export function extractImageUrls(rawValue: unknown, fieldName?: string): string[] {
  if (rawValue === null || rawValue === undefined) return [];
  const str = String(rawValue).trim();
  if (!str || !str.includes('http')) return [];
  const isImageField = fieldName ? IMG_FIELD_RE.test(fieldName) : false;
  const tokens = str
    .split(/[\n\r,|]+/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\/\S+$/i.test(s));

  const urls: string[] = [];
  for (const u of tokens) {
    if (isImageField || IMG_EXT_RE.test(u) || IMG_CDN_RE.test(u)) {
      if (!urls.includes(u)) urls.push(u);
    }
  }
  return urls;
}

export function isWebUrl(rawValue: unknown): boolean {
  if (typeof rawValue !== 'string') return false;
  const s = rawValue.trim();
  return /^https?:\/\/\S+$/i.test(s) && !s.includes('\n');
}

interface LightboxProps {
  urls: string[];
  initialIndex?: number;
  title?: string;
  onClose: () => void;
}

export const ImageLightbox: React.FC<LightboxProps> = ({ urls, initialIndex = 0, title, onClose }) => {
  const [idx, setIdx] = useState(initialIndex);
  const current = urls[idx] || urls[0];

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="relative max-w-4xl w-full bg-surface rounded-xl border border-line shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-line bg-surface-sunken/50">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-accent shrink-0" />
            <span className="text-xs font-medium text-ink truncate">{title || 'Vista previa'}</span>
            <span className="text-[11px] font-mono text-ink-3 shrink-0">
              {idx + 1} / {urls.length}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <a
              href={current}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 rounded-md text-ink-2 hover:text-accent hover:bg-accent/10 transition-colors"
              title="Abrir imagen original"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-ink-2 hover:text-ink hover:bg-surface-sunken transition-colors"
              title="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="relative flex items-center justify-center bg-black/5 dark:bg-black/40 min-h-[360px] max-h-[70vh] p-4">
          {urls.length > 1 && (
            <button
              type="button"
              onClick={() => setIdx((i) => (i - 1 + urls.length) % urls.length)}
              className="absolute left-3 p-2 rounded-full bg-surface/90 border border-line text-ink hover:bg-surface shadow-md"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <img
            src={current}
            alt={title || 'Foto producto'}
            referrerPolicy="no-referrer"
            className="max-h-[64vh] max-w-full object-contain rounded-lg"
          />
          {urls.length > 1 && (
            <button
              type="button"
              onClick={() => setIdx((i) => (i + 1) % urls.length)}
              className="absolute right-3 p-2 rounded-full bg-surface/90 border border-line text-ink hover:bg-surface shadow-md"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {urls.length > 1 && (
          <div className="flex items-center gap-2 px-4 py-2.5 overflow-x-auto border-t border-line bg-surface">
            {urls.map((u, i) => (
              <button
                key={u + i}
                type="button"
                onClick={() => setIdx(i)}
                className={`shrink-0 w-12 h-12 rounded-md overflow-hidden border-2 transition-all ${
                  i === idx ? 'border-accent ring-2 ring-accent/30' : 'border-transparent opacity-70 hover:opacity-100'
                }`}
              >
                <img
                  src={u}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const CellImageThumbs: React.FC<{ urls: string[]; title?: string }> = ({ urls, title }) => {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const shown = urls.slice(0, 3);
  const extra = urls.length - shown.length;

  return (
    <>
      <div className="flex items-center gap-1.5 py-0.5" onClick={(e) => e.stopPropagation()}>
        {shown.map((u, i) => (
          <button
            key={u + i}
            type="button"
            onClick={() => setOpenIdx(i)}
            className="w-8 h-8 rounded border border-line overflow-hidden bg-surface-sunken shrink-0 hover:ring-2 hover:ring-accent transition-all"
            title="Ver foto ampliada"
          >
            <img
              src={u}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </button>
        ))}
        {extra > 0 && (
          <button
            type="button"
            onClick={() => setOpenIdx(0)}
            className="px-1.5 py-0.5 rounded bg-surface-sunken border border-line text-[10px] font-mono text-ink-2 hover:text-accent"
            title={`Ver las ${urls.length} fotos`}
          >
            +{extra}
          </button>
        )}
      </div>
      {openIdx !== null && (
        <ImageLightbox urls={urls} initialIndex={openIdx} title={title} onClose={() => setOpenIdx(null)} />
      )}
    </>
  );
};

export const DrawerImageGallery: React.FC<{ urls: string[]; title?: string }> = ({ urls, title }) => {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  if (!urls.length) return null;

  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-ink-2 uppercase tracking-wide">
            Fotos ({urls.length})
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {urls.slice(0, 9).map((u, i) => (
            <button
              key={u + i}
              type="button"
              onClick={() => setOpenIdx(i)}
              className="aspect-square rounded-lg border border-line overflow-hidden bg-surface-sunken hover:ring-2 hover:ring-accent transition-all"
            >
              <img
                src={u}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
          ))}
        </div>
        {urls.length > 9 && (
          <button
            type="button"
            onClick={() => setOpenIdx(0)}
            className="text-xs text-accent hover:underline"
          >
            Ver todas las {urls.length} fotos
          </button>
        )}
      </div>
      {openIdx !== null && (
        <ImageLightbox urls={urls} initialIndex={openIdx} title={title} onClose={() => setOpenIdx(null)} />
      )}
    </>
  );
};
