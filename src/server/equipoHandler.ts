import { createClient, type Client } from '@libsql/client';
import { randomBytes, scryptSync } from 'node:crypto';
import { logApiAuditEvent } from '../../api/lib/pqc.js';
import {
  enforceRateLimit,
  getHeaderValue,
  parseTeamRoleStrict,
  sanitizeEmail,
  sanitizeText,
} from '../../api/lib/security.js';

// ============================================================================
// Handler Interno: /api/equipo (delegado vía api/empresa.ts)
//   Gestión de Subcuentas y Equipo de Hacienda (HACIENDA_ULTRA / SUPER_ADMIN)
//   Límite: hasta 10 usuarios vinculados al `owner_id` de la hacienda
//   Roles soportados: PROPIETARIO | VETERINARIO | CAPORAL
// ============================================================================

const MAX_FARM_TEAM_MEMBERS = 10;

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

interface EquipoBody {
  action?: 'add_member' | 'update_role' | 'remove_member';
  email?: string;
  actor_email?: string;
  usuario_id?: string;
  member_id?: string;
  member_email?: string;
  member_nombre?: string;
  member_password?: string;
  team_role?: string;
}

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

function hashSecret(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

async function readJsonBody(req: VercelRequestLike): Promise<EquipoBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as EquipoBody;
  }
  if (typeof req.body === 'string') {
    return (req.body ? JSON.parse(req.body) : {}) as EquipoBody;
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
    return (raw ? JSON.parse(raw) : {}) as EquipoBody;
  }
  return {};
}

async function safeExecute(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // Idempotent DDL ignore
  }
}

async function ensureEquipoSchema(client: Client): Promise<void> {
  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS farm_team_members (
      id TEXT PRIMARY KEY,
      farm_owner_id TEXT NOT NULL,
      member_user_id TEXT NOT NULL,
      member_email TEXT NOT NULL,
      member_nombre TEXT NOT NULL,
      team_role TEXT NOT NULL DEFAULT 'CAPORAL',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    args: [],
  });

  const alterStmts = [
    `ALTER TABLE usuarios ADD COLUMN farm_owner_id TEXT`,
    `ALTER TABLE usuarios ADD COLUMN team_role TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_farm_team_owner ON farm_team_members(farm_owner_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_farm_team_pair ON farm_team_members(farm_owner_id, member_email)`,
  ];
  for (const sql of alterStmts) {
    await safeExecute(client, sql);
  }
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

interface ResolvedFarmActor {
  authenticated: boolean;
  actorUserId: string;
  actorEmail: string;
  farmOwnerId: string;
  farmUnidadId: string | null;
  farmNombre: string | null;
  farmUbicacion: string | null;
  farmPlanTier: string;
  teamRole: string;
  isSuperAdmin: boolean;
  canManageTeam: boolean;
}

async function resolveFarmActor(
  client: Client,
  req: VercelRequestLike,
  hints?: { email?: string; userId?: string },
): Promise<ResolvedFarmActor> {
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
      actorEmail: '',
      farmOwnerId: '',
      farmUnidadId: null,
      farmNombre: null,
      farmUbicacion: null,
      farmPlanTier: 'SEMILLA',
      teamRole: 'PROPIETARIO',
      isSuperAdmin: false,
      canManageTeam: false,
    };
  }

  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  const lookup = await client.execute({
    sql: `SELECT id, email, rol, finca, ubicacion, unidad_id, plan_tier, farm_owner_id, team_role
          FROM usuarios
          WHERE (LOWER(email) = LOWER(?) AND ? != '')
             OR (id = ? AND ? != '')
          LIMIT 1`,
    args: [email, email, userIdHint, userIdHint],
  });

  if (lookup.rows.length === 0) {
    const isAdminFallback =
      email === 'luisjimenez31377@gmail.com' || (Boolean(envAdmin) && email === envAdmin);
    return {
      authenticated: isAdminFallback,
      actorUserId: userIdHint,
      actorEmail: email,
      farmOwnerId: userIdHint,
      farmUnidadId: null,
      farmNombre: null,
      farmUbicacion: null,
      farmPlanTier: isAdminFallback ? 'HACIENDA_ULTRA' : 'SEMILLA',
      teamRole: 'PROPIETARIO',
      isSuperAdmin: isAdminFallback,
      canManageTeam: isAdminFallback,
    };
  }

  const r = lookup.rows[0];
  const actorUserId = String(r.id);
  const actorEmail = sanitizeEmail(r.email) || email;
  const dbRol = String(r.rol ?? 'PRODUCTOR').trim().toUpperCase();
  const isSuperAdmin =
    dbRol === 'SUPER_ADMIN' ||
    actorEmail === 'luisjimenez31377@gmail.com' ||
    (Boolean(envAdmin) && actorEmail === envAdmin);

  const directFarmOwner = r.farm_owner_id ? String(r.farm_owner_id).trim() : '';
  const effectiveRole = parseTeamRoleStrict(r.team_role) ?? 'PROPIETARIO';

  if (directFarmOwner) {
    const parentRes = await client.execute({
      sql: `SELECT id, finca, ubicacion, unidad_id, plan_tier
            FROM usuarios
            WHERE id = ?
            LIMIT 1`,
      args: [directFarmOwner],
    });
    if (parentRes.rows.length > 0) {
      const p = parentRes.rows[0];
      return {
        authenticated: true,
        actorUserId,
        actorEmail,
        farmOwnerId: String(p.id),
        farmUnidadId: p.unidad_id ? String(p.unidad_id) : null,
        farmNombre: p.finca ? String(p.finca) : null,
        farmUbicacion: p.ubicacion ? String(p.ubicacion) : null,
        farmPlanTier: String(p.plan_tier ?? 'SEMILLA').toUpperCase(),
        teamRole: effectiveRole,
        isSuperAdmin,
        canManageTeam: isSuperAdmin || effectiveRole === 'PROPIETARIO',
      };
    }
  }

  return {
    authenticated: true,
    actorUserId,
    actorEmail,
    farmOwnerId: actorUserId,
    farmUnidadId: r.unidad_id ? String(r.unidad_id) : null,
    farmNombre: r.finca ? String(r.finca) : null,
    farmUbicacion: r.ubicacion ? String(r.ubicacion) : null,
    farmPlanTier: String(r.plan_tier ?? 'SEMILLA').toUpperCase(),
    teamRole: 'PROPIETARIO',
    isSuperAdmin,
    canManageTeam: true,
  };
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const tStart = performance.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-User-Email, X-Actor-Email, X-User-Id, X-User-Name',
  );
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const tursoUrl = cleanEnv(process.env.TURSO_DATABASE_URL);
  const tursoToken = cleanEnv(process.env.TURSO_AUTH_TOKEN);
  if (!tursoUrl) {
    res.status(503).json({ ok: false, error: 'TURSO_DATABASE_URL no configurada.' });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    await ensureEquipoSchema(client);

    const allowed = await enforceRateLimit({
      req,
      res,
      tier: req.method === 'GET' ? 'READ' : 'WRITE',
      endpoint: '/api/equipo',
      client,
      actorHint: getHeaderValue(req, 'x-user-email') || getHeaderValue(req, 'x-actor-email'),
    });
    if (!allowed) return;

    if (req.method === 'GET') {
      const actor = await resolveFarmActor(client, req);
      if (!actor.authenticated) {
        res.status(401).json({ ok: false, error: 'Sesión autenticada requerida.' });
        return;
      }

      const hasUltra = actor.isSuperAdmin || actor.farmPlanTier === 'HACIENDA_ULTRA';
      const membersRes = await client.execute({
        sql: `SELECT id, farm_owner_id, member_user_id, member_email, member_nombre,
                     team_role, status, created_at, updated_at
              FROM farm_team_members
              WHERE farm_owner_id = ?
              ORDER BY created_at ASC
              LIMIT 20`,
        args: [actor.farmOwnerId],
      });

      res.status(200).json({
        ok: true,
        farm_owner_id: actor.farmOwnerId,
        plan_tier: actor.farmPlanTier,
        has_ultra: hasUltra,
        can_manage_team: actor.canManageTeam && hasUltra,
        limit: MAX_FARM_TEAM_MEMBERS,
        members: membersRes.rows,
      });
      return;
    }

    if (req.method !== 'POST' && req.method !== 'DELETE') {
      res.status(405).json({ ok: false, error: 'Método no permitido.' });
      return;
    }

    let body: EquipoBody;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
      return;
    }

    const actor = await resolveFarmActor(client, req, {
      email: body.email || body.actor_email,
      userId: body.usuario_id,
    });
    if (!actor.authenticated) {
      res.status(401).json({ ok: false, error: 'Sesión autenticada requerida.' });
      return;
    }

    if (!actor.isSuperAdmin && actor.farmPlanTier !== 'HACIENDA_ULTRA') {
      res.status(403).json({
        ok: false,
        code: 'ULTRA_PLAN_REQUIRED',
        error: 'La gestión de equipo y subcuentas (hasta 10 usuarios) está disponible en Hacienda Ultra IA.',
      });
      return;
    }

    if (!actor.canManageTeam) {
      res.status(403).json({
        ok: false,
        code: 'TEAM_ROLE_FORBIDDEN',
        error: 'Solo el Propietario de la hacienda o SUPER_ADMIN puede administrar colaboradores.',
      });
      return;
    }

    const action = body.action || (req.method === 'DELETE' ? 'remove_member' : 'add_member');
    const nowIso = new Date().toISOString();

    if (action === 'add_member') {
      const memberEmail = sanitizeEmail(body.member_email);
      const memberNombre = sanitizeText(body.member_nombre, 140);
      const memberPassword = typeof body.member_password === 'string' ? body.member_password : '';
      const teamRole = parseTeamRoleStrict(body.team_role);

      if (!memberEmail || !memberEmail.includes('@') || !memberNombre || !teamRole) {
        res.status(400).json({
          ok: false,
          error: 'Completa nombre, correo válido y rol del colaborador (PROPIETARIO, VETERINARIO o CAPORAL).',
        });
        return;
      }
      if (memberEmail === actor.actorEmail) {
        res.status(400).json({
          ok: false,
          error: 'Ya eres el propietario principal de esta hacienda.',
        });
        return;
      }

      const countRes = await client.execute({
        sql: `SELECT COUNT(*) AS total FROM farm_team_members WHERE farm_owner_id = ?`,
        args: [actor.farmOwnerId],
      });
      const currentCount = Number(countRes.rows[0]?.total ?? 0);
      if (currentCount >= MAX_FARM_TEAM_MEMBERS) {
        res.status(400).json({
          ok: false,
          code: 'TEAM_LIMIT_REACHED',
          error: `Alcanzaste el límite de ${MAX_FARM_TEAM_MEMBERS} colaboradores del plan Hacienda Ultra IA.`,
        });
        return;
      }

      const existingUser = await client.execute({
        sql: `SELECT id, farm_owner_id FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1`,
        args: [memberEmail],
      });

      let memberUserId = '';
      const mappedSystemRol = teamRole === 'VETERINARIO' ? 'VETERINARIO' : 'PRODUCTOR';
      const rolUnidadLabel =
        teamRole === 'VETERINARIO'
          ? 'Médico Veterinario (Equipo)'
          : teamRole === 'CAPORAL'
            ? 'Caporal / Encargado (Equipo)'
            : 'Co-Propietario (Equipo)';

      if (existingUser.rows.length > 0) {
        const existingFarmOwner = existingUser.rows[0].farm_owner_id
          ? String(existingUser.rows[0].farm_owner_id)
          : '';
        if (existingFarmOwner && existingFarmOwner !== actor.farmOwnerId) {
          res.status(409).json({
            ok: false,
            error: 'Este correo ya pertenece a otra finca independiente.',
          });
          return;
        }
        if (!existingFarmOwner) {
          res.status(409).json({
            ok: false,
            error: 'Ya existe una cuenta independiente con ese correo. Usa un correo nuevo para el colaborador.',
          });
          return;
        }
        memberUserId = String(existingUser.rows[0].id);
        await client.execute({
          sql: `UPDATE usuarios
                SET nombre = ?, rol = ?, rol_unidad = ?, team_role = ?,
                    unidad_id = COALESCE(?, unidad_id),
                    finca = COALESCE(?, finca),
                    ubicacion = COALESCE(?, ubicacion),
                    plan_tier = 'HACIENDA_ULTRA',
                    updated_at = ?
                WHERE id = ?`,
          args: [
            memberNombre,
            mappedSystemRol,
            rolUnidadLabel,
            teamRole,
            actor.farmUnidadId,
            actor.farmNombre,
            actor.farmUbicacion,
            nowIso,
            memberUserId,
          ],
        });
      } else {
        if (memberPassword.length < 8) {
          res.status(400).json({
            ok: false,
            error: 'Define una contraseña inicial de al menos 8 caracteres para la subcuenta.',
          });
          return;
        }
        memberUserId = `sub-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
        const passwordHash = hashSecret(memberPassword);
        await client.execute({
          sql: `INSERT INTO usuarios (
            id, email, nombre, rol, provider, finca, ubicacion, correo_contacto,
            rol_unidad, unidad_id, password_hash, entity_type, plan_tier,
            farm_owner_id, team_role, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'LOCAL', ?, ?, ?, ?, ?, ?, 'FINCA', 'HACIENDA_ULTRA', ?, ?, ?, ?)`,
          args: [
            memberUserId,
            memberEmail,
            memberNombre,
            mappedSystemRol,
            actor.farmNombre,
            actor.farmUbicacion,
            memberEmail,
            rolUnidadLabel,
            actor.farmUnidadId,
            passwordHash,
            actor.farmOwnerId,
            teamRole,
            nowIso,
            nowIso,
          ],
        });
      }

      const memberRecordId = `tm-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
      await client.execute({
        sql: `INSERT INTO farm_team_members (
          id, farm_owner_id, member_user_id, member_email, member_nombre, team_role, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
        ON CONFLICT(farm_owner_id, member_email) DO UPDATE SET
          member_nombre = excluded.member_nombre,
          team_role = excluded.team_role,
          status = 'ACTIVE',
          updated_at = excluded.updated_at`,
        args: [
          memberRecordId,
          actor.farmOwnerId,
          memberUserId,
          memberEmail,
          memberNombre,
          teamRole,
          nowIso,
          nowIso,
        ],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/equipo',
        method: 'POST',
        actor_email: actor.actorEmail,
        status_code: 201,
        latency_ms: performance.now() - tStart,
        event_type: 'TEAM_MEMBER_ADDED',
        severity: 'SUCCESS',
        detail: `Subcuenta ${memberEmail} (${teamRole}) vinculada a hacienda owner_id=${actor.farmOwnerId}.`,
      });

      res.status(201).json({
        ok: true,
        member: {
          id: memberRecordId,
          farm_owner_id: actor.farmOwnerId,
          member_user_id: memberUserId,
          member_email: memberEmail,
          member_nombre: memberNombre,
          team_role: teamRole,
          status: 'ACTIVE',
          created_at: nowIso,
        },
      });
      return;
    }

    if (action === 'update_role') {
      const memberId = sanitizeText(body.member_id, 128);
      const nextRole = parseTeamRoleStrict(body.team_role);
      if (!memberId || !nextRole) {
        res.status(400).json({ ok: false, error: 'Se requieren `member_id` y `team_role` válidos.' });
        return;
      }
      const memberLookup = await client.execute({
        sql: `SELECT member_user_id FROM farm_team_members WHERE id = ? AND farm_owner_id = ? LIMIT 1`,
        args: [memberId, actor.farmOwnerId],
      });
      if (memberLookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Colaborador no encontrado en tu hacienda.' });
        return;
      }
      const memberUserId = String(memberLookup.rows[0].member_user_id);
      await client.execute({
        sql: `UPDATE farm_team_members SET team_role = ?, updated_at = ? WHERE id = ? AND farm_owner_id = ?`,
        args: [nextRole, nowIso, memberId, actor.farmOwnerId],
      });
      await client.execute({
        sql: `UPDATE usuarios SET team_role = ?, rol = ?, updated_at = ? WHERE id = ? AND farm_owner_id = ?`,
        args: [
          nextRole,
          nextRole === 'VETERINARIO' ? 'VETERINARIO' : 'PRODUCTOR',
          nowIso,
          memberUserId,
          actor.farmOwnerId,
        ],
      });
      res.status(200).json({ ok: true, updated: true, member_id: memberId, team_role: nextRole });
      return;
    }

    if (action === 'remove_member') {
      const memberId = sanitizeText(body.member_id, 128);
      if (!memberId) {
        res.status(400).json({ ok: false, error: 'Falta `member_id` para revocar acceso.' });
        return;
      }
      const memberLookup = await client.execute({
        sql: `SELECT member_user_id, member_email FROM farm_team_members WHERE id = ? AND farm_owner_id = ? LIMIT 1`,
        args: [memberId, actor.farmOwnerId],
      });
      if (memberLookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Colaborador no encontrado en tu hacienda.' });
        return;
      }
      const memberUserId = String(memberLookup.rows[0].member_user_id);
      const memberEmail = String(memberLookup.rows[0].member_email);

      await client.execute({
        sql: `DELETE FROM farm_team_members WHERE id = ? AND farm_owner_id = ?`,
        args: [memberId, actor.farmOwnerId],
      });
      await client.execute({
        sql: `DELETE FROM usuarios WHERE id = ? AND farm_owner_id = ?`,
        args: [memberUserId, actor.farmOwnerId],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/equipo',
        method: 'POST',
        actor_email: actor.actorEmail,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'TEAM_MEMBER_REMOVED',
        severity: 'WARNING',
        detail: `Acceso de subcuenta ${memberEmail} revocado por ${actor.actorEmail}.`,
      });

      res.status(200).json({ ok: true, deleted: true, member_id: memberId });
      return;
    }

    res.status(400).json({ ok: false, error: 'Acción no reconocida en /api/equipo.' });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error en gestión de equipo: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
