import { sha256Hex } from '../crypto/offlineSecurity';
import {
  generateUUIDv7,
  getEvidenciaById,
  saveEvidenciaLocal,
  type EntidadMultimedia,
  type EvidenciaMultimediaRecord,
} from '../db/localDb';

// ============================================================================
// Tipos y Configuración de Compresión WebP (~60–80 KB)
// ============================================================================

export interface ImageCompressionOptions {
  /** Peso objetivo mínimo deseado cuando se busca calidad óptima (por defecto 60 KB) */
  targetMinBytes?: number;
  /** Peso máximo objetivo del archivo WebP final (por defecto 80 KB) */
  targetMaxBytes?: number;
  /** Dimensión máxima inicial (ancho o alto en px, por defecto 1280) */
  maxDimension?: number;
  /** Dimensión mínima permitida si se requiere reducir escala adicional (por defecto 480) */
  minDimension?: number;
  /** Calidad inicial máxima WebP (0..1, por defecto 0.85) */
  maxQuality?: number;
  /** Calidad mínima WebP antes de reducir resolución (0..1, por defecto 0.35) */
  minQuality?: number;
}

export interface CompressedWebPResult {
  blob: Blob;
  foto_sha256: string;
  peso_bytes: number;
  width: number;
  height: number;
  qualityUsed: number;
  formato: 'image/webp';
}

export interface CaptureAndSaveEvidenceParams {
  file: File | Blob;
  unidadId: string;
  entidadTipo: EntidadMultimedia;
  entidadId: string;
  evidenciaId?: string;
  compression?: ImageCompressionOptions;
}

export interface SavedEvidenceResult {
  record: EvidenciaMultimediaRecord;
  width: number;
  height: number;
  qualityUsed: number;
}

export interface EvidenceIntegrityResult {
  valid: boolean;
  storedHashMatchesBlob: boolean;
  signedHashMatches: boolean;
  expectedHash: string | null;
  actualHash: string | null;
  record: EvidenciaMultimediaRecord | null;
}

const DEFAULT_TARGET_MIN_BYTES = 60 * 1024; // 60 KB
const DEFAULT_TARGET_MAX_BYTES = 80 * 1024; // 80 KB
const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_MIN_DIMENSION = 480;
const DEFAULT_MAX_QUALITY = 0.85;
const DEFAULT_MIN_QUALITY = 0.35;

// ============================================================================
// Decodificación y Renderizado en <canvas>
// ============================================================================

interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImage(input: File | Blob): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(input);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback a HTMLImageElement
    }
  }

  const objectUrl = URL.createObjectURL(input);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('No se pudo decodificar la imagen de entrada.'));
      element.src = objectUrl;
    });

    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function calculateScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
): { width: number; height: number } {
  const longestSide = Math.max(srcWidth, srcHeight);
  if (longestSide <= maxDimension) {
    return { width: Math.max(1, Math.round(srcWidth)), height: Math.max(1, Math.round(srcHeight)) };
  }
  const scale = maxDimension / longestSide;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

function canvasToWebPBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('El navegador no pudo codificar el canvas a Blob WebP.'));
          return;
        }
        if (blob.type !== 'image/webp') {
          reject(
            new Error(
              `El navegador no soporta codificación WebP en canvas (devolvió ${blob.type || 'desconocido'}).`,
            ),
          );
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality,
    );
  });
}

function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo obtener el contexto 2D de <canvas>.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

// ============================================================================
// Compresión Adaptativa WebP (~60–80 KB) + Hash SHA-256
// ============================================================================

export async function compressImageToWebP(
  input: File | Blob,
  options: ImageCompressionOptions = {},
): Promise<CompressedWebPResult> {
  const targetMinBytes = options.targetMinBytes ?? DEFAULT_TARGET_MIN_BYTES;
  const targetMaxBytes = options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES;
  const minDimension = options.minDimension ?? DEFAULT_MIN_DIMENSION;
  const maxQuality = options.maxQuality ?? DEFAULT_MAX_QUALITY;
  const minQuality = options.minQuality ?? DEFAULT_MIN_QUALITY;

  let currentMaxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const decoded = await decodeImage(input);

  try {
    let bestBlob: Blob | null = null;
    let bestWidth = decoded.width;
    let bestHeight = decoded.height;
    let bestQuality = maxQuality;

    for (let scaleAttempt = 0; scaleAttempt < 5; scaleAttempt += 1) {
      const { width, height } = calculateScaledDimensions(
        decoded.width,
        decoded.height,
        currentMaxDimension,
      );
      const canvas = drawToCanvas(decoded.source, width, height);

      // 1. Prueba inicial a máxima calidad permitida
      const highBlob = await canvasToWebPBlob(canvas, maxQuality);
      if (highBlob.size <= targetMaxBytes) {
        bestBlob = highBlob;
        bestWidth = width;
        bestHeight = height;
        bestQuality = maxQuality;
        break;
      }

      // 2. Comprobación del piso de calidad en esta resolución
      const lowBlob = await canvasToWebPBlob(canvas, minQuality);
      bestBlob = lowBlob;
      bestWidth = width;
      bestHeight = height;
      bestQuality = minQuality;

      if (lowBlob.size <= targetMaxBytes) {
        // 3. Búsqueda binaria para acercarse a la banda óptima (~60–80 KB) sin exceder targetMaxBytes
        let lo = minQuality;
        let hi = maxQuality;

        for (let iter = 0; iter < 6; iter += 1) {
          const mid = Number(((lo + hi) / 2).toFixed(3));
          const candidate = await canvasToWebPBlob(canvas, mid);

          if (candidate.size <= targetMaxBytes) {
            bestBlob = candidate;
            bestQuality = mid;
            lo = mid;
            if (candidate.size >= targetMinBytes) {
              break;
            }
          } else {
            hi = mid;
          }
        }
        break;
      }

      // 4. Si incluso en minQuality excede targetMaxBytes, reducir escala y reintentar
      const nextDimension = Math.round(currentMaxDimension * 0.75);
      if (nextDimension < minDimension || nextDimension === currentMaxDimension) {
        break;
      }
      currentMaxDimension = nextDimension;
    }

    if (!bestBlob) {
      throw new Error('No se pudo generar el archivo WebP comprimido.');
    }

    const arrayBuffer = await bestBlob.arrayBuffer();
    const fotoSha256 = await sha256Hex(arrayBuffer);

    return {
      blob: bestBlob,
      foto_sha256: fotoSha256,
      peso_bytes: bestBlob.size,
      width: bestWidth,
      height: bestHeight,
      qualityUsed: bestQuality,
      formato: 'image/webp',
    };
  } finally {
    decoded.cleanup();
  }
}

// ============================================================================
// Persistencia Local en IndexedDB y Verificación Offline de Integridad
// ============================================================================

export async function processAndStoreEvidence(
  params: CaptureAndSaveEvidenceParams,
): Promise<SavedEvidenceResult> {
  const compressed = await compressImageToWebP(params.file, params.compression);
  const nowIso = new Date().toISOString();

  const record: EvidenciaMultimediaRecord = {
    id: params.evidenciaId ?? generateUUIDv7(),
    unidad_id: params.unidadId,
    entidad_tipo: params.entidadTipo,
    entidad_id: params.entidadId,
    formato: 'image/webp',
    peso_bytes: compressed.peso_bytes,
    foto_sha256: compressed.foto_sha256,
    url_r2: null,
    estado_subida: 'LOCAL_INDEXEDDB',
    created_at: nowIso,
    blob: compressed.blob,
  };

  await saveEvidenciaLocal(record);

  return {
    record,
    width: compressed.width,
    height: compressed.height,
    qualityUsed: compressed.qualityUsed,
  };
}

export async function verifyEvidenceIntegrity(
  evidenciaId: string,
  expectedSignedSha256?: string | null,
): Promise<EvidenceIntegrityResult> {
  const record = await getEvidenciaById(evidenciaId);
  if (!record || !record.blob) {
    return {
      valid: false,
      storedHashMatchesBlob: false,
      signedHashMatches: false,
      expectedHash: expectedSignedSha256 ?? record?.foto_sha256 ?? null,
      actualHash: null,
      record: record ?? null,
    };
  }

  const actualHash = await sha256Hex(await record.blob.arrayBuffer());
  const storedHashMatchesBlob = actualHash.toLowerCase() === record.foto_sha256.toLowerCase();
  const signedHashMatches =
    expectedSignedSha256 !== undefined && expectedSignedSha256 !== null
      ? actualHash.toLowerCase() === expectedSignedSha256.toLowerCase()
      : true;

  return {
    valid: storedHashMatchesBlob && signedHashMatches,
    storedHashMatchesBlob,
    signedHashMatches,
    expectedHash: expectedSignedSha256 ?? record.foto_sha256,
    actualHash,
    record,
  };
}

export async function createEvidencePreviewUrl(evidenciaId: string): Promise<string | null> {
  const record = await getEvidenciaById(evidenciaId);
  if (!record) return null;
  if (record.blob) {
    return URL.createObjectURL(record.blob);
  }
  return record.url_r2;
}
