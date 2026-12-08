import type { Client } from '@libsql/client';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

// ============================================================================
// Módulo Criptográfico Híbrido Post-Cuántico de AgroPass 360
// NIST FIPS 204 ML-DSA-65 (CRYSTALS-Dilithium) + Ed25519 sobre SHA3-256
// ============================================================================

export const PQC_ALGORITHM = 'NIST-ML-DSA-65+Ed25519';
export const PQC_ALGORITHM_DISPLAY = 'NIST ML-DSA-65 + Ed25519';

interface CachedPqcKeyring {
  seedSource: 'PQC_MASTER_SEED' | 'TURSO_AUTH_TOKEN_DERIVED' | 'DEFAULT_RUNTIME';
  edSecretKey: Uint8Array;
  edPublicKey: Uint8Array;
  mlSecretKey: Uint8Array;
  mlPublicKey: Uint8Array;
  edPublicKeyFingerprint: string;
  mlPublicKeyFingerprint: string;
}

let cachedKeyring: CachedPqcKeyring | null = null;

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return new Uint8Array(Buffer.from(padded + '='.repeat(padLen), 'base64'));
}

function getOrDeriveKeyring(): CachedPqcKeyring {
  if (cachedKeyring) return cachedKeyring;

  const pqcSeedEnv = cleanEnv(process.env.PQC_MASTER_SEED);
  const tursoTokenEnv = cleanEnv(process.env.TURSO_AUTH_TOKEN);

  let masterMaterial = 'agropass360-pqc-nist-fips204-seed-v1';
  let seedSource: CachedPqcKeyring['seedSource'] = 'DEFAULT_RUNTIME';

  if (pqcSeedEnv) {
    masterMaterial = pqcSeedEnv;
    seedSource = 'PQC_MASTER_SEED';
  } else if (tursoTokenEnv) {
    masterMaterial = tursoTokenEnv;
    seedSource = 'TURSO_AUTH_TOKEN_DERIVED';
  }

  const encoder = new TextEncoder();
  const edSecretKey = sha3_256(encoder.encode(`agropass360::ed25519::${masterMaterial}`));
  const edPublicKey = ed25519.getPublicKey(edSecretKey);

  const mlSeed = sha3_256(encoder.encode(`agropass360::ml-dsa-65::${masterMaterial}`));
  const mlKeys = ml_dsa65.keygen(mlSeed);

  cachedKeyring = {
    seedSource,
    edSecretKey,
    edPublicKey,
    mlSecretKey: mlKeys.secretKey,
    mlPublicKey: mlKeys.publicKey,
    edPublicKeyFingerprint: bytesToHex(sha3_256(edPublicKey)).slice(0, 24),
    mlPublicKeyFingerprint: bytesToHex(sha3_256(mlKeys.publicKey)).slice(0, 24),
  };

  return cachedKeyring;
}

export function getPqcPublicKeySummary(): {
  algoritmo: string;
  hash: string;
  seedSource: string;
  ed25519PubFingerprint: string;
  mldsa65PubFingerprint: string;
  ed25519PubBytes: number;
  mldsa65PubBytes: number;
} {
  const kr = getOrDeriveKeyring();
  return {
    algoritmo: PQC_ALGORITHM_DISPLAY,
    hash: 'SHA3-256 (FIPS 202)',
    seedSource: kr.seedSource,
    ed25519PubFingerprint: kr.edPublicKeyFingerprint,
    mldsa65PubFingerprint: kr.mlPublicKeyFingerprint,
    ed25519PubBytes: kr.edPublicKey.length,
    mldsa65PubBytes: kr.mlPublicKey.length,
  };
}

export function generateUniqueNonce(): string {
  const rand = new Uint8Array(12);
  globalThis.crypto.getRandomValues(rand);
  return `pqc-${Date.now().toString(36)}-${bytesToHex(rand)}`;
}

export function buildCanonicalAnimalPayload(input: {
  id: string;
  unidad_id: string;
  especie: string;
  identificador_visual: string;
  nombre: string | null;
  raza: string;
  proposito: string;
  peso_actual_kg: number | null;
  estado_sanitario: string;
  nonce_unico: string;
}): string {
  return JSON.stringify({
    entidad: 'ANIMAL',
    especie: String(input.especie ?? '').trim(),
    estado_sanitario: String(input.estado_sanitario ?? 'APTO').trim(),
    id: String(input.id ?? '').trim(),
    identificador_visual: String(input.identificador_visual ?? '').trim(),
    nombre: input.nombre ? String(input.nombre).trim() : null,
    nonce_unico: String(input.nonce_unico ?? '').trim(),
    peso_actual_kg:
      input.peso_actual_kg !== null && input.peso_actual_kg !== undefined
        ? Number(input.peso_actual_kg)
        : null,
    proposito: String(input.proposito ?? '').trim(),
    raza: String(input.raza ?? '').trim(),
    unidad_id: String(input.unidad_id ?? '').trim(),
  });
}

export function buildCanonicalLotePayload(input: {
  id: string;
  unidad_id: string;
  codigo_lote: string;
  rubro: string;
  variedad: string | null;
  superficie_ha: number;
  fecha_siembra: string;
  estado_lote: string;
  nonce_unico: string;
}): string {
  return JSON.stringify({
    codigo_lote: String(input.codigo_lote ?? '').trim(),
    entidad: 'LOTE',
    estado_lote: String(input.estado_lote ?? 'ACTIVO').trim(),
    fecha_siembra: String(input.fecha_siembra ?? '').trim(),
    id: String(input.id ?? '').trim(),
    nonce_unico: String(input.nonce_unico ?? '').trim(),
    rubro: String(input.rubro ?? '').trim(),
    superficie_ha: Number(input.superficie_ha ?? 0),
    unidad_id: String(input.unidad_id ?? '').trim(),
    variedad: input.variedad ? String(input.variedad).trim() : null,
  });
}

export function signHybridPqc(canonicalPayload: string): {
  hash_sha3_256: string;
  firma_ed25519: string;
  firma_mldsa65: string;
  pqc_algoritmo: string;
  signDurationMs: number;
} {
  const t0 = performance.now();
  const kr = getOrDeriveKeyring();
  const msgBytes = new TextEncoder().encode(canonicalPayload);
  const hashBytes = sha3_256(msgBytes);
  const hashHex = bytesToHex(hashBytes);

  const edSig = ed25519.sign(hashBytes, kr.edSecretKey);
  const mlSig = ml_dsa65.sign(hashBytes, kr.mlSecretKey);
  const signDurationMs = Number((performance.now() - t0).toFixed(2));

  return {
    hash_sha3_256: hashHex,
    firma_ed25519: bytesToBase64Url(edSig),
    firma_mldsa65: bytesToBase64Url(mlSig),
    pqc_algoritmo: PQC_ALGORITHM,
    signDurationMs,
  };
}

export function verifyHybridPqc(params: {
  canonicalPayload: string;
  hash_sha3_256: string | null;
  firma_ed25519: string | null;
  firma_mldsa65: string | null;
}): {
  valid: boolean;
  hashMatches: boolean;
  ed25519Valid: boolean;
  mldsa65Valid: boolean;
  expectedHashHex: string;
  verifyDurationMs: number;
} {
  const t0 = performance.now();
  const kr = getOrDeriveKeyring();
  const msgBytes = new TextEncoder().encode(params.canonicalPayload);
  const expectedHashBytes = sha3_256(msgBytes);
  const expectedHashHex = bytesToHex(expectedHashBytes);

  if (!params.hash_sha3_256 || !params.firma_ed25519 || !params.firma_mldsa65) {
    return {
      valid: false,
      hashMatches: false,
      ed25519Valid: false,
      mldsa65Valid: false,
      expectedHashHex,
      verifyDurationMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const hashMatches = params.hash_sha3_256.toLowerCase() === expectedHashHex.toLowerCase();

  let ed25519Valid = false;
  let mldsa65Valid = false;

  try {
    const edSigBytes = base64UrlToBytes(params.firma_ed25519);
    ed25519Valid = ed25519.verify(edSigBytes, expectedHashBytes, kr.edPublicKey);
  } catch {
    ed25519Valid = false;
  }

  try {
    const mlSigBytes = base64UrlToBytes(params.firma_mldsa65);
    mldsa65Valid = ml_dsa65.verify(mlSigBytes, expectedHashBytes, kr.mlPublicKey);
  } catch {
    mldsa65Valid = false;
  }

  const verifyDurationMs = Number((performance.now() - t0).toFixed(2));
  return {
    valid: hashMatches && ed25519Valid && mldsa65Valid,
    hashMatches,
    ed25519Valid,
    mldsa65Valid,
    expectedHashHex,
    verifyDurationMs,
  };
}

async function safeExec(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // Columna ya existente
  }
}

export async function ensurePqcSchemaAndAuditTable(client: Client): Promise<void> {
  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS auditoria_api_logs (
      id TEXT PRIMARY KEY,
      endpoint TEXT NOT NULL,
      method TEXT NOT NULL,
      actor_email TEXT,
      status_code INTEGER NOT NULL,
      latency_ms REAL NOT NULL DEFAULT 0,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    args: [],
  });

  const alterStmts = [
    `ALTER TABLE animales ADD COLUMN hash_sha3_256 TEXT`,
    `ALTER TABLE animales ADD COLUMN firma_ed25519 TEXT`,
    `ALTER TABLE animales ADD COLUMN firma_mldsa65 TEXT`,
    `ALTER TABLE animales ADD COLUMN pqc_algoritmo TEXT`,
    `ALTER TABLE animales ADD COLUMN nonce_unico TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN hash_sha3_256 TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN firma_ed25519 TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN firma_mldsa65 TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN pqc_algoritmo TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN nonce_unico TEXT`,
  ];

  for (const sql of alterStmts) {
    await safeExec(client, sql);
  }
}

export async function logApiAuditEvent(
  client: Client,
  entry: {
    endpoint: string;
    method: string;
    actor_email?: string | null;
    status_code: number;
    latency_ms: number;
    event_type: string;
    severity?: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
    detail: string;
  },
): Promise<void> {
  try {
    const id = `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    await client.execute({
      sql: `INSERT INTO auditoria_api_logs (
        id, endpoint, method, actor_email, status_code, latency_ms,
        event_type, severity, detail, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        entry.endpoint,
        entry.method,
        entry.actor_email ?? null,
        entry.status_code,
        Number(entry.latency_ms.toFixed(2)),
        entry.event_type,
        entry.severity ?? 'INFO',
        entry.detail,
        new Date().toISOString(),
      ],
    });
  } catch {
    // Nunca interrumpir operación principal si falla el log
  }
}
