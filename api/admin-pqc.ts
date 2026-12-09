import { createClient, type Client } from '@libsql/client';
import {
  buildCanonicalAnimalPayload,
  buildCanonicalLotePayload,
  ensurePqcSchemaAndAuditTable,
  generateUniqueNonce,
  getPqcPublicKeySummary,
  logApiAuditEvent,
  PQC_ALGORITHM_DISPLAY,
  signHybridPqc,
  verifyHybridPqc,
} from './lib/pqc.js';
import {
  enforceRateLimit,
  ensureAccessLogsSchema,
  getHeaderValue,
  sanitizeEmail,
  sanitizeText,
} from './lib/security.js';

// ============================================================================
// Endpoint Protegido SUPER_ADMIN: /api/admin-pqc
//   GET  /api/admin-pqc?action=logs&actor_email=...
//   POST /api/admin-pqc  { action: "sign_demo" | "simulate_replay" | "simulate_tamper", ... }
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

interface AdminPqcBody {
  action?: 'sign_demo' | 'simulate_replay' | 'simulate_tamper' | 'delete_user' | 'review_kyb';
  actor_email?: string;
  email?: string;
  usuario_id?: string;
  username?: string;
  record_id?: string;
  record_tipo?: 'ANIMAL' | 'LOTE';
  target_user_id?: string;
  decision?: 'APROBADO' | 'RECHAZADO';
  kyb_notas?: string;
}

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

async function readJsonBody(req: VercelRequestLike): Promise<AdminPqcBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as AdminPqcBody;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as AdminPqcBody;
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
    return (raw ? JSON.parse(raw) : {}) as AdminPqcBody;
  }
  return {};
}

function extractIdentityFromBearer(authHeader: string): {
  email: string;
  userId: string;
  username: string;
} {
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) return { email: '', userId: '', username: '' };
  const token = match[1].trim();
  try {
    const parts = token.split('.');
    const payloadSegment = parts.length === 3 ? parts[1] : parts[0];
    const decoded = Buffer.from(payloadSegment, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    return {
      email: sanitizeEmail(parsed.email),
      userId: sanitizeText(parsed.usuario_id ?? parsed.id ?? parsed.sub, 128),
      username: sanitizeText(parsed.username ?? parsed.name ?? parsed.nombre, 128),
    };
  } catch {
    return { email: '', userId: '', username: '' };
  }
}

function isKnownSuperAdminIdentity(e: string, u: string, idVal: string): boolean {
  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  const envAdminUser = cleanEnv(process.env.SUPER_ADMIN_USERNAME).toLowerCase();
  const eLow = e.trim().toLowerCase();
  const uLow = u.trim().toLowerCase();
  if (eLow && (eLow === 'luisjimenez31377@gmail.com' || (Boolean(envAdmin) && eLow === envAdmin))) {
    return true;
  }
  if (
    eLow === 'luistech' ||
    uLow === 'luistech' ||
    (Boolean(envAdminUser) && (eLow === envAdminUser || uLow === envAdminUser))
  ) {
    return true;
  }
  if (idVal === 'cred-super-admin-001' || idVal === 'cred-super-admin-local-001') {
    return true;
  }
  return false;
}

async function execSafeDelete(
  client: Client,
  sql: string,
  args: (string | number | null)[],
): Promise<void> {
  try {
    await client.execute({ sql, args });
  } catch {
    // Ignorar tablas o columnas inexistentes en despliegues previos
  }
}

async function isSuperAdminInTurso(
  client: Client,
  emailRaw: string,
  userIdRaw: string,
  usernameRaw: string,
): Promise<{ authorized: boolean; resolvedEmail: string }> {
  const email = sanitizeEmail(emailRaw);
  const userId = sanitizeText(userIdRaw, 128);
  const username = sanitizeText(usernameRaw, 128);
  const usernameLower = username.toLowerCase();

  if (!email && !userId && !username) {
    return { authorized: false, resolvedEmail: '' };
  }

  try {
    const res = await client.execute({
      sql: `SELECT id, email, nombre, rol
            FROM usuarios
            WHERE (LOWER(email) = LOWER(?) AND ? != '')
               OR (id = ? AND ? != '')
               OR (LOWER(nombre) = LOWER(?) AND ? != '')
            LIMIT 1`,
      args: [email, email, userId, userId, username, username],
    });

    if (res.rows.length > 0) {
      const row = res.rows[0];
      const dbId = String(row.id ?? '');
      const dbEmail = sanitizeEmail(row.email);
      const dbNombre = sanitizeText(row.nombre, 128);
      const dbRol = String(row.rol ?? '').trim().toUpperCase();

      if (dbRol === 'SUPER_ADMIN') {
        return { authorized: true, resolvedEmail: dbEmail || email || username };
      }

      if (
        isKnownSuperAdminIdentity(dbEmail, dbNombre, dbId) ||
        isKnownSuperAdminIdentity(email, username, userId)
      ) {
        try {
          await client.execute({
            sql: `UPDATE usuarios SET rol = 'SUPER_ADMIN', updated_at = ? WHERE id = ?`,
            args: [new Date().toISOString(), dbId],
          });
        } catch {
          // ignore optional role sync error
        }
        return { authorized: true, resolvedEmail: dbEmail || email || username };
      }
    }
  } catch {
    // Fallback a validación directa de identidad SUPER_ADMIN configurada
  }

  if (isKnownSuperAdminIdentity(email, usernameLower, userId)) {
    const resolvedIdentity = email || usernameLower || 'luistech';
    try {
      const nowIso = new Date().toISOString();
      await client.execute({
        sql: `INSERT OR IGNORE INTO usuarios (
          id, email, nombre, rol, provider, created_at, updated_at
        ) VALUES (?, ?, ?, 'SUPER_ADMIN', 'LOCAL', ?, ?)`,
        args: [
          userId || `superadmin-${resolvedIdentity}`,
          resolvedIdentity,
          username || resolvedIdentity,
          nowIso,
          nowIso,
        ],
      });
      await client.execute({
        sql: `UPDATE usuarios SET rol = 'SUPER_ADMIN', updated_at = ? WHERE LOWER(email) = LOWER(?) OR id = ?`,
        args: [nowIso, resolvedIdentity, userId || `superadmin-${resolvedIdentity}`],
      });
    } catch {
      // ignore if table/row not yet ready
    }
    return { authorized: true, resolvedEmail: resolvedIdentity };
  }

  return { authorized: false, resolvedEmail: email || username };
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const tStart = performance.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Actor-Email, X-User-Email, X-User-Id, X-User-Name',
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
    await ensurePqcSchemaAndAuditTable(client);

    const parsedUrl = req.url ? new URL(req.url, 'https://agropass360.vercel.app') : null;
    const headerUserEmail = getHeaderValue(req, 'x-user-email');
    const headerActorEmail = getHeaderValue(req, 'x-actor-email');
    const headerUserId = getHeaderValue(req, 'x-user-id');
    const headerUserName = getHeaderValue(req, 'x-user-name');
    const bearerIdentity = extractIdentityFromBearer(getHeaderValue(req, 'authorization'));

    const getQueryParam = (key: string): string => {
      const val = req.query?.[key];
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (Array.isArray(val) && val[0]) return val[0].trim();
      return parsedUrl?.searchParams.get(key)?.trim() ?? '';
    };

    let body: AdminPqcBody = {};
    if (req.method === 'POST') {
      try {
        body = await readJsonBody(req);
      } catch (err) {
        res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
        return;
      }
    }

    const rawActorEmail = sanitizeEmail(
      body.email ||
        body.actor_email ||
        getQueryParam('email') ||
        getQueryParam('actor_email') ||
        headerUserEmail ||
        headerActorEmail ||
        bearerIdentity.email,
    );
    const rawActorUserId = sanitizeText(
      body.usuario_id ||
        getQueryParam('usuario_id') ||
        headerUserId ||
        bearerIdentity.userId,
      128,
    );
    const rawActorUsername = sanitizeText(
      body.username ||
        getQueryParam('username') ||
        headerUserName ||
        bearerIdentity.username,
      128,
    );
    if (body.record_id) {
      body.record_id = sanitizeText(body.record_id, 128);
    }

    const rateAllowed = await enforceRateLimit({
      req,
      res,
      tier: req.method === 'GET' ? 'READ' : 'WRITE',
      endpoint: '/api/admin-pqc',
      client,
      actorHint: rawActorEmail || rawActorUsername || rawActorUserId,
    });
    if (!rateAllowed) {
      return;
    }

    const authCheck = await isSuperAdminInTurso(
      client,
      rawActorEmail,
      rawActorUserId,
      rawActorUsername,
    );
    const actorEmail = authCheck.resolvedEmail || rawActorEmail || rawActorUsername;
    if (!authCheck.authorized) {
      await logApiAuditEvent(client, {
        endpoint: '/api/admin-pqc',
        method: req.method || 'GET',
        actor_email: actorEmail || rawActorUserId || 'anonymous',
        status_code: 403,
        latency_ms: performance.now() - tStart,
        event_type: 'UNAUTHORIZED_ADMIN_ACCESS',
        severity: 'CRITICAL',
        detail: `Acceso denegado (403 Forbidden) a Consola PQC para ${actorEmail || rawActorUserId || 'usuario no autenticado'}.`,
      });
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN_SUPER_ADMIN_ONLY',
        error: 'Acceso restringido exclusivamente al rol SUPER_ADMIN.',
      });
      return;
    }

    // ========================================================================
    // GET /api/admin-pqc?action=access_logs — Bitácora de Accesos e IP (SUPER_ADMIN)
    // GET /api/admin-pqc?action=logs        — Tráfico en vivo, métricas y llaves PQC
    // ========================================================================
    if (req.method === 'GET') {
      const getAction = getQueryParam('action').toLowerCase();
      if (getAction === 'access_logs') {
        await ensureAccessLogsSchema(client);
        const filterIp = sanitizeText(getQueryParam('ip'), 80).toLowerCase();
        const filterEmail = sanitizeText(getQueryParam('filter_email'), 120).toLowerCase();
        const filterEvent = sanitizeText(getQueryParam('event_type'), 40).toUpperCase();

        const accessRes = await client.execute({
          sql: `SELECT id, user_id, email, entity_type, ip_address, user_agent, event_type, created_at
                FROM access_logs
                ORDER BY created_at DESC
                LIMIT 200`,
          args: [],
        });

        const accessLogs = accessRes.rows
          .map((r) => ({
            id: String(r.id ?? ''),
            user_id: r.user_id ? String(r.user_id) : null,
            email: String(r.email ?? ''),
            entity_type: r.entity_type ? String(r.entity_type) : null,
            ip_address: String(r.ip_address ?? 'unknown'),
            user_agent: String(r.user_agent ?? 'unknown'),
            event_type: String(r.event_type ?? 'LOGIN_SUCCESS'),
            created_at: String(r.created_at ?? ''),
          }))
          .filter((row) => {
            if (filterIp && !row.ip_address.toLowerCase().includes(filterIp)) return false;
            if (filterEmail && !row.email.toLowerCase().includes(filterEmail)) return false;
            if (filterEvent && filterEvent !== 'ALL' && row.event_type !== filterEvent) return false;
            return true;
          });

        res.status(200).json({
          ok: true,
          access_logs: accessLogs,
          total: accessLogs.length,
        });
        return;
      }

      if (getAction === 'users') {
        const kybAlters = [
          `ALTER TABLE usuarios ADD COLUMN kyb_status TEXT DEFAULT 'NO_ENVIADO'`,
          `ALTER TABLE usuarios ADD COLUMN kyb_rif TEXT`,
          `ALTER TABLE usuarios ADD COLUMN kyb_runoppa_url TEXT`,
          `ALTER TABLE usuarios ADD COLUMN kyb_hierro_url TEXT`,
          `ALTER TABLE usuarios ADD COLUMN kyb_notas TEXT`,
        ];
        for (const stmt of kybAlters) {
          await execSafeDelete(client, stmt, []);
        }

        let rows: Array<Record<string, unknown>> = [];
        try {
          const usersRes = await client.execute({
            sql: `SELECT id, email, nombre, rol, entity_type, plan_tier, email_verified,
                         COALESCE(kyb_status, 'NO_ENVIADO') AS kyb_status,
                         kyb_rif, kyb_runoppa_url, kyb_hierro_url, kyb_notas,
                         created_at
                  FROM usuarios
                  ORDER BY created_at DESC
                  LIMIT 200`,
            args: [],
          });
          rows = usersRes.rows as Array<Record<string, unknown>>;
        } catch {
          const fallbackRes = await client.execute({
            sql: `SELECT id, email, nombre, rol, created_at
                  FROM usuarios
                  ORDER BY created_at DESC
                  LIMIT 200`,
            args: [],
          });
          rows = fallbackRes.rows as Array<Record<string, unknown>>;
        }

        const users = rows.map((r) => ({
          id: String(r.id ?? ''),
          email: String(r.email ?? ''),
          nombre: String(r.nombre ?? ''),
          rol: String(r.rol ?? 'COMPRADOR'),
          entity_type: r.entity_type ? String(r.entity_type) : null,
          plan_tier: r.plan_tier ? String(r.plan_tier) : null,
          email_verified: Number(r.email_verified ?? 0),
          kyb_status: r.kyb_status ? String(r.kyb_status) : 'NO_ENVIADO',
          kyb_rif: r.kyb_rif ? String(r.kyb_rif) : null,
          kyb_runoppa_url: r.kyb_runoppa_url ? String(r.kyb_runoppa_url) : null,
          kyb_hierro_url: r.kyb_hierro_url ? String(r.kyb_hierro_url) : null,
          kyb_notas: r.kyb_notas ? String(r.kyb_notas) : null,
          created_at: String(r.created_at ?? ''),
        }));

        res.status(200).json({ ok: true, users, total: users.length });
        return;
      }

      const [logsRes, animalesRes, lotesRes] = await Promise.all([
        client.execute({
          sql: `SELECT id, endpoint, method, actor_email, status_code, latency_ms,
                       event_type, severity, detail, created_at
                FROM auditoria_api_logs
                ORDER BY created_at DESC
                LIMIT 40`,
          args: [],
        }),
        client.execute({
          sql: `SELECT id, nombre, identificador_visual, especie, raza, peso_actual_kg,
                       estado_sanitario, unidad_id, proposito, nonce_unico, hash_sha3_256
                FROM animales ORDER BY updated_at DESC LIMIT 15`,
          args: [],
        }),
        client.execute({
          sql: `SELECT id, codigo_lote, rubro, variedad, superficie_ha, fecha_siembra,
                       estado_lote, unidad_id, nonce_unico, hash_sha3_256
                FROM lotes_cultivo ORDER BY updated_at DESC LIMIT 15`,
          args: [],
        }),
      ]);

      const logs = logsRes.rows;
      const blockedCount = logs.filter(
        (l) => Number(l.status_code) === 409 || Number(l.status_code) === 422 || Number(l.status_code) === 403,
      ).length;
      const avgLatencyMs =
        logs.length > 0
          ? Number(
              (
                logs.reduce((acc, l) => acc + Number(l.latency_ms ?? 0), 0) / logs.length
              ).toFixed(1),
            )
          : 0;

      res.status(200).json({
        ok: true,
        pqcKeys: getPqcPublicKeySummary(),
        metrics: {
          totalLogs: logs.length,
          blockedAttacks: blockedCount,
          avgLatencyMs,
        },
        logs,
        sampleRecords: [
          ...animalesRes.rows.map((a) => ({
            tipo: 'ANIMAL' as const,
            id: String(a.id),
            label: `${String(a.nombre || a.identificador_visual)} (${String(a.especie)} · ${String(a.raza)})`,
            nonce_unico: a.nonce_unico ? String(a.nonce_unico) : null,
            hasPqc: Boolean(a.hash_sha3_256),
          })),
          ...lotesRes.rows.map((l) => ({
            tipo: 'LOTE' as const,
            id: String(l.id),
            label: `${String(l.rubro)} · Lote ${String(l.codigo_lote)}`,
            nonce_unico: l.nonce_unico ? String(l.nonce_unico) : null,
            hasPqc: Boolean(l.hash_sha3_256),
          })),
        ],
      });
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Método no permitido.' });
      return;
    }

    const action = body.action;

    // ========================================================================
    // POST action: "sign_demo" — Firma y verificación híbrida PQC en vivo
    // ========================================================================
    if (action === 'sign_demo') {
      let targetLabel = 'Ejemplar Demo Brahman #VE-PQC-001';
      let targetId = 'demo-pqc-001';
      let nonceUnico = generateUniqueNonce();
      let canonicalPayload = buildCanonicalAnimalPayload({
        id: targetId,
        unidad_id: 'unidad-demo-pqc',
        especie: 'BOVINO',
        identificador_visual: 'VE-PQC-001',
        nombre: 'Toro Demo Cuántico',
        raza: 'Brahman Rojo',
        proposito: 'CRIA',
        peso_actual_kg: 540,
        estado_sanitario: 'APTO',
        nonce_unico: nonceUnico,
      });

      if (body.record_id && body.record_tipo === 'ANIMAL') {
        const r = await client.execute({
          sql: `SELECT id, unidad_id, especie, identificador_visual, nombre, raza, proposito,
                       peso_actual_kg, estado_sanitario, nonce_unico
                FROM animales WHERE id = ? LIMIT 1`,
          args: [body.record_id],
        });
        if (r.rows.length > 0) {
          const row = r.rows[0];
          targetId = String(row.id);
          targetLabel = `${String(row.nombre || row.identificador_visual)} (${String(row.especie)})`;
          nonceUnico = row.nonce_unico ? String(row.nonce_unico) : generateUniqueNonce();
          canonicalPayload = buildCanonicalAnimalPayload({
            id: targetId,
            unidad_id: String(row.unidad_id),
            especie: String(row.especie),
            identificador_visual: String(row.identificador_visual),
            nombre: row.nombre ? String(row.nombre) : null,
            raza: String(row.raza),
            proposito: String(row.proposito),
            peso_actual_kg:
              row.peso_actual_kg !== null && row.peso_actual_kg !== undefined
                ? Number(row.peso_actual_kg)
                : null,
            estado_sanitario: String(row.estado_sanitario ?? 'APTO'),
            nonce_unico: nonceUnico,
          });
        }
      } else if (body.record_id && body.record_tipo === 'LOTE') {
        const r = await client.execute({
          sql: `SELECT id, unidad_id, codigo_lote, rubro, variedad, superficie_ha,
                       fecha_siembra, estado_lote, nonce_unico
                FROM lotes_cultivo WHERE id = ? LIMIT 1`,
          args: [body.record_id],
        });
        if (r.rows.length > 0) {
          const row = r.rows[0];
          targetId = String(row.id);
          targetLabel = `${String(row.rubro)} · Lote ${String(row.codigo_lote)}`;
          nonceUnico = row.nonce_unico ? String(row.nonce_unico) : generateUniqueNonce();
          canonicalPayload = buildCanonicalLotePayload({
            id: targetId,
            unidad_id: String(row.unidad_id),
            codigo_lote: String(row.codigo_lote),
            rubro: String(row.rubro),
            variedad: row.variedad ? String(row.variedad) : null,
            superficie_ha: Number(row.superficie_ha ?? 0),
            fecha_siembra: String(row.fecha_siembra ?? ''),
            estado_lote: String(row.estado_lote ?? 'ACTIVO'),
            nonce_unico: nonceUnico,
          });
        }
      }

      const signed = signHybridPqc(canonicalPayload);
      const verified = verifyHybridPqc({
        canonicalPayload,
        hash_sha3_256: signed.hash_sha3_256,
        firma_ed25519: signed.firma_ed25519,
        firma_mldsa65: signed.firma_mldsa65,
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/admin-pqc',
        method: 'POST',
        actor_email: actorEmail,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'PQC_HYBRID_SIGN_DEMO',
        severity: 'SUCCESS',
        detail: `Firma híbrida ${PQC_ALGORITHM_DISPLAY} verificada en ${signed.signDurationMs}ms / ${verified.verifyDurationMs}ms para ${targetLabel}.`,
      });

      res.status(200).json({
        ok: true,
        targetLabel,
        targetId,
        algoritmo: PQC_ALGORITHM_DISPLAY,
        nonce_unico: nonceUnico,
        hash_sha3_256: signed.hash_sha3_256,
        firma_ed25519: signed.firma_ed25519,
        firma_mldsa65_preview: `${signed.firma_mldsa65.slice(0, 64)}…${signed.firma_mldsa65.slice(-24)}`,
        firma_mldsa65_bytes: 3309,
        firma_ed25519_bytes: 64,
        signDurationMs: signed.signDurationMs,
        verifyDurationMs: verified.verifyDurationMs,
        verified: verified.valid,
        publicUrl: `https://agropass360.vercel.app/v/${encodeURIComponent(targetId)}`,
      });
      return;
    }

    // ========================================================================
    // POST action: "simulate_replay" — Simulador de Clonación QR/NFC (409)
    // ========================================================================
    if (action === 'simulate_replay') {
      let existingNonce = '';
      let targetLabel = 'Pasaporte #VE-PQC-001';

      const existing = await client.execute({
        sql: `SELECT id, nombre, identificador_visual, nonce_unico
              FROM animales
              WHERE nonce_unico IS NOT NULL AND nonce_unico != ''
              ORDER BY updated_at DESC LIMIT 1`,
        args: [],
      });

      if (existing.rows.length > 0) {
        existingNonce = String(existing.rows[0].nonce_unico);
        targetLabel = String(existing.rows[0].nombre || existing.rows[0].identificador_visual);
      } else {
        existingNonce = generateUniqueNonce();
      }

      const detail = `REPLAY_ATTACK_DETECTED: Intento de reutilizar nonce único (${existingNonce}) en credencial QR/NFC clonada de ${targetLabel}.`;

      await logApiAuditEvent(client, {
        endpoint: '/api/admin-pqc',
        method: 'POST',
        actor_email: actorEmail,
        status_code: 409,
        latency_ms: performance.now() - tStart,
        event_type: 'REPLAY_ATTACK_BLOCKED',
        severity: 'CRITICAL',
        detail,
      });

      res.status(409).json({
        ok: false,
        status: 409,
        code: 'REPLAY_ATTACK_DETECTED',
        error: 'REPLAY_ATTACK_DETECTED: Credencial QR/NFC duplicada o clonada rechazada',
        replayedNonce: existingNonce,
        targetLabel,
        mitigation: 'El motor anti-clonación verificó el nonce único en Turso y bloqueó la reutilización con HTTP 409 Conflict.',
      });
      return;
    }

    // ========================================================================
    // POST action: "simulate_tamper" — Simulador de Alteración de Datos (422)
    // ========================================================================
    if (action === 'simulate_tamper') {
      const nonce = generateUniqueNonce();
      const originalAnimal = {
        id: body.record_id || 'demo-tamper-001',
        unidad_id: 'unidad-audit-pqc',
        especie: 'BOVINO',
        identificador_visual: 'VE-AUD-2026',
        nombre: 'Novilla Certificada',
        raza: 'Carora',
        proposito: 'LECHE',
        peso_actual_kg: 410,
        estado_sanitario: 'APTO',
        nonce_unico: nonce,
      };

      const originalCanonical = buildCanonicalAnimalPayload(originalAnimal);
      const originalSigned = signHybridPqc(originalCanonical);

      // Mutación no autorizada sin re-firmar (peso adulterado +145 kg y estado cambiado)
      const tamperedCanonical = buildCanonicalAnimalPayload({
        ...originalAnimal,
        peso_actual_kg: 555,
        estado_sanitario: 'EN_RETIRO',
      });

      const verifyTampered = verifyHybridPqc({
        canonicalPayload: tamperedCanonical,
        hash_sha3_256: originalSigned.hash_sha3_256,
        firma_ed25519: originalSigned.firma_ed25519,
        firma_mldsa65: originalSigned.firma_mldsa65,
      });

      const detail = `PQC_SIGNATURE_MISMATCH: Peso adulterado (410kg → 555kg) detectado por verificador NIST ML-DSA-65 + Ed25519 en ${verifyTampered.verifyDurationMs}ms.`;

      await logApiAuditEvent(client, {
        endpoint: '/api/admin-pqc',
        method: 'POST',
        actor_email: actorEmail,
        status_code: 422,
        latency_ms: performance.now() - tStart,
        event_type: 'PQC_TAMPER_BLOCKED',
        severity: 'CRITICAL',
        detail,
      });

      res.status(422).json({
        ok: false,
        status: 422,
        code: 'PQC_SIGNATURE_MISMATCH',
        error: 'PQC_SIGNATURE_MISMATCH: Alteración detectada en huella SHA3-256 vs firma ML-DSA-65',
        mutation: 'peso_actual_kg: 410 kg → 555 kg · estado_sanitario: APTO → EN_RETIRO (sin re-firmar)',
        originalHashSha3: originalSigned.hash_sha3_256,
        tamperedHashSha3: verifyTampered.expectedHashHex,
        hashMatches: verifyTampered.hashMatches,
        ed25519Valid: verifyTampered.ed25519Valid,
        mldsa65Valid: verifyTampered.mldsa65Valid,
        verifyDurationMs: verifyTampered.verifyDurationMs,
      });
      return;
    }

    // ========================================================================
    // POST action: "delete_user" — Borrado físico completo en cascada (SUPER_ADMIN)
    // ========================================================================
    if (action === 'delete_user') {
      const targetUserId = sanitizeText(body.target_user_id, 128);
      if (!targetUserId) {
        res.status(400).json({ ok: false, error: 'Falta target_user_id para eliminar el usuario.' });
        return;
      }

      const targetRes = await client.execute({
        sql: `SELECT id, email, nombre, rol FROM usuarios WHERE id = ? LIMIT 1`,
        args: [targetUserId],
      });
      if (targetRes.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Usuario no encontrado en Turso.' });
        return;
      }

      const targetRow = targetRes.rows[0];
      const targetId = String(targetRow.id ?? '');
      const targetEmail = sanitizeEmail(targetRow.email);
      const targetNombre = sanitizeText(targetRow.nombre, 128);
      const targetRol = String(targetRow.rol ?? '').trim().toUpperCase();

      const isSelf =
        (Boolean(rawActorUserId) && targetId === rawActorUserId) ||
        (Boolean(targetEmail) &&
          Boolean(actorEmail) &&
          targetEmail.toLowerCase() === actorEmail.toLowerCase());
      if (isSelf) {
        res.status(403).json({
          ok: false,
          error: 'No puedes eliminar tu propia cuenta de SUPER_ADMIN.',
        });
        return;
      }

      if (
        targetRol === 'SUPER_ADMIN' ||
        isKnownSuperAdminIdentity(targetEmail, targetNombre, targetId)
      ) {
        res.status(403).json({
          ok: false,
          error: 'Protección de seguridad: no está permitido eliminar otro usuario SUPER_ADMIN.',
        });
        return;
      }

      // 1. Mensajes de órdenes y órdenes comerciales
      await execSafeDelete(
        client,
        `DELETE FROM order_messages
         WHERE order_id IN (
           SELECT id FROM commercial_orders WHERE buyer_user_id = ? OR seller_owner_id = ?
         )`,
        [targetId, targetId],
      );
      await execSafeDelete(
        client,
        `DELETE FROM order_messages WHERE sender_user_id = ?`,
        [targetId],
      );
      await execSafeDelete(
        client,
        `DELETE FROM commercial_orders WHERE buyer_user_id = ? OR seller_owner_id = ?`,
        [targetId, targetId],
      );
      await execSafeDelete(
        client,
        `DELETE FROM shared_passport_guides
         WHERE sender_user_id = ? OR recipient_user_id = ? OR (LOWER(recipient_email) = LOWER(?) AND ? != '')`,
        [targetId, targetId, targetEmail, targetEmail],
      );

      // 2. Eventos sanitarios, historial de trazabilidad y pasaportes / unidades
      await execSafeDelete(
        client,
        `DELETE FROM eventos_sanitarios
         WHERE owner_id = ? OR animal_id IN (SELECT id FROM animales WHERE owner_id = ?)`,
        [targetId, targetId],
      );
      await execSafeDelete(
        client,
        `DELETE FROM eventos_sanitarios
         WHERE lote_id IN (SELECT id FROM lotes_cultivo WHERE owner_id = ?)`,
        [targetId],
      );
      await execSafeDelete(client, `DELETE FROM registros_sanitarios WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM trazabilidad_eventos WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM historial_trazabilidad WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM animales WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM lotes_cultivo WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM pasaportes WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM passports WHERE owner_id = ?`, [targetId]);
      await execSafeDelete(client, `DELETE FROM unidades_produccion WHERE owner_id = ?`, [targetId]);

      // 3. Bitácora de accesos, códigos OTP/verificación, pagos y vinculaciones de empresa/equipo
      await execSafeDelete(
        client,
        `DELETE FROM access_logs WHERE user_id = ? OR (LOWER(email) = LOWER(?) AND ? != '')`,
        [targetId, targetEmail, targetEmail],
      );
      await execSafeDelete(
        client,
        `DELETE FROM password_reset_otps WHERE user_id = ? OR (LOWER(email) = LOWER(?) AND ? != '')`,
        [targetId, targetEmail, targetEmail],
      );
      await execSafeDelete(
        client,
        `DELETE FROM subscription_payments WHERE user_id = ? OR (LOWER(user_email) = LOWER(?) AND ? != '')`,
        [targetId, targetEmail, targetEmail],
      );
      await execSafeDelete(
        client,
        `DELETE FROM equipo_miembros WHERE owner_id = ? OR user_id = ? OR (LOWER(email) = LOWER(?) AND ? != '')`,
        [targetId, targetId, targetEmail, targetEmail],
      );
      await execSafeDelete(
        client,
        `DELETE FROM empresas WHERE owner_id = ? OR user_id = ? OR (LOWER(email) = LOWER(?) AND ? != '')`,
        [targetId, targetId, targetEmail, targetEmail],
      );

      // 4. Eliminación física definitiva de la credencial en usuarios
      await client.execute({
        sql: `DELETE FROM usuarios WHERE id = ?`,
        args: [targetId],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/admin-pqc',
        method: 'POST',
        actor_email: actorEmail,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'USER_HARD_DELETE',
        severity: 'WARNING',
        detail: `Borrado físico en cascada ejecutado por SUPER_ADMIN sobre usuario ${targetEmail || targetNombre || targetId} (${targetId}).`,
      });

      res.status(200).json({
        ok: true,
        deleted_user_id: targetId,
        deleted_email: targetEmail,
      });
      return;
    }

    // ========================================================================
    // POST action: "review_kyb" — Aprobar o rechazar Verificación Legal (KYB)
    // ========================================================================
    if (action === 'review_kyb') {
      const targetUserId = sanitizeText(body.target_user_id, 128);
      const decision = String(body.decision ?? '').trim().toUpperCase();
      const kybNotas = sanitizeText(body.kyb_notas, 400) || null;
      if (!targetUserId || (decision !== 'APROBADO' && decision !== 'RECHAZADO')) {
        res.status(400).json({
          ok: false,
          error: 'Se requieren `target_user_id` y `decision` (APROBADO | RECHAZADO).',
        });
        return;
      }

      const kybAlters = [
        `ALTER TABLE usuarios ADD COLUMN kyb_status TEXT DEFAULT 'NO_ENVIADO'`,
        `ALTER TABLE usuarios ADD COLUMN kyb_rif TEXT`,
        `ALTER TABLE usuarios ADD COLUMN kyb_runoppa_url TEXT`,
        `ALTER TABLE usuarios ADD COLUMN kyb_hierro_url TEXT`,
        `ALTER TABLE usuarios ADD COLUMN kyb_notas TEXT`,
      ];
      for (const stmt of kybAlters) {
        await execSafeDelete(client, stmt, []);
      }

      const nowIso = new Date().toISOString();
      const upd = await client.execute({
        sql: `UPDATE usuarios
              SET kyb_status = ?,
                  kyb_notas = ?,
                  updated_at = ?
              WHERE id = ?`,
        args: [decision, kybNotas, nowIso, targetUserId],
      });

      if (upd.rowsAffected === 0) {
        res.status(404).json({ ok: false, error: 'Usuario no encontrado.' });
        return;
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/admin-pqc',
        method: 'POST',
        actor_email: actorEmail,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: decision === 'APROBADO' ? 'KYB_APPROVED' : 'KYB_REJECTED',
        severity: decision === 'APROBADO' ? 'SUCCESS' : 'WARNING',
        detail: `KYB ${decision} para usuario ${targetUserId}${kybNotas ? ` (${kybNotas})` : ''}.`,
      });

      res.status(200).json({
        ok: true,
        target_user_id: targetUserId,
        kyb_status: decision,
        kyb_notas: kybNotas,
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Acción no reconocida en /api/admin-pqc.' });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error en Consola PQC: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
