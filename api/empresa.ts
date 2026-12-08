import { createClient, type Client } from '@libsql/client';

// ============================================================================
// Endpoint Vercel: GET /api/empresa?slug=<slug> (y rewrite /api/empresa/:slug)
//                  POST /api/empresa (Onboarding y actualización de perfil comercial)
// ============================================================================

interface VercelRequestLike {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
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
  ubicacion_publica?: number | boolean;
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
    `ALTER TABLE usuarios ADD COLUMN ubicacion_publica INTEGER DEFAULT 0`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_empresa_slug ON usuarios(empresa_slug)`,
    `ALTER TABLE animales ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
    `ALTER TABLE lotes_cultivo ADD COLUMN publico_vitrina INTEGER DEFAULT 1`,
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

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const tursoUrl = (process.env.TURSO_DATABASE_URL ?? '').trim().replace(/^["']|["']$/g, '').trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN ?? '').trim().replace(/^["']|["']$/g, '').trim();

  // ==========================================================================
  // POST /api/empresa — Onboarding y actualización de datos comerciales
  // ==========================================================================
  if (req.method === 'POST') {
    let body: EmpresaUpsertBody;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
      return;
    }

    const email = (body.email ?? '').trim().toLowerCase();
    const nombre = (body.nombre ?? '').trim();
    const finca = (body.finca ?? '').trim();
    const ubicacion = (body.ubicacion ?? '').trim();
    const telefono = (body.telefono ?? '').trim();
    const correoContacto = (body.correo_contacto ?? email).trim();
    const sitioWeb = (body.sitio_web ?? '').trim() || null;
    const descripcionEmpresa = (body.descripcion_empresa ?? '').trim() || null;
    const logoEmpresaUrl = (body.logo_empresa_url ?? '').trim() || null;
    const rolUnidad = (body.rol_unidad ?? 'Productor / Propietario').trim();
    const unidadId = (body.unidad_id ?? '').trim() || null;
    const latitud =
      typeof body.latitud === 'number' && Number.isFinite(body.latitud) ? body.latitud : null;
    const longitud =
      typeof body.longitud === 'number' && Number.isFinite(body.longitud) ? body.longitud : null;
    const ubicacionPublica =
      body.ubicacion_publica === true || body.ubicacion_publica === 1 ? 1 : 0;
    const nowIso = new Date().toISOString();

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

      const existing = await client.execute({
        sql: `SELECT id, nombre, rol, empresa_slug, unidad_id FROM usuarios WHERE LOWER(email) = ? LIMIT 1`,
        args: [email],
      });

      const existingSlug =
        existing.rows.length > 0 && existing.rows[0].empresa_slug
          ? String(existing.rows[0].empresa_slug).trim()
          : '';

      const empresaSlug =
        existingSlug || (await generateUniqueSlug(client, finca, email));

      if (existing.rows.length > 0) {
        const userId = String(existing.rows[0].id);
        const finalNombre = nombre || String(existing.rows[0].nombre ?? email.split('@')[0]);
        const finalUnidadId =
          unidadId || (existing.rows[0].unidad_id ? String(existing.rows[0].unidad_id) : null);

        await client.execute({
          sql: `UPDATE usuarios
                SET nombre = ?, finca = ?, ubicacion = ?, telefono = ?, correo_contacto = ?,
                    sitio_web = ?, descripcion_empresa = ?, empresa_slug = ?,
                    logo_empresa_url = COALESCE(?, logo_empresa_url),
                    rol_unidad = ?, unidad_id = COALESCE(?, unidad_id),
                    latitud = COALESCE(?, latitud),
                    longitud = COALESCE(?, longitud),
                    ubicacion_publica = ?,
                    updated_at = ?
                WHERE id = ?`,
          args: [
            finalNombre,
            finca,
            ubicacion,
            telefono,
            correoContacto,
            sitioWeb,
            descripcionEmpresa,
            empresaSlug,
            logoEmpresaUrl,
            rolUnidad,
            finalUnidadId,
            latitud,
            longitud,
            ubicacionPublica,
            nowIso,
            userId,
          ],
        });
      } else {
        const newId = `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        await client.execute({
          sql: `INSERT INTO usuarios (
            id, email, nombre, rol, provider, finca, ubicacion, telefono, correo_contacto,
            sitio_web, descripcion_empresa, empresa_slug, logo_empresa_url, rol_unidad,
            unidad_id, latitud, longitud, ubicacion_publica, created_at, updated_at
          ) VALUES (?, ?, ?, 'PRODUCTOR', 'LOCAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            newId,
            email,
            nombre || email.split('@')[0],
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
            latitud,
            longitud,
            ubicacionPublica,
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
          nombre: nombre || email.split('@')[0],
          finca,
          ubicacion,
          telefono,
          correo_contacto: correoContacto,
          sitio_web: sitioWeb,
          descripcion_empresa: descripcionEmpresa,
          empresa_slug: empresaSlug,
          logo_empresa_url: logoEmpresaUrl,
          rol_unidad: rolUnidad,
          unidad_id: unidadId,
          latitud,
          longitud,
          ubicacion_publica: ubicacionPublica,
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
  // GET /api/empresa?slug=<slug> — Vitrina pública sin autenticación
  // ==========================================================================
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Método no permitido. Usa GET o POST.' });
    return;
  }

  const slug = extractSlugFromRequest(req);
  if (!slug) {
    res.status(400).json({ ok: false, error: 'Falta el parámetro `slug` de la empresa.' });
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

    const userRes = await client.execute({
      sql: `SELECT nombre, finca, ubicacion, telefono, correo_contacto, sitio_web,
                   descripcion_empresa, empresa_slug, logo_empresa_url, rol_unidad,
                   unidad_id, latitud, longitud, ubicacion_publica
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
    const unidadId = row.unidad_id ? String(row.unidad_id) : null;
    const isPublicGps = Number(row.ubicacion_publica ?? 0) === 1;
    const rawLat = row.latitud !== null && row.latitud !== undefined ? Number(row.latitud) : null;
    const rawLng = row.longitud !== null && row.longitud !== undefined ? Number(row.longitud) : null;

    const empresaPublica = {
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
      latitud: isPublicGps && rawLat !== null && Number.isFinite(rawLat) ? rawLat : null,
      longitud: isPublicGps && rawLng !== null && Number.isFinite(rawLng) ? rawLng : null,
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
    }> = [];

    // Cargar catálogo público de animales (con foto R2 si existe)
    try {
      const animalesQuery = unidadId
        ? {
            sql: `SELECT a.id, a.especie, a.nombre, a.identificador_visual, a.raza, a.proposito,
                         a.estado_sanitario, a.peso_actual_kg,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM animales a
                  WHERE a.unidad_id = ? AND COALESCE(a.publico_vitrina, 1) = 1
                  ORDER BY a.updated_at DESC
                  LIMIT 40`,
            args: [unidadId],
          }
        : {
            sql: `SELECT a.id, a.especie, a.nombre, a.identificador_visual, a.raza, a.proposito,
                         a.estado_sanitario, a.peso_actual_kg,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'ANIMAL' AND e.entidad_id = a.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM animales a
                  WHERE COALESCE(a.publico_vitrina, 1) = 1
                  ORDER BY a.updated_at DESC
                  LIMIT 24`,
            args: [],
          };

      const aRes = await client.execute(animalesQuery);
      for (const r of aRes.rows) {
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
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM lotes_cultivo l
                  WHERE l.unidad_id = ? AND COALESCE(l.publico_vitrina, 1) = 1
                  ORDER BY l.updated_at DESC
                  LIMIT 40`,
            args: [unidadId],
          }
        : {
            sql: `SELECT l.id, l.codigo_lote, l.rubro, l.variedad, l.superficie_ha,
                         l.estado_lote, l.fecha_siembra,
                         (SELECT e.url_r2 FROM evidencias_multimedia e
                          WHERE e.entidad_tipo = 'LOTE' AND e.entidad_id = l.id AND e.url_r2 IS NOT NULL
                          ORDER BY e.created_at DESC LIMIT 1) AS foto_url
                  FROM lotes_cultivo l
                  WHERE COALESCE(l.publico_vitrina, 1) = 1
                  ORDER BY l.updated_at DESC
                  LIMIT 24`,
            args: [],
          };

      const lRes = await client.execute(lotesQuery);
      for (const r of lRes.rows) {
        lotes.push({
          id: String(r.id),
          codigo_lote: String(r.codigo_lote ?? ''),
          rubro: String(r.rubro ?? ''),
          variedad: r.variedad ? String(r.variedad) : null,
          superficie_ha: Number(r.superficie_ha ?? 0),
          estado_lote: String(r.estado_lote ?? 'ACTIVO'),
          fecha_siembra: String(r.fecha_siembra ?? ''),
          foto_url: r.foto_url ? String(r.foto_url) : null,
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
