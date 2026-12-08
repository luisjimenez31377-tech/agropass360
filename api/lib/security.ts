import type { Client } from '@libsql/client';
import { logApiAuditEvent } from './pqc.js';

// ============================================================================
// Helper de Seguridad Integral — AgroPass 360 (ESM-compatible)
//   1. Rate Limiting en memoria (60 req/min lectura, 20 req/min escritura -> 429)
//   2. Sanitización estricta de entradas (anti-XSS / strips < > y scripts)
//   3. Validación estricta Anti-IDOR en Turso (bypass auditado solo SUPER_ADMIN)
//   4. Validación MIME + Magic Bytes + Tamaño (2 MB max -> 415 / 413)
// ============================================================================

export interface SecurityRequestLike {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
}

export interface SecurityResponseLike {
  status(code: number): SecurityResponseLike;
  setHeader(name: string, value: string): SecurityResponseLike;
  json(body: unknown): void;
}

type RateLimitTier = 'READ' | 'WRITE';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000;
const LIMITS: Record<RateLimitTier, number> = {
  READ: 60,
  WRITE: 20,
};

const rateLimitStore = new Map<string, RateLimitBucket>();

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

export function getHeaderValue(
  req: SecurityRequestLike,
  name: string,
): string {
  const headers = req.headers;
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return String(v[0] ?? '').trim();
      return String(v ?? '').trim();
    }
  }
  return '';
}

export function getClientIdentifier(
  req: SecurityRequestLike,
  actorHint?: string,
): string {
  const forwarded = getHeaderValue(req, 'x-forwarded-for');
  const firstIp = forwarded ? forwarded.split(',')[0]?.trim() : '';
  const realIp = getHeaderValue(req, 'x-real-ip');
  const ip = firstIp || realIp || 'unknown-ip';
  const actor = (actorHint ?? getHeaderValue(req, 'x-actor-email')).trim().toLowerCase();
  return actor ? `${ip}|${actor}` : ip;
}

export function checkRateLimit(
  req: SecurityRequestLike,
  tier: RateLimitTier,
  endpoint: string,
  actorHint?: string,
): {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  clientKey: string;
} {
  const now = Date.now();
  const limit = LIMITS[tier];
  const clientKey = getClientIdentifier(req, actorHint);
  const bucketKey = `${tier}:${endpoint}:${clientKey}`;

  if (rateLimitStore.size > 1500) {
    for (const [k, b] of rateLimitStore.entries()) {
      if (b.resetAt <= now) rateLimitStore.delete(k);
    }
  }

  const existing = rateLimitStore.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    rateLimitStore.set(bucketKey, { count: 1, resetAt: now + WINDOW_MS });
    return {
      allowed: true,
      limit,
      remaining: limit - 1,
      retryAfterSeconds: 0,
      clientKey,
    };
  }

  existing.count += 1;
  if (existing.count > limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSeconds,
      clientKey,
    };
  }

  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds: 0,
    clientKey,
  };
}

export async function enforceRateLimit(params: {
  req: SecurityRequestLike;
  res: SecurityResponseLike;
  tier: RateLimitTier;
  endpoint: string;
  client?: Client | null;
  actorHint?: string;
}): Promise<boolean> {
  const result = checkRateLimit(
    params.req,
    params.tier,
    params.endpoint,
    params.actorHint,
  );
  params.res.setHeader('X-RateLimit-Limit', String(result.limit));
  params.res.setHeader('X-RateLimit-Remaining', String(result.remaining));

  if (result.allowed) {
    return true;
  }

  params.res.setHeader('Retry-After', String(result.retryAfterSeconds));

  if (params.client) {
    try {
      await logApiAuditEvent(params.client, {
        endpoint: params.endpoint,
        method: params.req.method || 'GET',
        actor_email: params.actorHint || result.clientKey,
        status_code: 429,
        latency_ms: 0,
        event_type: 'RATE_LIMIT_EXCEEDED',
        severity: 'WARNING',
        detail: `Límite ${params.tier} (${result.limit}/min) excedido por ${result.clientKey}. Retry-After: ${result.retryAfterSeconds}s.`,
      });
    } catch {
      // No bloquear respuesta 429 si falla el log
    }
  }

  params.res.status(429).json({
    ok: false,
    code: 'RATE_LIMIT_EXCEEDED',
    error: `Demasiadas solicitudes (${result.limit}/min). Intenta nuevamente en ${result.retryAfterSeconds}s.`,
    retryAfterSeconds: result.retryAfterSeconds,
  });
  return false;
}

// ============================================================================
// Sanitización de Entradas (Anti-XSS / Normalización)
// ============================================================================

export function sanitizeText(value: unknown, maxLen = 500): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeOptionalText(value: unknown, maxLen = 500): string | null {
  const cleaned = sanitizeText(value, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

export function sanitizeEmail(value: unknown): string {
  return sanitizeText(value, 254).toLowerCase();
}

export function sanitizeUrl(value: unknown, maxLen = 600): string | null {
  const cleaned = sanitizeText(value, maxLen);
  if (!cleaned) return null;
  if (/^(javascript|data|vbscript):/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

// ============================================================================
// Validación Estricta Anti-IDOR en Turso (Bypass auditado solo SUPER_ADMIN)
// ============================================================================

export async function verifyStrictResourceOwnership(params: {
  client: Client;
  endpoint: string;
  method: string;
  actorEmail?: string;
  actorUserId?: string;
  actorRol?: string;
  targetUnidadId?: string | null;
  targetOwnerEmail?: string | null;
  resourceDesc: string;
}): Promise<{ allowed: boolean; isSuperAdminBypass: boolean; actorId: string | null }> {
  const email = sanitizeEmail(params.actorEmail);
  const actorUserId = sanitizeText(params.actorUserId, 128);
  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();

  let dbUserId: string | null = null;
  let dbUserEmail = '';
  let dbRol = '';
  let dbUnidadId: string | null = null;

  if (email || actorUserId) {
    try {
      const lookup = await params.client.execute({
        sql: `SELECT id, email, rol, unidad_id, farm_owner_id
              FROM usuarios
              WHERE (LOWER(email) = ? AND ? != '')
                 OR (id = ? AND ? != '')
              LIMIT 1`,
        args: [email, email, actorUserId, actorUserId],
      });
      if (lookup.rows.length > 0) {
        dbUserId = String(lookup.rows[0].id);
        dbUserEmail = String(lookup.rows[0].email ?? '').trim().toLowerCase();
        dbRol = String(lookup.rows[0].rol ?? '').trim().toUpperCase();
        dbUnidadId = lookup.rows[0].unidad_id ? String(lookup.rows[0].unidad_id) : null;
        const farmOwnerId = lookup.rows[0].farm_owner_id
          ? String(lookup.rows[0].farm_owner_id).trim()
          : '';
        if (farmOwnerId && !dbUnidadId) {
          const parentRes = await params.client.execute({
            sql: `SELECT unidad_id FROM usuarios WHERE id = ? LIMIT 1`,
            args: [farmOwnerId],
          });
          if (parentRes.rows[0]?.unidad_id) {
            dbUnidadId = String(parentRes.rows[0].unidad_id);
          }
        }
      }
    } catch {
      // Continuar a validación estricta
    }
  }

  const effectiveEmail = dbUserEmail || email;
  const isSuperAdmin =
    dbRol === 'SUPER_ADMIN' ||
    effectiveEmail === 'luisjimenez31377@gmail.com' ||
    (Boolean(envAdmin) && effectiveEmail === envAdmin);

  if (isSuperAdmin) {
    const ownsResource =
      (!params.targetUnidadId || dbUnidadId === params.targetUnidadId) &&
      (!params.targetOwnerEmail || effectiveEmail === params.targetOwnerEmail.trim().toLowerCase());

    if (!ownsResource) {
      await logApiAuditEvent(params.client, {
        endpoint: params.endpoint,
        method: params.method,
        actor_email: effectiveEmail || 'super_admin',
        status_code: 200,
        latency_ms: 0,
        event_type: 'SUPER_ADMIN_IDOR_BYPASS',
        severity: 'INFO',
        detail: `Bypass auditado de SUPER_ADMIN (${effectiveEmail}) sobre ${params.resourceDesc}.`,
      });
    }
    return { allowed: true, isSuperAdminBypass: !ownsResource, actorId: dbUserId };
  }

  // Usuario estándar: debe existir en Turso y coincidir con el propietario real
  if (!dbUserId) {
    await logApiAuditEvent(params.client, {
      endpoint: params.endpoint,
      method: params.method,
      actor_email: effectiveEmail || 'anonymous',
      status_code: 403,
      latency_ms: 0,
      event_type: 'IDOR_ATTEMPT_BLOCKED',
      severity: 'CRITICAL',
      detail: `Acceso denegado (Anti-IDOR): usuario no verificado en Turso intentó modificar ${params.resourceDesc}.`,
    });
    return { allowed: false, isSuperAdminBypass: false, actorId: null };
  }

  if (params.targetOwnerEmail) {
    const targetEmailNorm = params.targetOwnerEmail.trim().toLowerCase();
    if (dbUserEmail !== targetEmailNorm) {
      await logApiAuditEvent(params.client, {
        endpoint: params.endpoint,
        method: params.method,
        actor_email: dbUserEmail,
        status_code: 403,
        latency_ms: 0,
        event_type: 'IDOR_ATTEMPT_BLOCKED',
        severity: 'CRITICAL',
        detail: `IDOR bloqueado: ${dbUserEmail} (id=${dbUserId}) intentó modificar perfil de ${targetEmailNorm}.`,
      });
      return { allowed: false, isSuperAdminBypass: false, actorId: dbUserId };
    }
  }

  if (params.targetUnidadId) {
    if (!dbUnidadId || dbUnidadId !== params.targetUnidadId) {
      await logApiAuditEvent(params.client, {
        endpoint: params.endpoint,
        method: params.method,
        actor_email: dbUserEmail,
        status_code: 403,
        latency_ms: 0,
        event_type: 'IDOR_ATTEMPT_BLOCKED',
        severity: 'CRITICAL',
        detail: `IDOR bloqueado: ${dbUserEmail} (unidad=${dbUnidadId ?? 'null'}) intentó modificar ${params.resourceDesc} (unidad=${params.targetUnidadId}).`,
      });
      return { allowed: false, isSuperAdminBypass: false, actorId: dbUserId };
    }
  }

  return { allowed: true, isSuperAdminBypass: false, actorId: dbUserId };
}

// ============================================================================
// Validación MIME y Magic Bytes para Subidas de Evidencia
// ============================================================================

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/webp',
  'image/jpeg',
  'image/png',
]);

export const MAX_IMAGE_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

export function detectImageMagicMime(buf: Uint8Array): 'image/webp' | 'image/jpeg' | 'image/png' | null {
  if (buf.byteLength < 12) return null;
  // WebP: "RIFF" .... "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

export function extensionForMime(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  return 'webp';
}

// ============================================================================
// Validación Estricta de Perfil de Entidad (FINCA | AGROINDUSTRIA | COMPRADOR)
// ============================================================================

export type EntityType = 'FINCA' | 'AGROINDUSTRIA' | 'COMPRADOR';
export type PlanTier =
  | 'SEMILLA'
  | 'FINCA_PRO'
  | 'HACIENDA_ULTRA'
  | 'AGROINDUSTRIA_B2B'
  | 'GRATIS_COMPRADOR';
export type TeamRole = 'PROPIETARIO' | 'VETERINARIO' | 'CAPORAL';

export function parseTeamRoleStrict(raw: unknown): TeamRole | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toUpperCase();
  if (val === 'PROPIETARIO' || val === 'VETERINARIO' || val === 'CAPORAL') {
    return val;
  }
  return null;
}

export function getPassportQuotaForPlan(planTier: string | null | undefined): number | null {
  const norm = String(planTier ?? 'SEMILLA').trim().toUpperCase();
  if (norm === 'HACIENDA_ULTRA' || norm === 'AGROINDUSTRIA_B2B') {
    return null; // Ilimitado
  }
  if (norm === 'FINCA_PRO') {
    return 50;
  }
  if (norm === 'GRATIS_COMPRADOR') {
    return 0;
  }
  return 5; // SEMILLA
}

export function parseEntityTypeStrict(raw: unknown): EntityType | null {
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toUpperCase();
  if (val === 'FINCA' || val === 'AGROINDUSTRIA' || val === 'COMPRADOR') {
    return val;
  }
  return null;
}

export function normalizeEntityType(raw: unknown): EntityType {
  return parseEntityTypeStrict(raw) ?? 'FINCA';
}

export function normalizePlanTierForEntity(
  rawPlan: unknown,
  entityType: EntityType,
): PlanTier {
  const val = typeof rawPlan === 'string' ? rawPlan.trim().toUpperCase() : '';
  if (entityType === 'COMPRADOR') {
    return 'GRATIS_COMPRADOR';
  }
  if (entityType === 'AGROINDUSTRIA') {
    return 'AGROINDUSTRIA_B2B';
  }
  if (val === 'HACIENDA_ULTRA') {
    return 'HACIENDA_ULTRA';
  }
  if (val === 'FINCA_PRO') {
    return 'FINCA_PRO';
  }
  return 'SEMILLA';
}

// ============================================================================
// Bitácora de Auditoría de Accesos e IP (`access_logs`) en Turso / libSQL
// ============================================================================

export type AccessLogEventType =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'REGISTER'
  | 'OTP_REQUEST';

export function extractClientIp(req: SecurityRequestLike): string {
  const forwarded = getHeaderValue(req, 'x-forwarded-for');
  const firstForwarded = forwarded ? forwarded.split(',')[0]?.trim() : '';
  const realIp = getHeaderValue(req, 'x-real-ip').trim();
  const resolved = (firstForwarded || realIp || 'unknown').trim();
  return sanitizeText(resolved, 80) || 'unknown';
}

export function extractUserAgent(req: SecurityRequestLike): string {
  const ua = getHeaderValue(req, 'user-agent');
  return sanitizeText(ua, 300) || 'unknown';
}

export async function ensureAccessLogsSchema(client: Client): Promise<void> {
  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS access_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      email TEXT NOT NULL,
      entity_type TEXT,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      event_type TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    args: [],
  });
  try {
    await client.execute({
      sql: `CREATE INDEX IF NOT EXISTS idx_access_logs_created_at ON access_logs(created_at DESC)`,
      args: [],
    });
  } catch {
    // Índice opcional ya existente
  }
}

export async function recordAccessLog(
  client: Client,
  req: SecurityRequestLike,
  params: {
    userId?: string | null;
    email: string;
    entityType?: string | null;
    eventType: AccessLogEventType;
  },
): Promise<void> {
  try {
    await ensureAccessLogsSchema(client);
    const id = `acl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const ipAddress = extractClientIp(req);
    const userAgent = extractUserAgent(req);
    const safeEmail = sanitizeEmail(params.email) || 'unknown';
    const safeUserId = sanitizeOptionalText(params.userId, 128);
    const safeEntity = sanitizeOptionalText(params.entityType, 32);
    const createdAt = new Date().toISOString();

    await client.execute({
      sql: `INSERT INTO access_logs (
        id, user_id, email, entity_type, ip_address, user_agent, event_type, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        safeUserId,
        safeEmail,
        safeEntity,
        ipAddress,
        userAgent,
        params.eventType,
        createdAt,
      ],
    });
  } catch {
    // Nunca bloquear la respuesta de autenticación si falla el log de auditoría
  }
}
