import path from 'node:path';
import { isUtf8 } from 'node:buffer';

// El tipo declarado por el cliente o guardado en adjuntos antiguos no es fiable.
export function attachmentType(buffer: Buffer, filename: string): string | undefined {
  const starts = (signature: string) => buffer.subarray(0, signature.length).equals(Buffer.from(signature, 'latin1'));
  switch (path.extname(filename).toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      if (starts('\xff\xd8\xff')) return 'image/jpeg';
      break;
    case '.png':
      if (starts('\x89PNG\r\n\x1a\n')) return 'image/png';
      break;
    case '.gif':
      if (starts('GIF87a') || starts('GIF89a')) return 'image/gif';
      break;
    case '.webp':
      if (starts('RIFF') && buffer.subarray(8, 12).equals(Buffer.from('WEBP'))) return 'image/webp';
      break;
    case '.pdf':
      if (starts('%PDF-')) return 'application/pdf';
      break;
    case '.zip':
    case '.xlsx':
    case '.docx':
      if (starts('PK\x03\x04')) return 'application/zip';
      break;
    case '.txt':
    case '.json':
    case '.csv':
    case '.tsv':
    case '.md':
      if (buffer.length && isUtf8(buffer) && !buffer.includes(0)) return 'text/plain';
  }
}
