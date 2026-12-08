import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createClient } from '@libsql/client';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  detectImageMagicMime,
  enforceRateLimit,
  extensionForMime,
  MAX_IMAGE_UPLOAD_BYTES,
  sanitizeText,
} from './lib/security.js';

// ============================================================================
// Tipos Serverless Compatibles con Vercel Node.js Runtime
// ============================================================================

interface VercelRequestLike {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  on?: (event: string, listener: (chunk: Uint8Array | string) => void) => void;
}

interface VercelResponseLike {
  status(code: number): VercelResponseLike;
  setHeader(name: string, value: string): VercelResponseLike;
  json(body: unknown): void;
  end(body?: string): void;
}

type EntidadMultimedia = 'LOTE' | 'ANIMAL' | 'EVENTO' | 'EMPRESA';

interface UploadMediaRequestBody {
  evidencia_id?: string;
  unidad_id?: string;
  entidad_tipo?: EntidadMultimedia;
  entidad_id?: string;
  foto_sha256?: string;
  content_type?: string;
  data_base64?: string;
}

const SHA256_REGEX = /^[a-f0-9]{64}$/i;
const VALID_ENTIDADES = new Set<EntidadMultimedia>(['LOTE', 'ANIMAL', 'EVENTO', 'EMPRESA']);

function sanitizePathSegment(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : 'unknown';
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function computeSha256Hex(buffer: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', toArrayBuffer(buffer));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function parseJsonBody(req: VercelRequestLike): Promise<UploadMediaRequestBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as UploadMediaRequestBody;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as UploadMediaRequestBody;
  }
  if (typeof req.on === 'function') {
    const raw = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on?.('data', (chunk) => {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
      });
      req.on?.('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on?.('error', (err) => reject(err));
    });
    return JSON.parse(raw) as UploadMediaRequestBody;
  }
  throw new Error('Cuerpo JSON vacío.');
}

async function persistEvidenceInTurso(params: {
  id: string;
  unidadId: string;
  entidadTipo: EntidadMultimedia;
  entidadId: string;
  formato: string;
  pesoBytes: number;
  fotoSha256: string;
  urlR2: string;
}): Promise<boolean> {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (!tursoUrl) {
    return false;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  });

  try {
    const nowIso = new Date().toISOString();
    await client.execute({
      sql: `INSERT INTO evidencias_multimedia (
        id, unidad_id, entidad_tipo, entidad_id, formato,
        peso_bytes, foto_sha256, url_r2, estado_subida, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED_R2', ?)
      ON CONFLICT(id) DO UPDATE SET
        url_r2 = excluded.url_r2,
        formato = excluded.formato,
        estado_subida = 'SYNCED_R2'`,
      args: [
        params.id,
        params.unidadId,
        params.entidadTipo,
        params.entidadId,
        params.formato,
        params.pesoBytes,
        params.fotoSha256,
        params.urlR2,
        nowIso,
      ],
    });
    return true;
  } catch {
    return false;
  } finally {
    client.close();
  }
}

// ============================================================================
// Handler Principal: POST /api/upload-media (Cloudflare R2 S3 API)
// ============================================================================

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Método no permitido. Usa POST.' });
    return;
  }

  // Rate limiting de escritura (máx. 20 subidas/min por IP)
  const tursoUrlForLog = (process.env.TURSO_DATABASE_URL ?? '').trim().replace(/^["']|["']$/g, '').trim();
  const tursoTokenForLog = (process.env.TURSO_AUTH_TOKEN ?? '').trim().replace(/^["']|["']$/g, '').trim();
  const auditClient = tursoUrlForLog
    ? createClient({ url: tursoUrlForLog, authToken: tursoTokenForLog || undefined })
    : null;

  const rateAllowed = await enforceRateLimit({
    req,
    res,
    tier: 'WRITE',
    endpoint: '/api/upload-media',
    client: auditClient,
  });
  auditClient?.close();
  if (!rateAllowed) {
    return;
  }

  let body: UploadMediaRequestBody;
  try {
    body = await parseJsonBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
    return;
  }

  const evidenciaId = sanitizeText(body.evidencia_id, 128);
  const unidadId = sanitizeText(body.unidad_id, 128) || 'local';
  const entidadTipo = body.entidad_tipo;
  const entidadId = sanitizeText(body.entidad_id, 128);
  const expectedSha256 = sanitizeText(body.foto_sha256, 64).toLowerCase();
  const contentType = sanitizeText(body.content_type, 64).toLowerCase() || 'image/webp';
  const rawBase64 = body.data_base64?.trim() || '';

  if (!entidadTipo || !VALID_ENTIDADES.has(entidadTipo)) {
    res.status(400).json({ ok: false, error: 'Campo `entidad_tipo` inválido (LOTE | ANIMAL | EVENTO | EMPRESA).' });
    return;
  }
  if (!entidadId || !SHA256_REGEX.test(expectedSha256) || !rawBase64) {
    res.status(400).json({
      ok: false,
      error: 'Se requieren `entidad_id`, `foto_sha256` (64 hex) y `data_base64`.',
    });
    return;
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.has(contentType)) {
    res.status(415).json({
      ok: false,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Tipo de archivo no permitido (415). Solo se aceptan `image/webp`, `image/jpeg` e `image/png`.',
    });
    return;
  }

  const base64Clean = rawBase64.includes(',') ? rawBase64.split(',')[1] : rawBase64;
  const binaryBuffer = Buffer.from(base64Clean, 'base64');

  if (binaryBuffer.byteLength === 0 || binaryBuffer.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
    res.status(413).json({
      ok: false,
      error: `Tamaño de imagen inválido (${binaryBuffer.byteLength} bytes; máximo permitido 2 MB).`,
    });
    return;
  }

  // Validación estricta de magic bytes para impedir archivos disfrazados
  const detectedMime = detectImageMagicMime(binaryBuffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIME_TYPES.has(detectedMime)) {
    res.status(415).json({
      ok: false,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error: 'Firma binaria del archivo inválida (415). El contenido no corresponde a una imagen WebP, JPEG o PNG válida.',
    });
    return;
  }

  // Validación criptográfica estricta de integridad antes de subir a R2
  const computedSha256 = await computeSha256Hex(binaryBuffer);
  if (computedSha256 !== expectedSha256) {
    res.status(400).json({
      ok: false,
      error: 'FOTO_SHA256_MISMATCH',
      expected: expectedSha256,
      computed: computedSha256,
    });
    return;
  }

  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim() || 'agropass360';
  const publicBaseUrl = process.env.R2_PUBLIC_URL?.trim();

  const safeEntidadId = sanitizePathSegment(entidadId);
  const safeEvidenciaId = sanitizePathSegment(evidenciaId || expectedSha256.slice(0, 16));
  const ext = extensionForMime(detectedMime);
  const objectKey = `evidencias/${entidadTipo.toLowerCase()}/${safeEntidadId}/${expectedSha256}.${ext}`;

  // Modo simulación local si las credenciales R2 no están definidas en el entorno
  if (!accountId || !accessKeyId || !secretAccessKey || !publicBaseUrl) {
    res.status(200).json({
      ok: true,
      mode: 'LOCAL_SIMULATION',
      uploaded: false,
      evidencia_id: evidenciaId || safeEvidenciaId,
      key: objectKey,
      foto_sha256: expectedSha256,
      url_nube: null,
      url_r2: null,
      peso_bytes: binaryBuffer.byteLength,
      persistedInTurso: false,
      timestamp: new Date().toISOString(),
      message: 'Credenciales R2 no configuradas; evidencia verificada y conservada en IndexedDB.',
    });
    return;
  }

  const s3Client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: objectKey,
        Body: binaryBuffer,
        ContentType: detectedMime,
        CacheControl: 'public, max-age=31536000, immutable',
        Metadata: {
          foto_sha256: expectedSha256,
          entidad_tipo: entidadTipo,
          entidad_id: safeEntidadId,
          evidencia_id: safeEvidenciaId,
        },
      }),
    );

    const urlNube = `${publicBaseUrl.replace(/\/+$/, '')}/${objectKey}`;
    const persistedInTurso = evidenciaId
      ? await persistEvidenceInTurso({
          id: evidenciaId,
          unidadId,
          entidadTipo,
          entidadId,
          formato: detectedMime,
          pesoBytes: binaryBuffer.byteLength,
          fotoSha256: expectedSha256,
          urlR2: urlNube,
        })
      : false;

    res.status(200).json({
      ok: true,
      mode: 'R2_CLOUD',
      uploaded: true,
      evidencia_id: evidenciaId || safeEvidenciaId,
      key: objectKey,
      foto_sha256: expectedSha256,
      url_nube: urlNube,
      url_r2: urlNube,
      peso_bytes: binaryBuffer.byteLength,
      persistedInTurso,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      mode: 'R2_CLOUD',
      uploaded: false,
      error: `Error subiendo WebP a Cloudflare R2: ${err instanceof Error ? err.message : String(err)}`,
      timestamp: new Date().toISOString(),
    });
  } finally {
    s3Client.destroy();
  }
}
