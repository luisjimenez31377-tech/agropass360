import { createClient } from '@libsql/client';

// ============================================================================
// Endpoint Vercel: POST /api/auth/google
// Verifica ID Token de Google Identity Services contra oauth2.googleapis.com
// y sincroniza/registra el usuario en la tabla `usuarios` de Turso.
// ============================================================================

interface VercelRequestLike {
  method?: string;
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

function normalizeRole(raw: unknown): AllowedUserRole {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (val === 'INSPECTOR') return 'INSPECTOR';
  return 'PRODUCTOR';
}

async function readJsonBody(req: VercelRequestLike): Promise<{ credential?: string }> {
  if (req.body && typeof req.body === 'object') {
    return req.body as { credential?: string };
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as { credential?: string };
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
    return JSON.parse(raw) as { credential?: string };
  }
  return {};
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

  let body: { credential?: string };
  try {
    body = await readJsonBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
    return;
  }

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

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (!tursoUrl) {
    res.status(200).json({
      ok: true,
      mode: 'GOOGLE_OAUTH',
      persistedInTurso: false,
      user: {
        id: `google-${googleSub}`,
        sub: googleSub,
        email,
        name: displayName,
        rol: 'PRODUCTOR' as AllowedUserRole,
        picture,
        email_verified: true,
        isNewUser: false,
      },
    });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    await client.execute({
      sql: `CREATE TABLE IF NOT EXISTS usuarios (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        nombre TEXT NOT NULL,
        rol TEXT NOT NULL DEFAULT 'PRODUCTOR',
        google_sub TEXT,
        picture_url TEXT,
        provider TEXT NOT NULL DEFAULT 'GOOGLE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      args: [],
    });

    const existing = await client.execute({
      sql: `SELECT id, email, nombre, rol FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
      args: [email],
    });

    let userId = `google-${googleSub}`;
    let userNombre = displayName;
    let userRol: AllowedUserRole = 'PRODUCTOR';
    let isNewUser = false;

    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      userId = String(row.id ?? userId);
      userNombre = String(row.nombre ?? displayName);
      userRol = normalizeRole(row.rol);

      await client.execute({
        sql: `UPDATE usuarios
              SET google_sub = ?, picture_url = ?, updated_at = ?
              WHERE id = ?`,
        args: [googleSub, picture, nowIso, userId],
      });
    } else {
      isNewUser = true;
      await client.execute({
        sql: `INSERT INTO usuarios (
          id, email, nombre, rol, google_sub, picture_url, provider, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'GOOGLE', ?, ?)`,
        args: [userId, email, userNombre, userRol, googleSub, picture, nowIso, nowIso],
      });
    }

    res.status(200).json({
      ok: true,
      mode: 'GOOGLE_OAUTH',
      persistedInTurso: true,
      user: {
        id: userId,
        sub: googleSub,
        email,
        name: userNombre,
        rol: userRol,
        picture,
        email_verified: true,
        isNewUser,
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
