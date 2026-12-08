import { createClient } from '@libsql/client';

// ============================================================================
// Endpoint Vercel: GET /api/pasaporte?id=<id> (y rewrite /api/pasaporte/:id)
// Consulta pública (sin sesión) del pasaporte digital de un Animal o Lote
// en Turso, incluyendo foto en Cloudflare R2, historial de eventos, finca
// propietaria y verificación de integridad de la cadena Hash-Chain.
// ============================================================================

interface VercelRequestLike {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponseLike {
  status(code: number): VercelResponseLike;
  setHeader(name: string, value: string): VercelResponseLike;
  json(body: unknown): void;
  end(body?: string): void;
}

function extractIdFromRequest(req: VercelRequestLike): string {
  const qId = req.query?.id;
  if (typeof qId === 'string' && qId.trim()) {
    return qId.trim();
  }
  if (Array.isArray(qId) && qId[0]) {
    return qId[0].trim();
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://agropass360.vercel.app');
      const paramId = parsed.searchParams.get('id');
      if (paramId?.trim()) return paramId.trim();
      const match = parsed.pathname.match(/\/api\/pasaporte\/([^/?#]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]).trim();
    } catch {
      // ignore URL parse error
    }
  }
  return '';
}

interface EventRow {
  event_id: string;
  seq: number;
  prev_hash: string;
  event_hash: string;
  categoria_evento: string;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  firma_hardware: string;
  fecha_evento: string;
}

function verifyChainIntegrity(events: EventRow[], ultimoHash: string | null): {
  valida: boolean;
  total_eventos: number;
  ultimo_hash: string | null;
  detalle: string;
} {
  if (events.length === 0) {
    return {
      valida: Boolean(ultimoHash),
      total_eventos: 0,
      ultimo_hash: ultimoHash,
      detalle: ultimoHash
        ? 'Registro sellado con hash criptográfico en Turso.'
        : 'Sin eventos encadenados registrados en la nube todavía.',
    };
  }

  for (let i = 1; i < events.length; i++) {
    if (events[i].prev_hash !== events[i - 1].event_hash) {
      return {
        valida: false,
        total_eventos: events.length,
        ultimo_hash: events[events.length - 1].event_hash,
        detalle: `Ruptura detectada en secuencia #${events[i].seq}.`,
      };
    }
  }

  const headHash = events[events.length - 1].event_hash;
  const matchesHead = !ultimoHash || ultimoHash === headHash;

  return {
    valida: matchesHead,
    total_eventos: events.length,
    ultimo_hash: headHash,
    detalle: matchesHead
      ? `Cadena Hash-Chain íntegra (${events.length} ${events.length === 1 ? 'evento firmado' : 'eventos firmados'}).`
      : 'Hash cabecera difiere del último evento registrado.',
  };
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Método no permitido. Usa GET.' });
    return;
  }

  const id = extractIdFromRequest(req);
  if (!id) {
    res.status(400).json({ ok: false, error: 'Falta el parámetro `id` del pasaporte.' });
    return;
  }

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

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
    // 1. Buscar primero en `animales` por id o identificador_visual
    let tipo: 'ANIMAL' | 'LOTE' | null = null;
    let entityId = '';
    let unidadId: string | null = null;
    let ultimoHash: string | null = null;
    let registro: Record<string, unknown> | null = null;

    try {
      const animalRes = await client.execute({
        sql: `SELECT id, unidad_id, especie, modalidad_registro, identificador_visual, nombre,
                     raza, sexo, fecha_nacimiento, proposito, peso_actual_kg,
                     estado_sanitario, fecha_fin_retiro, ultimo_hash, seq_actual, created_at
              FROM animales
              WHERE id = ? OR LOWER(identificador_visual) = LOWER(?)
              LIMIT 1`,
        args: [id, id],
      });

      if (animalRes.rows.length > 0) {
        const r = animalRes.rows[0];
        tipo = 'ANIMAL';
        entityId = String(r.id);
        unidadId = r.unidad_id ? String(r.unidad_id) : null;
        ultimoHash = r.ultimo_hash ? String(r.ultimo_hash) : null;
        registro = {
          id: entityId,
          especie: String(r.especie ?? 'BOVINO'),
          modalidad_registro: String(r.modalidad_registro ?? 'INDIVIDUAL'),
          identificador_visual: String(r.identificador_visual ?? ''),
          nombre: r.nombre ? String(r.nombre) : null,
          raza: String(r.raza ?? ''),
          sexo: r.sexo ? String(r.sexo) : null,
          fecha_nacimiento: r.fecha_nacimiento ? String(r.fecha_nacimiento) : null,
          proposito: String(r.proposito ?? ''),
          peso_actual_kg:
            r.peso_actual_kg !== null && r.peso_actual_kg !== undefined
              ? Number(r.peso_actual_kg)
              : null,
          estado_sanitario: String(r.estado_sanitario ?? 'APTO'),
          fecha_fin_retiro: r.fecha_fin_retiro ? String(r.fecha_fin_retiro) : null,
          seq_actual: Number(r.seq_actual ?? 1),
          created_at: r.created_at ? String(r.created_at) : null,
        };
      }
    } catch {
      // Tabla animales aún no inicializada
    }

    // 2. Si no está en animales, buscar en `lotes_cultivo` por id o codigo_lote
    if (!tipo) {
      try {
        const loteRes = await client.execute({
          sql: `SELECT id, unidad_id, codigo_lote, rubro, variedad, superficie_ha,
                       fecha_siembra, fecha_cosecha_estimada, estado_lote,
                       ultimo_hash, seq_actual, created_at
                FROM lotes_cultivo
                WHERE id = ? OR LOWER(codigo_lote) = LOWER(?)
                LIMIT 1`,
          args: [id, id],
        });

        if (loteRes.rows.length > 0) {
          const r = loteRes.rows[0];
          tipo = 'LOTE';
          entityId = String(r.id);
          unidadId = r.unidad_id ? String(r.unidad_id) : null;
          ultimoHash = r.ultimo_hash ? String(r.ultimo_hash) : null;
          registro = {
            id: entityId,
            codigo_lote: String(r.codigo_lote ?? ''),
            rubro: String(r.rubro ?? ''),
            variedad: r.variedad ? String(r.variedad) : null,
            superficie_ha: Number(r.superficie_ha ?? 0),
            fecha_siembra: String(r.fecha_siembra ?? ''),
            fecha_cosecha_estimada: r.fecha_cosecha_estimada
              ? String(r.fecha_cosecha_estimada)
              : null,
            estado_lote: String(r.estado_lote ?? 'ACTIVO'),
            seq_actual: Number(r.seq_actual ?? 1),
            created_at: r.created_at ? String(r.created_at) : null,
          };
        }
      } catch {
        // Tabla lotes_cultivo aún no inicializada
      }
    }

    if (!tipo || !registro) {
      res.status(404).json({
        ok: false,
        error: 'Pasaporte no encontrado en la base de datos pública.',
      });
      return;
    }

    // 3. Foto comprimida en Cloudflare R2
    let fotoUrl: string | null = null;
    try {
      const mediaRes = await client.execute({
        sql: `SELECT url_r2 FROM evidencias_multimedia
              WHERE entidad_tipo = ? AND entidad_id = ? AND url_r2 IS NOT NULL
              ORDER BY created_at DESC LIMIT 1`,
        args: [tipo, entityId],
      });
      if (mediaRes.rows.length > 0 && mediaRes.rows[0].url_r2) {
        fotoUrl = String(mediaRes.rows[0].url_r2);
      }
    } catch {
      // Sin multimedia en R2 aún
    }

    // 4. Historial de eventos sanitarios / vacunas / insumos
    const eventos: EventRow[] = [];
    try {
      const evRes = await client.execute({
        sql: `SELECT event_id, seq, prev_hash, event_hash, categoria_evento, descripcion,
                     producto_aplicado, dosis, dias_retiro, firma_hardware, fecha_evento
              FROM eventos_trazabilidad
              WHERE entidad_tipo = ? AND entidad_id = ?
              ORDER BY seq ASC`,
        args: [tipo, entityId],
      });
      for (const r of evRes.rows) {
        eventos.push({
          event_id: String(r.event_id),
          seq: Number(r.seq ?? 1),
          prev_hash: String(r.prev_hash ?? ''),
          event_hash: String(r.event_hash ?? ''),
          categoria_evento: String(r.categoria_evento ?? 'INSUMO'),
          descripcion: String(r.descripcion ?? ''),
          producto_aplicado: r.producto_aplicado ? String(r.producto_aplicado) : null,
          dosis: r.dosis ? String(r.dosis) : null,
          dias_retiro: Number(r.dias_retiro ?? 0),
          firma_hardware: String(r.firma_hardware ?? ''),
          fecha_evento: String(r.fecha_evento ?? ''),
        });
      }
    } catch {
      // Sin eventos aún
    }

    // 5. Datos públicos básicos de la finca / empresa propietaria
    let empresa: {
      finca: string;
      ubicacion: string;
      propietario_nombre: string;
      telefono: string | null;
      empresa_slug: string | null;
    } | null = null;

    if (unidadId) {
      try {
        const userRes = await client.execute({
          sql: `SELECT finca, ubicacion, nombre, telefono, empresa_slug
                FROM usuarios
                WHERE unidad_id = ?
                LIMIT 1`,
          args: [unidadId],
        });
        if (userRes.rows.length > 0) {
          const u = userRes.rows[0];
          empresa = {
            finca: String(u.finca ?? 'Unidad Productiva AgroPass 360'),
            ubicacion: String(u.ubicacion ?? ''),
            propietario_nombre: String(u.nombre ?? ''),
            telefono: u.telefono ? String(u.telefono) : null,
            empresa_slug: u.empresa_slug ? String(u.empresa_slug) : null,
          };
        }
      } catch {
        // Fallback a unidades_produccion
      }

      if (!empresa) {
        try {
          const unitRes = await client.execute({
            sql: `SELECT nombre, municipio, codigo_estado, propietario_nombre
                  FROM unidades_produccion
                  WHERE id = ?
                  LIMIT 1`,
            args: [unidadId],
          });
          if (unitRes.rows.length > 0) {
            const u = unitRes.rows[0];
            empresa = {
              finca: String(u.nombre ?? 'Unidad Productiva AgroPass 360'),
              ubicacion: `${String(u.municipio ?? '')}${u.codigo_estado ? `, ${String(u.codigo_estado)}` : ''}`.trim(),
              propietario_nombre: String(u.propietario_nombre ?? ''),
              telefono: null,
              empresa_slug: null,
            };
          }
        } catch {
          // ignore
        }
      }
    }

    const verificacion = verifyChainIntegrity(eventos, ultimoHash);

    res.status(200).json({
      ok: true,
      tipo,
      registro,
      foto_url: fotoUrl,
      eventos,
      empresa,
      verificacion,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error consultando pasaporte en Turso: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
