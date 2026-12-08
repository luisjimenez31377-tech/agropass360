import { createClient } from '@libsql/client';

// ============================================================================
// Endpoint de Diagnóstico: GET /api/health
// Ejecuta `SELECT 1` contra Turso y reporta estado real de la conexión.
// ============================================================================

interface VercelRequestLike {
  method?: string;
}

interface VercelResponseLike {
  status(code: number): VercelResponseLike;
  setHeader(name: string, value: string): VercelResponseLike;
  json(body: unknown): void;
  end(body?: string): void;
}

function cleanEnvValue(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const tursoUrl = cleanEnvValue(process.env.TURSO_DATABASE_URL);
  const tursoToken = cleanEnvValue(process.env.TURSO_AUTH_TOKEN);

  if (!tursoUrl) {
    res.status(503).json({
      ok: false,
      db: 'disconnected',
      error: 'TURSO_DATABASE_URL no está configurada en las variables de entorno.',
    });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    const result = await client.execute({ sql: 'SELECT 1 AS ok', args: [] });
    const protocol = tursoUrl.startsWith('libsql://')
      ? 'libsql'
      : tursoUrl.startsWith('https://')
        ? 'https'
        : 'other';

    res.status(200).json({
      ok: true,
      db: 'connected',
      protocol,
      check: Number(result.rows[0]?.ok ?? 1),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      db: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    client.close();
  }
}
