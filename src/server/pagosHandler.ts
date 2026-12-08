import { createClient, type Client } from '@libsql/client';
import { randomBytes } from 'node:crypto';
import { logApiAuditEvent } from '../../api/lib/pqc.js';
import {
  enforceRateLimit,
  getHeaderValue,
  sanitizeEmail,
  sanitizeOptionalText,
  sanitizeText,
} from '../../api/lib/security.js';

// ============================================================================
// Endpoint Vercel: /api/pagos
//   - Gestión de Pasarelas de Pago (`payment_methods`: BANK_TRANSFER | BINANCE_USDT)
//   - Reporte y Validación de Pagos de Suscripción (`subscription_payments`)
//   - Ciclos de Facturación (MONTHLY | QUARTERLY | ANNUAL) + 25 % Promo 3 meses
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

export type PaymentMethodType = 'BANK_TRANSFER' | 'BINANCE_USDT';
export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
export type PaidPlanTier = 'FINCA_PRO' | 'HACIENDA_ULTRA' | 'AGROINDUSTRIA_B2B';
export type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

interface PagosPostBody {
  action?:
    | 'submit_payment'
    | 'save_method'
    | 'toggle_method'
    | 'delete_method'
    | 'review_payment';
  // Actor hints
  email?: string;
  actor_email?: string;
  usuario_id?: string;
  username?: string;
  // Submit payment
  plan_tier?: string;
  billing_cycle?: string;
  payment_method_id?: string;
  reference_code?: string;
  receipt_url?: string;
  // Save/toggle/delete method
  id?: string;
  type?: string;
  label?: string;
  bank_name?: string;
  account_holder?: string;
  id_document?: string;
  account_number_or_phone?: string;
  binance_id_or_email?: string;
  wallet_address?: string;
  network?: string;
  instructions?: string;
  is_active?: boolean | number;
  // Review payment
  payment_id?: string;
  decision?: 'APPROVED' | 'REJECTED';
  admin_notes?: string;
}

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

async function readJsonBody(req: VercelRequestLike): Promise<PagosPostBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as PagosPostBody;
  }
  if (typeof req.body === 'string') {
    return (req.body ? JSON.parse(req.body) : {}) as PagosPostBody;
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
    return (raw ? JSON.parse(raw) : {}) as PagosPostBody;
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

export function computeServerSubscriptionPricing(
  planTier: PaidPlanTier,
  billingCycle: BillingCycle,
  promoMonthsUsed: number,
): {
  baseAmountUsd: number;
  discountAppliedUsd: number;
  finalAmountUsd: number;
  cycleMonths: number;
  promoMonthsApplied: number;
} {
  const baseMonthly =
    planTier === 'AGROINDUSTRIA_B2B' ? 80 : planTier === 'HACIENDA_ULTRA' ? 45 : 20;
  const remainingPromo = Math.max(0, 3 - Math.max(0, Math.floor(promoMonthsUsed || 0)));

  if (billingCycle === 'MONTHLY') {
    const promoApplied = remainingPromo >= 1 ? 1 : 0;
    const base = baseMonthly;
    const finalAmt = promoApplied === 1 ? baseMonthly * 0.75 : baseMonthly;
    return {
      baseAmountUsd: Number(base.toFixed(2)),
      discountAppliedUsd: Number((base - finalAmt).toFixed(2)),
      finalAmountUsd: Number(finalAmt.toFixed(2)),
      cycleMonths: 1,
      promoMonthsApplied: promoApplied,
    };
  }

  if (billingCycle === 'QUARTERLY') {
    const promoApplied = Math.min(3, remainingPromo);
    const regularMonths = 3 - promoApplied;
    const base = baseMonthly * 3;
    const finalAmt = promoApplied * (baseMonthly * 0.75) + regularMonths * baseMonthly;
    return {
      baseAmountUsd: Number(base.toFixed(2)),
      discountAppliedUsd: Number((base - finalAmt).toFixed(2)),
      finalAmountUsd: Number(finalAmt.toFixed(2)),
      cycleMonths: 3,
      promoMonthsApplied: promoApplied,
    };
  }

  // ANNUAL (12 meses): primeros `promoApplied` meses a -25 % + meses restantes a tarifa anual (-20 %)
  // Ej: Finca Pro ($20) -> 3*$15 + 9*$16 = $189 | Agroindustria ($80) -> 3*$60 + 9*$64 = $756
  const promoApplied = Math.min(3, remainingPromo);
  const annualRemainingMonths = 12 - promoApplied;
  const base = baseMonthly * 12;
  const finalAmt =
    promoApplied * (baseMonthly * 0.75) + annualRemainingMonths * (baseMonthly * 0.8);
  return {
    baseAmountUsd: Number(base.toFixed(2)),
    discountAppliedUsd: Number((base - finalAmt).toFixed(2)),
    finalAmountUsd: Number(finalAmt.toFixed(2)),
    cycleMonths: 12,
    promoMonthsApplied: promoApplied,
  };
}

async function ensurePaymentsSchema(client: Client): Promise<void> {
  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS payment_methods (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      label TEXT NOT NULL,
      bank_name TEXT,
      account_holder TEXT,
      id_document TEXT,
      account_number_or_phone TEXT,
      binance_id_or_email TEXT,
      wallet_address TEXT,
      network TEXT,
      instructions TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )`,
    args: [],
  });

  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS subscription_payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_email TEXT,
      user_name TEXT,
      plan_tier TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      base_amount_usd REAL NOT NULL,
      discount_applied_usd REAL NOT NULL,
      final_amount_usd REAL NOT NULL,
      payment_method_id TEXT NOT NULL,
      reference_code TEXT NOT NULL,
      receipt_url TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING',
      admin_notes TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    )`,
    args: [],
  });

  const alterStmts = [
    `ALTER TABLE usuarios ADD COLUMN subscription_cycle TEXT`,
    `ALTER TABLE usuarios ADD COLUMN subscription_expires_at TEXT`,
    `ALTER TABLE usuarios ADD COLUMN promo_months_used INTEGER DEFAULT 0`,
    `ALTER TABLE subscription_payments ADD COLUMN user_email TEXT`,
    `ALTER TABLE subscription_payments ADD COLUMN user_name TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_sub_payments_user_id ON subscription_payments(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_sub_payments_status ON subscription_payments(status)`,
  ];
  for (const sql of alterStmts) {
    await safeExecute(client, sql);
  }

  // Sembrar 2 pasarelas base editables si la tabla está vacía
  try {
    const countRes = await client.execute({
      sql: `SELECT COUNT(*) AS total FROM payment_methods`,
      args: [],
    });
    if (Number(countRes.rows[0]?.total ?? 0) === 0) {
      const nowIso = new Date().toISOString();
      await client.execute({
        sql: `INSERT OR IGNORE INTO payment_methods (
          id, type, label, bank_name, account_holder, id_document, account_number_or_phone,
          instructions, is_active, updated_at
        ) VALUES (?, 'BANK_TRANSFER', ?, ?, ?, ?, ?, ?, 1, ?)`,
        args: [
          'pm-bank-default',
          'Transferencia / Pago Móvil Bancario',
          'Banco de Venezuela (BDV)',
          'AgroPass 360 C.A.',
          'J-50000000-0',
          '0412-000-0000',
          'Envía el monto exacto en Bolívares a tasa BCV del día y adjunta tu captura con el número de referencia.',
          nowIso,
        ],
      });
      await client.execute({
        sql: `INSERT OR IGNORE INTO payment_methods (
          id, type, label, binance_id_or_email, wallet_address, network,
          instructions, is_active, updated_at
        ) VALUES (?, 'BINANCE_USDT', ?, ?, ?, ?, ?, 1, ?)`,
        args: [
          'pm-binance-default',
          'USDT vía Binance Pay / Red BEP20-TRC20',
          'agropass360@gmail.com',
          'Configura tu dirección Wallet en SUPER_ADMIN',
          'BEP20 (BSC) / TRC20',
          'Transfiere el monto exacto en USDT sin comisiones por Binance Pay o red BEP20/TRC20 y reporta el Order ID / TXID.',
          nowIso,
        ],
      });
    }
  } catch {
    // ignore seed error
  }
}

function extractBearerIdentity(authHeader: string): {
  email: string;
  userId: string;
  username: string;
} {
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m?.[1]) return { email: '', userId: '', username: '' };
  try {
    const parts = m[1].trim().split('.');
    const seg = parts.length === 3 ? parts[1] : parts[0];
    const parsed = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8')) as Record<string, unknown>;
    return {
      email: sanitizeEmail(parsed.email),
      userId: sanitizeText(parsed.usuario_id ?? parsed.id ?? parsed.sub, 128),
      username: sanitizeText(parsed.username ?? parsed.name ?? parsed.nombre, 128),
    };
  } catch {
    return { email: '', userId: '', username: '' };
  }
}

async function resolveActor(
  client: Client,
  req: VercelRequestLike,
  hints?: { email?: string; userId?: string; username?: string },
): Promise<{
  authenticated: boolean;
  userId: string;
  email: string;
  nombre: string;
  rol: string;
  isSuperAdmin: boolean;
  promoMonthsUsed: number;
  planTier: string;
  subscriptionCycle: string | null;
  subscriptionExpiresAt: string | null;
}> {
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
  const usernameHint = sanitizeText(
    bearer.username || getHeaderValue(req, 'x-user-name') || hints?.username,
    128,
  );

  if (!email && !userIdHint && !usernameHint) {
    return {
      authenticated: false,
      userId: '',
      email: '',
      nombre: '',
      rol: 'PRODUCTOR',
      isSuperAdmin: false,
      promoMonthsUsed: 0,
      planTier: 'SEMILLA',
      subscriptionCycle: null,
      subscriptionExpiresAt: null,
    };
  }

  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  const isKnownAdmin = (e: string, idVal: string, u: string): boolean => {
    const el = e.toLowerCase();
    const ul = u.toLowerCase();
    return (
      el === 'luisjimenez31377@gmail.com' ||
      el === 'luistech' ||
      ul === 'luistech' ||
      idVal === 'cred-super-admin-001' ||
      (Boolean(envAdmin) && el === envAdmin)
    );
  };

  try {
    const lookup = await client.execute({
      sql: `SELECT id, email, nombre, rol, plan_tier, subscription_cycle, subscription_expires_at,
                   COALESCE(promo_months_used, 0) AS promo_months_used
            FROM usuarios
            WHERE (LOWER(email) = LOWER(?) AND ? != '')
               OR (id = ? AND ? != '')
            LIMIT 1`,
      args: [email, email, userIdHint, userIdHint],
    });
    if (lookup.rows.length > 0) {
      const r = lookup.rows[0];
      const dbId = String(r.id);
      const dbEmail = sanitizeEmail(r.email);
      const dbNombre = String(r.nombre ?? dbEmail.split('@')[0]);
      const dbRol = String(r.rol ?? 'PRODUCTOR').trim().toUpperCase();
      const superAdmin = dbRol === 'SUPER_ADMIN' || isKnownAdmin(dbEmail, dbId, dbNombre);
      return {
        authenticated: true,
        userId: dbId,
        email: dbEmail || email,
        nombre: dbNombre,
        rol: superAdmin ? 'SUPER_ADMIN' : dbRol,
        isSuperAdmin: superAdmin,
        promoMonthsUsed: Number(r.promo_months_used ?? 0) || 0,
        planTier: String(r.plan_tier ?? 'SEMILLA'),
        subscriptionCycle: r.subscription_cycle ? String(r.subscription_cycle) : null,
        subscriptionExpiresAt: r.subscription_expires_at ? String(r.subscription_expires_at) : null,
      };
    }
  } catch {
    // fallback below
  }

  const superAdminFallback = isKnownAdmin(email, userIdHint, usernameHint);
  return {
    authenticated: true,
    userId: userIdHint || `user-${email || usernameHint}`,
    email: email || usernameHint,
    nombre: usernameHint || email.split('@')[0] || 'Usuario',
    rol: superAdminFallback ? 'SUPER_ADMIN' : 'PRODUCTOR',
    isSuperAdmin: superAdminFallback,
    promoMonthsUsed: 0,
    planTier: 'SEMILLA',
    subscriptionCycle: null,
    subscriptionExpiresAt: null,
  };
}

function getQueryParam(req: VercelRequestLike, name: string): string {
  const val = req.query?.[name];
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (Array.isArray(val) && val[0]) return val[0].trim();
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://agropass360.vercel.app');
      return parsed.searchParams.get(name)?.trim() ?? '';
    } catch {
      return '';
    }
  }
  return '';
}

function sanitizeReceiptUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, 1000);
  }
  if (/^data:image\/(webp|jpeg|jpg|png);base64,/i.test(trimmed)) {
    // Límite ligero de 450 KB en base64 si R2 no está activo en dev
    return trimmed.length <= 460_000 ? trimmed : null;
  }
  return null;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const tStart = performance.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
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
    await ensurePaymentsSchema(client);

    const rateAllowed = await enforceRateLimit({
      req,
      res,
      tier: req.method === 'GET' ? 'READ' : 'WRITE',
      endpoint: '/api/pagos',
      client,
      actorHint: getHeaderValue(req, 'x-user-email') || getHeaderValue(req, 'x-actor-email'),
    });
    if (!rateAllowed) return;

    // ========================================================================
    // GET /api/pagos
    //   ?action=methods         -> Métodos activos para checkout (o todos si admin)
    //   ?action=my_payments     -> Historial propio + estado promo del usuario
    //   ?action=admin_overview  -> Panel SUPER_ADMIN: pasarelas + bandeja de pagos
    // ========================================================================
    if (req.method === 'GET') {
      const action = getQueryParam(req, 'action').toLowerCase() || 'methods';

      if (action === 'methods') {
        const methodsRes = await client.execute({
          sql: `SELECT id, type, label, bank_name, account_holder, id_document,
                       account_number_or_phone, binance_id_or_email, wallet_address,
                       network, instructions, is_active, updated_at
                FROM payment_methods
                WHERE is_active = 1
                ORDER BY CASE WHEN type = 'BANK_TRANSFER' THEN 0 ELSE 1 END, updated_at DESC`,
          args: [],
        });
        res.status(200).json({ ok: true, payment_methods: methodsRes.rows });
        return;
      }

      const actor = await resolveActor(client, req, {
        email: getQueryParam(req, 'email'),
        userId: getQueryParam(req, 'usuario_id'),
        username: getQueryParam(req, 'username'),
      });
      if (!actor.authenticated) {
        res.status(401).json({ ok: false, error: 'Sesión autenticada requerida.' });
        return;
      }

      if (action === 'my_payments') {
        const payRes = await client.execute({
          sql: `SELECT p.id, p.user_id, p.plan_tier, p.billing_cycle,
                       p.base_amount_usd, p.discount_applied_usd, p.final_amount_usd,
                       p.payment_method_id, p.reference_code, p.receipt_url,
                       p.status, p.admin_notes, p.created_at, p.reviewed_at,
                       m.label AS payment_method_label, m.type AS payment_method_type
                FROM subscription_payments p
                LEFT JOIN payment_methods m ON m.id = p.payment_method_id
                WHERE p.user_id = ? OR LOWER(COALESCE(p.user_email, '')) = LOWER(?)
                ORDER BY p.created_at DESC
                LIMIT 25`,
          args: [actor.userId, actor.email],
        });

        res.status(200).json({
          ok: true,
          promo_months_used: actor.promoMonthsUsed,
          plan_tier: actor.planTier,
          subscription_cycle: actor.subscriptionCycle,
          subscription_expires_at: actor.subscriptionExpiresAt,
          payments: payRes.rows,
        });
        return;
      }

      if (action === 'admin_overview') {
        if (!actor.isSuperAdmin) {
          res.status(403).json({
            ok: false,
            code: 'FORBIDDEN_SUPER_ADMIN_ONLY',
            error: 'Acceso restringido exclusivamente al rol SUPER_ADMIN.',
          });
          return;
        }

        const [methodsRes, paymentsRes] = await Promise.all([
          client.execute({
            sql: `SELECT id, type, label, bank_name, account_holder, id_document,
                         account_number_or_phone, binance_id_or_email, wallet_address,
                         network, instructions, is_active, updated_at
                  FROM payment_methods
                  ORDER BY CASE WHEN type = 'BANK_TRANSFER' THEN 0 ELSE 1 END, updated_at DESC`,
            args: [],
          }),
          client.execute({
            sql: `SELECT p.id, p.user_id,
                         COALESCE(u.email, p.user_email, '') AS user_email,
                         COALESCE(u.nombre, p.user_name, '') AS user_name,
                         u.finca AS user_finca,
                         p.plan_tier, p.billing_cycle,
                         p.base_amount_usd, p.discount_applied_usd, p.final_amount_usd,
                         p.payment_method_id, m.label AS payment_method_label, m.type AS payment_method_type,
                         p.reference_code, p.receipt_url, p.status, p.admin_notes,
                         p.created_at, p.reviewed_at
                  FROM subscription_payments p
                  LEFT JOIN usuarios u ON u.id = p.user_id
                  LEFT JOIN payment_methods m ON m.id = p.payment_method_id
                  ORDER BY p.created_at DESC
                  LIMIT 120`,
            args: [],
          }),
        ]);

        res.status(200).json({
          ok: true,
          payment_methods: methodsRes.rows,
          payments: paymentsRes.rows,
        });
        return;
      }

      res.status(400).json({ ok: false, error: 'Acción GET no reconocida en /api/pagos.' });
      return;
    }

    // ========================================================================
    // POST / PUT /api/pagos
    // ========================================================================
    if (req.method !== 'POST' && req.method !== 'PUT') {
      res.status(405).json({ ok: false, error: 'Método no permitido.' });
      return;
    }

    let body: PagosPostBody;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
      return;
    }

    const actor = await resolveActor(client, req, {
      email: body.email || body.actor_email,
      userId: body.usuario_id,
      username: body.username,
    });
    if (!actor.authenticated) {
      res.status(401).json({ ok: false, error: 'Sesión autenticada requerida.' });
      return;
    }

    const action = body.action;
    const nowIso = new Date().toISOString();

    // ------------------------------------------------------------------------
    // 1. SUBMIT_PAYMENT — Usuario reporta pago bancario o Binance USDT
    // ------------------------------------------------------------------------
    if (action === 'submit_payment') {
      const rawPlan = String(body.plan_tier ?? '').trim().toUpperCase();
      const rawCycle = String(body.billing_cycle ?? '').trim().toUpperCase();
      const methodId = sanitizeText(body.payment_method_id, 128);
      const referenceCode = sanitizeText(body.reference_code, 120);
      const receiptUrl = sanitizeReceiptUrl(body.receipt_url);

      if (
        rawPlan !== 'FINCA_PRO' &&
        rawPlan !== 'HACIENDA_ULTRA' &&
        rawPlan !== 'AGROINDUSTRIA_B2B'
      ) {
        res.status(400).json({
          ok: false,
          error: 'Plan inválido. Solo FINCA_PRO, HACIENDA_ULTRA o AGROINDUSTRIA_B2B requieren pago.',
        });
        return;
      }
      if (rawCycle !== 'MONTHLY' && rawCycle !== 'QUARTERLY' && rawCycle !== 'ANNUAL') {
        res.status(400).json({
          ok: false,
          error: 'Ciclo inválido. Debe ser MONTHLY, QUARTERLY o ANNUAL.',
        });
        return;
      }
      if (!methodId || !referenceCode) {
        res.status(400).json({
          ok: false,
          error: 'Selecciona un método de pago e ingresa el número de referencia o TXID.',
        });
        return;
      }

      const methodCheck = await client.execute({
        sql: `SELECT id, label, type FROM payment_methods WHERE id = ? AND is_active = 1 LIMIT 1`,
        args: [methodId],
      });
      if (methodCheck.rows.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'El método de pago seleccionado no está disponible o fue desactivado.',
        });
        return;
      }

      const pricing = computeServerSubscriptionPricing(
        rawPlan,
        rawCycle,
        actor.promoMonthsUsed,
      );
      const paymentId = `pay-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

      await client.execute({
        sql: `INSERT INTO subscription_payments (
          id, user_id, user_email, user_name, plan_tier, billing_cycle,
          base_amount_usd, discount_applied_usd, final_amount_usd,
          payment_method_id, reference_code, receipt_url, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
        args: [
          paymentId,
          actor.userId,
          actor.email,
          actor.nombre,
          rawPlan,
          rawCycle,
          pricing.baseAmountUsd,
          pricing.discountAppliedUsd,
          pricing.finalAmountUsd,
          methodId,
          referenceCode,
          receiptUrl,
          nowIso,
        ],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/pagos',
        method: 'POST',
        actor_email: actor.email,
        status_code: 201,
        latency_ms: performance.now() - tStart,
        event_type: 'SUBSCRIPTION_PAYMENT_SUBMITTED',
        severity: 'INFO',
        detail: `Pago reportado ${rawPlan} (${rawCycle}) por $${pricing.finalAmountUsd} USD · Ref: ${referenceCode}`,
      });

      res.status(201).json({
        ok: true,
        payment: {
          id: paymentId,
          user_id: actor.userId,
          plan_tier: rawPlan,
          billing_cycle: rawCycle,
          base_amount_usd: pricing.baseAmountUsd,
          discount_applied_usd: pricing.discountAppliedUsd,
          final_amount_usd: pricing.finalAmountUsd,
          payment_method_id: methodId,
          reference_code: referenceCode,
          receipt_url: receiptUrl,
          status: 'PENDING',
          created_at: nowIso,
        },
      });
      return;
    }

    // Las acciones siguientes son exclusivas de SUPER_ADMIN
    if (!actor.isSuperAdmin) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN_SUPER_ADMIN_ONLY',
        error: 'Esta acción está restringida exclusivamente al rol SUPER_ADMIN.',
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 2. SAVE_METHOD — Crear o editar cuenta Bancaria o Binance USDT
    // ------------------------------------------------------------------------
    if (action === 'save_method') {
      const rawType = String(body.type ?? '').trim().toUpperCase();
      if (rawType !== 'BANK_TRANSFER' && rawType !== 'BINANCE_USDT') {
        res.status(400).json({
          ok: false,
          error: 'Tipo inválido. Debe ser BANK_TRANSFER o BINANCE_USDT.',
        });
        return;
      }
      const label = sanitizeText(body.label, 140);
      if (!label) {
        res.status(400).json({ ok: false, error: 'El nombre/etiqueta del método es obligatorio.' });
        return;
      }

      const id =
        sanitizeText(body.id, 128) ||
        `pm-${rawType === 'BANK_TRANSFER' ? 'bank' : 'usdt'}-${Date.now().toString(36)}`;
      const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;

      await client.execute({
        sql: `INSERT INTO payment_methods (
          id, type, label, bank_name, account_holder, id_document, account_number_or_phone,
          binance_id_or_email, wallet_address, network, instructions, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          type = excluded.type,
          label = excluded.label,
          bank_name = excluded.bank_name,
          account_holder = excluded.account_holder,
          id_document = excluded.id_document,
          account_number_or_phone = excluded.account_number_or_phone,
          binance_id_or_email = excluded.binance_id_or_email,
          wallet_address = excluded.wallet_address,
          network = excluded.network,
          instructions = excluded.instructions,
          is_active = excluded.is_active,
          updated_at = excluded.updated_at`,
        args: [
          id,
          rawType,
          label,
          sanitizeOptionalText(body.bank_name, 120),
          sanitizeOptionalText(body.account_holder, 140),
          sanitizeOptionalText(body.id_document, 60),
          sanitizeOptionalText(body.account_number_or_phone, 80),
          sanitizeOptionalText(body.binance_id_or_email, 140),
          sanitizeOptionalText(body.wallet_address, 180),
          sanitizeOptionalText(body.network, 80),
          sanitizeOptionalText(body.instructions, 600),
          isActive,
          nowIso,
        ],
      });

      res.status(200).json({ ok: true, id, updated_at: nowIso });
      return;
    }

    // ------------------------------------------------------------------------
    // 3. TOGGLE_METHOD — Activar / desactivar pasarela
    // ------------------------------------------------------------------------
    if (action === 'toggle_method') {
      const id = sanitizeText(body.id, 128);
      if (!id) {
        res.status(400).json({ ok: false, error: 'Falta `id` del método de pago.' });
        return;
      }
      const nextActive = body.is_active === true || body.is_active === 1 ? 1 : 0;
      await client.execute({
        sql: `UPDATE payment_methods SET is_active = ?, updated_at = ? WHERE id = ?`,
        args: [nextActive, nowIso, id],
      });
      res.status(200).json({ ok: true, id, is_active: nextActive });
      return;
    }

    // ------------------------------------------------------------------------
    // 4. DELETE_METHOD — Eliminar pasarela
    // ------------------------------------------------------------------------
    if (action === 'delete_method') {
      const id = sanitizeText(body.id, 128);
      if (!id) {
        res.status(400).json({ ok: false, error: 'Falta `id` del método de pago.' });
        return;
      }
      await client.execute({
        sql: `DELETE FROM payment_methods WHERE id = ?`,
        args: [id],
      });
      res.status(200).json({ ok: true, deleted: true, id });
      return;
    }

    // ------------------------------------------------------------------------
    // 5. REVIEW_PAYMENT — Aprobar o Rechazar comprobante (actualiza suscripción)
    // ------------------------------------------------------------------------
    if (action === 'review_payment') {
      const paymentId = sanitizeText(body.payment_id || body.id, 128);
      const decision = String(body.decision ?? '').trim().toUpperCase();
      const adminNotes = sanitizeOptionalText(body.admin_notes, 500);

      if (!paymentId || (decision !== 'APPROVED' && decision !== 'REJECTED')) {
        res.status(400).json({
          ok: false,
          error: 'Se requieren `payment_id` y `decision` (`APPROVED` | `REJECTED`).',
        });
        return;
      }

      const payLookup = await client.execute({
        sql: `SELECT id, user_id, user_email, plan_tier, billing_cycle, status
              FROM subscription_payments
              WHERE id = ?
              LIMIT 1`,
        args: [paymentId],
      });
      if (payLookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Pago no encontrado en Turso.' });
        return;
      }

      const payRow = payLookup.rows[0];
      const targetUserId = String(payRow.user_id);
      const targetUserEmail = payRow.user_email ? sanitizeEmail(payRow.user_email) : '';
      const targetPlan = String(payRow.plan_tier) as PaidPlanTier;
      const targetCycle = String(payRow.billing_cycle) as BillingCycle;

      await client.execute({
        sql: `UPDATE subscription_payments
              SET status = ?, admin_notes = ?, reviewed_at = ?
              WHERE id = ?`,
        args: [decision, adminNotes, nowIso, paymentId],
      });

      let newExpiresAt: string | null = null;
      let newPromoUsed = 0;

      if (decision === 'APPROVED') {
        const userRes = await client.execute({
          sql: `SELECT id, subscription_expires_at, COALESCE(promo_months_used, 0) AS promo_months_used
                FROM usuarios
                WHERE id = ? OR (LOWER(email) = LOWER(?) AND ? != '')
                LIMIT 1`,
          args: [targetUserId, targetUserEmail, targetUserEmail],
        });

        const cycleMonths =
          targetCycle === 'ANNUAL' ? 12 : targetCycle === 'QUARTERLY' ? 3 : 1;
        const currentPromo =
          userRes.rows.length > 0 ? Number(userRes.rows[0].promo_months_used ?? 0) || 0 : 0;
        const currentExpRaw =
          userRes.rows.length > 0 && userRes.rows[0].subscription_expires_at
            ? String(userRes.rows[0].subscription_expires_at)
            : '';
        const currentExpMs = currentExpRaw ? Date.parse(currentExpRaw) : 0;
        const baseMs = Number.isFinite(currentExpMs) && currentExpMs > Date.now()
          ? currentExpMs
          : Date.now();
        const expDate = new Date(baseMs);
        expDate.setUTCMonth(expDate.getUTCMonth() + cycleMonths);
        newExpiresAt = expDate.toISOString();

        const promoDelta = Math.min(cycleMonths, Math.max(0, 3 - currentPromo));
        newPromoUsed = Math.min(3, currentPromo + promoDelta);

        if (userRes.rows.length > 0) {
          const ownerDbId = String(userRes.rows[0].id);
          await client.execute({
            sql: `UPDATE usuarios
                  SET plan_tier = ?,
                      subscription_cycle = ?,
                      subscription_expires_at = ?,
                      promo_months_used = ?,
                      updated_at = ?
                  WHERE id = ?`,
            args: [
              targetPlan,
              targetCycle,
              newExpiresAt,
              newPromoUsed,
              nowIso,
              ownerDbId,
            ],
          });
          // Sincronizar plan_tier en subcuentas del equipo si existen
          try {
            await client.execute({
              sql: `UPDATE usuarios
                    SET plan_tier = ?, subscription_expires_at = ?, updated_at = ?
                    WHERE farm_owner_id = ?`,
              args: [targetPlan, newExpiresAt, nowIso, ownerDbId],
            });
          } catch {
            // Columna farm_owner_id opcional
          }
        }
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/pagos',
        method: 'POST',
        actor_email: actor.email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type:
          decision === 'APPROVED'
            ? 'SUBSCRIPTION_PAYMENT_APPROVED'
            : 'SUBSCRIPTION_PAYMENT_REJECTED',
        severity: decision === 'APPROVED' ? 'SUCCESS' : 'WARNING',
        detail: `Pago ${paymentId} (${targetPlan}/${targetCycle}) marcado como ${decision}${adminNotes ? ` · Nota: ${adminNotes}` : ''}.`,
      });

      res.status(200).json({
        ok: true,
        payment_id: paymentId,
        status: decision,
        subscription_expires_at: newExpiresAt,
        promo_months_used: newPromoUsed,
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Acción POST no reconocida en /api/pagos.' });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error en pasarela de pagos: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
