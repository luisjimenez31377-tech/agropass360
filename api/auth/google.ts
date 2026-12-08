import { createClient, type Client } from '@libsql/client';
import {
  normalizeEntityType,
  normalizePlanTierForEntity,
  parseEntityTypeStrict,
  recordAccessLog,
} from '../lib/security.js';

// ============================================================================
// Endpoint Vercel: POST /api/auth/google
// Verifica ID Token de Google Identity Services contra oauth2.googleapis.com,
// sincroniza el usuario en Turso (`usuarios`) e indica `needsOnboarding` si
// aún no ha completado los datos de su unidad de producción / empresa.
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

interface GoogleTokenInfoResponse {
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
  error_description?: string;
}

type AllowedUserRole = 'PRODUCTOR' | 'INSPECTOR' | 'SUPER_ADMIN';

const PRIMARY_SUPER_ADMIN_EMAIL = 'luisjimenez31377@gmail.com';

function cleanEnvValue(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

function isSuperAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const envAdmin = cleanEnvValue(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  return normalized === PRIMARY_SUPER_ADMIN_EMAIL || (Boolean(envAdmin) && normalized === envAdmin);
}

function normalizeRole(raw: unknown): AllowedUserRole {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (val === 'INSPECTOR') return 'INSPECTOR';
  return 'PRODUCTOR';
}

async function safeAlter(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // La columna o tabla opcional ya existe o aún no se ha creado
  }
}

async function ensureUsuariosSchema(client: Client): Promise<void> {
  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS usuarios (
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
    args: [],
  });

  const alterStatements = [
    `ALTER TABLE usuarios ADD COLUMN finca TEXT`,
    `ALTER TABLE usuarios ADD COLUMN ubicacion TEXT`,
    `ALTER TABLE usuarios ADD COLUMN telefono TEXT`,
    `ALTER TABLE usuarios ADD COLUMN correo_contacto TEXT`,
    `ALTER TABLE usuarios ADD COLUMN sitio_web TEXT`,
    `ALTER TABLE usuarios ADD COLUMN descripcion_empresa TEXT`,
    `ALTER TABLE usuarios ADD COLUMN empresa_slug TEXT`,
    `ALTER TABLE usuarios ADD COLUMN logo_empresa_url TEXT`,
    `ALTER TABLE usuarios ADD COLUMN rol_unidad TEXT`,
    `ALTER TABLE usuarios ADD COLUMN unidad_id TEXT`,
    `ALTER TABLE usuarios ADD COLUMN latitud REAL`,
    `ALTER TABLE usuarios ADD COLUMN longitud REAL`,
    `ALTER TABLE usuarios ADD COLUMN ubicacion_publica INTEGER DEFAULT 0`,
    `ALTER TABLE usuarios ADD COLUMN entity_type TEXT DEFAULT 'FINCA'`,
    `ALTER TABLE usuarios ADD COLUMN plan_tier TEXT DEFAULT 'SEMILLA'`,
    `ALTER TABLE usuarios ADD COLUMN codigo_sanitario TEXT`,
    `ALTER TABLE usuarios ADD COLUMN rif TEXT`,
    `ALTER TABLE usuarios ADD COLUMN sector_industrial TEXT`,
    `ALTER TABLE usuarios ADD COLUMN farm_owner_id TEXT`,
    `ALTER TABLE usuarios ADD COLUMN team_role TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_empresa_slug ON usuarios(empresa_slug)`,
    `ALTER TABLE animales ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
    `ALTER TABLE lotes_cultivo ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
  ];

  for (const stmt of alterStatements) {
    await safeAlter(client, stmt);
  }
}

async function readJsonBody(
  req: VercelRequestLike,
): Promise<{ credential?: string; entity_type?: string; plan_tier?: string }> {
  if (req.body && typeof req.body === 'object') {
    return req.body as { credential?: string; entity_type?: string; plan_tier?: string };
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as { credential?: string; entity_type?: string; plan_tier?: string };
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
    return JSON.parse(raw) as { credential?: string; entity_type?: string; plan_tier?: string };
  }
  return {};
}

async function logGoogleFailureNonBlocking(
  req: VercelRequestLike,
  emailHint: string,
): Promise<void> {
  const tursoUrl = cleanEnvValue(process.env.TURSO_DATABASE_URL);
  const tursoToken = cleanEnvValue(process.env.TURSO_AUTH_TOKEN);
  if (!tursoUrl) return;
  const c = createClient({ url: tursoUrl, authToken: tursoToken || undefined });
  try {
    await recordAccessLog(c, req, {
      userId: null,
      email: emailHint || 'google-oauth-invalid',
      entityType: null,
      eventType: 'LOGIN_FAILED',
    });
  } catch {
    // non-blocking
  } finally {
    c.close();
  }
}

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

  const expectedClientId = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    ''
  ).trim();

  if (!expectedClientId) {
    res.status(500).json({
      ok: false,
      error: 'GOOGLE_CLIENT_ID no está configurada en el servidor.',
    });
    return;
  }

  let body: { credential?: string; entity_type?: string; plan_tier?: string };
  try {
    body = await readJsonBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
    return;
  }

  const requestedEntityType = parseEntityTypeStrict(body.entity_type);

  const credential = body.credential?.trim();
  if (!credential) {
    res.status(400).json({
      ok: false,
      error: 'Falta el campo `credential` (ID Token JWT de Google).',
    });
    return;
  }

  let tokenData: GoogleTokenInfoResponse;
  try {
    const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`;
    const response = await fetch(verifyUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(8_000),
    });

    tokenData = (await response.json()) as GoogleTokenInfoResponse;
    if (!response.ok || !tokenData.email || !tokenData.sub) {
      await logGoogleFailureNonBlocking(req, tokenData.email || 'google-token-invalid');
      res.status(401).json({
        ok: false,
        error: tokenData.error_description || 'Token de Google inválido o expirado.',
      });
      return;
    }
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: `No se pudo verificar el token con Google: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  if (tokenData.aud !== expectedClientId) {
    await logGoogleFailureNonBlocking(req, tokenData.email || 'google-aud-mismatch');
    res.status(401).json({
      ok: false,
      error: 'Audiencia (aud) del token de Google no coincide con GOOGLE_CLIENT_ID.',
    });
    return;
  }

  const isEmailVerified =
    tokenData.email_verified === 'true' || tokenData.email_verified === true;
  if (!isEmailVerified) {
    res.status(401).json({
      ok: false,
      error: 'La cuenta de Google no tiene el correo electrónico verificado.',
    });
    return;
  }

  const email = tokenData.email.trim().toLowerCase();
  const googleSub = tokenData.sub.trim();
  const displayName = (tokenData.name || email.split('@')[0]).trim();
  const picture = tokenData.picture?.trim() || null;
  const nowIso = new Date().toISOString();

  const tursoUrl = cleanEnvValue(process.env.TURSO_DATABASE_URL);
  const tursoToken = cleanEnvValue(process.env.TURSO_AUTH_TOKEN);

  if (!tursoUrl) {
    res.status(503).json({
      ok: false,
      error: 'TURSO_DATABASE_URL no está configurada en el servidor.',
    });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    await ensureUsuariosSchema(client);

    const existing = await client.execute({
      sql: `SELECT id, email, nombre, rol, finca, ubicacion, telefono, correo_contacto,
                   sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url,
                   rol_unidad, unidad_id, latitud, longitud, ubicacion_publica,
                   entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                   farm_owner_id, team_role
            FROM usuarios
            WHERE LOWER(email) = ?
            LIMIT 1`,
      args: [email],
    });

    const forcedSuperAdmin = isSuperAdminEmail(email);
    let userId = `google-${googleSub}`;
    let userNombre = displayName;
    let userRol: AllowedUserRole = forcedSuperAdmin ? 'SUPER_ADMIN' : 'PRODUCTOR';
    let entityType = requestedEntityType ?? 'FINCA';
    let planTier = normalizePlanTierForEntity(body.plan_tier, entityType);
    let codigoSanitario: string | null = null;
    let rif: string | null = null;
    let sectorIndustrial: string | null = null;
    let finca: string | null = null;
    let ubicacion: string | null = null;
    let telefono: string | null = null;
    let correoContacto: string | null = email;
    let sitioWeb: string | null = null;
    let descripcionEmpresa: string | null = null;
    let empresaSlug: string | null = null;
    let logoEmpresaUrl: string | null = null;
    let rolUnidad: string | null = null;
    let unidadId: string | null = null;
    let latitud: number | null = null;
    let longitud: number | null = null;
    let ubicacionPublica = 0;
    let isNewUser = false;

    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      userId = String(row.id ?? userId);
      userNombre = String(row.nombre ?? displayName);
      userRol = forcedSuperAdmin ? 'SUPER_ADMIN' : normalizeRole(row.rol);
      entityType = requestedEntityType ?? normalizeEntityType(row.entity_type);
      planTier = normalizePlanTierForEntity(body.plan_tier ?? row.plan_tier, entityType);
      codigoSanitario = row.codigo_sanitario ? String(row.codigo_sanitario).trim() : null;
      rif = row.rif ? String(row.rif).trim() : null;
      sectorIndustrial = row.sector_industrial ? String(row.sector_industrial).trim() : null;
      finca = row.finca ? String(row.finca).trim() : null;
      ubicacion = row.ubicacion ? String(row.ubicacion).trim() : null;
      telefono = row.telefono ? String(row.telefono).trim() : null;
      correoContacto = row.correo_contacto ? String(row.correo_contacto).trim() : email;
      sitioWeb = row.sitio_web ? String(row.sitio_web).trim() : null;
      descripcionEmpresa = row.descripcion_empresa ? String(row.descripcion_empresa).trim() : null;
      empresaSlug = row.empresa_slug ? String(row.empresa_slug).trim() : null;
      logoEmpresaUrl = row.logo_empresa_url ? String(row.logo_empresa_url).trim() : null;
      rolUnidad = row.rol_unidad ? String(row.rol_unidad).trim() : null;
      unidadId = row.unidad_id ? String(row.unidad_id).trim() : null;
      latitud = row.latitud !== null && row.latitud !== undefined ? Number(row.latitud) : null;
      longitud = row.longitud !== null && row.longitud !== undefined ? Number(row.longitud) : null;
      ubicacionPublica = Number(row.ubicacion_publica ?? 0) === 1 ? 1 : 0;

      await client.execute({
        sql: `UPDATE usuarios
              SET google_sub = ?, picture_url = ?, rol = ?,
                  entity_type = COALESCE(entity_type, ?),
                  plan_tier = COALESCE(plan_tier, ?),
                  updated_at = ?
              WHERE id = ?`,
        args: [googleSub, picture, userRol, entityType, planTier, nowIso, userId],
      });
    } else {
      isNewUser = true;
      await client.execute({
        sql: `INSERT INTO usuarios (
          id, email, nombre, rol, google_sub, picture_url, provider, correo_contacto,
          entity_type, plan_tier, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'GOOGLE', ?, ?, ?, ?, ?)`,
        args: [
          userId,
          email,
          userNombre,
          userRol,
          googleSub,
          picture,
          email,
          entityType,
          planTier,
          nowIso,
          nowIso,
        ],
      });
    }

    await recordAccessLog(client, req, {
      userId,
      email,
      entityType,
      eventType: isNewUser ? 'REGISTER' : 'LOGIN_SUCCESS',
    });

    const needsOnboarding = entityType !== 'COMPRADOR' && (!finca || !ubicacion);

    res.status(200).json({
      ok: true,
      mode: 'GOOGLE_OAUTH',
      persistedInTurso: true,
      needsOnboarding,
      user: {
        id: userId,
        sub: googleSub,
        email,
        name: userNombre,
        rol: userRol,
        entity_type: entityType,
        plan_tier: planTier,
        codigo_sanitario: codigoSanitario,
        rif,
        sector_industrial: sectorIndustrial,
        picture,
        email_verified: true,
        isNewUser,
        finca,
        ubicacion,
        telefono,
        correo_contacto: correoContacto,
        sitio_web: sitioWeb,
        descripcion_empresa: descripcionEmpresa,
        empresa_slug: empresaSlug,
        logo_empresa_url: logoEmpresaUrl,
        rol_unidad: rolUnidad,
        unidad_id: unidadId,
        latitud,
        longitud,
        ubicacion_publica: ubicacionPublica,
      },
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error sincronizando usuario Google en Turso: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
