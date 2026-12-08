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
// Handler Interno: /api/ordenes (delegado vía api/empresa.ts)
//   - Carrito Comercial Editable -> Órdenes en Turso (`commercial_orders`)
//   - Rastreo Visual Estilo Cashea (`SOLICITADA -> ACORDADA -> EN_CAMINO -> ENTREGADA`)
//   - Canal de Comunicación Interno (`order_messages`)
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

export type DeliveryMethod = 'RETIRO_EN_FINCA' | 'ENVIO_COORDINADO';
export type TrackingStep =
  | 'SOLICITADA'
  | 'ACORDADA'
  | 'PAGO_REPORTADO'
  | 'EN_CAMINO'
  | 'PASAPORTES_LIBERADOS'
  | 'ENTREGADA'
  | 'CANCELADA';

interface OrderItemInput {
  tipo: 'ANIMAL' | 'LOTE';
  id: string;
  quantity: number;
  title?: string;
  subtitle?: string;
  foto_url?: string | null;
}

interface OrderPostBody {
  action?:
    | 'create_order'
    | 'update_order'
    | 'send_message'
    | 'send_passport_guide'
    | 'mark_guide_opened'
    | 'buyer_mark_paid'
    | 'seller_release_passports'
    | 'buyer_confirm_received';
  payment_proof_url?: string;
  email?: string;
  actor_email?: string;
  usuario_id?: string;
  username?: string;
  // create_order
  seller_owner_id?: string;
  buyer_phone?: string;
  delivery_method?: string;
  delivery_address?: string;
  initial_message?: string;
  items?: OrderItemInput[];
  // update_order / send_message
  order_id?: string;
  agreed_amount_usd?: number | string;
  shipping_cost_usd?: number | string;
  tracking_step?: string;
  message?: string;
  // send_passport_guide / mark_guide_opened
  recipient_email?: string;
  passport_id?: string;
  passport_tipo?: 'ANIMAL' | 'LOTE' | 'EMPRESA';
  passport_title?: string;
  passport_subtitle?: string;
  public_url?: string;
  note?: string;
  guide_id?: string;
}

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

async function readJsonBody(req: VercelRequestLike): Promise<OrderPostBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as OrderPostBody;
  }
  if (typeof req.body === 'string') {
    return (req.body ? JSON.parse(req.body) : {}) as OrderPostBody;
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
    return (raw ? JSON.parse(raw) : {}) as OrderPostBody;
  }
  return {};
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

async function safeExecute(client: Client, sql: string): Promise<void> {
  try {
    await client.execute({ sql, args: [] });
  } catch {
    // Idempotent DDL ignore
  }
}

async function ensureOrdersSchema(client: Client): Promise<void> {
  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS commercial_orders (
      id TEXT PRIMARY KEY,
      order_code TEXT NOT NULL,
      buyer_id TEXT NOT NULL,
      buyer_email TEXT,
      buyer_name TEXT NOT NULL,
      buyer_phone TEXT,
      seller_owner_id TEXT NOT NULL,
      seller_finca TEXT,
      seller_phone TEXT,
      seller_slug TEXT,
      items_json TEXT NOT NULL,
      agreed_amount_usd REAL NOT NULL DEFAULT 0,
      shipping_cost_usd REAL NOT NULL DEFAULT 0,
      delivery_method TEXT NOT NULL DEFAULT 'RETIRO_EN_FINCA',
      delivery_address TEXT,
      tracking_step TEXT NOT NULL DEFAULT 'SOLICITADA',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    args: [],
  });

  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS order_messages (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT,
      sender_role TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    args: [],
  });

  await client.execute({
    sql: `CREATE TABLE IF NOT EXISTS shared_passport_guides (
      id TEXT PRIMARY KEY,
      passport_id TEXT NOT NULL,
      passport_tipo TEXT NOT NULL,
      passport_title TEXT NOT NULL,
      passport_subtitle TEXT,
      public_url TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_email TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'UNREAD',
      created_at TEXT NOT NULL
    )`,
    args: [],
  });

  const alterStmts = [
    `ALTER TABLE animales ADD COLUMN price_usd REAL`,
    `ALTER TABLE animales ADD COLUMN price_unit TEXT`,
    `ALTER TABLE animales ADD COLUMN show_price_public INTEGER DEFAULT 0`,
    `ALTER TABLE animales ADD COLUMN custody_status TEXT`,
    `ALTER TABLE animales ADD COLUMN custody_order_id TEXT`,
    `ALTER TABLE animales ADD COLUMN original_owner_id TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN price_usd REAL`,
    `ALTER TABLE lotes_cultivo ADD COLUMN price_unit TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN show_price_public INTEGER DEFAULT 0`,
    `ALTER TABLE lotes_cultivo ADD COLUMN custody_status TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN custody_order_id TEXT`,
    `ALTER TABLE lotes_cultivo ADD COLUMN original_owner_id TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_animales_custody ON animales(owner_id, custody_status)`,
    `CREATE INDEX IF NOT EXISTS idx_lotes_custody ON lotes_cultivo(owner_id, custody_status)`,
    `ALTER TABLE commercial_orders ADD COLUMN buyer_email TEXT`,
    `ALTER TABLE commercial_orders ADD COLUMN seller_finca TEXT`,
    `ALTER TABLE commercial_orders ADD COLUMN seller_phone TEXT`,
    `ALTER TABLE commercial_orders ADD COLUMN seller_slug TEXT`,
    `ALTER TABLE commercial_orders ADD COLUMN payment_proof_url TEXT`,
    `ALTER TABLE order_messages ADD COLUMN sender_name TEXT`,
    `ALTER TABLE order_messages ADD COLUMN attachment_url TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_orders_buyer ON commercial_orders(buyer_id)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_seller ON commercial_orders(seller_owner_id)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_code ON commercial_orders(order_code)`,
    `CREATE INDEX IF NOT EXISTS idx_order_msgs_order ON order_messages(order_id, created_at ASC)`,
    `CREATE INDEX IF NOT EXISTS idx_guides_recipient ON shared_passport_guides(recipient_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_guides_recipient_email ON shared_passport_guides(recipient_email, created_at DESC)`,
  ];
  for (const sql of alterStmts) {
    await safeExecute(client, sql);
  }
}

function extractBearerIdentity(authHeader: string): { email: string; userId: string; username: string } {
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

async function resolveOrdenActor(
  client: Client,
  req: VercelRequestLike,
  hints?: { email?: string; userId?: string; username?: string },
): Promise<{
  authenticated: boolean;
  userId: string;
  farmOwnerId: string;
  email: string;
  nombre: string;
  telefono: string | null;
  isSuperAdmin: boolean;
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

  if (!email && !userIdHint) {
    return {
      authenticated: false,
      userId: '',
      farmOwnerId: '',
      email: '',
      nombre: '',
      telefono: null,
      isSuperAdmin: false,
    };
  }

  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  try {
    const res = await client.execute({
      sql: `SELECT id, email, nombre, rol, telefono, farm_owner_id
            FROM usuarios
            WHERE (LOWER(email) = LOWER(?) AND ? != '')
               OR (id = ? AND ? != '')
            LIMIT 1`,
      args: [email, email, userIdHint, userIdHint],
    });
    if (res.rows.length > 0) {
      const r = res.rows[0];
      const dbId = String(r.id);
      const dbEmail = sanitizeEmail(r.email) || email;
      const dbRol = String(r.rol ?? 'PRODUCTOR').trim().toUpperCase();
      const farmOwnerId = r.farm_owner_id ? String(r.farm_owner_id).trim() : dbId;
      const isSuperAdmin =
        dbRol === 'SUPER_ADMIN' ||
        dbEmail === 'luisjimenez31377@gmail.com' ||
        (Boolean(envAdmin) && dbEmail === envAdmin);
      return {
        authenticated: true,
        userId: dbId,
        farmOwnerId: farmOwnerId || dbId,
        email: dbEmail,
        nombre: sanitizeText(r.nombre, 140) || usernameHint || dbEmail.split('@')[0],
        telefono: r.telefono ? String(r.telefono) : null,
        isSuperAdmin,
      };
    }
  } catch {
    // fallback below
  }

  const isSuperAdminFallback =
    email === 'luisjimenez31377@gmail.com' ||
    userIdHint === 'cred-super-admin-001' ||
    (Boolean(envAdmin) && email === envAdmin);
  const fallbackId = userIdHint || `user-${email}`;
  return {
    authenticated: true,
    userId: fallbackId,
    farmOwnerId: fallbackId,
    email,
    nombre: usernameHint || email.split('@')[0] || 'Usuario',
    telefono: null,
    isSuperAdmin: isSuperAdminFallback,
  };
}

function parseDeliveryMethod(raw: unknown): DeliveryMethod {
  return String(raw ?? '').trim().toUpperCase() === 'ENVIO_COORDINADO'
    ? 'ENVIO_COORDINADO'
    : 'RETIRO_EN_FINCA';
}

function parseTrackingStep(raw: unknown): TrackingStep | null {
  const val = String(raw ?? '').trim().toUpperCase();
  if (
    val === 'SOLICITADA' ||
    val === 'ACORDADA' ||
    val === 'PAGO_REPORTADO' ||
    val === 'EN_CAMINO' ||
    val === 'PASAPORTES_LIBERADOS' ||
    val === 'ENTREGADA' ||
    val === 'CANCELADA'
  ) {
    return val;
  }
  return null;
}

const STEP_LABELS: Record<TrackingStep, string> = {
  SOLICITADA: 'Solicitud Enviada',
  ACORDADA: 'Monto y Envío Acordados',
  PAGO_REPORTADO: 'Pago Reportado por Comprador',
  EN_CAMINO: 'En Tránsito / Listo para Retiro',
  PASAPORTES_LIBERADOS: 'Pasaportes Liberados (En Custodia)',
  ENTREGADA: 'Entregada',
  CANCELADA: 'Cancelada',
};

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const tStart = performance.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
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
    await ensureOrdersSchema(client);

    const rateAllowed = await enforceRateLimit({
      req,
      res,
      tier: req.method === 'GET' ? 'READ' : 'WRITE',
      endpoint: '/api/ordenes',
      client,
      actorHint: getHeaderValue(req, 'x-user-email') || getHeaderValue(req, 'x-actor-email'),
    });
    if (!rateAllowed) return;

    const actor = await resolveOrdenActor(client, req, {
      email: getQueryParam(req, 'email'),
      userId: getQueryParam(req, 'usuario_id'),
      username: getQueryParam(req, 'username'),
    });

    if (req.method === 'GET') {
      if (!actor.authenticated) {
        res.status(401).json({ ok: false, error: 'Inicia sesión para consultar tus órdenes.' });
        return;
      }

      if (getQueryParam(req, 'custody') === '1') {
        const [aCustRes, lCustRes] = await Promise.all([
          client.execute({
            sql: `SELECT a.id, a.unidad_id, a.especie, a.modalidad_registro, a.identificador_visual,
                         a.nombre, a.raza, a.sexo, a.proposito, a.peso_actual_kg, a.estado_sanitario,
                         a.ultimo_hash, a.seq_actual, a.token_publico, a.custody_status,
                         a.custody_order_id, a.original_owner_id, a.updated_at,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM animales a
                  WHERE a.owner_id = ? AND a.custody_status = 'ADQUIRIDO_CUSTODIA'
                  ORDER BY a.updated_at DESC
                  LIMIT 100`,
            args: [actor.userId],
          }),
          client.execute({
            sql: `SELECT l.id, l.unidad_id, l.codigo_lote, l.rubro, l.variedad, l.superficie_ha,
                         l.fecha_siembra, l.fecha_cosecha_estimada, l.estado_lote,
                         l.ultimo_hash, l.seq_actual, l.token_publico, l.custody_status,
                         l.custody_order_id, l.original_owner_id, l.updated_at,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM lotes_cultivo l
                  WHERE l.owner_id = ? AND l.custody_status = 'ADQUIRIDO_CUSTODIA'
                  ORDER BY l.updated_at DESC
                  LIMIT 100`,
            args: [actor.userId],
          }),
        ]);

        res.status(200).json({
          ok: true,
          custody: true,
          read_only: true,
          animales: aCustRes.rows,
          lotes: lCustRes.rows,
        });
        return;
      }

      if (getQueryParam(req, 'guides') === '1') {
        const recRes = await client.execute({
          sql: `SELECT id, passport_id, passport_tipo, passport_title, passport_subtitle,
                       public_url, sender_id, sender_email, sender_name,
                       recipient_id, recipient_email, recipient_name, note, status, created_at
                FROM shared_passport_guides
                WHERE recipient_id = ? OR LOWER(recipient_email) = LOWER(?)
                ORDER BY created_at DESC
                LIMIT 40`,
          args: [actor.userId, actor.email],
        });
        const sentRes = await client.execute({
          sql: `SELECT id, passport_id, passport_tipo, passport_title, passport_subtitle,
                       public_url, sender_id, sender_email, sender_name,
                       recipient_id, recipient_email, recipient_name, note, status, created_at
                FROM shared_passport_guides
                WHERE sender_id = ? OR LOWER(sender_email) = LOWER(?)
                ORDER BY created_at DESC
                LIMIT 40`,
          args: [actor.userId, actor.email],
        });
        res.status(200).json({
          ok: true,
          received: recRes.rows,
          sent: sentRes.rows,
        });
        return;
      }

      const orderId = sanitizeText(getQueryParam(req, 'id'), 128);
      if (orderId) {
        const orderRes = await client.execute({
          sql: `SELECT id, order_code, buyer_id, buyer_email, buyer_name, buyer_phone,
                       seller_owner_id, seller_finca, seller_phone, seller_slug,
                       items_json, agreed_amount_usd, shipping_cost_usd,
                       delivery_method, delivery_address, payment_proof_url, tracking_step, created_at, updated_at
                FROM commercial_orders
                WHERE id = ? OR UPPER(order_code) = UPPER(?)
                LIMIT 1`,
          args: [orderId, orderId],
        });
        if (orderRes.rows.length === 0) {
          res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
          return;
        }
        const ord = orderRes.rows[0];
        const isBuyer = String(ord.buyer_id) === actor.userId;
        const isSeller = String(ord.seller_owner_id) === actor.farmOwnerId;
        if (!isBuyer && !isSeller && !actor.isSuperAdmin) {
          res.status(403).json({
            ok: false,
            code: 'ORDER_FORBIDDEN',
            error: 'No tienes permiso para acceder a esta orden.',
          });
          return;
        }

        const msgsRes = await client.execute({
          sql: `SELECT id, order_id, sender_id, sender_name, sender_role, message, attachment_url, created_at
                FROM order_messages
                WHERE order_id = ?
                ORDER BY created_at ASC
                LIMIT 200`,
          args: [String(ord.id)],
        });

        res.status(200).json({
          ok: true,
          order: ord,
          messages: msgsRes.rows,
          viewer_role: isSeller ? 'VENDEDOR' : 'COMPRADOR',
        });
        return;
      }

      const scope = getQueryParam(req, 'scope').toLowerCase() || 'all';
      const sql =
        scope === 'buyer'
          ? {
              sql: `SELECT id, order_code, buyer_id, buyer_email, buyer_name, buyer_phone,
                           seller_owner_id, seller_finca, seller_phone, seller_slug,
                           items_json, agreed_amount_usd, shipping_cost_usd,
                           delivery_method, delivery_address, tracking_step, created_at, updated_at
                    FROM commercial_orders
                    WHERE buyer_id = ?
                    ORDER BY updated_at DESC
                    LIMIT 60`,
              args: [actor.userId],
            }
          : scope === 'seller'
            ? {
                sql: `SELECT id, order_code, buyer_id, buyer_email, buyer_name, buyer_phone,
                             seller_owner_id, seller_finca, seller_phone, seller_slug,
                             items_json, agreed_amount_usd, shipping_cost_usd,
                             delivery_method, delivery_address, tracking_step, created_at, updated_at
                      FROM commercial_orders
                      WHERE seller_owner_id = ?
                      ORDER BY updated_at DESC
                      LIMIT 60`,
                args: [actor.farmOwnerId],
              }
            : {
                sql: `SELECT id, order_code, buyer_id, buyer_email, buyer_name, buyer_phone,
                             seller_owner_id, seller_finca, seller_phone, seller_slug,
                             items_json, agreed_amount_usd, shipping_cost_usd,
                             delivery_method, delivery_address, tracking_step, created_at, updated_at
                      FROM commercial_orders
                      WHERE buyer_id = ? OR seller_owner_id = ?
                      ORDER BY updated_at DESC
                      LIMIT 80`,
                args: [actor.userId, actor.farmOwnerId],
              };

      const ordersRes = await client.execute(sql);
      res.status(200).json({
        ok: true,
        actor_user_id: actor.userId,
        actor_farm_owner_id: actor.farmOwnerId,
        orders: ordersRes.rows,
      });
      return;
    }

    if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') {
      res.status(405).json({ ok: false, error: 'Método no permitido.' });
      return;
    }

    let body: OrderPostBody;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
      return;
    }

    const postActor = actor.authenticated
      ? actor
      : await resolveOrdenActor(client, req, {
          email: body.email || body.actor_email,
          userId: body.usuario_id,
          username: body.username,
        });
    if (!postActor.authenticated) {
      res.status(401).json({ ok: false, error: 'Inicia sesión para gestionar órdenes.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const action = body.action || 'create_order';

    // ------------------------------------------------------------------------
    // 1. CREATE_ORDER — Carrito -> Nueva orden en Turso (`SOLICITADA`)
    // ------------------------------------------------------------------------
    if (action === 'create_order') {
      const sellerOwnerId = sanitizeText(body.seller_owner_id, 128);
      const rawItems = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
      if (!sellerOwnerId || rawItems.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'Se requieren `seller_owner_id` y al menos 1 ítem en el carrito.',
        });
        return;
      }

      const sellerRes = await client.execute({
        sql: `SELECT id, finca, telefono, empresa_slug FROM usuarios WHERE id = ? LIMIT 1`,
        args: [sellerOwnerId],
      });
      const sellerRow = sellerRes.rows[0];
      const sellerFinca = sellerRow?.finca ? String(sellerRow.finca) : 'Finca AgroPass 360';
      const sellerPhone = sellerRow?.telefono ? String(sellerRow.telefono) : null;
      const sellerSlug = sellerRow?.empresa_slug ? String(sellerRow.empresa_slug) : null;

      // Revalidar precios públicos desde Turso para impedir spoofing o filtración
      const resolvedItems: Array<Record<string, unknown>> = [];
      let estimatedTotal = 0;

      for (const item of rawItems) {
        const itemId = sanitizeText(item.id, 128);
        const qty = Math.max(1, Math.min(9999, Number(item.quantity) || 1));
        if (!itemId) continue;

        if (item.tipo === 'LOTE') {
          const lRes = await client.execute({
            sql: `SELECT l.id, l.codigo_lote, l.rubro, l.variedad, l.superficie_ha,
                         l.price_usd, l.price_unit, COALESCE(l.show_price_public, 0) AS show_price_public,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM lotes_cultivo l WHERE l.id = ? LIMIT 1`,
            args: [itemId],
          });
          const row = lRes.rows[0];
          const isPublic = row && Number(row.show_price_public ?? 0) === 1;
          const rawPrice = row?.price_usd !== null && row?.price_usd !== undefined ? Number(row.price_usd) : null;
          const unitPrice = isPublic && rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0
            ? Number(rawPrice.toFixed(2))
            : null;
          if (unitPrice !== null) {
            estimatedTotal += unitPrice * qty;
          }
          resolvedItems.push({
            tipo: 'LOTE',
            id: itemId,
            title: row ? `${String(row.rubro)}${row.variedad ? ` (${String(row.variedad)})` : ''}` : sanitizeText(item.title, 140),
            subtitle: row ? `Lote ${String(row.codigo_lote)} · ${Number(row.superficie_ha ?? 0)} ha` : sanitizeText(item.subtitle, 160),
            quantity: qty,
            unit_price_usd: unitPrice,
            price_unit: unitPrice !== null && row?.price_unit ? String(row.price_unit) : null,
            show_price_public: unitPrice !== null ? 1 : 0,
            foto_url: row?.foto_url ? String(row.foto_url) : item.foto_url ?? null,
          });
        } else {
          const aRes = await client.execute({
            sql: `SELECT a.id, a.especie, a.nombre, a.identificador_visual, a.raza,
                         a.price_usd, a.price_unit, COALESCE(a.show_price_public, 0) AS show_price_public,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM animales a WHERE a.id = ? LIMIT 1`,
            args: [itemId],
          });
          const row = aRes.rows[0];
          const isPublic = row && Number(row.show_price_public ?? 0) === 1;
          const rawPrice = row?.price_usd !== null && row?.price_usd !== undefined ? Number(row.price_usd) : null;
          const unitPrice = isPublic && rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0
            ? Number(rawPrice.toFixed(2))
            : null;
          if (unitPrice !== null) {
            estimatedTotal += unitPrice * qty;
          }
          resolvedItems.push({
            tipo: 'ANIMAL',
            id: itemId,
            title: row
              ? String(row.nombre || row.identificador_visual)
              : sanitizeText(item.title, 140),
            subtitle: row
              ? `${String(row.especie)} · ${String(row.raza)} · ID ${String(row.identificador_visual)}`
              : sanitizeText(item.subtitle, 160),
            quantity: qty,
            unit_price_usd: unitPrice,
            price_unit: unitPrice !== null && row?.price_unit ? String(row.price_unit) : null,
            show_price_public: unitPrice !== null ? 1 : 0,
            foto_url: row?.foto_url ? String(row.foto_url) : item.foto_url ?? null,
          });
        }
      }

      if (resolvedItems.length === 0) {
        res.status(400).json({ ok: false, error: 'No se encontraron ítems válidos para crear la orden.' });
        return;
      }

      const orderId = `ord-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
      const orderCode = `ORD-${new Date().getFullYear()}-${randomBytes(2).toString('hex').toUpperCase()}`;
      const deliveryMethod = parseDeliveryMethod(body.delivery_method);
      const deliveryAddress = sanitizeOptionalText(body.delivery_address, 300);
      const buyerPhone = sanitizeOptionalText(body.buyer_phone, 60) || postActor.telefono;
      const agreedAmount = Number(estimatedTotal.toFixed(2));

      await client.execute({
        sql: `INSERT INTO commercial_orders (
          id, order_code, buyer_id, buyer_email, buyer_name, buyer_phone,
          seller_owner_id, seller_finca, seller_phone, seller_slug,
          items_json, agreed_amount_usd, shipping_cost_usd,
          delivery_method, delivery_address, tracking_step, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'SOLICITADA', ?, ?)`,
        args: [
          orderId,
          orderCode,
          postActor.userId,
          postActor.email,
          postActor.nombre,
          buyerPhone,
          sellerOwnerId,
          sellerFinca,
          sellerPhone,
          sellerSlug,
          JSON.stringify(resolvedItems),
          agreedAmount,
          deliveryMethod,
          deliveryAddress,
          nowIso,
          nowIso,
        ],
      });

      const openingText =
        sanitizeOptionalText(body.initial_message, 600) ||
        `Solicitud de acuerdo comercial ${orderCode} iniciada (${resolvedItems.length} ítem(s) · Modalidad: ${deliveryMethod === 'ENVIO_COORDINADO' ? 'Envío Coordinado' : 'Retiro en Finca'}).`;
      const msgId = `omsg-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
      await client.execute({
        sql: `INSERT INTO order_messages (
          id, order_id, sender_id, sender_name, sender_role, message, created_at
        ) VALUES (?, ?, ?, ?, 'COMPRADOR', ?, ?)`,
        args: [msgId, orderId, postActor.userId, postActor.nombre, openingText, nowIso],
      });

      await logApiAuditEvent(client, {
        endpoint: '/api/ordenes',
        method: 'POST',
        actor_email: postActor.email,
        status_code: 201,
        latency_ms: performance.now() - tStart,
        event_type: 'COMMERCIAL_ORDER_CREATED',
        severity: 'SUCCESS',
        detail: `Orden ${orderCode} creada por ${postActor.email} con ${sellerFinca} (${resolvedItems.length} ítems).`,
      });

      res.status(201).json({
        ok: true,
        order: {
          id: orderId,
          order_code: orderCode,
          buyer_id: postActor.userId,
          buyer_email: postActor.email,
          buyer_name: postActor.nombre,
          buyer_phone: buyerPhone,
          seller_owner_id: sellerOwnerId,
          seller_finca: sellerFinca,
          seller_phone: sellerPhone,
          seller_slug: sellerSlug,
          items_json: JSON.stringify(resolvedItems),
          agreed_amount_usd: agreedAmount,
          shipping_cost_usd: 0,
          delivery_method: deliveryMethod,
          delivery_address: deliveryAddress,
          tracking_step: 'SOLICITADA',
          created_at: nowIso,
          updated_at: nowIso,
        },
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 2. UPDATE_ORDER — Editar montos, envío, ítems o hito del tracker Cashea
    // ------------------------------------------------------------------------
    if (action === 'update_order') {
      const orderId = sanitizeText(body.order_id, 128);
      if (!orderId) {
        res.status(400).json({ ok: false, error: 'Falta `order_id`.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT * FROM commercial_orders WHERE id = ? LIMIT 1`,
        args: [orderId],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
        return;
      }

      const existing = lookup.rows[0];
      const isBuyer = String(existing.buyer_id) === postActor.userId;
      const isSeller = String(existing.seller_owner_id) === postActor.farmOwnerId;
      if (!isBuyer && !isSeller && !postActor.isSuperAdmin) {
        res.status(403).json({
          ok: false,
          code: 'ORDER_FORBIDDEN',
          error: 'No tienes permiso para actualizar esta orden.',
        });
        return;
      }

      const prevAgreed = Number(existing.agreed_amount_usd ?? 0);
      const prevShipping = Number(existing.shipping_cost_usd ?? 0);
      const prevStep = String(existing.tracking_step ?? 'SOLICITADA') as TrackingStep;

      const parsedAgreed =
        body.agreed_amount_usd !== undefined && body.agreed_amount_usd !== ''
          ? Math.max(0, Number(Number(body.agreed_amount_usd).toFixed(2)) || 0)
          : prevAgreed;
      const parsedShipping =
        body.shipping_cost_usd !== undefined && body.shipping_cost_usd !== ''
          ? Math.max(0, Number(Number(body.shipping_cost_usd).toFixed(2)) || 0)
          : prevShipping;
      const nextMethod =
        body.delivery_method !== undefined
          ? parseDeliveryMethod(body.delivery_method)
          : parseDeliveryMethod(existing.delivery_method);
      const nextAddress =
        body.delivery_address !== undefined
          ? sanitizeOptionalText(body.delivery_address, 300)
          : existing.delivery_address
            ? String(existing.delivery_address)
            : null;
      const nextStep =
        body.tracking_step !== undefined
          ? (parseTrackingStep(body.tracking_step) ?? prevStep)
          : prevStep;

      // Control de ítems editables (cantidades)
      let nextItemsJson = String(existing.items_json ?? '[]');
      if (Array.isArray(body.items) && body.items.length > 0) {
        try {
          const prevParsed = JSON.parse(nextItemsJson) as Array<Record<string, unknown>>;
          const qtyMap = new Map<string, number>();
          for (const it of body.items) {
            if (it.id) {
              qtyMap.set(String(it.id), Math.max(1, Math.min(9999, Number(it.quantity) || 1)));
            }
          }
          const merged = prevParsed.map((it) => {
            const q = qtyMap.get(String(it.id));
            return q !== undefined ? { ...it, quantity: q } : it;
          });
          nextItemsJson = JSON.stringify(merged);
        } catch {
          // keep previous items_json
        }
      }

      await client.execute({
        sql: `UPDATE commercial_orders
              SET items_json = ?,
                  agreed_amount_usd = ?,
                  shipping_cost_usd = ?,
                  delivery_method = ?,
                  delivery_address = ?,
                  tracking_step = ?,
                  updated_at = ?
              WHERE id = ?`,
        args: [
          nextItemsJson,
          parsedAgreed,
          parsedShipping,
          nextMethod,
          nextAddress,
          nextStep,
          nowIso,
          orderId,
        ],
      });

      const changes: string[] = [];
      if (parsedAgreed !== prevAgreed || parsedShipping !== prevShipping) {
        changes.push(
          `Acuerdo actualizado: Monto $${parsedAgreed.toFixed(2)} USD + Envío $${parsedShipping.toFixed(2)} USD (Total $${(parsedAgreed + parsedShipping).toFixed(2)} USD)`,
        );
      }
      if (nextStep !== prevStep) {
        changes.push(`Estado avanzado a: ${STEP_LABELS[nextStep]}`);
      }
      if (changes.length > 0) {
        const auditMsgId = `omsg-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
        await client.execute({
          sql: `INSERT INTO order_messages (
            id, order_id, sender_id, sender_name, sender_role, message, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [
            auditMsgId,
            orderId,
            postActor.userId,
            postActor.nombre,
            isSeller ? 'VENDEDOR' : 'COMPRADOR',
            changes.join(' · '),
            nowIso,
          ],
        });
      }

      res.status(200).json({
        ok: true,
        order_id: orderId,
        agreed_amount_usd: parsedAgreed,
        shipping_cost_usd: parsedShipping,
        delivery_method: nextMethod,
        delivery_address: nextAddress,
        tracking_step: nextStep,
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 3. SEND_MESSAGE — Canal de comunicación interno (`order_messages`)
    // ------------------------------------------------------------------------
    if (action === 'send_message') {
      const orderId = sanitizeText(body.order_id, 128);
      const message = sanitizeText(body.message, 800);
      if (!orderId || !message) {
        res.status(400).json({ ok: false, error: 'Ingresa un mensaje para enviar.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, buyer_id, seller_owner_id, tracking_step FROM commercial_orders WHERE id = ? LIMIT 1`,
        args: [orderId],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
        return;
      }
      const ord = lookup.rows[0];
      const currentStep = String(ord.tracking_step ?? 'SOLICITADA');
      if (currentStep === 'ENTREGADA' || currentStep === 'CANCELADA') {
        res.status(409).json({
          ok: false,
          code: 'ORDER_CHAT_CLOSED',
          error: 'Acuerdo finalizado y pasaportes transferidos. Chat cerrado.',
        });
        return;
      }
      const isBuyer = String(ord.buyer_id) === postActor.userId;
      const isSeller = String(ord.seller_owner_id) === postActor.farmOwnerId;
      if (!isBuyer && !isSeller && !postActor.isSuperAdmin) {
        res.status(403).json({
          ok: false,
          code: 'ORDER_FORBIDDEN',
          error: 'No puedes escribir en una orden ajena.',
        });
        return;
      }

      const msgId = `omsg-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
      const senderRole = isSeller ? 'VENDEDOR' : 'COMPRADOR';
      await client.execute({
        sql: `INSERT INTO order_messages (
          id, order_id, sender_id, sender_name, sender_role, message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [msgId, orderId, postActor.userId, postActor.nombre, senderRole, message, nowIso],
      });
      await client.execute({
        sql: `UPDATE commercial_orders SET updated_at = ? WHERE id = ?`,
        args: [nowIso, orderId],
      });

      res.status(201).json({
        ok: true,
        message: {
          id: msgId,
          order_id: orderId,
          sender_id: postActor.userId,
          sender_name: postActor.nombre,
          sender_role: senderRole,
          message,
          created_at: nowIso,
        },
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 4. SEND_PASSPORT_GUIDE — Envío directo de guía a usuario registrado
    // ------------------------------------------------------------------------
    if (action === 'send_passport_guide') {
      const recipientEmail = sanitizeEmail(body.recipient_email);
      const passportId = sanitizeText(body.passport_id, 140);
      const publicUrl = sanitizeText(body.public_url, 400);
      const rawTipo = String(body.passport_tipo ?? 'ANIMAL').trim().toUpperCase();
      const passportTipo =
        rawTipo === 'LOTE' || rawTipo === 'EMPRESA' ? rawTipo : 'ANIMAL';
      const note = sanitizeOptionalText(body.note, 320);

      if (!recipientEmail || !recipientEmail.includes('@')) {
        res.status(400).json({ ok: false, error: 'Ingresa un correo electrónico válido del destinatario.' });
        return;
      }
      if (!passportId || !publicUrl) {
        res.status(400).json({ ok: false, error: 'Falta identificar el pasaporte o enlace público a enviar.' });
        return;
      }

      const recUserRes = await client.execute({
        sql: `SELECT id, email, nombre FROM usuarios WHERE LOWER(email) = LOWER(?) LIMIT 1`,
        args: [recipientEmail],
      });
      if (recUserRes.rows.length === 0) {
        res.status(404).json({
          ok: false,
          code: 'RECIPIENT_NOT_FOUND',
          error: `No existe ningún usuario registrado en AgroPass 360 con el correo ${recipientEmail}.`,
        });
        return;
      }
      const recUser = recUserRes.rows[0];

      let resolvedTitle = sanitizeText(body.passport_title, 180) || 'Guía / Pasaporte AgroPass 360';
      let resolvedSubtitle = sanitizeOptionalText(body.passport_subtitle, 220);

      if (passportTipo === 'ANIMAL') {
        const aRes = await client.execute({
          sql: `SELECT nombre, identificador_visual, especie, raza, price_usd, price_unit, show_price_public
                FROM animales
                WHERE id = ? OR token_publico = ?
                LIMIT 1`,
          args: [passportId, passportId],
        });
        if (aRes.rows.length > 0) {
          const a = aRes.rows[0];
          resolvedTitle = String(a.nombre || a.identificador_visual || resolvedTitle);
          const priceSuffix =
            Number(a.show_price_public ?? 0) === 1 && Number(a.price_usd ?? 0) > 0
              ? ` · $${Number(a.price_usd).toFixed(2)} USD${a.price_unit ? ` ${String(a.price_unit)}` : ''}`
              : ' · Precio a convenir';
          resolvedSubtitle = `${String(a.especie || '')} · ${String(a.raza || '')}${priceSuffix}`;
        }
      } else if (passportTipo === 'LOTE') {
        const lRes = await client.execute({
          sql: `SELECT rubro, variedad, codigo_lote, superficie_ha, price_usd, price_unit, show_price_public
                FROM lotes_cultivo
                WHERE id = ? OR token_publico = ?
                LIMIT 1`,
          args: [passportId, passportId],
        });
        if (lRes.rows.length > 0) {
          const l = lRes.rows[0];
          resolvedTitle = `${String(l.rubro || 'Lote')}${l.variedad ? ` (${String(l.variedad)})` : ''}`;
          const priceSuffix =
            Number(l.show_price_public ?? 0) === 1 && Number(l.price_usd ?? 0) > 0
              ? ` · $${Number(l.price_usd).toFixed(2)} USD${l.price_unit ? ` ${String(l.price_unit)}` : ''}`
              : ' · Precio a convenir';
          resolvedSubtitle = `Lote ${String(l.codigo_lote || '')} · ${Number(l.superficie_ha || 0)} ha${priceSuffix}`;
        }
      }

      const guideId = `gde-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
      await client.execute({
        sql: `INSERT INTO shared_passport_guides (
          id, passport_id, passport_tipo, passport_title, passport_subtitle,
          public_url, sender_id, sender_email, sender_name,
          recipient_id, recipient_email, recipient_name, note, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNREAD', ?)`,
        args: [
          guideId,
          passportId,
          passportTipo,
          resolvedTitle,
          resolvedSubtitle,
          publicUrl,
          postActor.userId,
          postActor.email,
          postActor.nombre,
          String(recUser.id),
          String(recUser.email),
          String(recUser.nombre || recUser.email),
          note,
          nowIso,
        ],
      });

      void logApiAuditEvent(client, {
        endpoint: '/api/ordenes',
        method: 'POST',
        actor_email: postActor.email,
        status_code: 201,
        latency_ms: Math.round(performance.now() - tStart),
        event_type: 'PASSPORT_GUIDE_SENT',
        severity: 'INFO',
        detail: `${passportTipo}:${passportId} -> ${String(recUser.email)}`,
      });

      res.status(201).json({
        ok: true,
        guide: {
          id: guideId,
          passport_id: passportId,
          passport_tipo: passportTipo,
          passport_title: resolvedTitle,
          passport_subtitle: resolvedSubtitle,
          public_url: publicUrl,
          recipient_email: String(recUser.email),
          recipient_name: String(recUser.nombre || recUser.email),
          created_at: nowIso,
        },
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 5. MARK_GUIDE_OPENED — Marcar guía recibida como abierta/leída
    // ------------------------------------------------------------------------
    if (action === 'mark_guide_opened') {
      const guideId = sanitizeText(body.guide_id, 128);
      if (!guideId) {
        res.status(400).json({ ok: false, error: 'guide_id requerido.' });
        return;
      }
      await client.execute({
        sql: `UPDATE shared_passport_guides
              SET status = 'OPENED'
              WHERE id = ? AND (recipient_id = ? OR LOWER(recipient_email) = LOWER(?))`,
        args: [guideId, postActor.userId, postActor.email],
      });
      res.status(200).json({ ok: true, guide_id: guideId, status: 'OPENED' });
      return;
    }

    // ------------------------------------------------------------------------
    // 6. BUYER_MARK_PAID — Comprador reporta pago directo P2P (`PAGO_REPORTADO`)
    // ------------------------------------------------------------------------
    if (action === 'buyer_mark_paid') {
      const orderId = sanitizeText(body.order_id, 128);
      if (!orderId) {
        res.status(400).json({ ok: false, error: 'Falta `order_id`.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, order_code, buyer_id, buyer_name, seller_owner_id, seller_finca, tracking_step
              FROM commercial_orders WHERE id = ? LIMIT 1`,
        args: [orderId],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
        return;
      }
      const ord = lookup.rows[0];
      const isBuyer = String(ord.buyer_id) === postActor.userId;
      if (!isBuyer && !postActor.isSuperAdmin) {
        res.status(403).json({
          ok: false,
          code: 'BUYER_ONLY',
          error: 'Solo el comprador titular de la orden puede reportar el pago.',
        });
        return;
      }
      const currentStep = String(ord.tracking_step ?? 'SOLICITADA');
      if (currentStep === 'PASAPORTES_LIBERADOS' || currentStep === 'ENTREGADA' || currentStep === 'CANCELADA') {
        res.status(409).json({
          ok: false,
          error: `La orden ${String(ord.order_code)} ya se encuentra en estado ${currentStep}.`,
        });
        return;
      }

      const rawProof = typeof body.payment_proof_url === 'string' ? body.payment_proof_url.trim() : '';
      const isValidProof =
        rawProof.startsWith('data:image/') ||
        rawProof.startsWith('https://') ||
        rawProof.startsWith('http://');
      if (!isValidProof || rawProof.length > 450_000) {
        res.status(400).json({
          ok: false,
          error: 'Debes adjuntar una imagen/captura válida del comprobante de pago.',
        });
        return;
      }

      const extraNote = sanitizeOptionalText(body.message, 300);
      const sysMsg = extraNote
        ? `💳 ${postActor.nombre} reportó el pago directo (${extraNote}). Adjuntó comprobante para verificación de ${String(ord.seller_finca || 'la finca')}.`
        : `💳 ${postActor.nombre} reportó el pago directo y adjuntó captura de comprobante. En espera de verificación por ${String(ord.seller_finca || 'la finca')}.`;

      const tx = await client.transaction('write');
      try {
        await tx.execute({
          sql: `UPDATE commercial_orders
                SET tracking_step = 'PAGO_REPORTADO', payment_proof_url = ?, updated_at = ?
                WHERE id = ?`,
          args: [rawProof, nowIso, orderId],
        });
        const msgId = `omsg-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
        await tx.execute({
          sql: `INSERT INTO order_messages (
            id, order_id, sender_id, sender_name, sender_role, message, attachment_url, created_at
          ) VALUES (?, ?, ?, ?, 'COMPRADOR', ?, ?, ?)`,
          args: [msgId, orderId, postActor.userId, postActor.nombre, sysMsg, rawProof, nowIso],
        });
        await tx.commit();
      } catch (txErr) {
        await tx.rollback();
        throw txErr;
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/ordenes',
        method: 'POST',
        actor_email: postActor.email,
        status_code: 200,
        latency_ms: Math.round(performance.now() - tStart),
        event_type: 'ORDER_BUYER_MARK_PAID',
        severity: 'INFO',
        detail: `Orden ${String(ord.order_code)} marcada PAGO_REPORTADO por ${postActor.email}.`,
      });

      res.status(200).json({
        ok: true,
        order_id: orderId,
        tracking_step: 'PAGO_REPORTADO',
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 7. SELLER_RELEASE_PASSPORTS — Productor confirma pago y transfiere custodia
    // ------------------------------------------------------------------------
    if (action === 'seller_release_passports') {
      const orderId = sanitizeText(body.order_id, 128);
      if (!orderId) {
        res.status(400).json({ ok: false, error: 'Falta `order_id`.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, order_code, buyer_id, buyer_name, seller_owner_id, seller_finca,
                     items_json, tracking_step
              FROM commercial_orders WHERE id = ? LIMIT 1`,
        args: [orderId],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
        return;
      }
      const ord = lookup.rows[0];
      const isSeller = String(ord.seller_owner_id) === postActor.farmOwnerId;
      if (!isSeller && !postActor.isSuperAdmin) {
        res.status(403).json({
          ok: false,
          code: 'SELLER_ONLY',
          error: 'Solo la finca o empresa vendedora puede liberar la titularidad de los pasaportes.',
        });
        return;
      }

      const currentStep = String(ord.tracking_step ?? 'SOLICITADA');
      if (currentStep === 'CANCELADA') {
        res.status(409).json({ ok: false, error: 'No se puede liberar una orden cancelada.' });
        return;
      }
      if (currentStep === 'PASAPORTES_LIBERADOS' || currentStep === 'ENTREGADA') {
        res.status(409).json({ ok: false, error: 'La titularidad de esta orden ya fue liberada.' });
        return;
      }

      let orderItems: Array<{ tipo?: string; id?: string; title?: string }> = [];
      try {
        const parsed = JSON.parse(String(ord.items_json ?? '[]'));
        if (Array.isArray(parsed)) orderItems = parsed;
      } catch {
        orderItems = [];
      }

      const buyerId = String(ord.buyer_id);
      const sellerOwnerId = String(ord.seller_owner_id);
      const transferredIds: string[] = [];

      const tx = await client.transaction('write');
      try {
        for (const it of orderItems) {
          const passportId = sanitizeText(it.id, 140);
          if (!passportId) continue;
          const tipo = String(it.tipo ?? 'ANIMAL').trim().toUpperCase();
          if (tipo === 'LOTE') {
            const upd = await tx.execute({
              sql: `UPDATE lotes_cultivo
                    SET original_owner_id = COALESCE(original_owner_id, owner_id),
                        owner_id = ?,
                        show_price_public = 0,
                        publico_vitrina = 0,
                        custody_status = 'ADQUIRIDO_CUSTODIA',
                        custody_order_id = ?,
                        updated_at = ?
                    WHERE (id = ? OR token_publico = ?)
                      AND (owner_id = ? OR owner_id IS NULL)`,
              args: [buyerId, orderId, nowIso, passportId, passportId, sellerOwnerId],
            });
            if (upd.rowsAffected > 0) transferredIds.push(passportId);
          } else {
            const upd = await tx.execute({
              sql: `UPDATE animales
                    SET original_owner_id = COALESCE(original_owner_id, owner_id),
                        owner_id = ?,
                        show_price_public = 0,
                        publico_vitrina = 0,
                        custody_status = 'ADQUIRIDO_CUSTODIA',
                        custody_order_id = ?,
                        updated_at = ?
                    WHERE (id = ? OR token_publico = ?)
                      AND (owner_id = ? OR owner_id IS NULL)`,
              args: [buyerId, orderId, nowIso, passportId, passportId, sellerOwnerId],
            });
            if (upd.rowsAffected > 0) transferredIds.push(passportId);
          }
        }

        await tx.execute({
          sql: `UPDATE commercial_orders
                SET tracking_step = 'PASAPORTES_LIBERADOS', updated_at = ?
                WHERE id = ?`,
          args: [nowIso, orderId],
        });

        const releaseMsg = `🔓 ${postActor.nombre} confirmó el pago y liberó la custodia de ${transferredIds.length} pasaporte(s) a ${String(ord.buyer_name)}. Retirados automáticamente de la vitrina pública. El comprador ya puede confirmar la recepción final.`;
        const msgId = `omsg-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
        await tx.execute({
          sql: `INSERT INTO order_messages (
            id, order_id, sender_id, sender_name, sender_role, message, created_at
          ) VALUES (?, ?, ?, ?, 'VENDEDOR', ?, ?)`,
          args: [msgId, orderId, postActor.userId, postActor.nombre, releaseMsg, nowIso],
        });

        await tx.commit();
      } catch (txErr) {
        await tx.rollback();
        throw txErr;
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/ordenes',
        method: 'POST',
        actor_email: postActor.email,
        status_code: 200,
        latency_ms: Math.round(performance.now() - tStart),
        event_type: 'ORDER_SELLER_RELEASE_PASSPORTS',
        severity: 'SUCCESS',
        detail: `Orden ${String(ord.order_code)} liberada por ${postActor.email}: ${transferredIds.length} pasaporte(s) transferidos a ${buyerId}.`,
      });

      res.status(200).json({
        ok: true,
        order_id: orderId,
        tracking_step: 'PASAPORTES_LIBERADOS',
        transferred_count: transferredIds.length,
        transferred_ids: transferredIds,
      });
      return;
    }

    // ------------------------------------------------------------------------
    // 8. BUYER_CONFIRM_RECEIVED — Comprador confirma recepción final -> ENTREGADA
    // ------------------------------------------------------------------------
    if (action === 'buyer_confirm_received') {
      const orderId = sanitizeText(body.order_id, 128);
      if (!orderId) {
        res.status(400).json({ ok: false, error: 'Falta `order_id`.' });
        return;
      }

      const lookup = await client.execute({
        sql: `SELECT id, order_code, buyer_id, buyer_name, tracking_step
              FROM commercial_orders WHERE id = ? LIMIT 1`,
        args: [orderId],
      });
      if (lookup.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
        return;
      }
      const ord = lookup.rows[0];
      const isBuyer = String(ord.buyer_id) === postActor.userId;
      if (!isBuyer && !postActor.isSuperAdmin) {
        res.status(403).json({
          ok: false,
          code: 'BUYER_ONLY',
          error: 'Solo el comprador titular puede confirmar la recepción final.',
        });
        return;
      }

      const currentStep = String(ord.tracking_step ?? 'SOLICITADA');
      if (currentStep !== 'PASAPORTES_LIBERADOS') {
        res.status(409).json({
          ok: false,
          error: 'El productor debe liberar primero los pasaportes antes de confirmar la recepción final.',
        });
        return;
      }

      const tx = await client.transaction('write');
      try {
        await tx.execute({
          sql: `UPDATE commercial_orders
                SET tracking_step = 'ENTREGADA', updated_at = ?
                WHERE id = ?`,
          args: [nowIso, orderId],
        });
        const closeMsg = `🎉 ${postActor.nombre} confirmó la recepción final. Acuerdo finalizado y pasaportes en custodia.`;
        const msgId = `omsg-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
        await tx.execute({
          sql: `INSERT INTO order_messages (
            id, order_id, sender_id, sender_name, sender_role, message, created_at
          ) VALUES (?, ?, ?, ?, 'COMPRADOR', ?, ?)`,
          args: [msgId, orderId, postActor.userId, postActor.nombre, closeMsg, nowIso],
        });
        await tx.commit();
      } catch (txErr) {
        await tx.rollback();
        throw txErr;
      }

      res.status(200).json({
        ok: true,
        order_id: orderId,
        tracking_step: 'ENTREGADA',
      });
      return;
    }

    res.status(400).json({ ok: false, error: 'Acción no reconocida en /api/ordenes.' });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error en órdenes comerciales: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
