import { createClient, type Client } from '@libsql/client';
import {
  buildCanonicalAnimalPayload,
  buildCanonicalLotePayload,
  ensurePqcSchemaAndAuditTable,
  generateUniqueNonce,
  logApiAuditEvent,
  PQC_ALGORITHM_DISPLAY,
  signHybridPqc,
  verifyHybridPqc,
} from './lib/pqc.js';
import {
  enforceRateLimit,
  getHeaderValue,
  getPassportQuotaForPlan,
  sanitizeEmail,
  sanitizeOptionalText,
  sanitizeText,
  verifyStrictResourceOwnership,
} from './lib/security.js';

// ============================================================================
// Endpoint Vercel:
//   POST /api/pasaporte         -> Persiste Animal, Lote o Evento directo en Turso
//                                  con publico_vitrina = 1 antes de emitir el QR.
//   GET  /api/pasaporte?id=...  -> Consulta pública sin sesión (multi-identificador)
//                                  con Cache-Control: no-store.
// ============================================================================

interface VercelRequestLike {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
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

interface EventRow {
  event_id: string;
  seq: number;
  prev_hash: string;
  event_hash: string;
  categoria_evento: string;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  firma_hardware: string;
  fecha_evento: string;
}

interface PasaportePostBody {
  tipo?: 'ANIMAL' | 'LOTE' | 'EVENTO' | 'BULK_CSV';
  items?: Array<{
    tipo: 'ANIMAL' | 'LOTE';
    especie?: string;
    identificador_visual?: string;
    nombre?: string | null;
    raza?: string;
    proposito?: string;
    sexo?: string | null;
    peso_actual_kg?: number | null;
    codigo_lote?: string;
    rubro?: string;
    variedad?: string | null;
    superficie_ha?: number;
    fecha_siembra?: string;
    estado_lote?: string;
  }>;
  usuario?: {
    id?: string;
    email?: string;
    nombre?: string;
    rol?: string;
    finca?: string;
    ubicacion?: string;
  };
  unidad?: {
    id: string;
    nombre: string;
    codigo_estado: string;
    municipio: string;
    vocacion?: string;
    propietario_nombre?: string;
    created_at?: string;
    updated_at?: string;
  };
  animal?: {
    id: string;
    unidad_id: string;
    especie: string;
    modalidad_registro: string;
    identificador_visual: string;
    nfc_uid?: string | null;
    nombre?: string | null;
    raza: string;
    sexo?: string | null;
    fecha_nacimiento?: string | null;
    proposito: string;
    peso_actual_kg?: number | null;
    metadatos_especie?: string | null;
    estado_sanitario?: string;
    fecha_fin_retiro?: string | null;
    ultimo_hash: string;
    seq_actual: number;
    publico_vitrina?: number;
    token_publico?: string;
    price_usd?: number | null;
    price_unit?: string | null;
    show_price_public?: number | boolean;
    doc_origen_url?: string | null;
    foto_activo_url?: string | null;
    created_at?: string;
    updated_at?: string;
  };
  lote?: {
    id: string;
    unidad_id: string;
    codigo_lote: string;
    nfc_uid?: string | null;
    rubro: string;
    variedad?: string | null;
    superficie_ha: number;
    fecha_siembra: string;
    fecha_cosecha_estimada?: string | null;
    estado_lote?: string;
    ultimo_hash: string;
    seq_actual: number;
    publico_vitrina?: number;
    token_publico?: string;
    price_usd?: number | null;
    price_unit?: string | null;
    show_price_public?: number | boolean;
    doc_origen_url?: string | null;
    foto_activo_url?: string | null;
    created_at?: string;
    updated_at?: string;
  };
  demo_mode?: boolean;
  evento?: {
    event_id: string;
    unidad_id: string;
    credential_id: string;
    entidad_tipo: 'ANIMAL' | 'LOTE';
    entidad_id: string;
    seq: number;
    prev_hash: string;
    event_hash: string;
    categoria_evento: string;
    descripcion: string;
    producto_aplicado?: string | null;
    dosis?: string | null;
    dias_retiro?: number;
    firma_hardware: string;
    fecha_evento: string;
    created_at?: string;
  };
  estado_sanitario_update?: string;
  fecha_fin_retiro_update?: string | null;
}

function sanitizeAssetMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 3_500_000) return null;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(trimmed)) return trimmed;
  if (/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const maybeMsg = (err as { message?: unknown }).message;
    if (typeof maybeMsg === 'string' && maybeMsg.trim()) return maybeMsg;
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

async function safeExecute(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // Columna o índice ya existente (duplicate column name, etc.)
  }
}

async function ensurePasaporteSchema(client: Client): Promise<void> {
  const createStatements = [
    `CREATE TABLE IF NOT EXISTS usuarios (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      nombre TEXT NOT NULL,
      rol TEXT NOT NULL DEFAULT 'PRODUCTOR',
      google_sub TEXT,
      picture_url TEXT,
      provider TEXT NOT NULL DEFAULT 'GOOGLE',
      finca TEXT,
      ubicacion TEXT,
      telefono TEXT,
      correo_contacto TEXT,
      sitio_web TEXT,
      descripcion_empresa TEXT,
      empresa_slug TEXT,
      logo_empresa_url TEXT,
      rol_unidad TEXT,
      unidad_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS unidades_produccion (
      id TEXT PRIMARY KEY,
      nombre TEXT NOT NULL,
      codigo_estado TEXT NOT NULL DEFAULT 'VE-G',
      municipio TEXT NOT NULL DEFAULT '',
      vocacion TEXT NOT NULL DEFAULT 'MIXTA',
      propietario_nombre TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS credenciales_dispositivo (
      credential_id TEXT PRIMARY KEY,
      unidad_id TEXT,
      rol TEXT NOT NULL DEFAULT 'PRODUCTOR',
      titular_nombre TEXT NOT NULL DEFAULT 'Productor AgroPass 360',
      registro_colegio TEXT,
      public_key_spki TEXT NOT NULL DEFAULT '',
      delegation_cert TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS animales (
      id TEXT PRIMARY KEY,
      unidad_id TEXT NOT NULL,
      especie TEXT NOT NULL,
      modalidad_registro TEXT NOT NULL DEFAULT 'INDIVIDUAL',
      identificador_visual TEXT NOT NULL,
      nfc_uid TEXT,
      nombre TEXT,
      raza TEXT NOT NULL,
      sexo TEXT,
      fecha_nacimiento TEXT,
      proposito TEXT NOT NULL,
      peso_actual_kg REAL,
      metadatos_especie TEXT,
      estado_sanitario TEXT NOT NULL DEFAULT 'APTO',
      fecha_fin_retiro TEXT,
      ultimo_hash TEXT NOT NULL,
      seq_actual INTEGER NOT NULL DEFAULT 1,
      publico_vitrina INTEGER DEFAULT 1,
      token_publico TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS lotes_cultivo (
      id TEXT PRIMARY KEY,
      unidad_id TEXT NOT NULL,
      codigo_lote TEXT NOT NULL,
      nfc_uid TEXT,
      rubro TEXT NOT NULL,
      variedad TEXT,
      superficie_ha REAL NOT NULL,
      fecha_siembra TEXT NOT NULL,
      fecha_cosecha_estimada TEXT,
      estado_lote TEXT NOT NULL DEFAULT 'ACTIVO',
      ultimo_hash TEXT NOT NULL,
      seq_actual INTEGER NOT NULL DEFAULT 1,
      publico_vitrina INTEGER DEFAULT 1,
      token_publico TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS eventos_trazabilidad (
      event_id TEXT PRIMARY KEY,
      unidad_id TEXT NOT NULL,
      credential_id TEXT NOT NULL,
      entidad_tipo TEXT NOT NULL,
      entidad_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      prev_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL,
      categoria_evento TEXT NOT NULL,
      descripcion TEXT NOT NULL,
      producto_aplicado TEXT,
      dosis TEXT,
      dias_retiro INTEGER NOT NULL DEFAULT 0,
      firma_hardware TEXT NOT NULL,
      fecha_evento TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS evidencias_multimedia (
      id TEXT PRIMARY KEY,
      unidad_id TEXT NOT NULL,
      entidad_tipo TEXT NOT NULL,
      entidad_id TEXT NOT NULL,
      formato TEXT NOT NULL DEFAULT 'image/webp',
      peso_bytes INTEGER NOT NULL DEFAULT 0,
      foto_sha256 TEXT NOT NULL,
      url_r2 TEXT,
      estado_subida TEXT NOT NULL DEFAULT 'SYNCED_R2',
      created_at TEXT NOT NULL
    )`,
  ];

  for (const sql of createStatements) {
    await client.execute({ sql, args: [] });
  }

  const alterStatements = [
    `ALTER TABLE usuarios ADD COLUMN plan_tier TEXT DEFAULT 'SEMILLA'`,
    `ALTER TABLE usuarios ADD COLUMN farm_owner_id TEXT`,
    `ALTER TABLE usuarios ADD COLUMN team_role TEXT`,
    `ALTER TABLE unidades_produccion ADD COLUMN owner_id TEXT`,
    `ALTER TABLE animales ADD COLUMN owner_id TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN owner_id TEXT`,
    `ALTER TABLE eventos_trazabilidad ADD COLUMN owner_id TEXT`,
    `ALTER TABLE animales ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
    `ALTER TABLE animales ADD COLUMN token_publico TEXT`,
    `ALTER TABLE animales ADD COLUMN hash_sha3_256 TEXT`,
    `ALTER TABLE animales ADD COLUMN firma_ed25519 TEXT`,
    `ALTER TABLE animales ADD COLUMN firma_mldsa65 TEXT`,
    `ALTER TABLE animales ADD COLUMN pqc_algoritmo TEXT`,
    `ALTER TABLE animales ADD COLUMN nonce_unico TEXT`,
    `ALTER TABLE animales ADD COLUMN price_usd REAL`,
    `ALTER TABLE animales ADD COLUMN price_unit TEXT`,
    `ALTER TABLE animales ADD COLUMN show_price_public INTEGER DEFAULT 0`,
    `ALTER TABLE animales ADD COLUMN doc_origen_url TEXT`,
    `ALTER TABLE animales ADD COLUMN foto_activo_url TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
    `ALTER TABLE lotes_cultivo ADD COLUMN token_publico TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN hash_sha3_256 TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN firma_ed25519 TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN firma_mldsa65 TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN pqc_algoritmo TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN nonce_unico TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN price_usd REAL`,
    `ALTER TABLE lotes_cultivo ADD COLUMN price_unit TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN show_price_public INTEGER DEFAULT 0`,
    `ALTER TABLE lotes_cultivo ADD COLUMN doc_origen_url TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN foto_activo_url TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_unidades_owner_id ON unidades_produccion(owner_id)`,
    `CREATE INDEX IF NOT EXISTS idx_animales_owner_id ON animales(owner_id)`,
    `CREATE INDEX IF NOT EXISTS idx_lotes_owner_id ON lotes_cultivo(owner_id)`,
    `CREATE INDEX IF NOT EXISTS idx_eventos_owner_id ON eventos_trazabilidad(owner_id)`,
  ];

  for (const sql of alterStatements) {
    await safeExecute(client, sql);
  }

  // Migración segura de propiedad (idempotente):
  // 1) Vincular registros antiguos con el usuario dueño de su `unidad_id`
  // 2) Asignar registros huérfanos sin `owner_id` únicamente a la cuenta SUPER_ADMIN principal
  try {
    const envAdminEmail = (process.env.SUPER_ADMIN_EMAIL ?? '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim()
      .toLowerCase();
    const adminRes = await client.execute({
      sql: `SELECT id FROM usuarios
            WHERE LOWER(email) = 'luisjimenez31377@gmail.com'
               OR (LOWER(email) = LOWER(?) AND ? != '')
               OR UPPER(rol) = 'SUPER_ADMIN'
            ORDER BY CASE WHEN LOWER(email) = 'luisjimenez31377@gmail.com' THEN 0 ELSE 1 END
            LIMIT 1`,
      args: [envAdminEmail, envAdminEmail],
    });
    const primaryAdminId =
      adminRes.rows.length > 0 && adminRes.rows[0].id
        ? String(adminRes.rows[0].id)
        : 'cred-super-admin-001';

    const backfillByUnit: string[] = [
      `UPDATE unidades_produccion
       SET owner_id = (SELECT u.id FROM usuarios u WHERE u.unidad_id = unidades_produccion.id LIMIT 1)
       WHERE (owner_id IS NULL OR TRIM(owner_id) = '')
         AND EXISTS (SELECT 1 FROM usuarios u WHERE u.unidad_id = unidades_produccion.id)`,
      `UPDATE animales
       SET owner_id = (SELECT u.id FROM usuarios u WHERE u.unidad_id = animales.unidad_id LIMIT 1)
       WHERE (owner_id IS NULL OR TRIM(owner_id) = '')
         AND EXISTS (SELECT 1 FROM usuarios u WHERE u.unidad_id = animales.unidad_id)`,
      `UPDATE lotes_cultivo
       SET owner_id = (SELECT u.id FROM usuarios u WHERE u.unidad_id = lotes_cultivo.unidad_id LIMIT 1)
       WHERE (owner_id IS NULL OR TRIM(owner_id) = '')
         AND EXISTS (SELECT 1 FROM usuarios u WHERE u.unidad_id = lotes_cultivo.unidad_id)`,
      `UPDATE eventos_trazabilidad
       SET owner_id = (SELECT u.id FROM usuarios u WHERE u.unidad_id = eventos_trazabilidad.unidad_id LIMIT 1)
       WHERE (owner_id IS NULL OR TRIM(owner_id) = '')
         AND EXISTS (SELECT 1 FROM usuarios u WHERE u.unidad_id = eventos_trazabilidad.unidad_id)`,
    ];
    for (const sql of backfillByUnit) {
      await safeExecute(client, sql);
    }

    const orphanTables = [
      'unidades_produccion',
      'animales',
      'lotes_cultivo',
      'eventos_trazabilidad',
    ];
    for (const tbl of orphanTables) {
      try {
        await client.execute({
          sql: `UPDATE ${tbl} SET owner_id = ? WHERE owner_id IS NULL OR TRIM(owner_id) = ''`,
          args: [primaryAdminId],
        });
      } catch {
        // ignore if table empty
      }
    }
  } catch {
    // No bloquear operación si falla backfill opcional
  }

  try {
    await ensurePqcSchemaAndAuditTable(client);
  } catch {
    // Ignorar errores idempotentes de migración PQC
  }
}

interface ResolvedAuthenticatedActor {
  authenticated: boolean;
  actorUserId: string;
  ownerId: string;
  email: string;
  rol: string;
  isSuperAdmin: boolean;
  unidadId: string | null;
  planTier: string;
  teamRole: string | null;
}

function extractBearerIdentity(authHeader: string): { email: string; userId: string } {
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m?.[1]) return { email: '', userId: '' };
  try {
    const parts = m[1].trim().split('.');
    const seg = parts.length === 3 ? parts[1] : parts[0];
    const parsed = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8')) as Record<string, unknown>;
    return {
      email: sanitizeEmail(parsed.email),
      userId: sanitizeText(parsed.usuario_id ?? parsed.id ?? parsed.sub, 128),
    };
  } catch {
    return { email: '', userId: '' };
  }
}

async function resolveAuthenticatedActor(
  client: Client,
  req: VercelRequestLike,
  hints?: { email?: string; userId?: string },
): Promise<ResolvedAuthenticatedActor> {
  const bearer = extractBearerIdentity(getHeaderValue(req, 'authorization'));
  const email = sanitizeEmail(
    bearer.email ||
      getHeaderValue(req, 'x-user-email') ||
      getHeaderValue(req, 'x-actor-email') ||
      hints?.email,
  );
  const userIdHint = sanitizeText(
    bearer.userId || getHeaderValue(req, 'x-user-id') || hints?.userId,
    128,
  );

  if (!email && !userIdHint) {
    return {
      authenticated: false,
      actorUserId: '',
      ownerId: '',
      email: '',
      rol: 'PRODUCTOR',
      isSuperAdmin: false,
      unidadId: null,
      planTier: 'SEMILLA',
      teamRole: null,
    };
  }

  const envAdmin = (process.env.SUPER_ADMIN_EMAIL ?? '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim()
    .toLowerCase();

  try {
    const res = await client.execute({
      sql: `SELECT id, email, rol, unidad_id, plan_tier, farm_owner_id, team_role
            FROM usuarios
            WHERE (LOWER(email) = LOWER(?) AND ? != '')
               OR (id = ? AND ? != '')
            LIMIT 1`,
      args: [email, email, userIdHint, userIdHint],
    });
    if (res.rows.length > 0) {
      const row = res.rows[0];
      const dbId = String(row.id);
      const dbEmail = sanitizeEmail(row.email);
      const dbRol = String(row.rol ?? 'PRODUCTOR').trim().toUpperCase();
      const isSuperAdmin =
        dbRol === 'SUPER_ADMIN' ||
        dbEmail === 'luisjimenez31377@gmail.com' ||
        (Boolean(envAdmin) && dbEmail === envAdmin);
      const farmOwnerId = row.farm_owner_id ? String(row.farm_owner_id).trim() : '';
      const teamRole = row.team_role ? String(row.team_role).trim().toUpperCase() : null;
      let effectiveOwnerId = dbId;
      let effectiveUnidadId = row.unidad_id ? String(row.unidad_id) : null;
      let effectivePlanTier = String(row.plan_tier ?? 'SEMILLA').trim().toUpperCase();

      if (farmOwnerId) {
        const parentRes = await client.execute({
          sql: `SELECT id, unidad_id, plan_tier FROM usuarios WHERE id = ? LIMIT 1`,
          args: [farmOwnerId],
        });
        if (parentRes.rows.length > 0) {
          effectiveOwnerId = String(parentRes.rows[0].id);
          effectiveUnidadId = parentRes.rows[0].unidad_id
            ? String(parentRes.rows[0].unidad_id)
            : effectiveUnidadId;
          effectivePlanTier = String(parentRes.rows[0].plan_tier ?? effectivePlanTier)
            .trim()
            .toUpperCase();
        }
      }

      return {
        authenticated: true,
        actorUserId: dbId,
        ownerId: effectiveOwnerId,
        email: dbEmail || email,
        rol: isSuperAdmin ? 'SUPER_ADMIN' : dbRol,
        isSuperAdmin,
        unidadId: effectiveUnidadId,
        planTier: isSuperAdmin ? 'HACIENDA_ULTRA' : effectivePlanTier,
        teamRole,
      };
    }
  } catch {
    // fallback below
  }

  const isSuperAdminFallback =
    email === 'luisjimenez31377@gmail.com' ||
    email === 'luistech' ||
    userIdHint === 'cred-super-admin-001' ||
    (Boolean(envAdmin) && email === envAdmin);

  return {
    authenticated: true,
    actorUserId: userIdHint || `user-${email}`,
    ownerId: userIdHint || `user-${email}`,
    email,
    rol: isSuperAdminFallback ? 'SUPER_ADMIN' : 'PRODUCTOR',
    isSuperAdmin: isSuperAdminFallback,
    unidadId: null,
    planTier: isSuperAdminFallback ? 'HACIENDA_ULTRA' : 'SEMILLA',
    teamRole: null,
  };
}

interface PasaportePutBody {
  tipo?: 'ANIMAL' | 'LOTE';
  id?: string;
  actor_email?: string;
  actor_user_id?: string;
  actor_rol?: string;
  updates?: {
    nombre?: string | null;
    identificador_visual?: string;
    raza?: string;
    proposito?: string;
    peso_actual_kg?: number | null;
    estado_sanitario?: string;
    dias_retiro?: number;
    codigo_lote?: string;
    rubro?: string;
    variedad?: string | null;
    superficie_ha?: number;
    estado_lote?: string;
    fecha_cosecha_estimada?: string | null;
    publico_vitrina?: number | boolean;
    price_usd?: number | null;
    price_unit?: string | null;
    show_price_public?: number | boolean;
  };
  nuevo_evento?: {
    categoria_evento?: string;
    descripcion?: string;
    producto_aplicado?: string | null;
    dosis?: string | null;
    dias_retiro?: number;
  } | null;
}

interface PasaporteDeleteBody {
  tipo?: 'ANIMAL' | 'LOTE';
  id?: string;
  actor_email?: string;
  actor_user_id?: string;
  actor_rol?: string;
}

async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readJsonBody<T = PasaportePostBody>(req: VercelRequestLike): Promise<T> {
  if (req.body && typeof req.body === 'object') {
    return req.body as T;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as T;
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
    return (raw ? JSON.parse(raw) : {}) as T;
  }
  return {} as T;
}

function extractIdFromRequest(req: VercelRequestLike): string {
  const qId = req.query?.id;
  if (typeof qId === 'string' && qId.trim()) {
    return qId.trim();
  }
  if (Array.isArray(qId) && qId[0]) {
    return qId[0].trim();
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://agropass360.vercel.app');
      const paramId = parsed.searchParams.get('id');
      if (paramId?.trim()) return paramId.trim();
      const match = parsed.pathname.match(/\/api\/pasaporte\/([^/?#]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]).trim();
    } catch {
      // ignore URL parse error
    }
  }
  return '';
}

function verifyChainIntegrity(events: EventRow[], ultimoHash: string | null): {
  valida: boolean;
  total_eventos: number;
  ultimo_hash: string | null;
  detalle: string;
} {
  if (events.length === 0) {
    return {
      valida: Boolean(ultimoHash),
      total_eventos: 0,
      ultimo_hash: ultimoHash,
      detalle: ultimoHash
        ? 'Registro sellado con hash criptográfico en Turso.'
        : 'Sin eventos encadenados registrados en la nube todavía.',
    };
  }

  for (let i = 1; i < events.length; i++) {
    if (events[i].prev_hash !== events[i - 1].event_hash) {
      return {
        valida: false,
        total_eventos: events.length,
        ultimo_hash: events[events.length - 1].event_hash,
        detalle: `Ruptura detectada en secuencia #${events[i].seq}.`,
      };
    }
  }

  const headHash = events[events.length - 1].event_hash;
  const matchesHead = !ultimoHash || ultimoHash === headHash;

  return {
    valida: matchesHead,
    total_eventos: events.length,
    ultimo_hash: headHash,
    detalle: matchesHead
      ? `Cadena Hash-Chain íntegra (${events.length} ${events.length === 1 ? 'evento firmado' : 'eventos firmados'}).`
      : 'Hash cabecera difiere del último evento registrado.',
  };
}

async function ensureKybApprovedOrSuperAdmin(
  client: Client,
  ownerId: string | null,
  email: string,
  isSuperAdmin: boolean,
): Promise<boolean> {
  if (isSuperAdmin) return true;
  try {
    await client.execute({
      sql: `ALTER TABLE usuarios ADD COLUMN kyb_status TEXT DEFAULT 'NO_ENVIADO'`,
      args: [],
    });
  } catch {
    // la columna ya existe
  }
  try {
    const res = await client.execute({
      sql: `SELECT rol, COALESCE(kyb_status, 'NO_ENVIADO') AS kyb_status
            FROM usuarios
            WHERE (id = ? AND ? != '') OR (LOWER(email) = ? AND ? != '')
            LIMIT 1`,
      args: [ownerId ?? '', ownerId ?? '', email, email],
    });
    if (res.rows.length === 0) return false;
    const rol = String(res.rows[0].rol ?? '').trim().toUpperCase();
    const kybStatus = String(res.rows[0].kyb_status ?? 'NO_ENVIADO').trim().toUpperCase();
    return rol === 'SUPER_ADMIN' || kybStatus === 'APROBADO';
  } catch {
    return false;
  }
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-User-Email, X-Actor-Email, X-User-Id, X-User-Name',
  );
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const tursoUrl = (process.env.TURSO_DATABASE_URL ?? '').trim().replace(/^["']|["']$/g, '').trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN ?? '').trim().replace(/^["']|["']$/g, '').trim();

  if (!tursoUrl) {
    res.status(503).json({
      ok: false,
      error: 'Base de datos Turso no configurada en este entorno.',
    });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    await ensurePasaporteSchema(client);

    // Rate limiting por IP/sesión (60/min lectura pública, 20/min escritura)
    const rateAllowed = await enforceRateLimit({
      req,
      res,
      tier: req.method === 'GET' ? 'READ' : 'WRITE',
      endpoint: '/api/pasaporte',
      client,
      actorHint: getHeaderValue(req, 'x-actor-email'),
    });
    if (!rateAllowed) {
      return;
    }

    // ========================================================================
    // POST /api/pasaporte — Persistencia obligatoria en Turso antes del QR
    // ========================================================================
    if (req.method === 'POST') {
      let body: PasaportePostBody;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        res.status(400).json({ ok: false, error: `JSON inválido: ${formatErrorMessage(err)}` });
        return;
      }

      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

      // 1. Resolver / garantizar fila padre en `usuarios` (y validar `owner_id` autenticado)
      const postActor = await resolveAuthenticatedActor(client, req, {
        email: body.usuario?.email,
        userId: body.usuario?.id ?? body.evento?.credential_id,
      });
      const reqEmail = sanitizeEmail(postActor.email || body.usuario?.email);
      const reqUserId = sanitizeText(postActor.ownerId || body.usuario?.id || body.evento?.credential_id, 128);
      if (!reqEmail && !reqUserId) {
        res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED_OWNER_REQUIRED',
          error: 'Sesión autenticada requerida para registrar o firmar pasaportes.',
        });
        return;
      }
      const kybOk = await ensureKybApprovedOrSuperAdmin(
        client,
        postActor.ownerId,
        reqEmail,
        postActor.isSuperAdmin,
      );
      if (!kybOk) {
        res.status(403).json({
          ok: false,
          code: 'KYB_REQUIRED',
          error:
            'Verificación Legal del Productor (KYB) requerida. Carga tu RIF, RUNOPPA y Registro de Hierro en Perfil para emitir pasaportes.',
        });
        return;
      }
      const reqUserName =
        sanitizeText(body.usuario?.nombre ?? body.unidad?.propietario_nombre, 160) ||
        'Productor AgroPass 360';
      const reqUserRol = sanitizeText(body.usuario?.rol ?? 'PRODUCTOR', 32).toUpperCase();
      const dbRol =
        reqUserRol === 'SUPER_ADMIN' || reqUserRol === 'INSPECTOR' || reqUserRol === 'VETERINARIO'
          ? reqUserRol
          : 'PRODUCTOR';

      let resolvedUserId = reqUserId || `user-${Date.now().toString(36)}`;
      let userStoredUnidadId: string | null = postActor.unidadId;
      let effectivePlanTier = postActor.planTier || 'SEMILLA';

      if (postActor.ownerId && (reqEmail || reqUserId)) {
        const userLookup = await client.execute({
          sql: `SELECT id, unidad_id, plan_tier FROM usuarios WHERE id = ? OR (LOWER(email) = ? AND ? != '') LIMIT 1`,
          args: [postActor.ownerId, reqEmail, reqEmail],
        });

        if (userLookup.rows.length > 0) {
          resolvedUserId = String(userLookup.rows[0].id);
          userStoredUnidadId = userLookup.rows[0].unidad_id
            ? String(userLookup.rows[0].unidad_id)
            : userStoredUnidadId;
          effectivePlanTier = postActor.isSuperAdmin
            ? 'HACIENDA_ULTRA'
            : String(userLookup.rows[0].plan_tier ?? effectivePlanTier).trim().toUpperCase();
        } else if (reqEmail) {
          await client.execute({
            sql: `INSERT OR IGNORE INTO usuarios (
              id, email, nombre, rol, provider, finca, ubicacion, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'GOOGLE', ?, ?, ?, ?)`,
            args: [
              resolvedUserId,
              reqEmail,
              reqUserName,
              dbRol,
              body.usuario?.finca ?? body.unidad?.nombre ?? null,
              body.usuario?.ubicacion ?? body.unidad?.municipio ?? null,
              nowIso,
              nowIso,
            ],
          });
          const refetch = await client.execute({
            sql: `SELECT id, unidad_id, plan_tier FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
            args: [reqEmail],
          });
          if (refetch.rows.length > 0) {
            resolvedUserId = String(refetch.rows[0].id);
            userStoredUnidadId = refetch.rows[0].unidad_id
              ? String(refetch.rows[0].unidad_id)
              : null;
            effectivePlanTier = String(refetch.rows[0].plan_tier ?? effectivePlanTier)
              .trim()
              .toUpperCase();
          }
        }
      }

      // 2. Resolver / garantizar fila padre en `unidades_produccion`
      const requestedUnidadId = (
        body.animal?.unidad_id ??
        body.lote?.unidad_id ??
        body.evento?.unidad_id ??
        body.unidad?.id ??
        userStoredUnidadId ??
        ''
      ).trim();

      let resolvedUnidadId = requestedUnidadId || `unidad-${resolvedUserId}`;
      const unitCheck = await client.execute({
        sql: `SELECT id FROM unidades_produccion WHERE id = ? LIMIT 1`,
        args: [resolvedUnidadId],
      });

      if (unitCheck.rows.length === 0) {
        const unitName =
          (body.unidad?.nombre ?? body.usuario?.finca ?? `Unidad ${reqUserName}`).trim() ||
          'Unidad Productiva AgroPass 360';
        const unitEstado = (body.unidad?.codigo_estado ?? 'VE-G').trim() || 'VE-G';
        const unitMunicipio =
          (body.unidad?.municipio ?? body.usuario?.ubicacion ?? 'Venezuela').trim() || 'Venezuela';
        const unitVocacion = (body.unidad?.vocacion ?? 'MIXTA').trim() || 'MIXTA';
        const unitOwner =
          (body.unidad?.propietario_nombre ?? reqUserName).trim() || 'Productor AgroPass 360';

        await client.execute({
          sql: `INSERT OR IGNORE INTO unidades_produccion (
            id, owner_id, nombre, codigo_estado, municipio, vocacion, propietario_nombre, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            resolvedUnidadId,
            resolvedUserId,
            unitName,
            unitEstado,
            unitMunicipio,
            unitVocacion,
            unitOwner,
            body.unidad?.created_at || nowIso,
            body.unidad?.updated_at || nowIso,
          ],
        });
      }

      // Asociar `unidad_id` al usuario si aún no la tenía
      if (reqEmail && !userStoredUnidadId) {
        try {
          await client.execute({
            sql: `UPDATE usuarios SET unidad_id = COALESCE(unidad_id, ?), updated_at = ? WHERE id = ?`,
            args: [resolvedUnidadId, nowIso, resolvedUserId],
          });
        } catch {
          // ignore optional update
        }
      }

      // 3. Garantizar fila padre en `credenciales_dispositivo` (FK de eventos_trazabilidad)
      const resolvedCredentialId = (
        body.evento?.credential_id ??
        resolvedUserId
      ).trim();
      if (resolvedCredentialId) {
        await client.execute({
          sql: `INSERT OR IGNORE INTO credenciales_dispositivo (
            credential_id, unidad_id, rol, titular_nombre, public_key_spki,
            delegation_cert, expires_at, revoked, created_at
          ) VALUES (?, ?, ?, ?, '', '', ?, 0, ?)`,
          args: [
            resolvedCredentialId,
            dbRol === 'SUPER_ADMIN' ? null : resolvedUnidadId,
            dbRol,
            reqUserName,
            expiresIso,
            nowIso,
          ],
        });
      }

      if (body.tipo === 'ANIMAL' && body.animal) {
        const tSignStart = performance.now();
        const a = body.animal;
        const cleanId = sanitizeText(a.id, 128);
        const cleanEspecie = sanitizeText(a.especie, 40) || 'BOVINO';
        const cleanModalidad = sanitizeText(a.modalidad_registro || 'INDIVIDUAL', 40) || 'INDIVIDUAL';
        const cleanIdentificador = sanitizeText(a.identificador_visual, 80);
        const cleanNombre = sanitizeOptionalText(a.nombre, 160);
        const cleanRaza = sanitizeText(a.raza, 120);
        const cleanSexo = sanitizeOptionalText(a.sexo, 20);
        const cleanFechaNac = sanitizeOptionalText(a.fecha_nacimiento, 32);
        const cleanProposito = sanitizeText(a.proposito, 60) || 'CRIA';
        const cleanEstado = sanitizeText(a.estado_sanitario || 'APTO', 40) || 'APTO';
        const publicoVitrina = a.publico_vitrina === 0 ? 0 : 1;
        const tokenPublico = sanitizeText(a.token_publico || cleanId, 128);
        const nonceUnico = generateUniqueNonce();
        const canonical = buildCanonicalAnimalPayload({
          id: cleanId,
          unidad_id: resolvedUnidadId,
          especie: cleanEspecie,
          identificador_visual: cleanIdentificador,
          nombre: cleanNombre,
          raza: cleanRaza,
          proposito: cleanProposito,
          peso_actual_kg: a.peso_actual_kg ?? null,
          estado_sanitario: cleanEstado,
          nonce_unico: nonceUnico,
        });
        const pqc = signHybridPqc(canonical);

        const existingOwnerCheck = await client.execute({
          sql: `SELECT owner_id FROM animales WHERE id = ? LIMIT 1`,
          args: [cleanId],
        });
        if (
          existingOwnerCheck.rows.length > 0 &&
          existingOwnerCheck.rows[0].owner_id &&
          String(existingOwnerCheck.rows[0].owner_id) !== resolvedUserId &&
          !postActor.isSuperAdmin
        ) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes permiso para sobrescribir un pasaporte que pertenece a otro usuario.',
          });
          return;
        }
        if (existingOwnerCheck.rows.length === 0 && !postActor.isSuperAdmin) {
          const maxQuota = getPassportQuotaForPlan(effectivePlanTier);
          if (maxQuota !== null) {
            const countRes = await client.execute({
              sql: `SELECT (SELECT COUNT(*) FROM animales WHERE owner_id = ?) + (SELECT COUNT(*) FROM lotes_cultivo WHERE owner_id = ?) AS total`,
              args: [resolvedUserId, resolvedUserId],
            });
            const activeTotal = Number(countRes.rows[0]?.total ?? 0);
            if (activeTotal >= maxQuota) {
              res.status(403).json({
                ok: false,
                code: 'PLAN_QUOTA_EXCEEDED',
                error: `Tu plan actual (${effectivePlanTier}) permite hasta ${maxQuota} pasaportes digitales activos. Mejora a Finca Pro (50) o Hacienda Ultra IA (ilimitados).`,
              });
              return;
            }
          }
        }

        const cleanPriceUsd =
          typeof a.price_usd === 'number' && Number.isFinite(a.price_usd) && a.price_usd > 0
            ? Number(a.price_usd.toFixed(2))
            : null;
        const cleanPriceUnit = sanitizeOptionalText(a.price_unit, 40) || (cleanPriceUsd ? 'por ejemplar' : null);
        const showPricePublic =
          a.show_price_public === true || a.show_price_public === 1 ? 1 : 0;
        const cleanDocOrigenUrl = sanitizeAssetMediaUrl(a.doc_origen_url);
        const cleanFotoActivoUrl = sanitizeAssetMediaUrl(a.foto_activo_url);
        const allowDemoBypass = Boolean(postActor.isSuperAdmin && body.demo_mode === true);
        if (!allowDemoBypass && (!cleanDocOrigenUrl || !cleanFotoActivoUrl)) {
          res.status(400).json({
            ok: false,
            code: 'ASSET_EVIDENCE_REQUIRED',
            error:
              'Debes adjuntar obligatoriamente el documento de respaldo (certificado/genealogía/guía INSAI) y la fotografía real del animal para emitir el pasaporte.',
          });
          return;
        }

        await client.execute({
          sql: `INSERT INTO animales (
            id, owner_id, unidad_id, especie, modalidad_registro, identificador_visual, nfc_uid,
            nombre, raza, sexo, fecha_nacimiento, proposito, peso_actual_kg,
            metadatos_especie, estado_sanitario, fecha_fin_retiro, ultimo_hash,
            seq_actual, publico_vitrina, token_publico,
            price_usd, price_unit, show_price_public,
            doc_origen_url, foto_activo_url,
            hash_sha3_256, firma_ed25519, firma_mldsa65, pqc_algoritmo, nonce_unico,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            owner_id = COALESCE(animales.owner_id, excluded.owner_id),
            especie = excluded.especie,
            modalidad_registro = excluded.modalidad_registro,
            identificador_visual = excluded.identificador_visual,
            nombre = excluded.nombre,
            raza = excluded.raza,
            sexo = excluded.sexo,
            fecha_nacimiento = excluded.fecha_nacimiento,
            proposito = excluded.proposito,
            peso_actual_kg = excluded.peso_actual_kg,
            metadatos_especie = excluded.metadatos_especie,
            estado_sanitario = excluded.estado_sanitario,
            fecha_fin_retiro = excluded.fecha_fin_retiro,
            ultimo_hash = excluded.ultimo_hash,
            seq_actual = excluded.seq_actual,
            publico_vitrina = excluded.publico_vitrina,
            token_publico = COALESCE(animales.token_publico, excluded.token_publico),
            price_usd = excluded.price_usd,
            price_unit = excluded.price_unit,
            show_price_public = excluded.show_price_public,
            doc_origen_url = COALESCE(excluded.doc_origen_url, animales.doc_origen_url),
            foto_activo_url = COALESCE(excluded.foto_activo_url, animales.foto_activo_url),
            hash_sha3_256 = excluded.hash_sha3_256,
            firma_ed25519 = excluded.firma_ed25519,
            firma_mldsa65 = excluded.firma_mldsa65,
            pqc_algoritmo = excluded.pqc_algoritmo,
            nonce_unico = excluded.nonce_unico,
            updated_at = excluded.updated_at`,
          args: [
            cleanId,
            resolvedUserId,
            resolvedUnidadId,
            cleanEspecie,
            cleanModalidad,
            cleanIdentificador,
            sanitizeOptionalText(a.nfc_uid, 64),
            cleanNombre,
            cleanRaza,
            cleanSexo,
            cleanFechaNac,
            cleanProposito,
            a.peso_actual_kg ?? null,
            sanitizeOptionalText(a.metadatos_especie, 1000),
            cleanEstado,
            sanitizeOptionalText(a.fecha_fin_retiro, 32),
            sanitizeText(a.ultimo_hash, 128),
            a.seq_actual || 1,
            publicoVitrina,
            tokenPublico,
            cleanPriceUsd,
            cleanPriceUnit,
            showPricePublic,
            cleanDocOrigenUrl,
            cleanFotoActivoUrl,
            pqc.hash_sha3_256,
            pqc.firma_ed25519,
            pqc.firma_mldsa65,
            pqc.pqc_algoritmo,
            nonceUnico,
            a.created_at || nowIso,
            a.updated_at || nowIso,
          ],
        });

        if (body.evento) {
          const ev = body.evento;
          await client.execute({
            sql: `INSERT OR IGNORE INTO eventos_trazabilidad (
              event_id, owner_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
              prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
              dosis, dias_retiro, firma_hardware, fecha_evento, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              sanitizeText(ev.event_id, 128),
              resolvedUserId,
              resolvedUnidadId,
              resolvedCredentialId,
              ev.entidad_tipo,
              cleanId,
              ev.seq,
              sanitizeText(ev.prev_hash, 128),
              sanitizeText(ev.event_hash, 128),
              sanitizeText(ev.categoria_evento, 40),
              sanitizeText(ev.descripcion, 400),
              sanitizeOptionalText(ev.producto_aplicado, 160),
              sanitizeOptionalText(ev.dosis, 100),
              ev.dias_retiro ?? 0,
              sanitizeText(ev.firma_hardware, 256),
              sanitizeText(ev.fecha_evento, 40),
              ev.created_at || nowIso,
            ],
          });
        }

        await logApiAuditEvent(client, {
          endpoint: '/api/pasaporte',
          method: 'POST',
          actor_email: reqEmail || null,
          status_code: 200,
          latency_ms: performance.now() - tSignStart,
          event_type: 'PQC_PASSPORT_ISSUED_ANIMAL',
          severity: 'SUCCESS',
          detail: `Animal ${cleanNombre || cleanIdentificador} firmado con ${PQC_ALGORITHM_DISPLAY} (${pqc.signDurationMs}ms).`,
        });

        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          id: cleanId,
          unidad_id: resolvedUnidadId,
          token_publico: tokenPublico,
          publico_vitrina: publicoVitrina,
          pqc_algoritmo: PQC_ALGORITHM_DISPLAY,
          hash_sha3_256: pqc.hash_sha3_256,
        });
        return;
      }

      if (body.tipo === 'LOTE' && body.lote) {
        const tSignStart = performance.now();
        const l = body.lote;
        const cleanLoteId = sanitizeText(l.id, 128);
        const cleanCodigo = sanitizeText(l.codigo_lote, 80);
        const cleanRubro = sanitizeText(l.rubro, 160);
        const cleanVariedad = sanitizeOptionalText(l.variedad, 140);
        const cleanFechaSiembra = sanitizeText(l.fecha_siembra, 32);
        const cleanFechaCosecha = sanitizeOptionalText(l.fecha_cosecha_estimada, 32);
        const cleanEstadoLote = sanitizeText(l.estado_lote || 'ACTIVO', 40) || 'ACTIVO';
        const publicoVitrina = l.publico_vitrina === 0 ? 0 : 1;
        const tokenPublico = sanitizeText(l.token_publico || cleanLoteId, 128);
        const nonceUnico = generateUniqueNonce();
        const canonical = buildCanonicalLotePayload({
          id: cleanLoteId,
          unidad_id: resolvedUnidadId,
          codigo_lote: cleanCodigo,
          rubro: cleanRubro,
          variedad: cleanVariedad,
          superficie_ha: l.superficie_ha,
          fecha_siembra: cleanFechaSiembra,
          estado_lote: cleanEstadoLote,
          nonce_unico: nonceUnico,
        });
        const pqc = signHybridPqc(canonical);

        const existingLoteOwnerCheck = await client.execute({
          sql: `SELECT owner_id FROM lotes_cultivo WHERE id = ? LIMIT 1`,
          args: [cleanLoteId],
        });
        if (
          existingLoteOwnerCheck.rows.length > 0 &&
          existingLoteOwnerCheck.rows[0].owner_id &&
          String(existingLoteOwnerCheck.rows[0].owner_id) !== resolvedUserId &&
          !postActor.isSuperAdmin
        ) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes permiso para sobrescribir un lote que pertenece a otro usuario.',
          });
          return;
        }
        if (existingLoteOwnerCheck.rows.length === 0 && !postActor.isSuperAdmin) {
          const maxQuota = getPassportQuotaForPlan(effectivePlanTier);
          if (maxQuota !== null) {
            const countRes = await client.execute({
              sql: `SELECT (SELECT COUNT(*) FROM animales WHERE owner_id = ?) + (SELECT COUNT(*) FROM lotes_cultivo WHERE owner_id = ?) AS total`,
              args: [resolvedUserId, resolvedUserId],
            });
            const activeTotal = Number(countRes.rows[0]?.total ?? 0);
            if (activeTotal >= maxQuota) {
              res.status(403).json({
                ok: false,
                code: 'PLAN_QUOTA_EXCEEDED',
                error: `Tu plan actual (${effectivePlanTier}) permite hasta ${maxQuota} pasaportes digitales activos. Mejora a Finca Pro (50) o Hacienda Ultra IA (ilimitados).`,
              });
              return;
            }
          }
        }

        const cleanLotePriceUsd =
          typeof l.price_usd === 'number' && Number.isFinite(l.price_usd) && l.price_usd > 0
            ? Number(l.price_usd.toFixed(2))
            : null;
        const cleanLotePriceUnit = sanitizeOptionalText(l.price_unit, 40) || (cleanLotePriceUsd ? 'por lote' : null);
        const showLotePricePublic =
          l.show_price_public === true || l.show_price_public === 1 ? 1 : 0;
        const cleanLoteDocOrigenUrl = sanitizeAssetMediaUrl(l.doc_origen_url);
        const cleanLoteFotoActivoUrl = sanitizeAssetMediaUrl(l.foto_activo_url);
        const allowLoteDemoBypass = Boolean(postActor.isSuperAdmin && body.demo_mode === true);
        if (!allowLoteDemoBypass && (!cleanLoteDocOrigenUrl || !cleanLoteFotoActivoUrl)) {
          res.status(400).json({
            ok: false,
            code: 'ASSET_EVIDENCE_REQUIRED',
            error:
              'Debes adjuntar obligatoriamente el documento de respaldo (certificado/guía INSAI) y la fotografía real del lote de cosecha para emitir el pasaporte.',
          });
          return;
        }

        await client.execute({
          sql: `INSERT INTO lotes_cultivo (
            id, owner_id, unidad_id, codigo_lote, nfc_uid, rubro, variedad, superficie_ha,
            fecha_siembra, fecha_cosecha_estimada, estado_lote, ultimo_hash,
            seq_actual, publico_vitrina, token_publico,
            price_usd, price_unit, show_price_public,
            doc_origen_url, foto_activo_url,
            hash_sha3_256, firma_ed25519, firma_mldsa65, pqc_algoritmo, nonce_unico,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            owner_id = COALESCE(lotes_cultivo.owner_id, excluded.owner_id),
            codigo_lote = excluded.codigo_lote,
            rubro = excluded.rubro,
            variedad = excluded.variedad,
            superficie_ha = excluded.superficie_ha,
            fecha_siembra = excluded.fecha_siembra,
            fecha_cosecha_estimada = excluded.fecha_cosecha_estimada,
            estado_lote = excluded.estado_lote,
            ultimo_hash = excluded.ultimo_hash,
            seq_actual = excluded.seq_actual,
            publico_vitrina = excluded.publico_vitrina,
            token_publico = COALESCE(lotes_cultivo.token_publico, excluded.token_publico),
            price_usd = excluded.price_usd,
            price_unit = excluded.price_unit,
            show_price_public = excluded.show_price_public,
            doc_origen_url = COALESCE(excluded.doc_origen_url, lotes_cultivo.doc_origen_url),
            foto_activo_url = COALESCE(excluded.foto_activo_url, lotes_cultivo.foto_activo_url),
            hash_sha3_256 = excluded.hash_sha3_256,
            firma_ed25519 = excluded.firma_ed25519,
            firma_mldsa65 = excluded.firma_mldsa65,
            pqc_algoritmo = excluded.pqc_algoritmo,
            nonce_unico = excluded.nonce_unico,
            updated_at = excluded.updated_at`,
          args: [
            cleanLoteId,
            resolvedUserId,
            resolvedUnidadId,
            cleanCodigo,
            sanitizeOptionalText(l.nfc_uid, 64),
            cleanRubro,
            cleanVariedad,
            l.superficie_ha,
            cleanFechaSiembra,
            cleanFechaCosecha,
            cleanEstadoLote,
            sanitizeText(l.ultimo_hash, 128),
            l.seq_actual || 1,
            publicoVitrina,
            tokenPublico,
            cleanLotePriceUsd,
            cleanLotePriceUnit,
            showLotePricePublic,
            cleanLoteDocOrigenUrl,
            cleanLoteFotoActivoUrl,
            pqc.hash_sha3_256,
            pqc.firma_ed25519,
            pqc.firma_mldsa65,
            pqc.pqc_algoritmo,
            nonceUnico,
            l.created_at || nowIso,
            l.updated_at || nowIso,
          ],
        });

        if (body.evento) {
          const ev = body.evento;
          await client.execute({
            sql: `INSERT OR IGNORE INTO eventos_trazabilidad (
              event_id, owner_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
              prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
              dosis, dias_retiro, firma_hardware, fecha_evento, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              sanitizeText(ev.event_id, 128),
              resolvedUserId,
              resolvedUnidadId,
              resolvedCredentialId,
              ev.entidad_tipo,
              cleanLoteId,
              ev.seq,
              sanitizeText(ev.prev_hash, 128),
              sanitizeText(ev.event_hash, 128),
              sanitizeText(ev.categoria_evento, 40),
              sanitizeText(ev.descripcion, 400),
              sanitizeOptionalText(ev.producto_aplicado, 160),
              sanitizeOptionalText(ev.dosis, 100),
              ev.dias_retiro ?? 0,
              sanitizeText(ev.firma_hardware, 256),
              sanitizeText(ev.fecha_evento, 40),
              ev.created_at || nowIso,
            ],
          });
        }

        await logApiAuditEvent(client, {
          endpoint: '/api/pasaporte',
          method: 'POST',
          actor_email: reqEmail || null,
          status_code: 200,
          latency_ms: performance.now() - tSignStart,
          event_type: 'PQC_PASSPORT_ISSUED_LOTE',
          severity: 'SUCCESS',
          detail: `Lote ${cleanRubro} (${cleanCodigo}) firmado con ${PQC_ALGORITHM_DISPLAY} (${pqc.signDurationMs}ms).`,
        });

        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          id: cleanLoteId,
          unidad_id: resolvedUnidadId,
          token_publico: tokenPublico,
          publico_vitrina: publicoVitrina,
          pqc_algoritmo: PQC_ALGORITHM_DISPLAY,
          hash_sha3_256: pqc.hash_sha3_256,
        });
        return;
      }

      if (body.tipo === 'EVENTO' && body.evento) {
        const ev = body.evento;
        await client.execute({
          sql: `INSERT OR IGNORE INTO eventos_trazabilidad (
            event_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
            prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
            dosis, dias_retiro, firma_hardware, fecha_evento, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            sanitizeText(ev.event_id, 128),
            resolvedUnidadId,
            resolvedCredentialId,
            ev.entidad_tipo,
            sanitizeText(ev.entidad_id, 128),
            ev.seq,
            sanitizeText(ev.prev_hash, 128),
            sanitizeText(ev.event_hash, 128),
            sanitizeText(ev.categoria_evento, 40),
            sanitizeText(ev.descripcion, 400),
            sanitizeOptionalText(ev.producto_aplicado, 160),
            sanitizeOptionalText(ev.dosis, 100),
            ev.dias_retiro ?? 0,
            sanitizeText(ev.firma_hardware, 256),
            sanitizeText(ev.fecha_evento, 40),
            ev.created_at || nowIso,
          ],
        });

        if (ev.entidad_tipo === 'ANIMAL') {
          await client.execute({
            sql: `UPDATE animales
                  SET ultimo_hash = ?, seq_actual = ?,
                      estado_sanitario = COALESCE(?, estado_sanitario),
                      fecha_fin_retiro = COALESCE(?, fecha_fin_retiro),
                      updated_at = ?
                  WHERE id = ?`,
            args: [
              ev.event_hash,
              ev.seq,
              body.estado_sanitario_update ?? null,
              body.fecha_fin_retiro_update ?? null,
              nowIso,
              ev.entidad_id,
            ],
          });
        } else {
          await client.execute({
            sql: `UPDATE lotes_cultivo
                  SET ultimo_hash = ?, seq_actual = ?, updated_at = ?
                  WHERE id = ?`,
            args: [ev.event_hash, ev.seq, nowIso, ev.entidad_id],
          });
        }

        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          id: ev.entidad_id,
          token_publico: ev.entidad_id,
        });
        return;
      }

      if (body.tipo === 'BULK_CSV' && Array.isArray(body.items)) {
        const tBulkStart = performance.now();
        if (!postActor.isSuperAdmin && effectivePlanTier !== 'HACIENDA_ULTRA') {
          res.status(403).json({
            ok: false,
            code: 'ULTRA_PLAN_REQUIRED',
            error: 'La carga masiva de lotes y animales por CSV está disponible en Hacienda Ultra IA.',
          });
          return;
        }

        const items = body.items.slice(0, 100);
        if (items.length === 0) {
          res.status(400).json({ ok: false, error: 'El archivo CSV no contiene registros válidos.' });
          return;
        }

        const createdIds: Array<{ id: string; tipo: 'ANIMAL' | 'LOTE'; label: string }> = [];
        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx];
          const itemId = `csv-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
          const nonce = generateUniqueNonce();

          if (item.tipo === 'LOTE') {
            const cleanCodigo = sanitizeText(item.codigo_lote, 80) || `LOTE-${idx + 1}`;
            const cleanRubro = sanitizeText(item.rubro, 160) || 'Cultivo Certificado';
            const cleanVar = sanitizeOptionalText(item.variedad, 140);
            const supHa =
              typeof item.superficie_ha === 'number' && Number.isFinite(item.superficie_ha) && item.superficie_ha > 0
                ? item.superficie_ha
                : 1;
            const fechaSiembra = sanitizeText(item.fecha_siembra, 32) || nowIso.slice(0, 10);
            const estadoLote = sanitizeText(item.estado_lote || 'ACTIVO', 40) || 'ACTIVO';
            const canonical = buildCanonicalLotePayload({
              id: itemId,
              unidad_id: resolvedUnidadId,
              codigo_lote: cleanCodigo,
              rubro: cleanRubro,
              variedad: cleanVar,
              superficie_ha: supHa,
              fecha_siembra: fechaSiembra,
              estado_lote: estadoLote,
              nonce_unico: nonce,
            });
            const pqc = signHybridPqc(canonical);
            const evId = `ev-${itemId}`;
            const evHash = await computeSha256Hex(`${evId}|${itemId}|1|${pqc.hash_sha3_256}|${nowIso}`);

            await client.execute({
              sql: `INSERT INTO lotes_cultivo (
                id, owner_id, unidad_id, codigo_lote, rubro, variedad, superficie_ha,
                fecha_siembra, estado_lote, ultimo_hash, seq_actual, publico_vitrina,
                token_publico, hash_sha3_256, firma_ed25519, firma_mldsa65,
                pqc_algoritmo, nonce_unico, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                itemId,
                resolvedUserId,
                resolvedUnidadId,
                cleanCodigo,
                cleanRubro,
                cleanVar,
                supHa,
                fechaSiembra,
                estadoLote,
                evHash,
                itemId,
                pqc.hash_sha3_256,
                pqc.firma_ed25519,
                pqc.firma_mldsa65,
                pqc.pqc_algoritmo,
                nonce,
                nowIso,
                nowIso,
              ],
            });
            await client.execute({
              sql: `INSERT OR IGNORE INTO eventos_trazabilidad (
                event_id, owner_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
                prev_hash, event_hash, categoria_evento, descripcion, firma_hardware, fecha_evento, created_at
              ) VALUES (?, ?, ?, ?, 'LOTE', ?, 1, ?, ?, 'COSECHA', ?, 'BULK_CSV_ULTRA', ?, ?)`,
              args: [
                evId,
                resolvedUserId,
                resolvedUnidadId,
                resolvedCredentialId || resolvedUserId,
                itemId,
                '0'.repeat(64),
                evHash,
                `Carga masiva CSV: ${cleanRubro} (${cleanCodigo}, ${supHa} ha)`,
                nowIso,
                nowIso,
              ],
            });
            createdIds.push({ id: itemId, tipo: 'LOTE', label: `${cleanRubro} (${cleanCodigo})` });
          } else {
            const cleanEspecie = sanitizeText(item.especie, 40).toUpperCase() || 'BOVINO';
            const cleanIdVisual = sanitizeText(item.identificador_visual, 80) || `VE-CSV-${idx + 1}`;
            const cleanNombre = sanitizeOptionalText(item.nombre, 160);
            const cleanRaza = sanitizeText(item.raza, 120) || 'Mestizo / Comercial';
            const cleanProp = sanitizeText(item.proposito, 60).toUpperCase() || 'CRIA';
            const cleanSexo = sanitizeOptionalText(item.sexo, 20) || 'H';
            const pesoNum =
              typeof item.peso_actual_kg === 'number' && Number.isFinite(item.peso_actual_kg)
                ? item.peso_actual_kg
                : null;
            const canonical = buildCanonicalAnimalPayload({
              id: itemId,
              unidad_id: resolvedUnidadId,
              especie: cleanEspecie,
              identificador_visual: cleanIdVisual,
              nombre: cleanNombre,
              raza: cleanRaza,
              proposito: cleanProp,
              peso_actual_kg: pesoNum,
              estado_sanitario: 'APTO',
              nonce_unico: nonce,
            });
            const pqc = signHybridPqc(canonical);
            const evId = `ev-${itemId}`;
            const evHash = await computeSha256Hex(`${evId}|${itemId}|1|${pqc.hash_sha3_256}|${nowIso}`);

            await client.execute({
              sql: `INSERT INTO animales (
                id, owner_id, unidad_id, especie, modalidad_registro, identificador_visual,
                nombre, raza, sexo, proposito, peso_actual_kg, estado_sanitario,
                ultimo_hash, seq_actual, publico_vitrina, token_publico,
                hash_sha3_256, firma_ed25519, firma_mldsa65, pqc_algoritmo, nonce_unico,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'INDIVIDUAL', ?, ?, ?, ?, ?, ?, 'APTO', ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                itemId,
                resolvedUserId,
                resolvedUnidadId,
                cleanEspecie,
                cleanIdVisual,
                cleanNombre,
                cleanRaza,
                cleanSexo,
                cleanProp,
                pesoNum,
                evHash,
                itemId,
                pqc.hash_sha3_256,
                pqc.firma_ed25519,
                pqc.firma_mldsa65,
                pqc.pqc_algoritmo,
                nonce,
                nowIso,
                nowIso,
              ],
            });
            await client.execute({
              sql: `INSERT OR IGNORE INTO eventos_trazabilidad (
                event_id, owner_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
                prev_hash, event_hash, categoria_evento, descripcion, firma_hardware, fecha_evento, created_at
              ) VALUES (?, ?, ?, ?, 'ANIMAL', ?, 1, ?, ?, 'INSUMO', ?, 'BULK_CSV_ULTRA', ?, ?)`,
              args: [
                evId,
                resolvedUserId,
                resolvedUnidadId,
                resolvedCredentialId || resolvedUserId,
                itemId,
                '0'.repeat(64),
                evHash,
                `Carga masiva CSV: ${cleanEspecie} ${cleanIdVisual} (${cleanRaza})`,
                nowIso,
                nowIso,
              ],
            });
            createdIds.push({
              id: itemId,
              tipo: 'ANIMAL',
              label: cleanNombre ? `${cleanNombre} (${cleanIdVisual})` : cleanIdVisual,
            });
          }
        }

        await logApiAuditEvent(client, {
          endpoint: '/api/pasaporte',
          method: 'POST',
          actor_email: reqEmail || null,
          status_code: 200,
          latency_ms: performance.now() - tBulkStart,
          event_type: 'BULK_CSV_PASSPORTS_ISSUED',
          severity: 'SUCCESS',
          detail: `Emisión masiva CSV: ${createdIds.length} pasaportes firmados PQC para owner_id=${resolvedUserId}.`,
        });

        res.status(200).json({
          ok: true,
          createdCount: createdIds.length,
          created: createdIds,
          owner_id: resolvedUserId,
        });
        return;
      }

      res.status(400).json({ ok: false, error: 'Payload de pasaporte incompleto.' });
      return;
    }

    // ========================================================================
    // PUT / PATCH /api/pasaporte — Editar animal/lote con aislamiento `owner_id`
    // ========================================================================
    if (req.method === 'PUT' || req.method === 'PATCH') {
      let body: PasaportePutBody;
      try {
        body = await readJsonBody<PasaportePutBody>(req);
      } catch (err) {
        res.status(400).json({ ok: false, error: `JSON inválido: ${formatErrorMessage(err)}` });
        return;
      }

      const actor = await resolveAuthenticatedActor(client, req, {
        email: body.actor_email,
        userId: body.actor_user_id,
      });
      if (!actor.authenticated || !actor.ownerId) {
        res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Debes iniciar sesión para editar pasaportes.',
        });
        return;
      }

      const tipo = body.tipo;
      const id = (body.id ?? '').trim();
      const updates = body.updates ?? {};
      if (updates.publico_vitrina === true || updates.publico_vitrina === 1) {
        const kybOk = await ensureKybApprovedOrSuperAdmin(
          client,
          actor.ownerId,
          actor.email,
          actor.isSuperAdmin,
        );
        if (!kybOk) {
          res.status(403).json({
            ok: false,
            code: 'KYB_REQUIRED',
            error:
              'Verificación Legal del Productor (KYB) requerida para publicar pasaportes en la vitrina pública.',
          });
          return;
        }
      }
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

      if ((tipo !== 'ANIMAL' && tipo !== 'LOTE') || !id) {
        res.status(400).json({ ok: false, error: 'Se requieren `tipo` (ANIMAL | LOTE) e `id`.' });
        return;
      }

      if (tipo === 'ANIMAL') {
        const existingRes = await client.execute({
          sql: `SELECT id, owner_id, unidad_id, especie, nombre, identificador_visual, raza, proposito, peso_actual_kg,
                       estado_sanitario, fecha_fin_retiro, ultimo_hash, seq_actual,
                       publico_vitrina, token_publico, nonce_unico,
                       price_usd, price_unit, COALESCE(show_price_public, 0) AS show_price_public
                FROM animales WHERE id = ? LIMIT 1`,
          args: [id],
        });
        if (existingRes.rows.length === 0) {
          res.status(404).json({ ok: false, error: 'Animal no encontrado en Turso.' });
          return;
        }
        const row = existingRes.rows[0];
        const unidadId = String(row.unidad_id);
        const recordOwnerId = row.owner_id ? String(row.owner_id) : '';
        if (!actor.isSuperAdmin && recordOwnerId !== actor.ownerId) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes permiso para editar este pasaporte (no pertenece a tu cuenta).',
          });
          return;
        }
        const ownership = await verifyStrictResourceOwnership({
          client,
          endpoint: '/api/pasaporte',
          method: req.method,
          actorEmail: actor.email,
          actorUserId: actor.ownerId,
          actorRol: actor.rol,
          targetUnidadId: unidadId,
          resourceDesc: `ANIMAL ${id}`,
        });
        if (!ownership.allowed) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes permiso para editar este registro (Anti-IDOR).',
          });
          return;
        }

        const newNombre =
          updates.nombre !== undefined
            ? sanitizeOptionalText(updates.nombre, 160)
            : (row.nombre ? String(row.nombre) : null);
        const newIdentificador =
          sanitizeText(updates.identificador_visual, 80) || String(row.identificador_visual);
        const newRaza = sanitizeText(updates.raza, 120) || String(row.raza);
        const newProposito = sanitizeText(updates.proposito, 60) || String(row.proposito);
        const newPeso =
          updates.peso_actual_kg !== undefined
            ? updates.peso_actual_kg
            : row.peso_actual_kg !== null && row.peso_actual_kg !== undefined
              ? Number(row.peso_actual_kg)
              : null;
        const diasRetiro = Math.max(0, Number(updates.dias_retiro ?? body.nuevo_evento?.dias_retiro ?? 0) || 0);
        const newEstado =
          updates.estado_sanitario?.trim() ||
          (diasRetiro > 0 ? 'EN_RETIRO' : String(row.estado_sanitario ?? 'APTO'));
        const newFechaRetiro =
          diasRetiro > 0
            ? new Date(Date.now() + diasRetiro * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
            : newEstado === 'APTO'
              ? null
              : row.fecha_fin_retiro
                ? String(row.fecha_fin_retiro)
                : null;
        const newPublico =
          updates.publico_vitrina !== undefined
            ? updates.publico_vitrina === true || updates.publico_vitrina === 1
              ? 1
              : 0
            : Number(row.publico_vitrina ?? 1);
        const newPriceUsd =
          updates.price_usd !== undefined
            ? typeof updates.price_usd === 'number' && Number.isFinite(updates.price_usd) && updates.price_usd > 0
              ? Number(updates.price_usd.toFixed(2))
              : null
            : row.price_usd !== null && row.price_usd !== undefined
              ? Number(row.price_usd)
              : null;
        const newPriceUnit =
          updates.price_unit !== undefined
            ? sanitizeOptionalText(updates.price_unit, 40)
            : row.price_unit
              ? String(row.price_unit)
              : null;
        const newShowPrice =
          updates.show_price_public !== undefined
            ? updates.show_price_public === true || updates.show_price_public === 1
              ? 1
              : 0
            : Number(row.show_price_public ?? 0);

        let nextHash = String(row.ultimo_hash ?? '');
        let nextSeq = Number(row.seq_actual ?? 1);

        const evDesc = sanitizeText(body.nuevo_evento?.descripcion, 400);
        const evProd = sanitizeOptionalText(body.nuevo_evento?.producto_aplicado, 160);
        if (evDesc || evProd) {
          nextSeq += 1;
          const prevHash = nextHash || '0'.repeat(64);
          const eventId = `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
          const cat = sanitizeText(body.nuevo_evento?.categoria_evento ?? (evProd ? 'VACUNA' : 'INSUMO'), 40);
          const finalDesc = evDesc || `Aplicación de ${evProd}`;
          nextHash = await computeSha256Hex(`${eventId}|${id}|${nextSeq}|${prevHash}|${cat}|${finalDesc}|${nowIso}`);
          const credId = `cred-web-${(body.actor_email || 'owner').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)}`;

          await client.execute({
            sql: `INSERT OR IGNORE INTO credenciales_dispositivo (
              credential_id, unidad_id, rol, titular_nombre, public_key_spki,
              delegation_cert, expires_at, revoked, created_at
            ) VALUES (?, ?, 'PRODUCTOR', ?, '', '', ?, 0, ?)`,
            args: [credId, unidadId, body.actor_email || 'Productor', expiresIso, nowIso],
          });

          await client.execute({
            sql: `INSERT INTO eventos_trazabilidad (
              event_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
              prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
              dosis, dias_retiro, firma_hardware, fecha_evento, created_at
            ) VALUES (?, ?, ?, 'ANIMAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TURSO_VERIFIED', ?, ?)`,
            args: [
              eventId,
              unidadId,
              credId,
              id,
              nextSeq,
              prevHash,
              nextHash,
              cat,
              finalDesc,
              evProd,
              (body.nuevo_evento?.dosis ?? '').trim() || null,
              diasRetiro,
              nowIso,
              nowIso,
            ],
          });
        }

        const newNonce = row.nonce_unico ? String(row.nonce_unico) : generateUniqueNonce();
        const canonicalUpdated = buildCanonicalAnimalPayload({
          id,
          unidad_id: unidadId,
          especie: String(row.especie ?? 'BOVINO'),
          identificador_visual: newIdentificador,
          nombre: newNombre,
          raza: newRaza,
          proposito: newProposito,
          peso_actual_kg: newPeso,
          estado_sanitario: newEstado,
          nonce_unico: newNonce,
        });
        const pqcUpdated = signHybridPqc(canonicalUpdated);

        const updateAnimalRes = actor.isSuperAdmin
          ? await client.execute({
              sql: `UPDATE animales
                    SET nombre = ?, identificador_visual = ?, raza = ?, proposito = ?,
                        peso_actual_kg = ?, estado_sanitario = ?, fecha_fin_retiro = ?,
                        publico_vitrina = ?, price_usd = ?, price_unit = ?, show_price_public = ?,
                        ultimo_hash = ?, seq_actual = ?,
                        hash_sha3_256 = ?, firma_ed25519 = ?, firma_mldsa65 = ?,
                        pqc_algoritmo = ?, nonce_unico = ?, updated_at = ?
                    WHERE id = ?`,
              args: [
                newNombre,
                newIdentificador,
                newRaza,
                newProposito,
                newPeso,
                newEstado,
                newFechaRetiro,
                newPublico,
                newPriceUsd,
                newPriceUnit,
                newShowPrice,
                nextHash,
                nextSeq,
                pqcUpdated.hash_sha3_256,
                pqcUpdated.firma_ed25519,
                pqcUpdated.firma_mldsa65,
                pqcUpdated.pqc_algoritmo,
                newNonce,
                nowIso,
                id,
              ],
            })
          : await client.execute({
              sql: `UPDATE animales
                    SET nombre = ?, identificador_visual = ?, raza = ?, proposito = ?,
                        peso_actual_kg = ?, estado_sanitario = ?, fecha_fin_retiro = ?,
                        publico_vitrina = ?, price_usd = ?, price_unit = ?, show_price_public = ?,
                        ultimo_hash = ?, seq_actual = ?,
                        hash_sha3_256 = ?, firma_ed25519 = ?, firma_mldsa65 = ?,
                        pqc_algoritmo = ?, nonce_unico = ?, updated_at = ?
                    WHERE id = ? AND owner_id = ?`,
              args: [
                newNombre,
                newIdentificador,
                newRaza,
                newProposito,
                newPeso,
                newEstado,
                newFechaRetiro,
                newPublico,
                newPriceUsd,
                newPriceUnit,
                newShowPrice,
                nextHash,
                nextSeq,
                pqcUpdated.hash_sha3_256,
                pqcUpdated.firma_ed25519,
                pqcUpdated.firma_mldsa65,
                pqcUpdated.pqc_algoritmo,
                newNonce,
                nowIso,
                id,
                actor.ownerId,
              ],
            });
        if (updateAnimalRes.rowsAffected === 0) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No autorizado: el pasaporte no pertenece al usuario autenticado.',
          });
          return;
        }

        await logApiAuditEvent(client, {
          endpoint: '/api/pasaporte',
          method: 'PUT',
          actor_email: body.actor_email || null,
          status_code: 200,
          latency_ms: pqcUpdated.signDurationMs,
          event_type: 'PQC_PASSPORT_UPDATED_ANIMAL',
          severity: 'SUCCESS',
          detail: `Animal ${newNombre || newIdentificador} re-firmado con ${PQC_ALGORITHM_DISPLAY}.`,
        });

        res.status(200).json({
          ok: true,
          updated: true,
          id,
          unidad_id: unidadId,
          token_publico: row.token_publico ? String(row.token_publico) : id,
        });
        return;
      }

      // PUT / PATCH para LOTE
      const existingRes = await client.execute({
        sql: `SELECT id, owner_id, unidad_id, codigo_lote, rubro, variedad, superficie_ha,
                     fecha_siembra, fecha_cosecha_estimada, estado_lote, ultimo_hash, seq_actual,
                     publico_vitrina, token_publico, nonce_unico,
                     price_usd, price_unit, COALESCE(show_price_public, 0) AS show_price_public
              FROM lotes_cultivo WHERE id = ? LIMIT 1`,
        args: [id],
      });
      if (existingRes.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Lote agrícola no encontrado en Turso.' });
        return;
      }
      const row = existingRes.rows[0];
      const unidadId = String(row.unidad_id);
      const loteOwnerId = row.owner_id ? String(row.owner_id) : '';
      if (!actor.isSuperAdmin && loteOwnerId !== actor.ownerId) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No tienes permiso para editar este lote (no pertenece a tu cuenta).',
        });
        return;
      }
      const ownershipLote = await verifyStrictResourceOwnership({
        client,
        endpoint: '/api/pasaporte',
        method: req.method,
        actorEmail: actor.email,
        actorUserId: actor.ownerId,
        actorRol: actor.rol,
        targetUnidadId: unidadId,
        resourceDesc: `LOTE ${id}`,
      });
      if (!ownershipLote.allowed) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No tienes permiso para editar este lote (Anti-IDOR).',
        });
        return;
      }

      const newCodigo = sanitizeText(updates.codigo_lote, 80) || String(row.codigo_lote);
      const newRubro = sanitizeText(updates.rubro, 160) || String(row.rubro);
      const newVariedad =
        updates.variedad !== undefined
          ? sanitizeOptionalText(updates.variedad, 140)
          : (row.variedad ? String(row.variedad) : null);
      const newSuperficie =
        typeof updates.superficie_ha === 'number' && Number.isFinite(updates.superficie_ha)
          ? updates.superficie_ha
          : Number(row.superficie_ha ?? 1);
      const newEstadoLote = updates.estado_lote?.trim() || String(row.estado_lote ?? 'ACTIVO');
      const newFechaCosecha =
        updates.fecha_cosecha_estimada !== undefined
          ? (updates.fecha_cosecha_estimada?.trim() || null)
          : (row.fecha_cosecha_estimada ? String(row.fecha_cosecha_estimada) : null);
      const newPublico =
        updates.publico_vitrina !== undefined
          ? updates.publico_vitrina === true || updates.publico_vitrina === 1
            ? 1
            : 0
          : Number(row.publico_vitrina ?? 1);
      const newLotePriceUsd =
        updates.price_usd !== undefined
          ? typeof updates.price_usd === 'number' && Number.isFinite(updates.price_usd) && updates.price_usd > 0
            ? Number(updates.price_usd.toFixed(2))
            : null
          : row.price_usd !== null && row.price_usd !== undefined
            ? Number(row.price_usd)
            : null;
      const newLotePriceUnit =
        updates.price_unit !== undefined
          ? sanitizeOptionalText(updates.price_unit, 40)
          : row.price_unit
            ? String(row.price_unit)
            : null;
      const newLoteShowPrice =
        updates.show_price_public !== undefined
          ? updates.show_price_public === true || updates.show_price_public === 1
            ? 1
            : 0
          : Number(row.show_price_public ?? 0);

      let nextHash = String(row.ultimo_hash ?? '');
      let nextSeq = Number(row.seq_actual ?? 1);

      const evDesc = (body.nuevo_evento?.descripcion ?? '').trim();
      const evProd = (body.nuevo_evento?.producto_aplicado ?? '').trim() || null;
      if (evDesc || evProd) {
        nextSeq += 1;
        const prevHash = nextHash || '0'.repeat(64);
        const eventId = `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const cat = (body.nuevo_evento?.categoria_evento ?? 'INSUMO').trim();
        const finalDesc = evDesc || `Aplicación de ${evProd}`;
        nextHash = await computeSha256Hex(`${eventId}|${id}|${nextSeq}|${prevHash}|${cat}|${finalDesc}|${nowIso}`);
        const credId = `cred-web-${(body.actor_email || 'owner').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)}`;

        await client.execute({
          sql: `INSERT OR IGNORE INTO credenciales_dispositivo (
            credential_id, unidad_id, rol, titular_nombre, public_key_spki,
            delegation_cert, expires_at, revoked, created_at
          ) VALUES (?, ?, 'PRODUCTOR', ?, '', '', ?, 0, ?)`,
          args: [credId, unidadId, body.actor_email || 'Productor', expiresIso, nowIso],
        });

        await client.execute({
          sql: `INSERT INTO eventos_trazabilidad (
            event_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
            prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
            dosis, dias_retiro, firma_hardware, fecha_evento, created_at
          ) VALUES (?, ?, ?, 'LOTE', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'TURSO_VERIFIED', ?, ?)`,
          args: [
            eventId,
            unidadId,
            credId,
            id,
            nextSeq,
            prevHash,
            nextHash,
            cat,
            finalDesc,
            evProd,
            (body.nuevo_evento?.dosis ?? '').trim() || null,
            nowIso,
            nowIso,
          ],
        });
      }

      const newNonce = row.nonce_unico ? String(row.nonce_unico) : generateUniqueNonce();
      const canonicalLoteUpdated = buildCanonicalLotePayload({
        id,
        unidad_id: unidadId,
        codigo_lote: newCodigo,
        rubro: newRubro,
        variedad: newVariedad,
        superficie_ha: newSuperficie,
        fecha_siembra: String(row.fecha_siembra ?? ''),
        estado_lote: newEstadoLote,
        nonce_unico: newNonce,
      });
      const pqcLoteUpdated = signHybridPqc(canonicalLoteUpdated);

      const updateLoteRes = actor.isSuperAdmin
        ? await client.execute({
            sql: `UPDATE lotes_cultivo
                  SET codigo_lote = ?, rubro = ?, variedad = ?, superficie_ha = ?,
                      estado_lote = ?, fecha_cosecha_estimada = ?, publico_vitrina = ?,
                      price_usd = ?, price_unit = ?, show_price_public = ?,
                      ultimo_hash = ?, seq_actual = ?,
                      hash_sha3_256 = ?, firma_ed25519 = ?, firma_mldsa65 = ?,
                      pqc_algoritmo = ?, nonce_unico = ?, updated_at = ?
                  WHERE id = ?`,
            args: [
              newCodigo,
              newRubro,
              newVariedad,
              newSuperficie,
              newEstadoLote,
              newFechaCosecha,
              newPublico,
              newLotePriceUsd,
              newLotePriceUnit,
              newLoteShowPrice,
              nextHash,
              nextSeq,
              pqcLoteUpdated.hash_sha3_256,
              pqcLoteUpdated.firma_ed25519,
              pqcLoteUpdated.firma_mldsa65,
              pqcLoteUpdated.pqc_algoritmo,
              newNonce,
              nowIso,
              id,
            ],
          })
        : await client.execute({
            sql: `UPDATE lotes_cultivo
                  SET codigo_lote = ?, rubro = ?, variedad = ?, superficie_ha = ?,
                      estado_lote = ?, fecha_cosecha_estimada = ?, publico_vitrina = ?,
                      price_usd = ?, price_unit = ?, show_price_public = ?,
                      ultimo_hash = ?, seq_actual = ?,
                      hash_sha3_256 = ?, firma_ed25519 = ?, firma_mldsa65 = ?,
                      pqc_algoritmo = ?, nonce_unico = ?, updated_at = ?
                  WHERE id = ? AND owner_id = ?`,
            args: [
              newCodigo,
              newRubro,
              newVariedad,
              newSuperficie,
              newEstadoLote,
              newFechaCosecha,
              newPublico,
              newLotePriceUsd,
              newLotePriceUnit,
              newLoteShowPrice,
              nextHash,
              nextSeq,
              pqcLoteUpdated.hash_sha3_256,
              pqcLoteUpdated.firma_ed25519,
              pqcLoteUpdated.firma_mldsa65,
              pqcLoteUpdated.pqc_algoritmo,
              newNonce,
              nowIso,
              id,
              actor.ownerId,
            ],
          });
      if (updateLoteRes.rowsAffected === 0) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No autorizado: el lote no pertenece al usuario autenticado.',
        });
        return;
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/pasaporte',
        method: 'PUT',
        actor_email: body.actor_email || null,
        status_code: 200,
        latency_ms: pqcLoteUpdated.signDurationMs,
        event_type: 'PQC_PASSPORT_UPDATED_LOTE',
        severity: 'SUCCESS',
        detail: `Lote ${newRubro} (${newCodigo}) re-firmado con ${PQC_ALGORITHM_DISPLAY}.`,
      });

      res.status(200).json({
        ok: true,
        updated: true,
        id,
        unidad_id: unidadId,
        token_publico: row.token_publico ? String(row.token_publico) : id,
      });
      return;
    }

    // ========================================================================
    // DELETE /api/pasaporte — Eliminación en cascada verificada en Turso
    // ========================================================================
    if (req.method === 'DELETE') {
      let body: PasaporteDeleteBody = {};
      try {
        body = await readJsonBody<PasaporteDeleteBody>(req);
      } catch {
        body = {};
      }

      const parsedUrl = req.url ? new URL(req.url, 'https://agropass360.vercel.app') : null;
      const tipo = (
        body.tipo ??
        (typeof req.query?.tipo === 'string' ? req.query.tipo : parsedUrl?.searchParams.get('tipo') ?? '')
      ).toUpperCase() as 'ANIMAL' | 'LOTE';
      const id = (
        body.id ??
        (typeof req.query?.id === 'string' ? req.query.id : parsedUrl?.searchParams.get('id') ?? '')
      ).trim();
      const actorEmail =
        body.actor_email ??
        (typeof req.query?.actor_email === 'string'
          ? req.query.actor_email
          : parsedUrl?.searchParams.get('actor_email') ?? '');
      const actorRol =
        body.actor_rol ??
        (typeof req.query?.actor_rol === 'string'
          ? req.query.actor_rol
          : parsedUrl?.searchParams.get('actor_rol') ?? '');

      const delActor = await resolveAuthenticatedActor(client, req, {
        email: actorEmail,
        userId: body.actor_user_id,
      });
      if (!delActor.authenticated || !delActor.ownerId) {
        res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Debes iniciar sesión para eliminar pasaportes.',
        });
        return;
      }
      if (delActor.teamRole === 'CAPORAL' && !delActor.isSuperAdmin) {
        res.status(403).json({
          ok: false,
          code: 'TEAM_ROLE_FORBIDDEN',
          error: 'Tu rol CAPORAL no tiene permiso para eliminar pasaportes de la hacienda.',
        });
        return;
      }

      if ((tipo !== 'ANIMAL' && tipo !== 'LOTE') || !id) {
        res.status(400).json({ ok: false, error: 'Se requieren `tipo` (ANIMAL | LOTE) e `id`.' });
        return;
      }

      const table = tipo === 'ANIMAL' ? 'animales' : 'lotes_cultivo';
      const existingRes = await client.execute({
        sql: `SELECT id, owner_id, unidad_id FROM ${table} WHERE id = ? LIMIT 1`,
        args: [id],
      });
      if (existingRes.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Registro no encontrado en Turso.' });
        return;
      }

      const unidadId = existingRes.rows[0].unidad_id ? String(existingRes.rows[0].unidad_id) : null;
      const existingOwnerId = existingRes.rows[0].owner_id ? String(existingRes.rows[0].owner_id) : '';
      if (!delActor.isSuperAdmin && existingOwnerId !== delActor.ownerId) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No tienes permiso para eliminar un registro que pertenece a otro usuario.',
        });
        return;
      }

      const ownershipDel = await verifyStrictResourceOwnership({
        client,
        endpoint: '/api/pasaporte',
        method: 'DELETE',
        actorEmail: delActor.email,
        actorUserId: delActor.ownerId,
        actorRol: delActor.rol || actorRol,
        targetUnidadId: unidadId,
        resourceDesc: `${tipo} ${id}`,
      });
      if (!ownershipDel.allowed) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No tienes permiso para eliminar este registro (Anti-IDOR).',
        });
        return;
      }

      // Eliminación en cascada respetando llaves foráneas + validación SQL `AND owner_id = ?`
      const deleteParentCheck = delActor.isSuperAdmin
        ? await client.execute({
            sql: `SELECT id FROM ${table} WHERE id = ? LIMIT 1`,
            args: [id],
          })
        : await client.execute({
            sql: `SELECT id FROM ${table} WHERE id = ? AND owner_id = ? LIMIT 1`,
            args: [id, delActor.ownerId],
          });
      if (deleteParentCheck.rows.length === 0) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No autorizado para eliminar este registro.',
        });
        return;
      }

      await client.execute({
        sql: `DELETE FROM evidencias_multimedia WHERE entidad_tipo = ? AND entidad_id = ?`,
        args: [tipo, id],
      });
      await client.execute({
        sql: `DELETE FROM eventos_trazabilidad WHERE entidad_tipo = ? AND entidad_id = ?`,
        args: [tipo, id],
      });
      const delRes = delActor.isSuperAdmin
        ? await client.execute({
            sql: `DELETE FROM ${table} WHERE id = ?`,
            args: [id],
          })
        : await client.execute({
            sql: `DELETE FROM ${table} WHERE id = ? AND owner_id = ?`,
            args: [id, delActor.ownerId],
          });
      if (delRes.rowsAffected === 0) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No se pudo eliminar: el registro no pertenece al usuario autenticado.',
        });
        return;
      }

      res.status(200).json({ ok: true, deleted: true, id, tipo });
      return;
    }

    // ========================================================================
    // GET /api/pasaporte?list=1 — Listado Multi-Tenant Estricto (`WHERE owner_id = ?`)
    // ========================================================================
    if (req.method !== 'GET') {
      res.status(405).json({ ok: false, error: 'Método no permitido. Usa GET, POST, PUT, PATCH o DELETE.' });
      return;
    }

    const isListMode =
      req.query?.list === '1' ||
      (req.url ? new URL(req.url, 'https://agropass360.vercel.app').searchParams.get('list') === '1' : false);

    if (isListMode) {
      const listActor = await resolveAuthenticatedActor(client, req);
      if (!listActor.authenticated || !listActor.ownerId) {
        res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Sesión autenticada requerida para listar tus pasaportes.',
        });
        return;
      }

      const parsedListUrl = req.url ? new URL(req.url, 'https://agropass360.vercel.app') : null;
      const scopeParam = (
        typeof req.query?.scope === 'string'
          ? req.query.scope
          : parsedListUrl?.searchParams.get('scope') ?? ''
      )
        .trim()
        .toLowerCase();
      const isGlobalAdminAudit = listActor.isSuperAdmin && scopeParam === 'admin_audit';

      const [unidadesRes, animalesRes, lotesRes, eventosRes, evidenciasRes] = isGlobalAdminAudit
        ? await Promise.all([
            client.execute({
              sql: `SELECT id, owner_id, nombre, codigo_estado, municipio, vocacion, propietario_nombre, created_at, updated_at
                    FROM unidades_produccion ORDER BY updated_at DESC LIMIT 50`,
              args: [],
            }),
            client.execute({
              sql: `SELECT id, owner_id, unidad_id, especie, modalidad_registro, identificador_visual, nfc_uid,
                           nombre, raza, sexo, fecha_nacimiento, proposito, peso_actual_kg,
                           metadatos_especie, estado_sanitario, fecha_fin_retiro, ultimo_hash,
                           seq_actual, COALESCE(publico_vitrina, 1) AS publico_vitrina,
                           price_usd, price_unit, COALESCE(show_price_public, 0) AS show_price_public,
                           created_at, updated_at
                    FROM animales ORDER BY updated_at DESC LIMIT 100`,
              args: [],
            }),
            client.execute({
              sql: `SELECT id, owner_id, unidad_id, codigo_lote, nfc_uid, rubro, variedad, superficie_ha,
                           fecha_siembra, fecha_cosecha_estimada, estado_lote, ultimo_hash,
                           seq_actual, COALESCE(publico_vitrina, 1) AS publico_vitrina,
                           price_usd, price_unit, COALESCE(show_price_public, 0) AS show_price_public,
                           created_at, updated_at
                    FROM lotes_cultivo ORDER BY updated_at DESC LIMIT 100`,
              args: [],
            }),
            client.execute({
              sql: `SELECT event_id, owner_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
                           prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
                           dosis, dias_retiro, firma_hardware, fecha_evento, created_at
                    FROM eventos_trazabilidad ORDER BY created_at DESC LIMIT 50`,
              args: [],
            }),
            client.execute({
              sql: `SELECT COUNT(*) AS total FROM evidencias_multimedia`,
              args: [],
            }),
          ])
        : await Promise.all([
            client.execute({
              sql: `SELECT id, owner_id, nombre, codigo_estado, municipio, vocacion, propietario_nombre, created_at, updated_at
                    FROM unidades_produccion
                    WHERE owner_id = ?
                    ORDER BY updated_at DESC LIMIT 50`,
              args: [listActor.ownerId],
            }),
            client.execute({
              sql: `SELECT id, owner_id, unidad_id, especie, modalidad_registro, identificador_visual, nfc_uid,
                           nombre, raza, sexo, fecha_nacimiento, proposito, peso_actual_kg,
                           metadatos_especie, estado_sanitario, fecha_fin_retiro, ultimo_hash,
                           seq_actual, COALESCE(publico_vitrina, 1) AS publico_vitrina,
                           price_usd, price_unit, COALESCE(show_price_public, 0) AS show_price_public,
                           created_at, updated_at
                    FROM animales
                    WHERE owner_id = ?
                    ORDER BY updated_at DESC LIMIT 100`,
              args: [listActor.ownerId],
            }),
            client.execute({
              sql: `SELECT id, owner_id, unidad_id, codigo_lote, nfc_uid, rubro, variedad, superficie_ha,
                           fecha_siembra, fecha_cosecha_estimada, estado_lote, ultimo_hash,
                           seq_actual, COALESCE(publico_vitrina, 1) AS publico_vitrina,
                           price_usd, price_unit, COALESCE(show_price_public, 0) AS show_price_public,
                           created_at, updated_at
                    FROM lotes_cultivo
                    WHERE owner_id = ?
                    ORDER BY updated_at DESC LIMIT 100`,
              args: [listActor.ownerId],
            }),
            client.execute({
              sql: `SELECT event_id, owner_id, unidad_id, credential_id, entidad_tipo, entidad_id, seq,
                           prev_hash, event_hash, categoria_evento, descripcion, producto_aplicado,
                           dosis, dias_retiro, firma_hardware, fecha_evento, created_at
                    FROM eventos_trazabilidad
                    WHERE owner_id = ?
                    ORDER BY created_at DESC LIMIT 50`,
              args: [listActor.ownerId],
            }),
            client.execute({
              sql: `SELECT COUNT(*) AS total
                    FROM evidencias_multimedia e
                    WHERE (e.entidad_tipo = 'ANIMAL' AND e.entidad_id IN (SELECT id FROM animales WHERE owner_id = ?))
                       OR (e.entidad_tipo = 'LOTE' AND e.entidad_id IN (SELECT id FROM lotes_cultivo WHERE owner_id = ?))`,
              args: [listActor.ownerId, listActor.ownerId],
            }),
          ]);

      res.status(200).json({
        ok: true,
        source: 'TURSO_CLOUD',
        owner_id: listActor.ownerId,
        unidades: unidadesRes.rows,
        animales: animalesRes.rows,
        lotes: lotesRes.rows,
        eventos: eventosRes.rows,
        evidenciasCount: Number(evidenciasRes.rows[0]?.total ?? 0),
      });
      return;
    }

    // ========================================================================
    // GET /api/pasaporte?id=... — Consulta pública multi-identificador
    // ========================================================================
    const id = extractIdFromRequest(req);
    if (!id) {
      res.status(400).json({ ok: false, error: 'Falta el parámetro `id` del pasaporte.' });
      return;
    }

    const tGetStart = performance.now();
    let tipo: 'ANIMAL' | 'LOTE' | null = null;
    let entityId = '';
    let unidadId: string | null = null;
    let ultimoHash: string | null = null;
    let registro: Record<string, unknown> | null = null;
    let pqcInfo: {
      pqcVerified: boolean;
      algoritmo: string;
      hash_sha3_256: string | null;
      firma_ed25519_preview: string | null;
      firma_mldsa65_preview: string | null;
      nonce_unico: string | null;
      ed25519Valid: boolean;
      mldsa65Valid: boolean;
      hashMatches: boolean;
      verifyDurationMs: number;
    } | null = null;

    // 1. Buscar en `animales` por id, identificador_visual o token_publico
    let recordOwnerId: string | null = null;
    let docOrigenUrl: string | null = null;
    let fotoActivoUrl: string | null = null;
    const animalRes = await client.execute({
      sql: `SELECT id, owner_id, unidad_id, especie, modalidad_registro, identificador_visual, nombre,
                   raza, sexo, fecha_nacimiento, proposito, peso_actual_kg,
                   estado_sanitario, fecha_fin_retiro, ultimo_hash, seq_actual,
                   token_publico, hash_sha3_256, firma_ed25519, firma_mldsa65,
                   pqc_algoritmo, nonce_unico, price_usd, price_unit,
                   doc_origen_url, foto_activo_url,
                   COALESCE(show_price_public, 0) AS show_price_public, created_at
            FROM animales
            WHERE id = ?
               OR LOWER(identificador_visual) = LOWER(?)
               OR LOWER(COALESCE(token_publico, '')) = LOWER(?)
            LIMIT 1`,
      args: [id, id, id],
    });

    if (animalRes.rows.length > 0) {
      const r = animalRes.rows[0];
      tipo = 'ANIMAL';
      entityId = String(r.id);
      recordOwnerId = r.owner_id ? String(r.owner_id) : null;
      unidadId = r.unidad_id ? String(r.unidad_id) : null;
      ultimoHash = r.ultimo_hash ? String(r.ultimo_hash) : null;
      docOrigenUrl = r.doc_origen_url ? String(r.doc_origen_url) : null;
      fotoActivoUrl = r.foto_activo_url ? String(r.foto_activo_url) : null;
      const pesoNum =
        r.peso_actual_kg !== null && r.peso_actual_kg !== undefined
          ? Number(r.peso_actual_kg)
          : null;
      const showPublic = Number(r.show_price_public ?? 0) === 1;
      const rawPrice =
        r.price_usd !== null && r.price_usd !== undefined ? Number(r.price_usd) : null;
      const publicPrice =
        showPublic && rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0
          ? Number(rawPrice.toFixed(2))
          : null;

      registro = {
        id: entityId,
        token_publico: r.token_publico ? String(r.token_publico) : entityId,
        especie: String(r.especie ?? 'BOVINO'),
        modalidad_registro: String(r.modalidad_registro ?? 'INDIVIDUAL'),
        identificador_visual: String(r.identificador_visual ?? ''),
        nombre: r.nombre ? String(r.nombre) : null,
        raza: String(r.raza ?? ''),
        sexo: r.sexo ? String(r.sexo) : null,
        fecha_nacimiento: r.fecha_nacimiento ? String(r.fecha_nacimiento) : null,
        proposito: String(r.proposito ?? ''),
        peso_actual_kg: pesoNum,
        estado_sanitario: String(r.estado_sanitario ?? 'APTO'),
        fecha_fin_retiro: r.fecha_fin_retiro ? String(r.fecha_fin_retiro) : null,
        seq_actual: Number(r.seq_actual ?? 1),
        price_usd: publicPrice,
        price_unit: publicPrice !== null ? (r.price_unit ? String(r.price_unit) : 'por ejemplar') : null,
        show_price_public: publicPrice !== null ? 1 : 0,
        created_at: r.created_at ? String(r.created_at) : null,
      };

      const storedHash = r.hash_sha3_256 ? String(r.hash_sha3_256) : null;
      const storedEd = r.firma_ed25519 ? String(r.firma_ed25519) : null;
      const storedMl = r.firma_mldsa65 ? String(r.firma_mldsa65) : null;
      const storedNonce = r.nonce_unico ? String(r.nonce_unico) : null;

      if (storedHash && storedEd && storedMl && storedNonce) {
        const canonical = buildCanonicalAnimalPayload({
          id: entityId,
          unidad_id: unidadId || '',
          especie: String(r.especie ?? 'BOVINO'),
          identificador_visual: String(r.identificador_visual ?? ''),
          nombre: r.nombre ? String(r.nombre) : null,
          raza: String(r.raza ?? ''),
          proposito: String(r.proposito ?? ''),
          peso_actual_kg: pesoNum,
          estado_sanitario: String(r.estado_sanitario ?? 'APTO'),
          nonce_unico: storedNonce,
        });
        const v = verifyHybridPqc({
          canonicalPayload: canonical,
          hash_sha3_256: storedHash,
          firma_ed25519: storedEd,
          firma_mldsa65: storedMl,
        });
        pqcInfo = {
          pqcVerified: v.valid,
          algoritmo: PQC_ALGORITHM_DISPLAY,
          hash_sha3_256: storedHash,
          firma_ed25519_preview: `${storedEd.slice(0, 20)}…${storedEd.slice(-10)}`,
          firma_mldsa65_preview: `${storedMl.slice(0, 24)}…${storedMl.slice(-12)}`,
          nonce_unico: storedNonce,
          ed25519Valid: v.ed25519Valid,
          mldsa65Valid: v.mldsa65Valid,
          hashMatches: v.hashMatches,
          verifyDurationMs: v.verifyDurationMs,
        };
      }
    }

    // 2. Si no está en animales, buscar en `lotes_cultivo` por id, codigo_lote o token_publico
    if (!tipo) {
      const loteRes = await client.execute({
        sql: `SELECT id, owner_id, unidad_id, codigo_lote, rubro, variedad, superficie_ha,
                     fecha_siembra, fecha_cosecha_estimada, estado_lote,
                     ultimo_hash, seq_actual, token_publico,
                     hash_sha3_256, firma_ed25519, firma_mldsa65,
                     pqc_algoritmo, nonce_unico, price_usd, price_unit,
                     doc_origen_url, foto_activo_url,
                     COALESCE(show_price_public, 0) AS show_price_public, created_at
              FROM lotes_cultivo
              WHERE id = ?
                 OR LOWER(codigo_lote) = LOWER(?)
                 OR LOWER(COALESCE(token_publico, '')) = LOWER(?)
              LIMIT 1`,
        args: [id, id, id],
      });

      if (loteRes.rows.length > 0) {
        const r = loteRes.rows[0];
        tipo = 'LOTE';
        entityId = String(r.id);
        recordOwnerId = r.owner_id ? String(r.owner_id) : null;
        unidadId = r.unidad_id ? String(r.unidad_id) : null;
        ultimoHash = r.ultimo_hash ? String(r.ultimo_hash) : null;
        docOrigenUrl = r.doc_origen_url ? String(r.doc_origen_url) : null;
        fotoActivoUrl = r.foto_activo_url ? String(r.foto_activo_url) : null;
        const showPublicLote = Number(r.show_price_public ?? 0) === 1;
        const rawPriceLote =
          r.price_usd !== null && r.price_usd !== undefined ? Number(r.price_usd) : null;
        const publicPriceLote =
          showPublicLote && rawPriceLote !== null && Number.isFinite(rawPriceLote) && rawPriceLote > 0
            ? Number(rawPriceLote.toFixed(2))
            : null;

        registro = {
          id: entityId,
          token_publico: r.token_publico ? String(r.token_publico) : entityId,
          codigo_lote: String(r.codigo_lote ?? ''),
          rubro: String(r.rubro ?? ''),
          variedad: r.variedad ? String(r.variedad) : null,
          superficie_ha: Number(r.superficie_ha ?? 0),
          fecha_siembra: String(r.fecha_siembra ?? ''),
          fecha_cosecha_estimada: r.fecha_cosecha_estimada
            ? String(r.fecha_cosecha_estimada)
            : null,
          estado_lote: String(r.estado_lote ?? 'ACTIVO'),
          seq_actual: Number(r.seq_actual ?? 1),
          price_usd: publicPriceLote,
          price_unit: publicPriceLote !== null ? (r.price_unit ? String(r.price_unit) : 'por lote') : null,
          show_price_public: publicPriceLote !== null ? 1 : 0,
          created_at: r.created_at ? String(r.created_at) : null,
        };

        const storedHash = r.hash_sha3_256 ? String(r.hash_sha3_256) : null;
        const storedEd = r.firma_ed25519 ? String(r.firma_ed25519) : null;
        const storedMl = r.firma_mldsa65 ? String(r.firma_mldsa65) : null;
        const storedNonce = r.nonce_unico ? String(r.nonce_unico) : null;

        if (storedHash && storedEd && storedMl && storedNonce) {
          const canonical = buildCanonicalLotePayload({
            id: entityId,
            unidad_id: unidadId || '',
            codigo_lote: String(r.codigo_lote ?? ''),
            rubro: String(r.rubro ?? ''),
            variedad: r.variedad ? String(r.variedad) : null,
            superficie_ha: Number(r.superficie_ha ?? 0),
            fecha_siembra: String(r.fecha_siembra ?? ''),
            estado_lote: String(r.estado_lote ?? 'ACTIVO'),
            nonce_unico: storedNonce,
          });
          const v = verifyHybridPqc({
            canonicalPayload: canonical,
            hash_sha3_256: storedHash,
            firma_ed25519: storedEd,
            firma_mldsa65: storedMl,
          });
          pqcInfo = {
            pqcVerified: v.valid,
            algoritmo: PQC_ALGORITHM_DISPLAY,
            hash_sha3_256: storedHash,
            firma_ed25519_preview: `${storedEd.slice(0, 20)}…${storedEd.slice(-10)}`,
            firma_mldsa65_preview: `${storedMl.slice(0, 24)}…${storedMl.slice(-12)}`,
            nonce_unico: storedNonce,
            ed25519Valid: v.ed25519Valid,
            mldsa65Valid: v.mldsa65Valid,
            hashMatches: v.hashMatches,
            verifyDurationMs: v.verifyDurationMs,
          };
        }
      }
    }

    if (!tipo || !registro) {
      res.status(404).json({
        ok: false,
        error: 'Pasaporte no encontrado en la base de datos pública.',
      });
      return;
    }

    // 3. Foto comprimida en Cloudflare R2
    let fotoUrl: string | null = null;
    try {
      const mediaRes = await client.execute({
        sql: `SELECT url_r2 FROM evidencias_multimedia
              WHERE entidad_tipo = ? AND entidad_id = ? AND url_r2 IS NOT NULL
              ORDER BY created_at DESC LIMIT 1`,
        args: [tipo, entityId],
      });
      if (mediaRes.rows.length > 0 && mediaRes.rows[0].url_r2) {
        fotoUrl = String(mediaRes.rows[0].url_r2);
      }
    } catch {
      // Sin multimedia en R2 aún
    }

    // 4. Historial de eventos sanitarios / vacunas / insumos
    const eventos: EventRow[] = [];
    try {
      const evRes = await client.execute({
        sql: `SELECT event_id, seq, prev_hash, event_hash, categoria_evento, descripcion,
                     producto_aplicado, dosis, dias_retiro, firma_hardware, fecha_evento
              FROM eventos_trazabilidad
              WHERE entidad_tipo = ? AND entidad_id = ?
              ORDER BY seq ASC`,
        args: [tipo, entityId],
      });
      for (const r of evRes.rows) {
        eventos.push({
          event_id: String(r.event_id),
          seq: Number(r.seq ?? 1),
          prev_hash: String(r.prev_hash ?? ''),
          event_hash: String(r.event_hash ?? ''),
          categoria_evento: String(r.categoria_evento ?? 'INSUMO'),
          descripcion: String(r.descripcion ?? ''),
          producto_aplicado: r.producto_aplicado ? String(r.producto_aplicado) : null,
          dosis: r.dosis ? String(r.dosis) : null,
          dias_retiro: Number(r.dias_retiro ?? 0),
          firma_hardware: String(r.firma_hardware ?? ''),
          fecha_evento: String(r.fecha_evento ?? ''),
        });
      }
    } catch {
      // Sin eventos aún
    }

    // 5. Datos públicos básicos de la finca / empresa propietaria (incluyendo mapa público si autorizado)
    let empresa: {
      seller_owner_id?: string | null;
      finca: string;
      ubicacion: string;
      propietario_nombre: string;
      telefono: string | null;
      empresa_slug: string | null;
      ubicacion_publica?: number;
      latitud?: number | null;
      longitud?: number | null;
    } | null = null;

    if (unidadId || recordOwnerId) {
      try {
        const userRes = await client.execute({
          sql: `SELECT id, finca, ubicacion, nombre, telefono, empresa_slug,
                       latitud, longitud, ubicacion_publica
                FROM usuarios
                WHERE (id = ? AND ? != '')
                   OR (unidad_id = ? AND ? != '')
                ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END
                LIMIT 1`,
          args: [
            recordOwnerId ?? '',
            recordOwnerId ?? '',
            unidadId ?? '',
            unidadId ?? '',
            recordOwnerId ?? '',
          ],
        });
        if (userRes.rows.length > 0) {
          const u = userRes.rows[0];
          const isPublicGps = Number(u.ubicacion_publica ?? 0) === 1;
          const rawLat = u.latitud !== null && u.latitud !== undefined ? Number(u.latitud) : null;
          const rawLng = u.longitud !== null && u.longitud !== undefined ? Number(u.longitud) : null;
          empresa = {
            seller_owner_id: String(u.id ?? recordOwnerId ?? ''),
            finca: String(u.finca ?? 'Unidad Productiva AgroPass 360'),
            ubicacion: String(u.ubicacion ?? ''),
            propietario_nombre: String(u.nombre ?? ''),
            telefono: u.telefono ? String(u.telefono) : null,
            empresa_slug: u.empresa_slug ? String(u.empresa_slug) : null,
            ubicacion_publica: isPublicGps ? 1 : 0,
            latitud: isPublicGps && rawLat !== null && Number.isFinite(rawLat) ? rawLat : null,
            longitud: isPublicGps && rawLng !== null && Number.isFinite(rawLng) ? rawLng : null,
          };
        }
      } catch {
        // Fallback a unidades_produccion
      }

      if (!empresa) {
        try {
          const unitRes = await client.execute({
            sql: `SELECT nombre, municipio, codigo_estado, propietario_nombre
                  FROM unidades_produccion
                  WHERE id = ?
                  LIMIT 1`,
            args: [unidadId],
          });
          if (unitRes.rows.length > 0) {
            const u = unitRes.rows[0];
            empresa = {
              finca: String(u.nombre ?? 'Unidad Productiva AgroPass 360'),
              ubicacion: `${String(u.municipio ?? '')}${u.codigo_estado ? `, ${String(u.codigo_estado)}` : ''}`.trim(),
              propietario_nombre: String(u.propietario_nombre ?? ''),
              telefono: null,
              empresa_slug: null,
            };
          }
        } catch {
          // ignore
        }
      }
    }

    const verificacion = verifyChainIntegrity(eventos, ultimoHash);

    await logApiAuditEvent(client, {
      endpoint: '/api/pasaporte',
      method: 'GET',
      actor_email: 'public-qr-scan',
      status_code: 200,
      latency_ms: performance.now() - tGetStart,
      event_type: pqcInfo?.pqcVerified ? 'PQC_PUBLIC_VERIFY_OK' : 'PUBLIC_PASSPORT_READ',
      severity: pqcInfo && !pqcInfo.pqcVerified ? 'WARNING' : 'INFO',
      detail: `Consulta pública ${tipo} ${entityId} · PQC=${pqcInfo?.pqcVerified ? 'VERIFIED' : 'LEGACY'}`,
    });

    res.status(200).json({
      ok: true,
      tipo,
      registro,
      foto_url: fotoUrl || fotoActivoUrl,
      foto_activo_url: fotoActivoUrl || fotoUrl,
      doc_origen_url: docOrigenUrl,
      eventos,
      empresa,
      verificacion,
      pqc: pqcInfo,
      pqcVerified: pqcInfo?.pqcVerified ?? false,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error procesando pasaporte en Turso: ${formatErrorMessage(err)}`,
    });
  } finally {
    client.close();
  }
}
