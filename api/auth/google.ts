// ============================================================================
// Endpoint Opcional Vercel: POST /api/auth/google
// Verifica ID Token de Google Identity Services o responde en modo demo local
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
  email_verified?: string;
  name?: string;
  picture?: string;
  error_description?: string;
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

  const clientId = process.env.VITE_GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    res.status(200).json({
      ok: true,
      mode: 'LOCAL_DEMO',
      message: 'VITE_GOOGLE_CLIENT_ID no configurada; usa el selector Google Demo Offline.',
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
    res.status(400).json({ ok: false, error: 'Falta el campo `credential` (ID Token de Google).' });
    return;
  }

  try {
    const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`;
    const response = await fetch(verifyUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(8_000),
    });

    const data = (await response.json()) as GoogleTokenInfoResponse;
    if (!response.ok || !data.email || !data.sub) {
      res.status(401).json({
        ok: false,
        error: data.error_description || 'Token de Google inválido o expirado.',
      });
      return;
    }

    if (data.aud !== clientId) {
      res.status(401).json({
        ok: false,
        error: 'Audiencia (aud) del token de Google no coincide con VITE_GOOGLE_CLIENT_ID.',
      });
      return;
    }

    res.status(200).json({
      ok: true,
      mode: 'GOOGLE_OAUTH',
      user: {
        sub: data.sub,
        email: data.email,
        name: data.name || data.email.split('@')[0],
        picture: data.picture || null,
        email_verified: data.email_verified === 'true',
      },
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: `Error verificando token de Google: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}
