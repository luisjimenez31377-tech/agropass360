import { createClient } from '@libsql/client';

// ============================================================================
// Tipos Serverless Compatibles con Vercel Node.js Runtime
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

interface CachedBcvRate {
  tasa_bcv_usd: number;
  fecha_actualizacion: string;
  fetchedAtMs: number;
}

interface DolarApiPayload {
  promedio?: number;
  precio?: number;
  valor?: number;
  fechaActualizacion?: string;
  fuente?: string;
}

const DEFAULT_BCV_API_URL = 'https://ve.dolarapi.com/v1/dolares/oficial';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutos

let memoryCache: CachedBcvRate | null = null;

async function persistRateInTurso(rate: number, fechaActualizacion: string): Promise<boolean> {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (!tursoUrl) {
    return false;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  });

  try {
    const nowIso = new Date().toISOString();
    await client.batch(
      [
        {
          sql: `INSERT INTO configuracion_sistema (clave, valor, updated_by, updated_at)
            VALUES ('tasa_bcv_usd', ?, 'api/tasa-bcv', ?)
            ON CONFLICT(clave) DO UPDATE SET
              valor = excluded.valor,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`,
          args: [String(rate), nowIso],
        },
        {
          sql: `INSERT INTO configuracion_sistema (clave, valor, updated_by, updated_at)
            VALUES ('tasa_bcv_fecha', ?, 'api/tasa-bcv', ?)
            ON CONFLICT(clave) DO UPDATE SET
              valor = excluded.valor,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`,
          args: [fechaActualizacion, nowIso],
        },
      ],
      'write',
    );
    return true;
  } catch {
    return false;
  } finally {
    client.close();
  }
}

async function readFallbackRateFromTurso(): Promise<CachedBcvRate | null> {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (!tursoUrl) {
    return null;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  });

  try {
    const result = await client.execute(
      `SELECT clave, valor, updated_at FROM configuracion_sistema
       WHERE clave IN ('tasa_bcv_usd', 'tasa_bcv_fecha')`,
    );

    let rate = 0;
    let fecha = new Date().toISOString();

    for (const row of result.rows) {
      const clave = String(row.clave ?? '');
      const valor = String(row.valor ?? '');
      if (clave === 'tasa_bcv_usd') {
        rate = Number.parseFloat(valor) || 0;
      } else if (clave === 'tasa_bcv_fecha' && valor) {
        fecha = valor;
      }
    }

    if (rate > 0) {
      return {
        tasa_bcv_usd: rate,
        fecha_actualizacion: fecha,
        fetchedAtMs: Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    client.close();
  }
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Método no permitido. Usa GET.' });
    return;
  }

  const nowMs = Date.now();
  if (memoryCache && nowMs - memoryCache.fetchedAtMs < CACHE_TTL_MS) {
    res.status(200).json({
      ok: true,
      fuente: 'BCV',
      tasa_bcv_usd: memoryCache.tasa_bcv_usd,
      fecha_actualizacion: memoryCache.fecha_actualizacion,
      cached: true,
      stale: false,
      persistedInTurso: Boolean(process.env.TURSO_DATABASE_URL?.trim()),
    });
    return;
  }

  const apiUrl = process.env.BCV_API_URL?.trim() || DEFAULT_BCV_API_URL;

  try {
    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      throw new Error(`BCV API respondió HTTP ${response.status}`);
    }

    const data = (await response.json()) as DolarApiPayload;
    const rawRate = data.promedio ?? data.precio ?? data.valor;
    const parsedRate = typeof rawRate === 'number' ? rawRate : Number(rawRate);

    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      throw new Error('La respuesta de BCV no contiene una tasa numérica válida.');
    }

    const tasaBcvUsd = Number(parsedRate.toFixed(4));
    const fechaActualizacion = data.fechaActualizacion || new Date(nowMs).toISOString();

    memoryCache = {
      tasa_bcv_usd: tasaBcvUsd,
      fecha_actualizacion: fechaActualizacion,
      fetchedAtMs: nowMs,
    };

    const persistedInTurso = await persistRateInTurso(tasaBcvUsd, fechaActualizacion);

    res.status(200).json({
      ok: true,
      fuente: 'BCV',
      tasa_bcv_usd: tasaBcvUsd,
      fecha_actualizacion: fechaActualizacion,
      cached: false,
      stale: false,
      persistedInTurso,
    });
  } catch (err) {
    // Respaldo con caché en memoria o última tasa guardada en Turso
    const fallback = memoryCache ?? (await readFallbackRateFromTurso());
    if (fallback) {
      res.status(200).json({
        ok: true,
        fuente: 'BCV_CACHE',
        tasa_bcv_usd: fallback.tasa_bcv_usd,
        fecha_actualizacion: fallback.fecha_actualizacion,
        cached: true,
        stale: true,
        persistedInTurso: Boolean(process.env.TURSO_DATABASE_URL?.trim()),
      });
      return;
    }

    res.status(503).json({
      ok: false,
      fuente: 'BCV',
      error: `No se pudo consultar la tasa oficial BCV: ${err instanceof Error ? err.message : String(err)}`,
      timestamp: new Date().toISOString(),
    });
  }
}
