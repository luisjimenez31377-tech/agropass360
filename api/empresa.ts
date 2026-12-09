import { createClient, type Client } from '@libsql/client';
import handleEquipoRequest from '../src/server/equipoHandler.js';
import handleIaRequest from '../src/server/iaHandler.js';
import handleOrdenesRequest from '../src/server/ordenesHandler.js';
import handlePagosRequest from '../src/server/pagosHandler.js';
import {
  enforceRateLimit,
  getHeaderValue,
  normalizeEntityType,
  normalizePlanTierForEntity,
  parseEntityTypeStrict,
  sanitizeEmail,
  sanitizeOptionalText,
  sanitizeText,
  sanitizeUrl,
  verifyStrictResourceOwnership,
} from './lib/security.js';

// ============================================================================
// Endpoint Vercel: GET /api/empresa?slug=<slug> (y rewrite /api/empresa/:slug)
//                  POST /api/empresa (Onboarding y actualización de perfil comercial)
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

interface EmpresaUpsertBody {
  email?: string;
  actor_email?: string;
  usuario_id?: string;
  nombre?: string;
  finca?: string;
  ubicacion?: string;
  telefono?: string;
  correo_contacto?: string;
  sitio_web?: string;
  descripcion_empresa?: string;
  logo_empresa_url?: string;
  rol_unidad?: string;
  unidad_id?: string;
  latitud?: number | null;
  longitud?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  ubicacion_publica?: number | boolean;
  entity_type?: string;
  plan_tier?: string;
  codigo_sanitario?: string;
  rif?: string;
  sector_industrial?: string;
  kyb_submit?: boolean;
  kyb_rif?: string;
  kyb_runoppa_url?: string;
  kyb_hierro_url?: string;
}

function sanitizeKybDocUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 3_500_000) return null;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(trimmed)) return trimmed;
  if (/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

async function safeAlter(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // La columna o tabla opcional ya existe o aún no se ha creado
  }
}

async function ensureEmpresaSchema(client: Client): Promise<void> {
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
    `ALTER TABLE usuarios ADD COLUMN latitude REAL`,
    `ALTER TABLE usuarios ADD COLUMN longitude REAL`,
    `ALTER TABLE usuarios ADD COLUMN ubicacion_publica INTEGER DEFAULT 0`,
    `ALTER TABLE usuarios ADD COLUMN entity_type TEXT DEFAULT 'FINCA'`,
    `ALTER TABLE usuarios ADD COLUMN plan_tier TEXT DEFAULT 'SEMILLA'`,
    `ALTER TABLE usuarios ADD COLUMN codigo_sanitario TEXT`,
    `ALTER TABLE usuarios ADD COLUMN rif TEXT`,
    `ALTER TABLE usuarios ADD COLUMN sector_industrial TEXT`,
    `ALTER TABLE usuarios ADD COLUMN subscription_cycle TEXT`,
    `ALTER TABLE usuarios ADD COLUMN subscription_expires_at TEXT`,
    `ALTER TABLE usuarios ADD COLUMN promo_months_used INTEGER DEFAULT 0`,
    `ALTER TABLE usuarios ADD COLUMN farm_owner_id TEXT`,
    `ALTER TABLE usuarios ADD COLUMN team_role TEXT`,
    `ALTER TABLE usuarios ADD COLUMN kyb_status TEXT DEFAULT 'NO_ENVIADO'`,
    `ALTER TABLE usuarios ADD COLUMN kyb_rif TEXT`,
    `ALTER TABLE usuarios ADD COLUMN kyb_runoppa_url TEXT`,
    `ALTER TABLE usuarios ADD COLUMN kyb_hierro_url TEXT`,
    `ALTER TABLE usuarios ADD COLUMN kyb_notas TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_empresa_slug ON usuarios(empresa_slug)`,
    `ALTER TABLE animales ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
    `ALTER TABLE animales ADD COLUMN price_usd REAL`,
    `ALTER TABLE animales ADD COLUMN price_unit TEXT`,
    `ALTER TABLE animales ADD COLUMN show_price_public INTEGER DEFAULT 0`,
    `ALTER TABLE lotes_cultivo ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
    `ALTER TABLE lotes_cultivo ADD COLUMN price_usd REAL`,
    `ALTER TABLE lotes_cultivo ADD COLUMN price_unit TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN show_price_public INTEGER DEFAULT 0`,
  ];

  for (const stmt of alterStatements) {
    await safeAlter(client, stmt);
  }
}

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'finca-agropass';
}

async function generateUniqueSlug(
  client: Client,
  finca: string,
  currentEmail: string,
): Promise<string> {
  const base = slugify(finca);
  let candidate = base;
  for (let i = 0; i < 10; i++) {
    const res = await client.execute({
      sql: `SELECT email FROM usuarios WHERE LOWER(empresa_slug) = ? LIMIT 1`,
      args: [candidate],
    });
    if (res.rows.length === 0) return candidate;
    const ownerEmail = String(res.rows[0].email ?? '').trim().toLowerCase();
    if (ownerEmail === currentEmail) return candidate;
    const suffix = Math.random().toString(36).slice(2, 6);
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`;
}

async function readJsonBody(req: VercelRequestLike): Promise<EmpresaUpsertBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as EmpresaUpsertBody;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as EmpresaUpsertBody;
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
    return JSON.parse(raw) as EmpresaUpsertBody;
  }
  return {};
}

function extractSlugFromRequest(req: VercelRequestLike): string {
  const qSlug = req.query?.slug;
  if (typeof qSlug === 'string' && qSlug.trim()) {
    return qSlug.trim().toLowerCase();
  }
  if (Array.isArray(qSlug) && qSlug[0]) {
    return qSlug[0].trim().toLowerCase();
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://agropass360.vercel.app');
      const paramSlug = parsed.searchParams.get('slug');
      if (paramSlug?.trim()) return paramSlug.trim().toLowerCase();
      const match = parsed.pathname.match(/\/api\/empresa\/([^/?#]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]).trim().toLowerCase();
    } catch {
      // ignore URL parse error
    }
  }
  return '';
}

function extractQueryParam(req: VercelRequestLike, name: string): string {
  const qVal = req.query?.[name];
  if (typeof qVal === 'string' && qVal.trim()) {
    return qVal.trim();
  }
  if (Array.isArray(qVal) && qVal[0]) {
    return qVal[0].trim();
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://agropass360.vercel.app');
      const param = parsed.searchParams.get(name);
      if (param?.trim()) return param.trim();
    } catch {
      // ignore URL parse error
    }
  }
  return '';
}

function parseFiniteCoord(primary: unknown, fallback: unknown): number | null {
  const candidate = primary !== undefined && primary !== null ? primary : fallback;
  if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  if (typeof candidate === 'string' && candidate.trim() !== '') {
    const num = Number(candidate);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  // Delegación interna para /api/pagos, /api/equipo y /api/ia (mantiene <= 12 Serverless Functions en Vercel Hobby)
  const isPagosRoute =
    extractQueryParam(req, '__pagos') === '1' ||
    Boolean(req.url && /^\/api\/pagos(\?|$|\/)/i.test(req.url));
  if (isPagosRoute) {
    await handlePagosRequest(req, res);
    return;
  }

  const isEquipoRoute =
    extractQueryParam(req, '__equipo') === '1' ||
    Boolean(req.url && /^\/api\/equipo(\?|$|\/)/i.test(req.url));
  if (isEquipoRoute) {
    await handleEquipoRequest(req, res);
    return;
  }

  const isIaRoute =
    extractQueryParam(req, '__ia') === '1' ||
    Boolean(req.url && /^\/api\/ia(\?|$|\/)/i.test(req.url));
  if (isIaRoute) {
    await handleIaRequest(req, res);
    return;
  }

  const isOrdenesRoute =
    extractQueryParam(req, '__ordenes') === '1' ||
    Boolean(req.url && /^\/api\/ordenes(\?|$|\/)/i.test(req.url));
  if (isOrdenesRoute) {
    await handleOrdenesRequest(req, res);
    return;
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-User-Email, X-Actor-Email, X-User-Id',
  );
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const tursoUrl = (process.env.TURSO_DATABASE_URL ?? '').trim().replace(/^["']|["']$/g, '').trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN ?? '').trim().replace(/^["']|["']$/g, '').trim();

  // ==========================================================================
  // POST / PUT /api/empresa — Onboarding y actualización de datos comerciales
  // ==========================================================================
  if (req.method === 'POST' || req.method === 'PUT') {
    let body: EmpresaUpsertBody;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
      return;
    }

    const email = sanitizeEmail(body.email || getHeaderValue(req, 'x-user-email'));
    const actorEmail = sanitizeEmail(
      body.actor_email ||
        getHeaderValue(req, 'x-actor-email') ||
        getHeaderValue(req, 'x-user-email') ||
        email,
    );
    const actorUserId = sanitizeText(body.usuario_id || getHeaderValue(req, 'x-user-id'), 128);
    const nombre = sanitizeText(body.nombre, 160);
    const finca = sanitizeText(body.finca, 180);
    const ubicacion = sanitizeText(body.ubicacion, 180);
    const telefono = sanitizeText(body.telefono, 60);
    const correoContacto = sanitizeEmail(body.correo_contacto ?? email);
    const sitioWeb = sanitizeUrl(body.sitio_web, 300);
    const descripcionEmpresa = sanitizeOptionalText(body.descripcion_empresa, 800);
    const logoEmpresaUrl = sanitizeUrl(body.logo_empresa_url, 600);
    const rolUnidad = sanitizeText(body.rol_unidad ?? 'Productor / Propietario', 100) || 'Productor / Propietario';
    const unidadId = sanitizeOptionalText(body.unidad_id, 128);
    const latitud = parseFiniteCoord(body.latitud, body.latitude);
    const longitud = parseFiniteCoord(body.longitud, body.longitude);
    const ubicacionPublica =
      body.ubicacion_publica === true || body.ubicacion_publica === 1 ? 1 : 0;
    const rawEntityProvided = body.entity_type !== undefined && body.entity_type !== null && String(body.entity_type).trim() !== '';
    const parsedEntityType = parseEntityTypeStrict(body.entity_type);
    if (rawEntityProvided && !parsedEntityType) {
      res.status(400).json({
        ok: false,
        error:
          'Valor de `entity_type` inválido. Debe ser `FINCA`, `AGROINDUSTRIA` o `COMPRADOR`.',
      });
      return;
    }
    const codigoSanitario = sanitizeOptionalText(body.codigo_sanitario, 80);
    const rif = sanitizeOptionalText(body.rif, 40);
    const sectorIndustrial = sanitizeOptionalText(body.sector_industrial, 120);
    const kybSubmit = Boolean(body.kyb_submit);
    const kybRif = (sanitizeOptionalText(body.kyb_rif ?? body.rif, 40) ?? '').toUpperCase() || null;
    const kybRunoppaUrl = sanitizeKybDocUrl(body.kyb_runoppa_url);
    const kybHierroUrl = sanitizeKybDocUrl(body.kyb_hierro_url);
    const nowIso = new Date().toISOString();

    // Actualización simplificada de perfil para COMPRADOR (solo nombre y teléfono, sin finca ni planes)
    if (email && parsedEntityType === 'COMPRADOR' && !finca) {
      if (!tursoUrl) {
        res.status(503).json({
          ok: false,
          error: 'TURSO_DATABASE_URL no está configurada en el servidor.',
        });
        return;
      }
      const buyerClient = createClient({
        url: tursoUrl,
        authToken: tursoToken || undefined,
      });
      try {
        await ensureEmpresaSchema(buyerClient);
        const allowedRate = await enforceRateLimit({
          req,
          res,
          tier: 'WRITE',
          endpoint: '/api/empresa',
          client: buyerClient,
          actorHint: actorEmail,
        });
        if (!allowedRate) return;

        const ownership = await verifyStrictResourceOwnership({
          client: buyerClient,
          endpoint: '/api/empresa',
          method: req.method || 'POST',
          actorEmail,
          actorUserId,
          targetOwnerEmail: email,
          resourceDesc: `perfil comprador (${email})`,
        });
        if (!ownership.allowed) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes permiso para modificar el perfil de otra cuenta.',
          });
          return;
        }

        const existingBuyer = await buyerClient.execute({
          sql: `SELECT id, nombre, telefono FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
          args: [email],
        });
        const finalNombre =
          nombre ||
          (existingBuyer.rows[0]?.nombre
            ? String(existingBuyer.rows[0].nombre)
            : email.split('@')[0]);
        const finalTelefono =
          telefono ||
          (existingBuyer.rows[0]?.telefono ? String(existingBuyer.rows[0].telefono) : null);

        if (existingBuyer.rows.length > 0) {
          await buyerClient.execute({
            sql: `UPDATE usuarios
                  SET nombre = ?, telefono = ?, entity_type = 'COMPRADOR',
                      plan_tier = 'GRATIS_COMPRADOR', rol_unidad = 'Comprador / Visitante',
                      updated_at = ?
                  WHERE id = ?`,
            args: [finalNombre, finalTelefono, nowIso, String(existingBuyer.rows[0].id)],
          });
        } else {
          const newId =
            actorUserId || `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          await buyerClient.execute({
            sql: `INSERT INTO usuarios (
              id, email, nombre, rol, provider, telefono, correo_contacto,
              rol_unidad, entity_type, plan_tier, created_at, updated_at
            ) VALUES (?, ?, ?, 'INSPECTOR', 'LOCAL', ?, ?, 'Comprador / Visitante', 'COMPRADOR', 'GRATIS_COMPRADOR', ?, ?)`,
            args: [newId, email, finalNombre, finalTelefono, email, nowIso, nowIso],
          });
        }

        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          empresa: {
            email,
            nombre: finalNombre,
            telefono: finalTelefono,
            entity_type: 'COMPRADOR',
            plan_tier: 'GRATIS_COMPRADOR',
            rol_unidad: 'Comprador / Visitante',
          },
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: `Error guardando perfil comprador en Turso: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        buyerClient.close();
      }
      return;
    }

    // Actualización dedicada de plan_tier / entity_type desde la sección Planes del perfil
    if (email && (body.plan_tier || parsedEntityType) && !logoEmpresaUrl && (!finca || !ubicacion || !telefono)) {
      if (!tursoUrl) {
        res.status(503).json({
          ok: false,
          error: 'TURSO_DATABASE_URL no está configurada en el servidor.',
        });
        return;
      }
      const planClient = createClient({
        url: tursoUrl,
        authToken: tursoToken || undefined,
      });
      try {
        await ensureEmpresaSchema(planClient);
        const allowedRate = await enforceRateLimit({
          req,
          res,
          tier: 'WRITE',
          endpoint: '/api/empresa',
          client: planClient,
          actorHint: actorEmail,
        });
        if (!allowedRate) return;

        const ownership = await verifyStrictResourceOwnership({
          client: planClient,
          endpoint: '/api/empresa',
          method: 'POST',
          actorEmail,
          actorUserId,
          targetOwnerEmail: email,
          resourceDesc: `plan de suscripción (${email})`,
        });
        if (!ownership.allowed) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes autorización para modificar el plan de otra cuenta.',
          });
          return;
        }

        const curRes = await planClient.execute({
          sql: `SELECT entity_type FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
          args: [email],
        });
        const finalEntity = parsedEntityType ?? normalizeEntityType(curRes.rows[0]?.entity_type);
        const finalPlan = normalizePlanTierForEntity(body.plan_tier, finalEntity);

        await planClient.execute({
          sql: `UPDATE usuarios SET entity_type = ?, plan_tier = ?, updated_at = ? WHERE LOWER(email) = ?`,
          args: [finalEntity, finalPlan, nowIso, email],
        });

        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          empresa: {
            email,
            entity_type: finalEntity,
            plan_tier: finalPlan,
          },
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: `Error actualizando plan en Turso: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        planClient.close();
      }
      return;
    }

    // Envío dedicado de Verificación Legal del Productor (KYB) sin requerir reenviar toda la finca
    if (email && kybSubmit && !finca) {
      if (!kybRif || kybRif.length < 6 || !kybRunoppaUrl || !kybHierroUrl) {
        res.status(400).json({
          ok: false,
          error:
            'Debes ingresar un RIF válido y adjuntar obligatoriamente la Constancia RUNOPPA/Tenencia y el Registro de Hierro/Mercantil.',
        });
        return;
      }
      if (!tursoUrl) {
        res.status(503).json({
          ok: false,
          error: 'TURSO_DATABASE_URL no está configurada en el servidor.',
        });
        return;
      }
      const kybClient = createClient({
        url: tursoUrl,
        authToken: tursoToken || undefined,
      });
      try {
        await ensureEmpresaSchema(kybClient);
        const allowedRate = await enforceRateLimit({
          req,
          res,
          tier: 'WRITE',
          endpoint: '/api/empresa',
          client: kybClient,
          actorHint: actorEmail,
        });
        if (!allowedRate) return;

        const ownership = await verifyStrictResourceOwnership({
          client: kybClient,
          endpoint: '/api/empresa',
          method: req.method || 'POST',
          actorEmail,
          actorUserId,
          targetOwnerEmail: email,
          resourceDesc: `recaudos KYB (${email})`,
        });
        if (!ownership.allowed) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes autorización para actualizar los recaudos KYB de otra cuenta.',
          });
          return;
        }

        await kybClient.execute({
          sql: `UPDATE usuarios
                SET kyb_status = 'PENDIENTE',
                    kyb_rif = ?,
                    kyb_runoppa_url = ?,
                    kyb_hierro_url = ?,
                    kyb_notas = NULL,
                    rif = COALESCE(?, rif),
                    updated_at = ?
                WHERE LOWER(email) = ?`,
          args: [kybRif, kybRunoppaUrl, kybHierroUrl, kybRif, nowIso, email],
        });

        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          empresa: {
            email,
            rif: kybRif,
            kyb_status: 'PENDIENTE',
            kyb_rif: kybRif,
            kyb_runoppa_url: kybRunoppaUrl,
            kyb_hierro_url: kybHierroUrl,
            kyb_notas: null,
          },
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: `Error guardando recaudos KYB en Turso: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        kybClient.close();
      }
      return;
    }

    // Actualización rápida dedicada de logotipo de empresa sin requerir todos los campos del formulario
    if (email && logoEmpresaUrl && (!finca || !ubicacion || !telefono)) {
      if (!tursoUrl) {
        res.status(503).json({
          ok: false,
          error: 'TURSO_DATABASE_URL no está configurada en el servidor.',
        });
        return;
      }
      const logoClient = createClient({
        url: tursoUrl,
        authToken: tursoToken || undefined,
      });
      try {
        await ensureEmpresaSchema(logoClient);
        const allowedRate = await enforceRateLimit({
          req,
          res,
          tier: 'WRITE',
          endpoint: '/api/empresa',
          client: logoClient,
          actorHint: actorEmail,
        });
        if (!allowedRate) return;

        const ownership = await verifyStrictResourceOwnership({
          client: logoClient,
          endpoint: '/api/empresa',
          method: 'POST',
          actorEmail,
          actorUserId,
          targetOwnerEmail: email,
          resourceDesc: `logo de empresa (${email})`,
        });
        if (!ownership.allowed) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes autorización para modificar el logotipo de otra empresa.',
          });
          return;
        }

        await logoClient.execute({
          sql: `UPDATE usuarios SET logo_empresa_url = ?, updated_at = ? WHERE LOWER(email) = ?`,
          args: [logoEmpresaUrl, nowIso, email],
        });
        res.status(200).json({
          ok: true,
          persistedInTurso: true,
          empresa: { email, logo_empresa_url: logoEmpresaUrl },
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: `Error guardando logo en Turso: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        logoClient.close();
      }
      return;
    }

    if (!email || !finca || !ubicacion || !telefono) {
      res.status(400).json({
        ok: false,
        error: 'Se requieren email, finca, ubicacion y telefono para completar la unidad productiva.',
      });
      return;
    }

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
      await ensureEmpresaSchema(client);

      const allowedRate = await enforceRateLimit({
        req,
        res,
        tier: 'WRITE',
        endpoint: '/api/empresa',
        client,
        actorHint: actorEmail,
      });
      if (!allowedRate) return;

      const existing = await client.execute({
        sql: `SELECT id, nombre, rol, empresa_slug, unidad_id, entity_type, plan_tier,
                     logo_empresa_url, latitud, longitud, latitude, longitude,
                     codigo_sanitario, rif, sector_industrial
              FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
        args: [email],
      });

      // Validación estricta Anti-IDOR al actualizar una empresa existente o asociar una unidad_id
      if (existing.rows.length > 0) {
        const ownership = await verifyStrictResourceOwnership({
          client,
          endpoint: '/api/empresa',
          method: 'POST',
          actorEmail,
          actorUserId,
          targetOwnerEmail: email,
          resourceDesc: `perfil de empresa (${email})`,
        });
        if (!ownership.allowed) {
          res.status(403).json({
            ok: false,
            code: 'IDOR_FORBIDDEN',
            error: 'No tienes permiso para modificar el perfil comercial de otra cuenta.',
          });
          return;
        }
      }

      if (unidadId) {
        const unitOwner = await client.execute({
          sql: `SELECT email FROM usuarios WHERE unidad_id = ? LIMIT 1`,
          args: [unidadId],
        });
        if (unitOwner.rows.length > 0) {
          const ownerEmail = String(unitOwner.rows[0].email ?? '').trim().toLowerCase();
          if (ownerEmail && ownerEmail !== email) {
            const ownership = await verifyStrictResourceOwnership({
              client,
              endpoint: '/api/empresa',
              method: 'POST',
              actorEmail,
              actorUserId,
              targetOwnerEmail: ownerEmail,
              targetUnidadId: unidadId,
              resourceDesc: `unidad productiva ${unidadId}`,
            });
            if (!ownership.allowed) {
              res.status(403).json({
                ok: false,
                code: 'IDOR_FORBIDDEN',
                error: 'Esta unidad de producción pertenece a otro propietario.',
              });
              return;
            }
          }
        }
      }

      const existingSlug =
        existing.rows.length > 0 && existing.rows[0].empresa_slug
          ? String(existing.rows[0].empresa_slug).trim()
          : '';

      const empresaSlug =
        existingSlug || (await generateUniqueSlug(client, finca, email));

      const resolvedEntityType =
        parsedEntityType ??
        (existing.rows.length > 0 ? normalizeEntityType(existing.rows[0].entity_type) : 'FINCA');
      const resolvedPlanTier = normalizePlanTierForEntity(
        body.plan_tier ?? (existing.rows.length > 0 ? existing.rows[0].plan_tier : undefined),
        resolvedEntityType,
      );

      const prevLat =
        existing.rows.length > 0
          ? parseFiniteCoord(existing.rows[0].latitud, existing.rows[0].latitude)
          : null;
      const prevLng =
        existing.rows.length > 0
          ? parseFiniteCoord(existing.rows[0].longitud, existing.rows[0].longitude)
          : null;
      const finalLat = latitud ?? prevLat;
      const finalLng = longitud ?? prevLng;
      const finalLogoUrl =
        logoEmpresaUrl ||
        (existing.rows.length > 0 && existing.rows[0].logo_empresa_url
          ? String(existing.rows[0].logo_empresa_url)
          : null);
      const finalCodigoSanitario =
        codigoSanitario ||
        (existing.rows.length > 0 && existing.rows[0].codigo_sanitario
          ? String(existing.rows[0].codigo_sanitario)
          : null);
      const finalRif =
        rif ||
        (existing.rows.length > 0 && existing.rows[0].rif ? String(existing.rows[0].rif) : null);
      const finalSectorIndustrial =
        sectorIndustrial ||
        (existing.rows.length > 0 && existing.rows[0].sector_industrial
          ? String(existing.rows[0].sector_industrial)
          : null);
      let finalUnidadIdResolved = unidadId;
      let finalNombreResolved = nombre || email.split('@')[0];

      if (existing.rows.length > 0) {
        const userId = String(existing.rows[0].id);
        finalNombreResolved = nombre || String(existing.rows[0].nombre ?? email.split('@')[0]);
        finalUnidadIdResolved =
          unidadId || (existing.rows[0].unidad_id ? String(existing.rows[0].unidad_id) : null);

        await client.execute({
          sql: `UPDATE usuarios
                SET nombre = ?, finca = ?, ubicacion = ?, telefono = ?, correo_contacto = ?,
                    sitio_web = ?, descripcion_empresa = ?, empresa_slug = ?,
                    logo_empresa_url = COALESCE(?, logo_empresa_url),
                    rol_unidad = ?, unidad_id = COALESCE(?, unidad_id),
                    latitud = ?,
                    longitud = ?,
                    latitude = ?,
                    longitude = ?,
                    ubicacion_publica = ?,
                    entity_type = ?,
                    plan_tier = ?,
                    codigo_sanitario = COALESCE(?, codigo_sanitario),
                    rif = COALESCE(?, rif),
                    sector_industrial = COALESCE(?, sector_industrial),
                    kyb_status = CASE WHEN ? IS NOT NULL AND ? IS NOT NULL AND ? IS NOT NULL THEN 'PENDIENTE' ELSE COALESCE(kyb_status, 'NO_ENVIADO') END,
                    kyb_rif = COALESCE(?, kyb_rif),
                    kyb_runoppa_url = COALESCE(?, kyb_runoppa_url),
                    kyb_hierro_url = COALESCE(?, kyb_hierro_url),
                    kyb_notas = CASE WHEN ? IS NOT NULL AND ? IS NOT NULL AND ? IS NOT NULL THEN NULL ELSE kyb_notas END,
                    updated_at = ?
                WHERE id = ?`,
          args: [
            finalNombreResolved,
            finca,
            ubicacion,
            telefono,
            correoContacto,
            sitioWeb,
            descripcionEmpresa,
            empresaSlug,
            logoEmpresaUrl,
            rolUnidad,
            finalUnidadIdResolved,
            finalLat,
            finalLng,
            finalLat,
            finalLng,
            ubicacionPublica,
            resolvedEntityType,
            resolvedPlanTier,
            codigoSanitario,
            rif ?? kybRif,
            sectorIndustrial,
            kybRif,
            kybRunoppaUrl,
            kybHierroUrl,
            kybRif,
            kybRunoppaUrl,
            kybHierroUrl,
            kybRif,
            kybRunoppaUrl,
            kybHierroUrl,
            nowIso,
            userId,
          ],
        });
      } else {
        const newId = `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const initialKybStatus =
          kybRif && kybRunoppaUrl && kybHierroUrl ? 'PENDIENTE' : 'NO_ENVIADO';
        await client.execute({
          sql: `INSERT INTO usuarios (
            id, email, nombre, rol, provider, finca, ubicacion, telefono, correo_contacto,
            sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url, rol_unidad,
            unidad_id, latitud, longitud, latitude, longitude, ubicacion_publica,
            entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
            kyb_status, kyb_rif, kyb_runoppa_url, kyb_hierro_url,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'PRODUCTOR', 'LOCAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            newId,
            email,
            finalNombreResolved,
            finca,
            ubicacion,
            telefono,
            correoContacto,
            sitioWeb,
            descripcionEmpresa,
            empresaSlug,
            logoEmpresaUrl,
            rolUnidad,
            unidadId,
            finalLat,
            finalLng,
            finalLat,
            finalLng,
            ubicacionPublica,
            resolvedEntityType,
            resolvedPlanTier,
            codigoSanitario,
            rif ?? kybRif,
            sectorIndustrial,
            initialKybStatus,
            kybRif,
            kybRunoppaUrl,
            kybHierroUrl,
            nowIso,
            nowIso,
          ],
        });
      }

      res.status(200).json({
        ok: true,
        persistedInTurso: true,
        empresa: {
          email,
          nombre: finalNombreResolved,
          finca,
          ubicacion,
          telefono,
          correo_contacto: correoContacto,
          sitio_web: sitioWeb,
          descripcion_empresa: descripcionEmpresa,
          empresa_slug: empresaSlug,
          logo_empresa_url: finalLogoUrl,
          rol_unidad: rolUnidad,
          unidad_id: finalUnidadIdResolved,
          latitud: finalLat,
          longitud: finalLng,
          latitude: finalLat,
          longitude: finalLng,
          ubicacion_publica: ubicacionPublica,
          entity_type: resolvedEntityType,
          plan_tier: resolvedPlanTier,
          codigo_sanitario: finalCodigoSanitario,
          rif: finalRif,
          sector_industrial: finalSectorIndustrial,
          kyb_status:
            kybRif && kybRunoppaUrl && kybHierroUrl ? 'PENDIENTE' : undefined,
          kyb_rif: kybRif ?? undefined,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: `Error guardando unidad productiva en Turso: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      client.close();
    }
    return;
  }

  // ==========================================================================
  // GET /api/empresa
  //   a) ?email=<email>  -> Hidratación de perfil persistido del usuario en Turso
  //   b) ?scope=market   -> Directorio / Mercado público de vitrinas y lotes
  //   c) ?slug=<slug>    -> Vitrina pública de una finca/empresa sin autenticación
  // ==========================================================================
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Método no permitido. Usa GET, POST o PUT.' });
    return;
  }

  const queryEmail = sanitizeEmail(extractQueryParam(req, 'email'));
  const queryScope = extractQueryParam(req, 'scope').toLowerCase();
  const slug = extractSlugFromRequest(req);

  if (!queryEmail && queryScope !== 'market' && !slug) {
    res.status(400).json({
      ok: false,
      error: 'Falta el parámetro `slug`, `email` o `scope=market`.',
    });
    return;
  }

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
    await ensureEmpresaSchema(client);

    const allowedRead = await enforceRateLimit({
      req,
      res,
      tier: 'READ',
      endpoint: '/api/empresa',
      client,
      actorHint: queryEmail || undefined,
    });
    if (!allowedRead) return;

    // ------------------------------------------------------------------------
    // a) GET /api/empresa?email=<email> — Perfil completo persistido en Turso
    // ------------------------------------------------------------------------
    if (queryEmail) {
      const actorEmail = sanitizeEmail(
        getHeaderValue(req, 'x-user-email') || getHeaderValue(req, 'x-actor-email') || queryEmail,
      );
      const actorUserId = sanitizeText(getHeaderValue(req, 'x-user-id'), 128);
      const ownership = await verifyStrictResourceOwnership({
        client,
        endpoint: '/api/empresa',
        method: 'GET',
        actorEmail,
        actorUserId,
        targetOwnerEmail: queryEmail,
        resourceDesc: `lectura de perfil (${queryEmail})`,
      });
      if (!ownership.allowed) {
        res.status(403).json({
          ok: false,
          code: 'IDOR_FORBIDDEN',
          error: 'No tienes autorización para consultar el perfil privado de otra cuenta.',
        });
        return;
      }

      const profileRes = await client.execute({
        sql: `SELECT id, email, nombre, rol, finca, ubicacion, telefono, correo_contacto, sitio_web,
                     descripcion_empresa, empresa_slug, logo_empresa_url, rol_unidad,
                     unidad_id, latitud, longitud, latitude, longitude, ubicacion_publica,
                     entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                     subscription_cycle, subscription_expires_at,
                     COALESCE(promo_months_used, 0) AS promo_months_used,
                     farm_owner_id, team_role,
                     COALESCE(kyb_status, 'NO_ENVIADO') AS kyb_status,
                     kyb_rif, kyb_runoppa_url, kyb_hierro_url, kyb_notas
              FROM usuarios
              WHERE LOWER(email) = ?
              LIMIT 1`,
        args: [queryEmail],
      });

      if (profileRes.rows.length === 0) {
        res.status(200).json({ ok: true, found: false, empresa: null });
        return;
      }

      const row = profileRes.rows[0];
      let effectiveRow: Record<string, unknown> = row as Record<string, unknown>;
      const farmOwnerId = row.farm_owner_id ? String(row.farm_owner_id).trim() : '';
      if (farmOwnerId) {
        const ownerRes = await client.execute({
          sql: `SELECT finca, ubicacion, empresa_slug, logo_empresa_url, unidad_id,
                       latitud, longitud, latitude, longitude, ubicacion_publica,
                       entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                       subscription_cycle, subscription_expires_at,
                       COALESCE(promo_months_used, 0) AS promo_months_used
                FROM usuarios WHERE id = ? LIMIT 1`,
          args: [farmOwnerId],
        });
        if (ownerRes.rows.length > 0) {
          const parent = ownerRes.rows[0] as Record<string, unknown>;
          effectiveRow = {
            ...effectiveRow,
            finca: parent.finca ?? row.finca,
            ubicacion: parent.ubicacion ?? row.ubicacion,
            empresa_slug: parent.empresa_slug ?? row.empresa_slug,
            logo_empresa_url: parent.logo_empresa_url ?? row.logo_empresa_url,
            unidad_id: parent.unidad_id ?? row.unidad_id,
            entity_type: parent.entity_type ?? row.entity_type,
            plan_tier: parent.plan_tier ?? row.plan_tier,
            subscription_cycle: parent.subscription_cycle ?? row.subscription_cycle,
            subscription_expires_at: parent.subscription_expires_at ?? row.subscription_expires_at,
            promo_months_used: parent.promo_months_used ?? row.promo_months_used,
          };
        }
      }

      const resolvedLat = parseFiniteCoord(effectiveRow.latitud, effectiveRow.latitude);
      const resolvedLng = parseFiniteCoord(effectiveRow.longitud, effectiveRow.longitude);
      const resolvedEntity = normalizeEntityType(effectiveRow.entity_type);
      const resolvedPlan = normalizePlanTierForEntity(effectiveRow.plan_tier, resolvedEntity);

      res.status(200).json({
        ok: true,
        found: true,
        empresa: {
          id: String(row.id),
          email: String(row.email),
          nombre: row.nombre ? String(row.nombre) : '',
          rol: row.rol ? String(row.rol) : 'PRODUCTOR',
          finca: effectiveRow.finca ? String(effectiveRow.finca) : null,
          ubicacion: effectiveRow.ubicacion ? String(effectiveRow.ubicacion) : null,
          telefono: row.telefono ? String(row.telefono) : null,
          correo_contacto: row.correo_contacto ? String(row.correo_contacto) : null,
          sitio_web: row.sitio_web ? String(row.sitio_web) : null,
          descripcion_empresa: row.descripcion_empresa ? String(row.descripcion_empresa) : null,
          empresa_slug: effectiveRow.empresa_slug ? String(effectiveRow.empresa_slug) : null,
          logo_empresa_url: effectiveRow.logo_empresa_url ? String(effectiveRow.logo_empresa_url) : null,
          rol_unidad: row.rol_unidad ? String(row.rol_unidad) : null,
          unidad_id: effectiveRow.unidad_id ? String(effectiveRow.unidad_id) : null,
          latitud: resolvedLat,
          longitud: resolvedLng,
          latitude: resolvedLat,
          longitude: resolvedLng,
          ubicacion_publica: Number(effectiveRow.ubicacion_publica ?? 0) === 1 ? 1 : 0,
          entity_type: resolvedEntity,
          plan_tier: resolvedPlan,
          codigo_sanitario: effectiveRow.codigo_sanitario ? String(effectiveRow.codigo_sanitario) : null,
          rif: effectiveRow.rif ? String(effectiveRow.rif) : null,
          sector_industrial: effectiveRow.sector_industrial ? String(effectiveRow.sector_industrial) : null,
          subscription_cycle: effectiveRow.subscription_cycle ? String(effectiveRow.subscription_cycle) : null,
          subscription_expires_at: effectiveRow.subscription_expires_at ? String(effectiveRow.subscription_expires_at) : null,
          promo_months_used: Number(effectiveRow.promo_months_used ?? 0) || 0,
          farm_owner_id: farmOwnerId || null,
          team_role: row.team_role ? String(row.team_role) : null,
          kyb_status: row.kyb_status ? String(row.kyb_status) : 'NO_ENVIADO',
          kyb_rif: row.kyb_rif ? String(row.kyb_rif) : null,
          kyb_runoppa_url: row.kyb_runoppa_url ? String(row.kyb_runoppa_url) : null,
          kyb_hierro_url: row.kyb_hierro_url ? String(row.kyb_hierro_url) : null,
          kyb_notas: row.kyb_notas ? String(row.kyb_notas) : null,
        },
      });
      return;
    }

    // ------------------------------------------------------------------------
    // b) GET /api/empresa?scope=market — Vitrina Pública / Mercado General
    // ------------------------------------------------------------------------
    if (queryScope === 'market') {
      const empRes = await client.execute({
        sql: `SELECT nombre, finca, ubicacion, telefono, correo_contacto, sitio_web,
                     descripcion_empresa, empresa_slug, logo_empresa_url, rol_unidad,
                     unidad_id, latitud, longitud, latitude, longitude, ubicacion_publica,
                     entity_type, plan_tier, codigo_sanitario, rif, sector_industrial
              FROM usuarios
              WHERE empresa_slug IS NOT NULL AND TRIM(empresa_slug) != ''
                AND finca IS NOT NULL AND TRIM(finca) != ''
                AND (farm_owner_id IS NULL OR TRIM(farm_owner_id) = '')
              ORDER BY CASE
                WHEN UPPER(COALESCE(plan_tier, 'SEMILLA')) IN ('HACIENDA_ULTRA', 'AGROINDUSTRIA_B2B') THEN 0
                WHEN UPPER(COALESCE(plan_tier, 'SEMILLA')) = 'FINCA_PRO' THEN 1
                ELSE 2
              END, updated_at DESC
              LIMIT 40`,
        args: [],
      });

      const empresas = empRes.rows.map((row) => {
        const isPublicGps = Number(row.ubicacion_publica ?? 0) === 1;
        const resolvedLat = parseFiniteCoord(row.latitud, row.latitude);
        const resolvedLng = parseFiniteCoord(row.longitud, row.longitude);
        const publicEntityType = normalizeEntityType(row.entity_type);
        const publicPlanTier = normalizePlanTierForEntity(row.plan_tier, publicEntityType);
        return {
          finca: String(row.finca ?? ''),
          propietario_nombre: String(row.nombre ?? ''),
          rol_unidad: row.rol_unidad ? String(row.rol_unidad) : 'Productor / Propietario',
          ubicacion: String(row.ubicacion ?? ''),
          telefono: row.telefono ? String(row.telefono) : null,
          correo_contacto: row.correo_contacto ? String(row.correo_contacto) : null,
          sitio_web: row.sitio_web ? String(row.sitio_web) : null,
          descripcion_empresa: row.descripcion_empresa ? String(row.descripcion_empresa) : null,
          empresa_slug: String(row.empresa_slug ?? ''),
          logo_empresa_url: row.logo_empresa_url ? String(row.logo_empresa_url) : null,
          ubicacion_publica: isPublicGps ? 1 : 0,
          latitud: isPublicGps ? resolvedLat : null,
          longitud: isPublicGps ? resolvedLng : null,
          latitude: isPublicGps ? resolvedLat : null,
          longitude: isPublicGps ? resolvedLng : null,
          entity_type: publicEntityType,
          plan_tier: publicPlanTier,
        };
      });

      const sanitizePublicPrice = (
        rawPriceVal: unknown,
        rawUnitVal: unknown,
        rawShowVal: unknown,
      ): { price_usd: number | null; price_unit: string | null; show_price_public: number } => {
        const show = Number(rawShowVal ?? 0) === 1;
        const parsed =
          rawPriceVal !== null && rawPriceVal !== undefined ? Number(rawPriceVal) : null;
        if (!show || parsed === null || !Number.isFinite(parsed) || parsed <= 0) {
          return { price_usd: null, price_unit: null, show_price_public: 0 };
        }
        return {
          price_usd: Number(parsed.toFixed(2)),
          price_unit: rawUnitVal ? String(rawUnitVal) : 'por ejemplar',
          show_price_public: 1,
        };
      };

      const marketAnimales: Array<Record<string, unknown>> = [];
      const marketLotes: Array<Record<string, unknown>> = [];

      try {
        const aRes = await client.execute({
          sql: `SELECT a.id, a.especie, a.nombre, a.identificador_visual, a.raza, a.proposito,
                       a.estado_sanitario, a.peso_actual_kg,
                       a.price_usd, a.price_unit, COALESCE(a.show_price_public, 0) AS show_price_public,
                       COALESCE(a.owner_id, u.id) AS seller_owner_id,
                       u.finca AS seller_finca, u.telefono AS seller_phone, u.empresa_slug AS seller_slug,
                       (SELECT e.url_r2 FROM evidencias_multimedia e
                        WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                        ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                FROM animales a
                LEFT JOIN usuarios u ON u.id = a.owner_id
                WHERE COALESCE(a.publico_vitrina, 1) = 1
                  AND COALESCE(a.show_price_public, 0) = 1
                  AND COALESCE(a.price_usd, 0) > 0
                ORDER BY a.updated_at DESC
                LIMIT 24`,
          args: [],
        });
        for (const r of aRes.rows) {
          const pubPrice = sanitizePublicPrice(r.price_usd, r.price_unit, r.show_price_public);
          marketAnimales.push({
            id: String(r.id),
            especie: String(r.especie ?? 'BOVINO'),
            nombre: r.nombre ? String(r.nombre) : null,
            identificador_visual: String(r.identificador_visual ?? ''),
            raza: String(r.raza ?? ''),
            proposito: String(r.proposito ?? ''),
            estado_sanitario: String(r.estado_sanitario ?? 'APTO'),
            peso_actual_kg:
              r.peso_actual_kg !== null && r.peso_actual_kg !== undefined
                ? Number(r.peso_actual_kg)
                : null,
            foto_url: r.foto_url ? String(r.foto_url) : null,
            seller_owner_id: r.seller_owner_id ? String(r.seller_owner_id) : null,
            seller_finca: r.seller_finca ? String(r.seller_finca) : null,
            seller_phone: r.seller_phone ? String(r.seller_phone) : null,
            seller_slug: r.seller_slug ? String(r.seller_slug) : null,
            ...pubPrice,
          });
        }
      } catch {
        // ignore if table empty
      }

      try {
        const lRes = await client.execute({
          sql: `SELECT l.id, l.codigo_lote, l.rubro, l.variedad, l.superficie_ha,
                       l.estado_lote, l.fecha_siembra,
                       l.price_usd, l.price_unit, COALESCE(l.show_price_public, 0) AS show_price_public,
                       COALESCE(l.owner_id, u.id) AS seller_owner_id,
                       u.finca AS seller_finca, u.telefono AS seller_phone, u.empresa_slug AS seller_slug,
                       (SELECT e.url_r2 FROM evidencias_multimedia e
                        WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                        ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                FROM lotes_cultivo l
                LEFT JOIN usuarios u ON u.id = l.owner_id
                WHERE COALESCE(l.publico_vitrina, 1) = 1
                  AND COALESCE(l.show_price_public, 0) = 1
                  AND COALESCE(l.price_usd, 0) > 0
                ORDER BY l.updated_at DESC
                LIMIT 24`,
          args: [],
        });
        for (const r of lRes.rows) {
          const pubPrice = sanitizePublicPrice(
            r.price_usd,
            r.price_unit ?? 'por lote',
            r.show_price_public,
          );
          marketLotes.push({
            id: String(r.id),
            codigo_lote: String(r.codigo_lote ?? ''),
            rubro: String(r.rubro ?? ''),
            variedad: r.variedad ? String(r.variedad) : null,
            superficie_ha: Number(r.superficie_ha ?? 0),
            estado_lote: String(r.estado_lote ?? 'ACTIVO'),
            fecha_siembra: String(r.fecha_siembra ?? ''),
            foto_url: r.foto_url ? String(r.foto_url) : null,
            seller_owner_id: r.seller_owner_id ? String(r.seller_owner_id) : null,
            seller_finca: r.seller_finca ? String(r.seller_finca) : null,
            seller_phone: r.seller_phone ? String(r.seller_phone) : null,
            seller_slug: r.seller_slug ? String(r.seller_slug) : null,
            ...pubPrice,
          });
        }
      } catch {
        // ignore if table empty
      }

      res.status(200).json({
        ok: true,
        empresas,
        animales: marketAnimales,
        lotes: marketLotes,
      });
      return;
    }

    const userRes = await client.execute({
      sql: `SELECT id, nombre, finca, ubicacion, telefono, correo_contacto, sitio_web,
                   descripcion_empresa, empresa_slug, logo_empresa_url, rol_unidad,
                   unidad_id, latitud, longitud, latitude, longitude, ubicacion_publica,
                   entity_type, plan_tier, codigo_sanitario, rif, sector_industrial
            FROM usuarios
            WHERE LOWER(empresa_slug) = ?
            LIMIT 1`,
      args: [slug],
    });

    if (userRes.rows.length === 0) {
      res.status(404).json({ ok: false, error: 'No se encontró ninguna empresa con ese enlace.' });
      return;
    }

    const row = userRes.rows[0];
    const sellerOwnerId = String(row.id ?? '');
    const unidadId = row.unidad_id ? String(row.unidad_id) : null;
    const isPublicGps = Number(row.ubicacion_publica ?? 0) === 1;
    const rawLat = parseFiniteCoord(row.latitud, row.latitude);
    const rawLng = parseFiniteCoord(row.longitud, row.longitude);

    const publicEntityType = normalizeEntityType(row.entity_type);
    const publicPlanTier = normalizePlanTierForEntity(row.plan_tier, publicEntityType);

    const empresaPublica = {
      seller_owner_id: sellerOwnerId,
      finca: String(row.finca ?? 'Unidad Productiva AgroPass 360'),
      propietario_nombre: String(row.nombre ?? ''),
      rol_unidad: row.rol_unidad ? String(row.rol_unidad) : 'Productor / Propietario',
      ubicacion: String(row.ubicacion ?? ''),
      telefono: row.telefono ? String(row.telefono) : null,
      correo_contacto: row.correo_contacto ? String(row.correo_contacto) : null,
      sitio_web: row.sitio_web ? String(row.sitio_web) : null,
      descripcion_empresa: row.descripcion_empresa ? String(row.descripcion_empresa) : null,
      empresa_slug: String(row.empresa_slug ?? slug),
      logo_empresa_url: row.logo_empresa_url ? String(row.logo_empresa_url) : null,
      ubicacion_publica: isPublicGps ? 1 : 0,
      latitud: isPublicGps && rawLat !== null ? rawLat : null,
      longitud: isPublicGps && rawLng !== null ? rawLng : null,
      latitude: isPublicGps && rawLat !== null ? rawLat : null,
      longitude: isPublicGps && rawLng !== null ? rawLng : null,
      entity_type: publicEntityType,
      plan_tier: publicPlanTier,
      codigo_sanitario: row.codigo_sanitario ? String(row.codigo_sanitario) : null,
      rif: row.rif ? String(row.rif) : null,
      sector_industrial: row.sector_industrial ? String(row.sector_industrial) : null,
    };

    const sanitizeSlugItemPrice = (
      rawPriceVal: unknown,
      rawUnitVal: unknown,
      rawShowVal: unknown,
      defaultUnit: string,
    ): { price_usd: number | null; price_unit: string | null; show_price_public: number } => {
      const show = Number(rawShowVal ?? 0) === 1;
      const parsed =
        rawPriceVal !== null && rawPriceVal !== undefined ? Number(rawPriceVal) : null;
      if (!show || parsed === null || !Number.isFinite(parsed) || parsed <= 0) {
        return { price_usd: null, price_unit: null, show_price_public: 0 };
      }
      return {
        price_usd: Number(parsed.toFixed(2)),
        price_unit: rawUnitVal ? String(rawUnitVal) : defaultUnit,
        show_price_public: 1,
      };
    };

    const animales: Array<{
      id: string;
      especie: string;
      nombre: string | null;
      identificador_visual: string;
      raza: string;
      proposito: string;
      estado_sanitario: string;
      peso_actual_kg: number | null;
      foto_url: string | null;
      price_usd: number | null;
      price_unit: string | null;
      show_price_public: number;
    }> = [];

    const lotes: Array<{
      id: string;
      codigo_lote: string;
      rubro: string;
      variedad: string | null;
      superficie_ha: number;
      estado_lote: string;
      fecha_siembra: string;
      foto_url: string | null;
      price_usd: number | null;
      price_unit: string | null;
      show_price_public: number;
    }> = [];

    // Cargar catálogo público de animales (con foto R2 si existe)
    try {
      const animalesQuery = unidadId
        ? {
            sql: `SELECT a.id, a.especie, a.nombre, a.identificador_visual, a.raza, a.proposito,
                         a.estado_sanitario, a.peso_actual_kg,
                         a.price_usd, a.price_unit, COALESCE(a.show_price_public, 0) AS show_price_public,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM animales a
                  WHERE a.unidad_id = ?
                    AND COALESCE(a.publico_vitrina, 1) = 1
                    AND COALESCE(a.show_price_public, 0) = 1
                    AND COALESCE(a.price_usd, 0) > 0
                  ORDER BY a.updated_at DESC
                  LIMIT 40`,
            args: [unidadId],
          }
        : {
            sql: `SELECT a.id, a.especie, a.nombre, a.identificador_visual, a.raza, a.proposito,
                         a.estado_sanitario, a.peso_actual_kg,
                         a.price_usd, a.price_unit, COALESCE(a.show_price_public, 0) AS show_price_public,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM animales a
                  WHERE COALESCE(a.publico_vitrina, 1) = 1
                    AND COALESCE(a.show_price_public, 0) = 1
                    AND COALESCE(a.price_usd, 0) > 0
                  ORDER BY a.updated_at DESC
                  LIMIT 24`,
            args: [],
          };

      const aRes = await client.execute(animalesQuery);
      for (const r of aRes.rows) {
        const pubPrice = sanitizeSlugItemPrice(
          r.price_usd,
          r.price_unit,
          r.show_price_public,
          'por ejemplar',
        );
        animales.push({
          id: String(r.id),
          especie: String(r.especie ?? 'BOVINO'),
          nombre: r.nombre ? String(r.nombre) : null,
          identificador_visual: String(r.identificador_visual ?? ''),
          raza: String(r.raza ?? ''),
          proposito: String(r.proposito ?? ''),
          estado_sanitario: String(r.estado_sanitario ?? 'APTO'),
          peso_actual_kg: r.peso_actual_kg !== null && r.peso_actual_kg !== undefined ? Number(r.peso_actual_kg) : null,
          foto_url: r.foto_url ? String(r.foto_url) : null,
          ...pubPrice,
        });
      }
    } catch {
      // Tabla animales o evidencias_multimedia aún sin registros en Turso
    }

    // Cargar catálogo público de lotes agrícolas (con foto R2 si existe)
    try {
      const lotesQuery = unidadId
        ? {
            sql: `SELECT l.id, l.codigo_lote, l.rubro, l.variedad, l.superficie_ha,
                         l.estado_lote, l.fecha_siembra,
                         l.price_usd, l.price_unit, COALESCE(l.show_price_public, 0) AS show_price_public,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM lotes_cultivo l
                  WHERE l.unidad_id = ?
                    AND COALESCE(l.publico_vitrina, 1) = 1
                    AND COALESCE(l.show_price_public, 0) = 1
                    AND COALESCE(l.price_usd, 0) > 0
                  ORDER BY l.updated_at DESC
                  LIMIT 40`,
            args: [unidadId],
          }
        : {
            sql: `SELECT l.id, l.codigo_lote, l.rubro, l.variedad, l.superficie_ha,
                         l.estado_lote, l.fecha_siembra,
                         l.price_usd, l.price_unit, COALESCE(l.show_price_public, 0) AS show_price_public,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM lotes_cultivo l
                  WHERE COALESCE(l.publico_vitrina, 1) = 1
                    AND COALESCE(l.show_price_public, 0) = 1
                    AND COALESCE(l.price_usd, 0) > 0
                  ORDER BY l.updated_at DESC
                  LIMIT 24`,
            args: [],
          };

      const lRes = await client.execute(lotesQuery);
      for (const r of lRes.rows) {
        const pubPrice = sanitizeSlugItemPrice(
          r.price_usd,
          r.price_unit,
          r.show_price_public,
          'por lote',
        );
        lotes.push({
          id: String(r.id),
          codigo_lote: String(r.codigo_lote ?? ''),
          rubro: String(r.rubro ?? ''),
          variedad: r.variedad ? String(r.variedad) : null,
          superficie_ha: Number(r.superficie_ha ?? 0),
          estado_lote: String(r.estado_lote ?? 'ACTIVO'),
          fecha_siembra: String(r.fecha_siembra ?? ''),
          foto_url: r.foto_url ? String(r.foto_url) : null,
          ...pubPrice,
        });
      }
    } catch {
      // Tabla lotes_cultivo aún sin registros en Turso
    }

    res.status(200).json({
      ok: true,
      empresa: empresaPublica,
      animales,
      lotes,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error consultando vitrina pública: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
