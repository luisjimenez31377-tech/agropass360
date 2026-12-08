import { generateUUIDv7 } from '../db/localDb';

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function sha256BlobHex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Comprime una imagen a WebP cuadrado (320x320, recorte centrado para avatar circular)
 * y la sube a Cloudflare R2 vía POST /api/upload-media.
 */
export async function compressAndUploadEnterpriseLogo(params: {
  file: File;
  unidadId: string;
  entityKey: string;
}): Promise<{ urlR2: string; previewUrl: string; sizeKb: number }> {
  const bitmap = await createImageBitmap(params.file);
  const size = 320;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('No se pudo inicializar el lienzo de compresión de imagen.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  const minSide = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - minSide) / 2);
  const sy = Math.floor((bitmap.height - minSide) / 2);
  ctx.drawImage(bitmap, sx, sy, minSide, minSide, 0, 0, size, size);
  bitmap.close();

  const webpBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('No se pudo comprimir el logotipo a WebP.'))),
      'image/webp',
      0.86,
    );
  });

  const [fotoSha256, dataBase64] = await Promise.all([
    sha256BlobHex(webpBlob),
    blobToBase64(webpBlob),
  ]);

  const safeEntity = params.entityKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'empresa';

  const res = await fetch('/api/upload-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      evidencia_id: generateUUIDv7(),
      unidad_id: params.unidadId || 'unidad-empresa',
      entidad_tipo: 'EMPRESA',
      entidad_id: `logo-${safeEntity}`,
      foto_sha256: fotoSha256,
      content_type: 'image/webp',
      data_base64: dataBase64,
    }),
  });

  const payload = (await res.json()) as {
    ok?: boolean;
    url_r2?: string;
    url_nube?: string;
    error?: string;
  };

  const urlR2 = payload.url_r2 || payload.url_nube || '';
  if (!res.ok || !payload.ok || !urlR2) {
    throw new Error(payload.error || 'No se pudo subir el logotipo a Cloudflare R2.');
  }

  return {
    urlR2,
    previewUrl: URL.createObjectURL(webpBlob),
    sizeKb: webpBlob.size / 1024,
  };
}

/**
 * Solicita permiso explícito al navegador para capturar coordenadas GPS con alta precisión.
 * Nunca bloquea el flujo si el usuario rechaza o el dispositivo no tiene GPS.
 */
export async function captureCurrentGpsPosition(): Promise<{
  latitud: number;
  longitud: number;
}> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error(
      'Este navegador no soporta geolocalización GPS. Puedes guardar normalmente con tu ubicación manual.',
    );
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitud: Number(pos.coords.latitude.toFixed(6)),
          longitud: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new Error(
              'Permiso de ubicación no otorgado. Puedes guardar normalmente usando solo tu ubicación manual.',
            ),
          );
        } else if (err.code === err.TIMEOUT) {
          reject(
            new Error(
              'Tiempo de espera agotado al obtener señal GPS. Intenta nuevamente o guarda con ubicación manual.',
            ),
          );
        } else {
          reject(
            new Error(
              'No se pudo obtener la posición GPS en este momento. Puedes guardar con tu ubicación manual.',
            ),
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      },
    );
  });
}
