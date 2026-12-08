import { createClient, type Client } from '@libsql/client';
import { logApiAuditEvent } from '../../api/lib/pqc.js';
import {
  enforceRateLimit,
  getHeaderValue,
  sanitizeEmail,
  sanitizeOptionalText,
  sanitizeText,
} from '../../api/lib/security.js';

// ============================================================================
// Handler Interno: /api/ia (delegado vía api/empresa.ts)
//   Copiloto IA Agropecuario (Exclusivo HACIENDA_ULTRA o SUPER_ADMIN)
//   - action: 'extract_guide'       -> OCR + extracción estructurada de guías
//   - action: 'generate_commercial' -> Redactor de fichas comerciales para vitrina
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

interface IaRequestBody {
  action?: 'extract_guide' | 'generate_commercial';
  email?: string;
  actor_email?: string;
  usuario_id?: string;
  sub_tab?: 'pecuario' | 'cultivos';
  guide_text?: string;
  image_base64?: string;
  image_mime?: string;
  filename?: string;
  mode?: 'passport' | 'empresa';
  data?: Record<string, unknown>;
}

function cleanEnv(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

async function readJsonBody(req: VercelRequestLike): Promise<IaRequestBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as IaRequestBody;
  }
  if (typeof req.body === 'string') {
    return (req.body ? JSON.parse(req.body) : {}) as IaRequestBody;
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
    return (raw ? JSON.parse(raw) : {}) as IaRequestBody;
  }
  return {};
}

function extractBearerIdentity(authHeader: string): { email: string; userId: string } {
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m?.[1]) return { email: '', userId: '' };
  try {
    const parts = m[1].trim().split('.');
    const seg = parts.length === 3 ? parts[1] : parts[0];
    const parsed = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8')) as Record<string, unknown>;
    return {
      email: sanitizeEmail(parsed.email),
      userId: sanitizeText(parsed.usuario_id ?? parsed.id ?? parsed.sub, 128),
    };
  } catch {
    return { email: '', userId: '' };
  }
}

async function checkUltraEntitlement(
  client: Client,
  req: VercelRequestLike,
  hints?: { email?: string; userId?: string },
): Promise<{
  authenticated: boolean;
  allowed: boolean;
  email: string;
  planTier: string;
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

  if (!email && !userIdHint) {
    return { authenticated: false, allowed: false, email: '', planTier: 'SEMILLA' };
  }

  const envAdmin = cleanEnv(process.env.SUPER_ADMIN_EMAIL).toLowerCase();
  const lookup = await client.execute({
    sql: `SELECT id, email, rol, plan_tier, farm_owner_id
          FROM usuarios
          WHERE (LOWER(email) = LOWER(?) AND ? != '')
             OR (id = ? AND ? != '')
          LIMIT 1`,
    args: [email, email, userIdHint, userIdHint],
  });

  if (lookup.rows.length === 0) {
    const isAdminFallback =
      email === 'luisjimenez31377@gmail.com' || (Boolean(envAdmin) && email === envAdmin);
    return {
      authenticated: isAdminFallback,
      allowed: isAdminFallback,
      email,
      planTier: isAdminFallback ? 'HACIENDA_ULTRA' : 'SEMILLA',
    };
  }

  const row = lookup.rows[0];
  const dbEmail = sanitizeEmail(row.email) || email;
  const dbRol = String(row.rol ?? 'PRODUCTOR').trim().toUpperCase();
  const isSuperAdmin =
    dbRol === 'SUPER_ADMIN' ||
    dbEmail === 'luisjimenez31377@gmail.com' ||
    (Boolean(envAdmin) && dbEmail === envAdmin);

  let effectivePlan = String(row.plan_tier ?? 'SEMILLA').trim().toUpperCase();
  const farmOwnerId = row.farm_owner_id ? String(row.farm_owner_id).trim() : '';
  if (farmOwnerId) {
    const parentRes = await client.execute({
      sql: `SELECT plan_tier FROM usuarios WHERE id = ? LIMIT 1`,
      args: [farmOwnerId],
    });
    if (parentRes.rows[0]?.plan_tier) {
      effectivePlan = String(parentRes.rows[0].plan_tier).trim().toUpperCase();
    }
  }

  return {
    authenticated: true,
    allowed: isSuperAdmin || effectivePlan === 'HACIENDA_ULTRA',
    email: dbEmail,
    planTier: effectivePlan,
  };
}

function deterministicGuideExtract(
  rawText: string,
  filename: string,
  preferredSubTab?: 'pecuario' | 'cultivos',
): Record<string, unknown> {
  const combined = `${rawText}\n${filename}`.trim();
  const norm = combined
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const cropKeywords = [
    { key: 'cacao', label: 'Cacao' },
    { key: 'cafe', label: 'Café' },
    { key: 'maiz', label: 'Maíz' },
    { key: 'arroz', label: 'Arroz' },
    { key: 'cana', label: 'Caña de Azúcar' },
    { key: 'platano', label: 'Plátano y Cambur' },
    { key: 'papa', label: 'Papa' },
    { key: 'yuca', label: 'Yuca' },
    { key: 'tomate', label: 'Tomate' },
    { key: 'cebolla', label: 'Cebolla' },
    { key: 'pimenton', label: 'Pimentón' },
    { key: 'aguacate', label: 'Aguacate' },
  ];
  const speciesKeywords = [
    { code: 'BOVINO', words: ['bovino', 'vaca', 'toro', 'novillo', 'becerro', 'ganado', 'brahman', 'carora', 'gyr', 'holstein'] },
    { code: 'BUFALINO', words: ['bufal', 'murrah', 'mediterraneo', 'jafarabadi'] },
    { code: 'EQUINO', words: ['equino', 'caballo', 'yegua', 'potro', 'cuarto de milla', 'paso fino'] },
    { code: 'PORCINO', words: ['porcino', 'cerdo', 'cochino', 'lechon', 'landrace', 'duroc'] },
    { code: 'CAPRINO', words: ['caprino', 'cabra', 'chivo', 'alpina', 'saanen', 'nubian'] },
    { code: 'OVINO', words: ['ovino', 'oveja', 'carnero', 'dorper', 'santa ines', 'pelibuey'] },
    { code: 'AVICOLA', words: ['avicola', 'pollo', 'gallina', 'cobb', 'ross', 'ponedora'] },
    { code: 'CUNICOLA', words: ['cunicol', 'conejo', 'gazapo'] },
    { code: 'APICOLA', words: ['apicola', 'abeja', 'colmena', 'miel'] },
  ];

  const matchedCrop = cropKeywords.find((c) => norm.includes(c.key));
  const matchedSpecies = speciesKeywords.find((s) => s.words.some((w) => norm.includes(w)));
  const looksCrop =
    Boolean(matchedCrop) ||
    preferredSubTab === 'cultivos' && !matchedSpecies ||
    /\b(hectarea|ha|siembra|cosecha|parcela|lote)\b/i.test(norm);

  const idMatch = combined.match(/\b([A-Z]{2,5}[-_][A-Z0-9]{2,6}(?:[-_][A-Z0-9]{1,6})?)\b/);
  const kgMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilos?)\b/i);
  const haMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*(?:ha|hect[aá]reas?)\b/i);
  const dosisMatch = combined.match(/(\d+(?:[.,]\d+)?\s*(?:ml|cc|mg|gr|g|l|lt)\b[^\n,;.]*)/i);
  const retiroMatch = combined.match(/retiro\s*(?:de|:)?\s*(\d{1,3})\s*d[ií]as?/i);
  const dateMatch = combined.match(/\b(20\d{2}[-/]\d{2}[-/]\d{2})\b/);

  const vaccines = [
    'Fiebre Aftosa',
    'Rabia Bovina',
    'Brucelosis',
    'Clostridial',
    'Triple Viral',
    'Ivermectina',
    'Carbón Bacteridiano',
    'Oxitetraciclina',
    'Trichoderma',
    'NPK 15-15-15',
    'Urea Agrícola',
    'Caldo Bordelés',
  ];
  const foundProduct = vaccines.find((v) =>
    norm.includes(v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')),
  );

  if (looksCrop) {
    const rubro = matchedCrop?.label || 'Cacao';
    const loteCode = idMatch?.[1] || `LOTE-${rubro.slice(0, 3).toUpperCase()}-${new Date().getFullYear()}`;
    const haVal = haMatch?.[1] ? haMatch[1].replace(',', '.') : '5.0';
    return {
      subTab: 'cultivos',
      codigo_lote: loteCode,
      rubro,
      variedad: norm.includes('porcelana')
        ? 'Criollo Porcelana'
        : norm.includes('hass')
          ? 'Hass'
          : norm.includes('caturra')
            ? 'Caturra Rojo'
            : '',
      superficie_ha: haVal,
      fecha_siembra: dateMatch?.[1]?.replace(/\//g, '-') || new Date().toISOString().slice(0, 10),
      agroinsumos: foundProduct
        ? `${foundProduct}${dosisMatch?.[1] ? ` (${dosisMatch[1].trim()})` : ''}`
        : rawText.slice(0, 120).trim(),
      engine: 'AgroPass IA Parser Local',
      summary: `Guía agrícola interpretada: ${rubro} · Lote ${loteCode} · ${haVal} ha.`,
    };
  }

  const especiesBreedHints = [
    'Brahman Rojo',
    'Brahman Gris',
    'Carora',
    'Gyr Lechero',
    'Girolando',
    'Holstein',
    'Senepol',
    'Murrah',
    'Mediterráneo',
    'Cuarto de Milla',
    'Landrace',
    'Duroc',
    'Dorper',
    'Saanen',
  ];
  const foundBreed = especiesBreedHints.find((b) =>
    norm.includes(b.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')),
  );

  const especie = matchedSpecies?.code || 'BOVINO';
  const sexo = /\b(toro|macho|novillo|verraco|carnero|semental)\b/i.test(norm)
    ? 'M'
    : /\b(lote|rebano|rebaño|camada|galpon|galpón|mixto)\b/i.test(norm)
      ? 'MIXTO'
      : 'H';
  const proposito = /\b(leche|ordeno|ordeño|lactea|láctea|queser)\b/i.test(norm)
    ? 'LECHE'
    : /\b(ceba|engorde|carne)\b/i.test(norm)
      ? 'CEBA'
      : /\b(trabajo|vaqueria|vaquería)\b/i.test(norm)
        ? 'TRABAJO'
        : 'CRIA';

  const idVisual = idMatch?.[1] || `VE-${especie.slice(0, 3)}-${Math.floor(1000 + Math.random() * 9000)}`;
  const pesoKg = kgMatch?.[1] ? kgMatch[1].replace(',', '.') : '';
  const diasRetiro = retiroMatch?.[1] ? Number.parseInt(retiroMatch[1], 10) : 0;

  return {
    subTab: 'pecuario',
    especie,
    identificador_visual: idVisual,
    nombre: filename
      ? filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 60)
      : `${especie} ${foundBreed || 'Certificado'}`,
    raza: foundBreed || (especie === 'BOVINO' ? 'Brahman / Carora' : 'Línea Comercial Certificada'),
    proposito,
    sexo,
    peso_actual_kg: pesoKg,
    fecha_nacimiento: dateMatch?.[1]?.replace(/\//g, '-') || '',
    producto_aplicado: foundProduct || '',
    dosis: dosisMatch?.[1]?.trim() || '',
    dias_retiro: Number.isFinite(diasRetiro) ? diasRetiro : 0,
    engine: 'AgroPass IA Parser Local',
    summary: `Guía pecuaria interpretada (${especie} · ID ${idVisual}${foundProduct ? ` · ${foundProduct}` : ''}).`,
  };
}

function deterministicCommercialCopy(
  mode: 'passport' | 'empresa',
  data: Record<string, unknown>,
): { description: string; highlights: string[]; engine: string } {
  if (mode === 'empresa') {
    const finca = sanitizeText(data.finca, 160) || 'Hacienda Certificada AgroPass 360';
    const ubicacion = sanitizeText(data.ubicacion, 140) || 'Venezuela';
    const sector = sanitizeText(data.rubros || data.sector_industrial, 160) || 'producción pecuaria y agrícola';
    const cod = sanitizeText(data.codigo_sanitario, 60);

    const description =
      `${finca} (${ubicacion}) opera con trazabilidad digital inmutable AgroPass 360 en ${sector}. ` +
      `${cod ? `Registro sanitario ${cod} verificado. ` : ''}` +
      `Todos nuestros ejemplares y cosechas cuentan con historial sanitario auditado, sellado híbrido post-cuántico (ML-DSA-65 + Ed25519) y verificación directa por QR/NFC para compra segura sin intermediarios.`;

    return {
      description: description.slice(0, 750),
      highlights: ['Trazabilidad PQC Verificada', 'Venta Directa sin Intermediarios', 'Historial Sanitario al Día'],
      engine: 'AgroPass IA Copywriter',
    };
  }

  const subTab = String(data.subTab || 'pecuario');
  const finca = sanitizeText(data.finca, 140) || 'Hacienda Verificada';
  const ubicacion = sanitizeText(data.ubicacion, 120) || 'Venezuela';

  if (subTab === 'cultivos') {
    const rubro = sanitizeText(data.rubro, 120) || 'Cosecha Certificada';
    const variedad = sanitizeText(data.variedad, 120);
    const ha = sanitizeText(data.superficie_ha, 30);
    const insumos = sanitizeText(data.agroinsumos, 160);
    const description =
      `Lote certificado de ${rubro}${variedad ? ` variedad ${variedad}` : ''}${ha ? ` (${ha} ha)` : ''} producido en ${finca} (${ubicacion}). ` +
      `${insumos ? `Manejo agronómico registrado: ${insumos}. ` : ''}` +
      `Trazabilidad de origen desde siembra hasta cosecha respaldada con firma criptográfica post-cuántica AgroPass 360 y código QR auditable en tiempo real.`;
    return {
      description,
      highlights: ['Origen Georreferenciado', 'Manejo Agronómico Auditado', 'Pasaporte QR / NFC Inmutable'],
      engine: 'AgroPass IA Copywriter',
    };
  }

  const especie = sanitizeText(data.especie, 40) || 'BOVINO';
  const raza = sanitizeText(data.raza, 100) || 'Genética Selecta';
  const proposito = sanitizeText(data.proposito, 60) || 'CRÍA';
  const peso = sanitizeText(data.peso_actual_kg, 30);
  const vacuna = sanitizeText(data.producto_aplicado, 120);
  const retiro = Number(data.dias_retiro ?? 0) || 0;

  const description =
    `Ejemplar / lote ${especie.toLowerCase()} raza ${raza} orientado a ${proposito.toLowerCase()}` +
    `${peso ? ` con peso actual de ${peso} kg` : ''}, criado en ${finca} (${ubicacion}). ` +
    `${vacuna ? `Esquema sanitario activo (${vacuna}). ` : ''}` +
    `${retiro > 0 ? `En período controlado de retiro sanitario (${retiro} días). ` : 'Estatus sanitario APTO libre de períodos de retiro. '}` +
    `Pasaporte digital sellado con criptografía post-cuántica AgroPass 360 para venta directa verificada.`;

  return {
    description,
    highlights: [
      `Raza ${raza}`,
      retiro > 0 ? `Control Sanitario (${retiro}d)` : 'Estatus APTO Verificado',
      'Sello PQC + Hash-Chain',
    ],
    engine: 'AgroPass IA Copywriter',
  };
}

async function callGeminiIfConfigured(params: {
  prompt: string;
  imageBase64?: string;
  imageMime?: string;
}): Promise<string | null> {
  const apiKey = cleanEnv(process.env.GEMINI_API_KEY);
  if (!apiKey) return null;

  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
  if (params.imageBase64 && params.imageMime && /^image\/(jpeg|jpg|png|webp)$/i.test(params.imageMime)) {
    const cleanB64 = params.imageBase64.replace(/^data:image\/[^;]+;base64,/, '');
    parts.push({
      inline_data: {
        mime_type: params.imageMime,
        data: cleanB64,
      },
    });
  }

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return json.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
  } catch {
    return null;
  }
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const tStart = performance.now();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-User-Email, X-Actor-Email, X-User-Id, X-User-Name',
  );
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Usa POST en /api/ia.' });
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
    const allowedRate = await enforceRateLimit({
      req,
      res,
      tier: 'WRITE',
      endpoint: '/api/ia',
      client,
      actorHint: getHeaderValue(req, 'x-user-email') || getHeaderValue(req, 'x-actor-email'),
    });
    if (!allowedRate) return;

    let body: IaRequestBody;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
      return;
    }

    const auth = await checkUltraEntitlement(client, req, {
      email: body.email || body.actor_email,
      userId: body.usuario_id,
    });
    if (!auth.authenticated) {
      res.status(401).json({ ok: false, error: 'Sesión autenticada requerida.' });
      return;
    }
    if (!auth.allowed) {
      res.status(403).json({
        ok: false,
        code: 'ULTRA_PLAN_REQUIRED',
        error: 'El Copiloto IA Agropecuario está disponible en Hacienda Ultra IA.',
      });
      return;
    }

    if (body.action === 'extract_guide') {
      const guideText = sanitizeOptionalText(body.guide_text, 4000) ?? '';
      const filename = sanitizeText(body.filename, 160);
      const imageBase64 = typeof body.image_base64 === 'string' ? body.image_base64 : '';
      const imageMime = sanitizeText(body.image_mime, 64);

      if (!guideText && !imageBase64) {
        res.status(400).json({
          ok: false,
          error: 'Sube una imagen de la guía sanitaria o pega el texto/notas del documento.',
        });
        return;
      }

      const geminiRaw = await callGeminiIfConfigured({
        prompt: `Eres el Copiloto IA de AgroPass 360 (Venezuela). Extrae los datos estructurados de esta guía sanitaria, vacuna o cuaderno agropecuario y devuelve JSON estricto con las claves:
{
  "subTab": "pecuario" | "cultivos",
  "especie": "BOVINO|BUFALINO|EQUINO|PORCINO|OVINO|CAPRINO|AVICOLA|CUNICOLA|APICOLA",
  "identificador_visual": string,
  "nombre": string,
  "raza": string,
  "proposito": "LECHE|CEBA|CRIA|TRABAJO|POSTURA|DEPORTE|MIEL",
  "sexo": "H|M|MIXTO",
  "peso_actual_kg": string,
  "fecha_nacimiento": "YYYY-MM-DD",
  "producto_aplicado": string,
  "dosis": string,
  "dias_retiro": number,
  "codigo_lote": string,
  "rubro": string,
  "variedad": string,
  "superficie_ha": string,
  "agroinsumos": string,
  "summary": string
}
Texto adicional: ${guideText || '(leer imagen adjunta)'}`,
        imageBase64: imageBase64 || undefined,
        imageMime: imageMime || undefined,
      });

      let extracted: Record<string, unknown> | null = null;
      if (geminiRaw) {
        try {
          extracted = {
            ...(JSON.parse(geminiRaw) as Record<string, unknown>),
            engine: 'Gemini Multimodal IA',
          };
        } catch {
          extracted = null;
        }
      }
      if (!extracted) {
        extracted = deterministicGuideExtract(guideText, filename, body.sub_tab);
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/ia',
        method: 'POST',
        actor_email: auth.email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'AI_GUIDE_EXTRACTED',
        severity: 'INFO',
        detail: `Copiloto IA extrajo guía (${String(extracted.engine ?? 'local')}) -> ${String(extracted.subTab ?? 'pecuario')}.`,
      });

      res.status(200).json({ ok: true, extracted });
      return;
    }

    if (body.action === 'generate_commercial') {
      const mode = body.mode === 'empresa' ? 'empresa' : 'passport';
      const data = body.data ?? {};

      const geminiRaw = await callGeminiIfConfigured({
        prompt: `Eres el redactor comercial B2B/B2C de AgroPass 360. Redacta una ficha comercial clara, persuasiva y profesional en español (máximo 480 caracteres) para ${mode === 'empresa' ? 'la vitrina pública de la hacienda' : 'un pasaporte comercial verificable por QR/NFC'}, sin inventar datos no provistos. Devuelve JSON estricto {"description": string, "highlights": string[]}.
Datos: ${JSON.stringify(data).slice(0, 1800)}`,
      });

      let result: { description: string; highlights: string[]; engine: string } | null = null;
      if (geminiRaw) {
        try {
          const parsed = JSON.parse(geminiRaw) as { description?: string; highlights?: string[] };
          if (parsed.description) {
            result = {
              description: sanitizeText(parsed.description, 750),
              highlights: Array.isArray(parsed.highlights)
                ? parsed.highlights.slice(0, 4).map((h) => sanitizeText(h, 60))
                : [],
              engine: 'Gemini Copywriter IA',
            };
          }
        } catch {
          result = null;
        }
      }
      if (!result) {
        result = deterministicCommercialCopy(mode, data);
      }

      await logApiAuditEvent(client, {
        endpoint: '/api/ia',
        method: 'POST',
        actor_email: auth.email,
        status_code: 200,
        latency_ms: performance.now() - tStart,
        event_type: 'AI_COMMERCIAL_GENERATED',
        severity: 'INFO',
        detail: `Ficha comercial IA generada (${result.engine}, mode=${mode}).`,
      });

      res.status(200).json({ ok: true, ...result });
      return;
    }

    res.status(400).json({ ok: false, error: 'Acción IA no reconocida.' });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `Error en Copiloto IA: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
