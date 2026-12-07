import { createClient, type InStatement } from '@libsql/client';

// ============================================================================
// Tipos Serverless Compatibles con Vercel Node.js Runtime
// ============================================================================

interface VercelRequestLike {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  on?: (event: string, listener: (chunk: Uint8Array | string) => void) => void;
}

interface VercelResponseLike {
  status(code: number): VercelResponseLike;
  setHeader(name: string, value: string): VercelResponseLike;
  json(body: unknown): void;
  end(body?: string): void;
}

type SigningAlgorithm = 'Ed25519' | 'ECDSA-P256';

interface DelegationCertificatePayload {
  version: 1;
  credential_id: string;
  unidad_id: string | null;
  rol: 'SUPER_ADMIN' | 'PRODUCTOR' | 'VETERINARIO' | 'INSPECTOR';
  titular_nombre: string;
  codigo_estado: string;
  device_alg: SigningAlgorithm;
  device_public_key_spki: string;
  issued_at: string;
  expires_at: string;
}

interface SignedDelegationCertificate {
  payload: DelegationCertificatePayload;
  root_key_id: string;
  root_alg: SigningAlgorithm;
  root_signature: string;
}

interface ChainedEventPayload {
  event_id: string;
  unidad_id: string;
  credential_id: string;
  entidad_tipo: 'LOTE' | 'ANIMAL';
  entidad_id: string;
  seq: number;
  prev_hash: string;
  categoria_evento: string;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  fecha_evento: string;
  nfc_uid: string | null;
  foto_sha256: string | null;
}

interface SignedEventEnvelope {
  event: ChainedEventPayload;
  event_hash: string;
  alg: SigningAlgorithm;
  firma_hardware: string;
  delegation_cert: SignedDelegationCertificate;
}

interface IncomingSyncItem {
  event_id: string;
  tabla_destino: string;
  operacion: 'INSERT' | 'UPDATE';
  payload_cbor_b64: string;
  firma_hardware: string;
}

interface SyncRequestBody {
  items: IncomingSyncItem[];
}

interface CompactEnvelope {
  e: {
    eid: string;
    uid: string;
    cid: string;
    et: 'LOTE' | 'ANIMAL';
    enid: string;
    s: number;
    ph: string;
    cat: string;
    d: string;
    pa: string | null;
    ds: string | null;
    dr: number;
    fe: string;
    nfc: string | null;
    fsh: string | null;
  };
  eh: string;
  a: SigningAlgorithm;
  fh: string;
  c: {
    p: {
      v: 1;
      cid: string;
      uid: string | null;
      r: 'SUPER_ADMIN' | 'PRODUCTOR' | 'VETERINARIO' | 'INSPECTOR';
      tn: string;
      st: string;
      da: SigningAlgorithm;
      dpk: string;
      iat: string;
      exp: string;
    };
    rkid: string;
    ra: SigningAlgorithm;
    rs: string;
  };
}

// ============================================================================
// Verificación Criptográfica en Servidor (Web Crypto Nativo Node 20+/22+)
// ============================================================================

const PAYLOAD_PREFIX = 'AP360.1.';
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Uint8Array.from(Buffer.from(padded + '='.repeat(padLen), 'base64'));
}

function normalizeNfcUid(uid: string | null | undefined): string | null {
  if (!uid) return null;
  const cleaned = uid.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function sortValueRecursively(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sortValueRecursively);
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const sorted: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    sorted[k] = sortValueRecursively(v);
  }
  return sorted;
}

function canonicalStringify(value: unknown): string {
  return JSON.stringify(sortValueRecursively(value));
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    toArrayBuffer(textEncoder.encode(text)),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function getKeyImportAlg(alg: SigningAlgorithm): AlgorithmIdentifier | EcKeyImportParams {
  return alg === 'Ed25519' ? { name: 'Ed25519' } : { name: 'ECDSA', namedCurve: 'P-256' };
}

function getVerifyAlg(alg: SigningAlgorithm): AlgorithmIdentifier | EcdsaParams {
  return alg === 'Ed25519' ? { name: 'Ed25519' } : { name: 'ECDSA', hash: 'SHA-256' };
}

async function verifySignature(
  spkiB64Url: string,
  alg: SigningAlgorithm,
  payload: unknown,
  signatureB64Url: string,
): Promise<boolean> {
  try {
    const pubKey = await globalThis.crypto.subtle.importKey(
      'spki',
      toArrayBuffer(base64UrlToBytes(spkiB64Url)),
      getKeyImportAlg(alg),
      true,
      ['verify'],
    );
    const data = toArrayBuffer(textEncoder.encode(canonicalStringify(payload)));
    const sig = toArrayBuffer(base64UrlToBytes(signatureB64Url));
    return await globalThis.crypto.subtle.verify(getVerifyAlg(alg), pubKey, sig, data);
  } catch {
    return false;
  }
}

function decodeEnvelope(raw: string): SignedEventEnvelope {
  const trimmed = raw.trim();
  if (trimmed.startsWith(PAYLOAD_PREFIX)) {
    const compact = JSON.parse(
      textDecoder.decode(base64UrlToBytes(trimmed.slice(PAYLOAD_PREFIX.length))),
    ) as CompactEnvelope;

    if (!compact?.e || !compact?.c?.p || !compact.eh || !compact.fh) {
      throw new Error('Payload compacto incompleto.');
    }

    return {
      event: {
        event_id: compact.e.eid,
        unidad_id: compact.e.uid,
        credential_id: compact.e.cid,
        entidad_tipo: compact.e.et,
        entidad_id: compact.e.enid,
        seq: compact.e.s,
        prev_hash: compact.e.ph,
        categoria_evento: compact.e.cat,
        descripcion: compact.e.d,
        producto_aplicado: compact.e.pa,
        dosis: compact.e.ds,
        dias_retiro: compact.e.dr,
        fecha_evento: compact.e.fe,
        nfc_uid: compact.e.nfc,
        foto_sha256: compact.e.fsh,
      },
      event_hash: compact.eh,
      alg: compact.a,
      firma_hardware: compact.fh,
      delegation_cert: {
        payload: {
          version: compact.c.p.v,
          credential_id: compact.c.p.cid,
          unidad_id: compact.c.p.uid,
          rol: compact.c.p.r,
          titular_nombre: compact.c.p.tn,
          codigo_estado: compact.c.p.st,
          device_alg: compact.c.p.da,
          device_public_key_spki: compact.c.p.dpk,
          issued_at: compact.c.p.iat,
          expires_at: compact.c.p.exp,
        },
        root_key_id: compact.c.rkid,
        root_alg: compact.c.ra,
        root_signature: compact.c.rs,
      },
    };
  }

  return JSON.parse(trimmed) as SignedEventEnvelope;
}

async function validateIncomingItem(
  item: IncomingSyncItem,
  rootPublicKeySpki?: string,
): Promise<{ valid: true; envelope: SignedEventEnvelope } | { valid: false; reason: string }> {
  let envelope: SignedEventEnvelope;
  try {
    envelope = decodeEnvelope(item.payload_cbor_b64);
  } catch (err) {
    return { valid: false, reason: `Payload malformado: ${String(err)}` };
  }

  if (envelope.event.event_id !== item.event_id) {
    return { valid: false, reason: 'EVENT_ID_MISMATCH' };
  }
  if (envelope.firma_hardware !== item.firma_hardware) {
    return { valid: false, reason: 'SIGNATURE_HEADER_MISMATCH' };
  }
  if (envelope.delegation_cert.payload.credential_id !== envelope.event.credential_id) {
    return { valid: false, reason: 'CREDENTIAL_MISMATCH' };
  }

  const nowMs = Date.now();
  const issuedMs = Date.parse(envelope.delegation_cert.payload.issued_at);
  const expiresMs = Date.parse(envelope.delegation_cert.payload.expires_at);
  if (Number.isNaN(issuedMs) || Number.isNaN(expiresMs)) {
    return { valid: false, reason: 'INVALID_CERT_DATES' };
  }
  if (nowMs + CLOCK_SKEW_MS < issuedMs) {
    return { valid: false, reason: 'CERT_NOT_YET_VALID' };
  }
  if (nowMs > expiresMs) {
    return { valid: false, reason: 'CERT_EXPIRED' };
  }

  if (rootPublicKeySpki && rootPublicKeySpki.trim().length > 0) {
    const rootOk = await verifySignature(
      rootPublicKeySpki.trim(),
      envelope.delegation_cert.root_alg,
      envelope.delegation_cert.payload,
      envelope.delegation_cert.root_signature,
    );
    if (!rootOk) {
      return { valid: false, reason: 'ROOT_SIGNATURE_INVALID' };
    }
  }

  const normalizedEvent: ChainedEventPayload = {
    ...envelope.event,
    nfc_uid: normalizeNfcUid(envelope.event.nfc_uid),
  };
  const recomputedHash = await sha256Hex(canonicalStringify(normalizedEvent));
  if (recomputedHash !== envelope.event_hash) {
    return { valid: false, reason: 'EVENT_HASH_MISMATCH' };
  }

  const sigOk = await verifySignature(
    envelope.delegation_cert.payload.device_public_key_spki,
    envelope.delegation_cert.payload.device_alg,
    { event: envelope.event, event_hash: envelope.event_hash },
    envelope.firma_hardware,
  );
  if (!sigOk) {
    return { valid: false, reason: 'EVENT_SIGNATURE_INVALID' };
  }

  return { valid: true, envelope };
}

async function parseRequestBody(req: VercelRequestLike): Promise<SyncRequestBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as SyncRequestBody;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as SyncRequestBody;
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
    return JSON.parse(raw) as SyncRequestBody;
  }

  throw new Error('Cuerpo de solicitud JSON vacío o no legible.');
}

// ============================================================================
// Handler Principal: POST /api/sync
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

  let body: SyncRequestBody;
  try {
    body = await parseRequestBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
    return;
  }

  if (!Array.isArray(body?.items)) {
    res.status(400).json({ ok: false, error: 'Se requiere un arreglo `items`.' });
    return;
  }

  const rootPublicKeySpki = process.env.ROOT_PKI_PUBLIC_KEY;
  const validatedEnvelopes: SignedEventEnvelope[] = [];
  const rejected: Array<{ event_id: string; reason: string }> = [];

  for (const item of body.items) {
    if (!item?.event_id || !item?.payload_cbor_b64 || !item?.firma_hardware) {
      rejected.push({
        event_id: item?.event_id ?? 'unknown',
        reason: 'MISSING_REQUIRED_FIELDS',
      });
      continue;
    }

    const check = await validateIncomingItem(item, rootPublicKeySpki);
    if (!check.valid) {
      rejected.push({ event_id: item.event_id, reason: check.reason });
    } else {
      validatedEnvelopes.push(check.envelope);
    }
  }

  const confirmedIds = validatedEnvelopes.map((env) => env.event.event_id);
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

  // Modo simulación local si Turso aún no está configurado en .env
  if (!tursoUrl) {
    res.status(200).json({
      ok: rejected.length === 0,
      mode: 'LOCAL_SIMULATION',
      confirmedIds,
      rejected,
      persistedInTurso: false,
      timestamp: new Date().toISOString(),
      message: 'TURSO_DATABASE_URL no configurada; firmas validadas en modo simulación local.',
    });
    return;
  }

  if (validatedEnvelopes.length === 0) {
    res.status(200).json({
      ok: rejected.length === 0,
      mode: 'TURSO_CLOUD',
      confirmedIds: [],
      rejected,
      persistedInTurso: true,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    const nowIso = new Date().toISOString();
    const statements: InStatement[] = [];

    for (const env of validatedEnvelopes) {
      const certPayload = env.delegation_cert.payload;
      const ev = env.event;

      // 1. Asegura la existencia idempotente del certificado delegado en Turso
      statements.push({
        sql: `INSERT OR IGNORE INTO credenciales_dispositivo (
          credential_id, unidad_id, rol, titular_nombre, registro_colegio,
          public_key_spki, delegation_cert, expires_at, revoked, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        args: [
          certPayload.credential_id,
          certPayload.unidad_id,
          certPayload.rol,
          certPayload.titular_nombre,
          null,
          certPayload.device_public_key_spki,
          JSON.stringify(env.delegation_cert),
          certPayload.expires_at,
          certPayload.issued_at,
        ],
      });

      // 2. Inserción idempotente del evento encadenado (clave de idempotencia: event_id)
      statements.push({
        sql: `INSERT OR IGNORE INTO eventos_trazabilidad (
          event_id, unidad_id, credential_id, entidad_tipo, entidad_id,
          seq, prev_hash, event_hash, categoria_evento, descripcion,
          producto_aplicado, dosis, dias_retiro, firma_hardware, fecha_evento, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          ev.event_id,
          ev.unidad_id,
          ev.credential_id,
          ev.entidad_tipo,
          ev.entidad_id,
          ev.seq,
          ev.prev_hash,
          env.event_hash,
          ev.categoria_evento,
          ev.descripcion,
          ev.producto_aplicado,
          ev.dosis,
          ev.dias_retiro,
          env.firma_hardware,
          ev.fecha_evento,
          nowIso,
        ],
      });

      // 3. Avance monotónico idempotente de cabeza Hash-Chain en la entidad
      const targetTable = ev.entidad_tipo === 'ANIMAL' ? 'animales' : 'lotes_cultivo';
      statements.push({
        sql: `UPDATE ${targetTable}
          SET ultimo_hash = ?, seq_actual = ?, updated_at = ?
          WHERE id = ? AND seq_actual < ?`,
        args: [env.event_hash, ev.seq, nowIso, ev.entidad_id, ev.seq],
      });
    }

    await client.batch(statements, 'write');

    res.status(200).json({
      ok: rejected.length === 0,
      mode: 'TURSO_CLOUD',
      confirmedIds,
      rejected,
      persistedInTurso: true,
      timestamp: nowIso,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      mode: 'TURSO_CLOUD',
      confirmedIds: [],
      rejected,
      persistedInTurso: false,
      error: `Error al persistir lote en Turso: ${err instanceof Error ? err.message : String(err)}`,
      timestamp: new Date().toISOString(),
    });
  } finally {
    client.close();
  }
}
