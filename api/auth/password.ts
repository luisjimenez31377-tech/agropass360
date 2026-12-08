import { createClient, type Client } from '@libsql/client';
import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import { logApiAuditEvent } from '../lib/pqc.js';
import {
  enforceRateLimit,
  getHeaderValue,
  normalizeEntityType,
  normalizePlanTierForEntity,
  parseEntityTypeStrict,
  recordAccessLog,
  sanitizeEmail,
  sanitizeOptionalText,
  sanitizeText,
} from '../lib/security.js';

// ============================================================================
// Endpoint Vercel: POST /api/auth/password
//   action: "login"            -> Inicio de sesión clásico con correo + clave
//   action: "set_password"     -> Crear/actualizar contraseña desde Perfil
//   action: "request_otp"      -> Genera código OTP de 6 dígitos (5 min) y envía correo
//   action: "verify_and_reset" -> Verifica OTP (1 solo uso) y actualiza clave + sesión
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

interface PasswordActionBody {
  action?:
    | 'register'
    | 'login'
    | 'verify_email'
    | 'resend_verification'
    | 'set_password'
    | 'request_otp'
    | 'verify_otp'
    | 'reset_password'
    | 'verify_and_reset';
  email?: string;
  nombre?: string;
  rol?: string;
  finca?: string;
  ubicacion?: string;
  telefono?: string;
  unidad_id?: string;
  usuario_id?: string;
  entity_type?: string;
  plan_tier?: string;
  codigo_sanitario?: string;
  rif?: string;
  sector_industrial?: string;
  password?: string;
  new_password?: string;
  confirm_password?: string;
  code?: string;
  token?: string;
  otp?: string;
  otp_code?: string;
  reset_token?: string;
}

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutos exactos
const VERIFY_TTL_MS = 20 * 60 * 1000; // 20 minutos exactos
const MIN_PASSWORD_LEN = 8;

function hashSha256(plain: string): string {
  return createHash('sha256').update(plain, 'utf8').digest('hex');
}

function verifySha256(plain: string, expectedHex: string | null | undefined): boolean {
  if (!expectedHex || typeof expectedHex !== 'string') return false;
  try {
    const actualBuf = Buffer.from(hashSha256(plain), 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

function hashSecret(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifySecret(plain: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(plain, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

async function readJsonBody(req: VercelRequestLike): Promise<PasswordActionBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as PasswordActionBody;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as PasswordActionBody;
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
    return (raw ? JSON.parse(raw) : {}) as PasswordActionBody;
  }
  return {};
}

async function safeAlter(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // Columna ya existente
  }
}

async function ensurePasswordSchema(client: Client): Promise<void> {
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

  const alterStmts = [
    `ALTER TABLE usuarios ADD COLUMN password_hash TEXT`,
    `ALTER TABLE usuarios ADD COLUMN otp_code_hash TEXT`,
    `ALTER TABLE usuarios ADD COLUMN otp_expires_at INTEGER`,
    `ALTER TABLE usuarios ADD COLUMN reset_token_hash TEXT`,
    `ALTER TABLE usuarios ADD COLUMN reset_token_expires_at INTEGER`,
    `ALTER TABLE usuarios ADD COLUMN entity_type TEXT DEFAULT 'FINCA'`,
    `ALTER TABLE usuarios ADD COLUMN plan_tier TEXT DEFAULT 'SEMILLA'`,
    `ALTER TABLE usuarios ADD COLUMN codigo_sanitario TEXT`,
    `ALTER TABLE usuarios ADD COLUMN rif TEXT`,
    `ALTER TABLE usuarios ADD COLUMN sector_industrial TEXT`,
    `ALTER TABLE usuarios ADD COLUMN farm_owner_id TEXT`,
    `ALTER TABLE usuarios ADD COLUMN team_role TEXT`,
    `ALTER TABLE usuarios ADD COLUMN email_verified INTEGER DEFAULT 0`,
    `ALTER TABLE usuarios ADD COLUMN verify_code_hash TEXT`,
    `ALTER TABLE usuarios ADD COLUMN verify_expires_at INTEGER`,
  ];
  for (const sql of alterStmts) {
    await safeAlter(client, sql);
  }
}

function mapUserRowToPayload(row: Record<string, unknown>): Record<string, unknown> {
  const email = sanitizeEmail(row.email);
  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  const rawRol = String(row.rol ?? 'PRODUCTOR').trim().toUpperCase();
  const rol =
    email === 'luisjimenez31377@gmail.com' || (envAdmin && email === envAdmin)
      ? 'SUPER_ADMIN'
      : rawRol === 'SUPER_ADMIN' || rawRol === 'INSPECTOR'
        ? rawRol
        : 'PRODUCTOR';
  const entityType = normalizeEntityType(row.entity_type);
  const planTier = normalizePlanTierForEntity(row.plan_tier, entityType);

  return {
    id: String(row.id ?? ''),
    email,
    name: String(row.nombre ?? email.split('@')[0]),
    rol,
    entity_type: entityType,
    plan_tier: planTier,
    codigo_sanitario: row.codigo_sanitario ? String(row.codigo_sanitario).trim() : null,
    rif: row.rif ? String(row.rif).trim() : null,
    sector_industrial: row.sector_industrial ? String(row.sector_industrial).trim() : null,
    finca: row.finca ? String(row.finca).trim() : null,
    ubicacion: row.ubicacion ? String(row.ubicacion).trim() : null,
    telefono: row.telefono ? String(row.telefono).trim() : null,
    correo_contacto: row.correo_contacto ? String(row.correo_contacto).trim() : email,
    sitio_web: row.sitio_web ? String(row.sitio_web).trim() : null,
    descripcion_empresa: row.descripcion_empresa ? String(row.descripcion_empresa).trim() : null,
    empresa_slug: row.empresa_slug ? String(row.empresa_slug).trim() : null,
    logo_empresa_url: row.logo_empresa_url ? String(row.logo_empresa_url).trim() : null,
    rol_unidad: row.rol_unidad ? String(row.rol_unidad).trim() : null,
    unidad_id: row.unidad_id ? String(row.unidad_id).trim() : null,
    farm_owner_id: row.farm_owner_id ? String(row.farm_owner_id).trim() : null,
    team_role: row.team_role ? String(row.team_role).trim().toUpperCase() : null,
    latitud: row.latitud !== null && row.latitud !== undefined ? Number(row.latitud) : null,
    longitud: row.longitud !== null && row.longitud !== undefined ? Number(row.longitud) : null,
    ubicacion_publica: Number(row.ubicacion_publica ?? 0) === 1 ? 1 : 0,
  };
}

function buildOtpEmailHtml(nombre: string, otpCode: string): string {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #f7f8f5; padding: 24px; border-radius: 16px;">
      <div style="background: #1b4332; color: #ffffff; padding: 20px 24px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="margin: 0; font-size: 20px; letter-spacing: 0.3px;">AgroPass 360</h1>
        <p style="margin: 4px 0 0; font-size: 12px; color: #d8f3dc;">Recuperación Segura de Contraseña</p>
      </div>
      <div style="background: #ffffff; padding: 24px; border-radius: 0 0 12px 12px; border: 1px solid #e2e8e2;">
        <p style="margin: 0 0 12px; font-size: 14px; color: #1f2421;">Hola <strong>${nombre}</strong>,</p>
        <p style="margin: 0 0 16px; font-size: 13px; color: #4b5850; line-height: 1.5;">
          Recibimos una solicitud para restablecer tu contraseña en <strong>AgroPass 360</strong>. Usa el siguiente código de verificación de 6 dígitos:
        </p>
        <div style="text-align: center; margin: 20px 0;">
          <span style="display: inline-block; font-family: monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #1b4332; background: #e9f2ec; padding: 14px 24px; border-radius: 12px; border: 2px solid #d4af37;">
            ${otpCode}
          </span>
        </div>
        <p style="margin: 0 0 8px; font-size: 12px; color: #9c4f32; font-weight: 600; text-align: center;">
          ⏱️ Este código vence en exactamente 5 minutos y es de un solo uso.
        </p>
        <p style="margin: 16px 0 0; font-size: 11px; color: #6b7280; text-align: center;">
          Si no solicitaste este cambio, puedes ignorar este correo de forma segura.
        </p>
      </div>
    </div>
  `;
}

function buildVerifyEmailHtml(nombre: string, verifyCode: string): string {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #f7f8f5; padding: 24px; border-radius: 16px;">
      <div style="background: #1b4332; color: #ffffff; padding: 20px 24px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="margin: 0; font-size: 20px; letter-spacing: 0.3px;">AgroPass 360</h1>
        <p style="margin: 4px 0 0; font-size: 12px; color: #d8f3dc;">Confirmación de Cuenta</p>
      </div>
      <div style="background: #ffffff; padding: 24px; border-radius: 0 0 12px 12px; border: 1px solid #e2e8e2;">
        <p style="margin: 0 0 12px; font-size: 14px; color: #1f2421;">Hola <strong>${nombre}</strong>,</p>
        <p style="margin: 0 0 16px; font-size: 13px; color: #4b5850; line-height: 1.5;">
          Gracias por registrarte en <strong>AgroPass 360</strong>. Ingresa el siguiente código de 6 dígitos para confirmar tu correo electrónico y activar tu acceso:
        </p>
        <div style="text-align: center; margin: 20px 0;">
          <span style="display: inline-block; font-family: monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #1b4332; background: #e9f2ec; padding: 14px 24px; border-radius: 12px; border: 2px solid #d4af37;">
            ${verifyCode}
          </span>
        </div>
        <p style="margin: 0 0 8px; font-size: 12px; color: #9c4f32; font-weight: 600; text-align: center;">
          ⏱️ Este código vence en 20 minutos.
        </p>
        <p style="margin: 16px 0 0; font-size: 11px; color: #6b7280; text-align: center;">
          Si no creaste esta cuenta en AgroPass 360, puedes ignorar este correo de forma segura.
        </p>
      </div>
    </div>
  `;
}

async function sendAgroPassEmail(params: {
  toEmail: string;
  subject: string;
  html: string;
}): Promise<{ delivered: boolean; provider: 'RESEND' | 'SMTP' | 'UNCONFIGURED'; warning?: string }> {
  const resendKey = cleanEnv(process.env.RESEND_API_KEY);
  const smtpHost = cleanEnv(process.env.SMTP_HOST) || 'smtp.gmail.com';
  const smtpPort = Number.parseInt(cleanEnv(process.env.SMTP_PORT) || '465', 10) || 465;
  const smtpUser = cleanEnv(process.env.SMTP_USER);
  const smtpPass = cleanEnv(process.env.SMTP_PASS).replace(/\s+/g, '');

  if (resendKey) {
    const fromAddr = smtpUser ? `AgroPass 360 <${smtpUser}>` : 'AgroPass 360 <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [params.toEmail],
        subject: params.subject,
        html: params.html,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Resend HTTP ${res.status}: ${errText.slice(0, 160)}`);
    }
    return { delivered: true, provider: 'RESEND' };
  }

  if (smtpUser && smtpPass) {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });
    await transporter.sendMail({
      from: `"AgroPass 360" <${smtpUser}>`,
      to: params.toEmail,
      subject: params.subject,
      html: params.html,
    });
    return { delivered: true, provider: 'SMTP' };
  }

  return {
    delivered: false,
    provider: 'UNCONFIGURED',
    warning: 'Faltan variables SMTP_USER o SMTP_PASS en el servidor para enviar el correo.',
  };
}

async function sendOtpEmail(params: {
  toEmail: string;
  nombre: string;
  otpCode: string;
}): Promise<{ delivered: boolean; provider: 'RESEND' | 'SMTP' | 'UNCONFIGURED'; warning?: string }> {
  return sendAgroPassEmail({
    toEmail: params.toEmail,
    subject: `Tu código de recuperación AgroPass 360: ${params.otpCode}`,
    html: buildOtpEmailHtml(params.nombre, params.otpCode),
  });
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const tStart = performance.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-User-Email, X-User-Id');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Método no permitido. Usa POST.' });
    return;
  }

  const tursoUrl = cleanEnv(process.env.TURSO_DATABASE_URL);
  const tursoToken = cleanEnv(process.env.TURSO_AUTH_TOKEN);
  if (!tursoUrl) {
    res.status(503).json({ ok: false, error: 'TURSO_DATABASE_URL no está configurada.' });
    return;
  }

  let body: PasswordActionBody;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    await ensurePasswordSchema(client);

    const email = sanitizeEmail(body.email || getHeaderValue(req, 'x-user-email'));
    const usuarioId = sanitizeText(body.usuario_id || getHeaderValue(req, 'x-user-id'), 128);
    const action = body.action;

    const rateAllowed = await enforceRateLimit({
      req,
      res,
      tier: 'WRITE',
      endpoint: '/api/auth/password',
      client,
      actorHint: email || usuarioId,
    });
    if (!rateAllowed) return;

    // ========================================================================
    // 0. REGISTER — Alta de cuenta en Turso con entity_type y plan_tier estrictos
    // ========================================================================
    if (action === 'register') {
      const nombre = sanitizeText(body.nombre, 160);
      const password = typeof body.password === 'string' ? body.password : '';
      const parsedEntity = parseEntityTypeStrict(body.entity_type);
      const finca = sanitizeText(body.finca, 180);
      const ubicacion = sanitizeText(body.ubicacion, 180);
      const telefono = sanitizeOptionalText(body.telefono, 60);
      const codigoSanitario = sanitizeOptionalText(body.codigo_sanitario, 80);
      const rif = sanitizeOptionalText(body.rif, 40);
      const sectorIndustrial = sanitizeOptionalText(body.sector_industrial, 120);
      const unidadId = sanitizeOptionalText(body.unidad_id, 128);
      const rawRol = sanitizeText(body.rol ?? 'PRODUCTOR', 32).toUpperCase();
      const dbRol = rawRol === 'INSPECTOR' ? 'INSPECTOR' : 'PRODUCTOR';

      if (!parsedEntity) {
        res.status(400).json({
          ok: false,
          error:
            'Debes seleccionar un perfil de entidad válido (`FINCA`, `AGROINDUSTRIA` o `COMPRADOR`).',
        });
        return;
      }
      const isComprador = parsedEntity === 'COMPRADOR';
      if (!email || !nombre || (!isComprador && !finca)) {
        res.status(400).json({
          ok: false,
          error: isComprador
            ? 'Completa tu nombre y correo electrónico.'
            : 'Completa nombre, correo y nombre de la finca o razón social.',
        });
        return;
      }
      if (parsedEntity === 'AGROINDUSTRIA' && !rif) {
        res.status(400).json({
          ok: false,
          error: 'Para Agroindustria / Empresa B2B el RIF o ID fiscal es obligatorio.',
        });
        return;
      }
      if (password.length < MIN_PASSWORD_LEN) {
        res.status(400).json({
          ok: false,
          error: `La contraseña debe tener al menos ${MIN_PASSWORD_LEN} caracteres.`,
        });
        return;
      }

      const existing = await client.execute({
        sql: `SELECT id FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1`,
        args: [email],
      });
      if (existing.rows.length > 0) {
        await recordAccessLog(client, req, {
          userId: String(existing.rows[0].id ?? ''),
          email,
          entityType: parsedEntity,
          eventType: 'LOGIN_FAILED',
        });
        res.status(409).json({
          ok: false,
          error: 'Este correo ya está registrado. Inicia sesión o recupera tu contraseña.',
        });
        return;
      }

      const planTier = normalizePlanTierForEntity(body.plan_tier, parsedEntity);
      const nowIso = new Date().toISOString();
      const newUserId = usuarioId || `user-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
      const baseSlug = !isComprador
        ? finca
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 42) || 'agropass'
        : null;
      const empresaSlug = baseSlug ? `${baseSlug}-${randomBytes(2).toString('hex')}` : null;
      const passwordHash = hashSecret(password);
      const rolUnidad = isComprador
        ? 'Comprador / Visitante'
        : parsedEntity === 'AGROINDUSTRIA'
          ? 'Director / Comprador B2B'
          : 'Productor / Propietario';
      const finalDbRol = isComprador ? 'INSPECTOR' : dbRol;
      const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
      const isSuperAdminReg =
        String(body.rol ?? '').trim().toUpperCase() === 'SUPER_ADMIN' ||
        email === 'luisjimenez31377@gmail.com' ||
        (Boolean(envAdmin) && email === envAdmin);
      const verifyCode = String(randomInt(100000, 1000000));
      const verifyCodeHash = isSuperAdminReg ? null : hashSha256(verifyCode);
      const verifyExpiresAt = isSuperAdminReg ? null : Date.now() + VERIFY_TTL_MS;
      const emailVerifiedVal = isSuperAdminReg ? 1 : 0;

      await client.execute({
        sql: `INSERT INTO usuarios (
          id, email, nombre, rol, provider, finca, ubicacion, telefono, correo_contacto,
          empresa_slug, rol_unidad, unidad_id, password_hash,
          entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
          email_verified, verify_code_hash, verify_expires_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'LOCAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          newUserId,
          email,
          nombre,
          finalDbRol,
          isComprador ? null : finca,
          isComprador ? null : ubicacion || 'Venezuela',
          telefono,
          email,
          empresaSlug,
          rolUnidad,
          isComprador ? null : unidadId,
          passwordHash,
          parsedEntity,
          planTier,
          isComprador ? null : codigoSanitario,
          isComprador ? null : rif,
          isComprador ? null : sectorIndustrial,
          emailVerifiedVal,
          verifyCodeHash,
          verifyExpiresAt,
          nowIso,
          nowIso,
        ],
      });

      await recordAccessLog(client, req, {
        userId: newUserId,
        email,
        entityType: parsedEntity,
        eventType: 'REGISTER',
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: email,
        status_code: 201,
        latency_ms: performance.now() - tStart,
        event_type: 'USER_REGISTERED_ENTITY',
        severity: 'SUCCESS',
        detail: `Alta ${parsedEntity} (${planTier}) registrada en Turso para ${email}.`,
      });

      if (!isSuperAdminReg) {
        let mailWarning: string | undefined;
        try {
          const mailRes = await sendAgroPassEmail({
            toEmail: email,
            subject: 'Confirma tu cuenta en AgroPass 360',
            html: buildVerifyEmailHtml(nombre, verifyCode),
          });
          if (!mailRes.delivered) {
            mailWarning = mailRes.warning;
          }
        } catch (mailErr) {
          mailWarning = mailErr instanceof Error ? mailErr.message : String(mailErr);
          console.warn(`[AgroPass360 VerifyEmail] Error enviando correo a ${email}: ${mailWarning}`);
        }

        res.status(201).json({
          ok: true,
          requiresVerification: true,
          email,
          warning: mailWarning,
        });
        return;
      }

      res.status(201).json({
        ok: true,
        user: mapUserRowToPayload({
          id: newUserId,
          email,
          nombre,
          rol: finalDbRol,
          finca: isComprador ? null : finca,
          ubicacion: isComprador ? null : ubicacion || 'Venezuela',
          telefono,
          correo_contacto: email,
          empresa_slug: empresaSlug,
          rol_unidad: rolUnidad,
          unidad_id: isComprador ? null : unidadId,
          entity_type: parsedEntity,
          plan_tier: planTier,
          codigo_sanitario: isComprador ? null : codigoSanitario,
          rif: isComprador ? null : rif,
          sector_industrial: isComprador ? null : sectorIndustrial,
        }),
      });
      return;
    }

    // ========================================================================
    // 0.5 VERIFY_EMAIL & RESEND_VERIFICATION
    // ========================================================================
    if (action === 'verify_email') {
      const submittedCode = String(
        body.code || body.otp || body.otp_code || body.token || '',
      )
        .replace(/\D/g, '')
        .slice(0, 6);

      if (!email || submittedCode.length !== 6) {
        res.status(400).json({
          ok: false,
          error: 'Ingresa tu correo y el código de confirmación de 6 dígitos.',
        });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, nombre, rol, finca, ubicacion, telefono, correo_contacto,
                     sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url,
                     rol_unidad, unidad_id, latitud, longitud, ubicacion_publica,
                     entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                     farm_owner_id, team_role, email_verified, verify_code_hash, verify_expires_at
              FROM usuarios
              WHERE LOWER(email) = LOWER(?)
              LIMIT 1`,
        args: [email],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Cuenta no encontrada en AgroPass 360.' });
        return;
      }

      const row = lookup.rows[0] as Record<string, unknown>;
      if (Number(row.email_verified ?? 0) === 1) {
        res.status(200).json({
          ok: true,
          alreadyVerified: true,
          user: mapUserRowToPayload(row),
        });
        return;
      }

      const storedHash = row.verify_code_hash ? String(row.verify_code_hash) : '';
      const expiresAt = Number(row.verify_expires_at ?? 0);
      if (!storedHash || !expiresAt || Date.now() > expiresAt) {
        res.status(400).json({
          ok: false,
          error: 'El código de confirmación expiró. Solicita un reenvío de código.',
        });
        return;
      }

      if (!verifySha256(submittedCode, storedHash)) {
        res.status(401).json({
          ok: false,
          error: 'Código de confirmación incorrecto.',
        });
        return;
      }

      await client.execute({
        sql: `UPDATE usuarios
              SET email_verified = 1, verify_code_hash = NULL, verify_expires_at = NULL, updated_at = ?
              WHERE id = ?`,
        args: [new Date().toISOString(), String(row.id)],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'EMAIL_VERIFIED',
        severity: 'SUCCESS',
        detail: `Correo electrónico verificado correctamente (${email}).`,
      });

      res.status(200).json({
        ok: true,
        verified: true,
        user: mapUserRowToPayload({ ...row, email_verified: 1 }),
      });
      return;
    }

    if (action === 'resend_verification') {
      if (!email) {
        res.status(400).json({ ok: false, error: 'Ingresa tu correo electrónico.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, nombre, email_verified FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1`,
        args: [email],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'No existe una cuenta registrada con ese correo.' });
        return;
      }

      const row = lookup.rows[0] as Record<string, unknown>;
      if (Number(row.email_verified ?? 0) === 1) {
        res.status(200).json({
          ok: true,
          alreadyVerified: true,
          message: 'Tu correo ya se encuentra confirmado. Puedes iniciar sesión.',
        });
        return;
      }

      const newCode = String(randomInt(100000, 1000000));
      const newHash = hashSha256(newCode);
      const newExpires = Date.now() + VERIFY_TTL_MS;
      await client.execute({
        sql: `UPDATE usuarios
              SET verify_code_hash = ?, verify_expires_at = ?, updated_at = ?
              WHERE id = ?`,
        args: [newHash, newExpires, new Date().toISOString(), String(row.id)],
      });

      const mailRes = await sendAgroPassEmail({
        toEmail: email,
        subject: 'Confirma tu cuenta en AgroPass 360',
        html: buildVerifyEmailHtml(String(row.nombre ?? email.split('@')[0]), newCode),
      });

      if (!mailRes.delivered) {
        res.status(503).json({
          ok: false,
          error: mailRes.warning || 'No se pudo enviar el correo de confirmación.',
        });
        return;
      }

      res.status(200).json({
        ok: true,
        sent: true,
        email,
        message: `Código de confirmación reenviado a ${email} (válido por 20 minutos).`,
      });
      return;
    }

    // ========================================================================
    // 1. LOGIN CLÁSICO CON CORREO Y CONTRASEÑA (contra password_hash en Turso)
    // ========================================================================
    if (action === 'login') {
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || !password) {
        res.status(400).json({ ok: false, error: 'Ingresa tu correo y contraseña.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, nombre, rol, finca, ubicacion, telefono, correo_contacto,
                     sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url,
                     rol_unidad, unidad_id, latitud, longitud, ubicacion_publica,
                     entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                     farm_owner_id, team_role, password_hash, email_verified
              FROM usuarios
              WHERE LOWER(email) = LOWER(?)
              LIMIT 1`,
        args: [email],
      });

      if (lookup.rows.length === 0) {
        await recordAccessLog(client, req, {
          userId: null,
          email,
          entityType: null,
          eventType: 'LOGIN_FAILED',
        });
        res.status(401).json({ ok: false, error: 'Correo o contraseña incorrectos.' });
        return;
      }

      const row = lookup.rows[0] as Record<string, unknown>;
      const storedHash = row.password_hash ? String(row.password_hash) : '';
      if (!storedHash) {
        await recordAccessLog(client, req, {
          userId: String(row.id ?? ''),
          email,
          entityType: normalizeEntityType(row.entity_type),
          eventType: 'LOGIN_FAILED',
        });
        res.status(401).json({
          ok: false,
          error:
            'Esta cuenta aún no tiene contraseña configurada. Entra con Google o usa "¿Has olvidado tu contraseña?" para crear una.',
        });
        return;
      }

      if (!verifySecret(password, storedHash)) {
        await recordAccessLog(client, req, {
          userId: String(row.id ?? ''),
          email,
          entityType: normalizeEntityType(row.entity_type),
          eventType: 'LOGIN_FAILED',
        });
        res.status(401).json({ ok: false, error: 'Correo o contraseña incorrectos.' });
        return;
      }

      const farmOwnerId = row.farm_owner_id ? String(row.farm_owner_id).trim() : '';
      if (farmOwnerId) {
        const parentRes = await client.execute({
          sql: `SELECT finca, ubicacion, empresa_slug, logo_empresa_url, unidad_id, entity_type, plan_tier
                FROM usuarios WHERE id = ? LIMIT 1`,
          args: [farmOwnerId],
        });
        if (parentRes.rows.length > 0) {
          const p = parentRes.rows[0] as Record<string, unknown>;
          if (p.finca) row.finca = p.finca;
          if (p.ubicacion) row.ubicacion = p.ubicacion;
          if (p.empresa_slug) row.empresa_slug = p.empresa_slug;
          if (p.logo_empresa_url) row.logo_empresa_url = p.logo_empresa_url;
          if (p.unidad_id) row.unidad_id = p.unidad_id;
          if (p.entity_type) row.entity_type = p.entity_type;
          if (p.plan_tier) row.plan_tier = p.plan_tier;
        }
      }

      const userPayload = mapUserRowToPayload(row);
      const isSuperAdminUser = String(userPayload.rol ?? '') === 'SUPER_ADMIN';
      if (!isSuperAdminUser && Number(row.email_verified ?? 0) === 0) {
        res.status(403).json({
          ok: false,
          error: 'EMAIL_NOT_VERIFIED',
          message: 'Debes confirmar tu correo electrónico antes de ingresar.',
          email,
        });
        return;
      }

      await recordAccessLog(client, req, {
        userId: String(row.id ?? ''),
        email,
        entityType: normalizeEntityType(row.entity_type),
        eventType: 'LOGIN_SUCCESS',
      });
      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'PASSWORD_LOGIN_SUCCESS',
        severity: 'SUCCESS',
        detail: `Inicio de sesión con correo y contraseña verificado en Turso (${email}).`,
      });

      res.status(200).json({ ok: true, user: userPayload });
      return;
    }

    // ========================================================================
    // 2. SET_PASSWORD — Crear o actualizar contraseña desde Perfil
    // ========================================================================
    if (action === 'set_password') {
      const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
      const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';

      if (!email && !usuarioId) {
        res.status(401).json({ ok: false, error: 'Sesión requerida para actualizar la contraseña.' });
        return;
      }
      if (newPassword.length < MIN_PASSWORD_LEN) {
        res.status(400).json({
          ok: false,
          error: `La contraseña debe tener al menos ${MIN_PASSWORD_LEN} caracteres.`,
        });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ ok: false, error: 'Las contraseñas no coinciden.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email FROM usuarios
              WHERE (LOWER(email) = LOWER(?) AND ? != '')
                 OR (id = ? AND ? != '')
              LIMIT 1`,
        args: [email, email, usuarioId, usuarioId],
      });

      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Usuario no encontrado en Turso.' });
        return;
      }

      const targetId = String(lookup.rows[0].id);
      const targetEmail = sanitizeEmail(lookup.rows[0].email);
      const hashed = hashSecret(newPassword);

      await client.execute({
        sql: `UPDATE usuarios SET password_hash = ?, updated_at = ? WHERE id = ?`,
        args: [hashed, new Date().toISOString(), targetId],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: targetEmail,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'PASSWORD_UPDATED',
        severity: 'SUCCESS',
        detail: `Contraseña actualizada en Turso (scrypt) para ${targetEmail}.`,
      });

      res.status(200).json({
        ok: true,
        message: 'Contraseña guardada correctamente. Ya puedes iniciar sesión con correo y contraseña.',
      });
      return;
    }

    // ========================================================================
    // 3. REQUEST_OTP — Generar OTP de 6 dígitos (5 min) y enviar correo SMTP/Resend
    // ========================================================================
    if (action === 'request_otp') {
      if (!email) {
        res.status(400).json({ ok: false, error: 'Ingresa tu correo electrónico.' });
        return;
      }

      const hasResend = Boolean(cleanEnv(process.env.RESEND_API_KEY));
      const hasSmtp =
        Boolean(cleanEnv(process.env.SMTP_USER)) &&
        Boolean(cleanEnv(process.env.SMTP_PASS).replace(/\s+/g, ''));

      if (!hasResend && !hasSmtp) {
        res.status(503).json({
          ok: false,
          error:
            'Servicio de correo no configurado: faltan SMTP_USER o SMTP_PASS en las variables de entorno del servidor.',
        });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, nombre, entity_type FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1`,
        args: [email],
      });

      if (lookup.rows.length === 0) {
        await recordAccessLog(client, req, {
          userId: null,
          email,
          entityType: null,
          eventType: 'OTP_REQUEST',
        });
        res.status(200).json({
          ok: true,
          expiresInMinutes: 5,
          message:
            'Si el correo está registrado en AgroPass 360, recibirás un código de 6 dígitos válido por 5 minutos.',
        });
        return;
      }

      const row = lookup.rows[0];
      const userId = String(row.id);
      const userEmail = sanitizeEmail(row.email);
      const userName = sanitizeText(row.nombre, 120) || userEmail.split('@')[0];
      const userEntityType = normalizeEntityType(row.entity_type);

      const otpCode = String(randomInt(100000, 1000000));
      const otpHash = hashSecret(otpCode);
      const expiresAt = Date.now() + OTP_TTL_MS;

      await client.execute({
        sql: `UPDATE usuarios
              SET otp_code_hash = ?, otp_expires_at = ?, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = ?
              WHERE id = ?`,
        args: [otpHash, expiresAt, new Date().toISOString(), userId],
      });

      let deliveryResult: { delivered: boolean; provider: 'RESEND' | 'SMTP' | 'UNCONFIGURED'; warning?: string };
      try {
        deliveryResult = await sendOtpEmail({ toEmail: userEmail, nombre: userName, otpCode });
      } catch (mailErr) {
        const mailMsg = mailErr instanceof Error ? mailErr.message : String(mailErr);
        console.warn(`[AgroPass360 OTP] Error enviando correo a ${userEmail}: ${mailMsg}`);
        await recordAccessLog(client, req, {
          userId,
          email: userEmail,
          entityType: userEntityType,
          eventType: 'OTP_REQUEST',
        });
        res.status(503).json({
          ok: false,
          error: `No se pudo enviar el correo de verificación SMTP: ${mailMsg}`,
        });
        return;
      }

      await recordAccessLog(client, req, {
        userId,
        email: userEmail,
        entityType: userEntityType,
        eventType: 'OTP_REQUEST',
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: userEmail,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'OTP_RECOVERY_REQUESTED',
        severity: 'INFO',
        detail: `OTP 6 dígitos enviado (5 min) a ${userEmail} · proveedor=${deliveryResult.provider}.`,
      });

      res.status(200).json({
        ok: true,
        delivered: true,
        provider: deliveryResult.provider,
        expiresInMinutes: 5,
        message: 'Te enviamos un código de 6 dígitos a tu correo. Tiene una vigencia de 5 minutos.',
      });
      return;
    }

    // ========================================================================
    // 4. VERIFY_OTP — Validar solo el código de 6 dígitos y emitir reset_token (5 min)
    // ========================================================================
    if (action === 'verify_otp') {
      const otpCode = sanitizeText(body.otp ?? body.otp_code, 10).replace(/\D/g, '');
      if (!email || !/^\d{6}$/.test(otpCode)) {
        res.status(400).json({
          ok: false,
          error: 'Ingresa un código numérico válido de 6 dígitos.',
        });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, otp_code_hash, otp_expires_at
              FROM usuarios
              WHERE LOWER(email) = LOWER(?)
              LIMIT 1`,
        args: [email],
      });

      if (lookup.rows.length === 0) {
        res.status(400).json({ ok: false, error: 'Código incorrecto o expirado.' });
        return;
      }

      const row = lookup.rows[0];
      const storedOtpHash = row.otp_code_hash ? String(row.otp_code_hash) : '';
      const expiresAt = Number(row.otp_expires_at ?? 0);

      if (!storedOtpHash || !Number.isFinite(expiresAt) || Date.now() > expiresAt) {
        res.status(400).json({
          ok: false,
          error: 'El código de 6 dígitos ha expirado (vigencia de 5 minutos). Solicita uno nuevo.',
        });
        return;
      }

      if (!verifySecret(otpCode, storedOtpHash)) {
        await recordAccessLog(client, req, {
          userId: String(row.id ?? ''),
          email,
          entityType: null,
          eventType: 'LOGIN_FAILED',
        });
        res.status(400).json({
          ok: false,
          error: 'Código de verificación incorrecto. Revisa tu correo e inténtalo de nuevo.',
        });
        return;
      }

      const resetToken = randomBytes(24).toString('hex');
      const resetTokenHash = hashSecret(resetToken);
      const resetExpiresAt = Date.now() + OTP_TTL_MS;

      await client.execute({
        sql: `UPDATE usuarios
              SET reset_token_hash = ?, reset_token_expires_at = ?, updated_at = ?
              WHERE id = ?`,
        args: [resetTokenHash, resetExpiresAt, new Date().toISOString(), String(row.id)],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'OTP_VERIFIED_TOKEN_ISSUED',
        severity: 'SUCCESS',
        detail: `Código OTP validado y reset_token temporal emitido (5 min) para ${email}.`,
      });

      res.status(200).json({
        ok: true,
        reset_token: resetToken,
        message: 'Código verificado correctamente. Ahora crea tu nueva contraseña.',
      });
      return;
    }

    // ========================================================================
    // 5. RESET_PASSWORD — Validar reset_token vigente y guardar nueva contraseña
    // ========================================================================
    if (action === 'reset_password') {
      const resetToken = sanitizeText(body.reset_token, 128);
      const newPassword = typeof (body.password ?? body.new_password) === 'string'
        ? String(body.password ?? body.new_password)
        : '';
      const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';

      if (!email || !resetToken) {
        res.status(400).json({
          ok: false,
          error: 'Sesión de recuperación inválida. Solicita un nuevo código de 6 dígitos.',
        });
        return;
      }
      if (newPassword.length < MIN_PASSWORD_LEN) {
        res.status(400).json({
          ok: false,
          error: `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LEN} caracteres.`,
        });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ ok: false, error: 'Las contraseñas no coinciden.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, nombre, rol, finca, ubicacion, telefono, correo_contacto,
                     sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url,
                     rol_unidad, unidad_id, latitud, longitud, ubicacion_publica,
                     entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                     reset_token_hash, reset_token_expires_at
              FROM usuarios
              WHERE LOWER(email) = LOWER(?)
              LIMIT 1`,
        args: [email],
      });

      if (lookup.rows.length === 0) {
        res.status(400).json({ ok: false, error: 'Token de recuperación inválido o expirado.' });
        return;
      }

      const row = lookup.rows[0] as Record<string, unknown>;
      const storedTokenHash = row.reset_token_hash ? String(row.reset_token_hash) : '';
      const tokenExpiresAt = Number(row.reset_token_expires_at ?? 0);

      if (!storedTokenHash || !Number.isFinite(tokenExpiresAt) || Date.now() > tokenExpiresAt) {
        res.status(400).json({
          ok: false,
          error: 'El permiso para cambiar la contraseña ha expirado. Solicita un nuevo código.',
        });
        return;
      }

      if (!verifySecret(resetToken, storedTokenHash)) {
        res.status(400).json({ ok: false, error: 'Token de recuperación inválido.' });
        return;
      }

      const newHash = hashSecret(newPassword);
      await client.execute({
        sql: `UPDATE usuarios
              SET password_hash = ?, otp_code_hash = NULL, otp_expires_at = NULL,
                  reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = ?
              WHERE id = ?`,
        args: [newHash, new Date().toISOString(), String(row.id)],
      });

      await recordAccessLog(client, req, {
        userId: String(row.id ?? ''),
        email,
        entityType: normalizeEntityType(row.entity_type),
        eventType: 'LOGIN_SUCCESS',
      });
      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'PASSWORD_RESET_OTP_SUCCESS',
        severity: 'SUCCESS',
        detail: `Contraseña actualizada con reset_token verificado y credenciales OTP limpiadas (${email}).`,
      });

      res.status(200).json({
        ok: true,
        message: 'Contraseña actualizada correctamente. Entrando al panel…',
        user: mapUserRowToPayload(row),
      });
      return;
    }

    // ========================================================================
    // 4. VERIFY_AND_RESET — Validar OTP (5 min, 1 uso) y actualizar contraseña
    // ========================================================================
    if (action === 'verify_and_reset') {
      const otpCode = sanitizeText(body.otp_code, 10).replace(/\s+/g, '');
      const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
      const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';

      if (!email || !/^\d{6}$/.test(otpCode)) {
        res.status(400).json({
          ok: false,
          error: 'Ingresa tu correo y el código numérico exacto de 6 dígitos.',
        });
        return;
      }
      if (newPassword.length < MIN_PASSWORD_LEN) {
        res.status(400).json({
          ok: false,
          error: `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LEN} caracteres.`,
        });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ ok: false, error: 'Las contraseñas no coinciden.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, email, nombre, rol, finca, ubicacion, telefono, correo_contacto,
                     sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url,
                     rol_unidad, unidad_id, latitud, longitud, ubicacion_publica,
                     entity_type, plan_tier, codigo_sanitario, rif, sector_industrial,
                     otp_code_hash, otp_expires_at
              FROM usuarios
              WHERE LOWER(email) = LOWER(?)
              LIMIT 1`,
        args: [email],
      });

      if (lookup.rows.length === 0) {
        res.status(400).json({ ok: false, error: 'Código inválido o expirado.' });
        return;
      }

      const row = lookup.rows[0] as Record<string, unknown>;
      const storedOtpHash = row.otp_code_hash ? String(row.otp_code_hash) : '';
      const expiresAt = Number(row.otp_expires_at ?? 0);

      if (!storedOtpHash || !Number.isFinite(expiresAt) || Date.now() > expiresAt) {
        res.status(400).json({
          ok: false,
          error: 'El código de 6 dígitos ha expirado (límite de 5 minutos). Solicita uno nuevo.',
        });
        return;
      }

      if (!verifySecret(otpCode, storedOtpHash)) {
        await recordAccessLog(client, req, {
          userId: String(row.id ?? ''),
          email,
          entityType: normalizeEntityType(row.entity_type),
          eventType: 'LOGIN_FAILED',
        });
        res.status(400).json({ ok: false, error: 'Código de verificación incorrecto.' });
        return;
      }

      const newHash = hashSecret(newPassword);
      await client.execute({
        sql: `UPDATE usuarios
              SET password_hash = ?, otp_code_hash = NULL, otp_expires_at = NULL, updated_at = ?
              WHERE id = ?`,
        args: [newHash, new Date().toISOString(), String(row.id)],
      });

      await recordAccessLog(client, req, {
        userId: String(row.id ?? ''),
        email,
        entityType: normalizeEntityType(row.entity_type),
        eventType: 'LOGIN_SUCCESS',
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/auth/password',
        method: 'POST',
        actor_email: email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'PASSWORD_RESET_OTP_SUCCESS',
        severity: 'SUCCESS',
        detail: `Contraseña restablecida con OTP de 6 dígitos y código invalidado (${email}).`,
      });

      res.status(200).json({
        ok: true,
        message: 'Contraseña actualizada correctamente. Iniciando sesión…',
        user: mapUserRowToPayload(row),
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Acción no reconocida en /api/auth/password.' });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error en gestión de contraseñas: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
