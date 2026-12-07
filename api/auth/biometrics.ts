import { createClient } from '@libsql/client';

// ============================================================================
// Endpoint Vercel: POST /api/auth/biometrics
// Registra llaves públicas / firmas biométricas (Huella WebAuthn y Face ID)
// Enrolamiento inicial obligatorio online -> Turso o modo Vercel autónomo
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

type BiometricModality = 'FINGERPRINT' | 'FACE_ID';

interface BiometricEnrollBody {
  email?: string;
  credential_id?: string;
  modality?: BiometricModality;
  public_key_spki?: string;
  template_sha256?: string;
  webauthn_credential_id?: string | null;
  enrolled_at?: string;
}

const SHA256_REGEX = /^[a-f0-9]{64}$/i;

async function readJsonBody(req: VercelRequestLike): Promise<BiometricEnrollBody> {
  if (req.body && typeof req.body === 'object') {
    return req.body as BiometricEnrollBody;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as BiometricEnrollBody;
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
    return JSON.parse(raw) as BiometricEnrollBody;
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

  let body: BiometricEnrollBody;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: `JSON inválido: ${String(err)}` });
    return;
  }

  const email = body.email?.trim().toLowerCase() || '';
  const credentialId = body.credential_id?.trim() || '';
  const modality = body.modality;
  const publicKeySpki = body.public_key_spki?.trim() || '';
  const templateSha256 = body.template_sha256?.trim().toLowerCase() || '';
  const webauthnCredentialId = body.webauthn_credential_id?.trim() || null;
  const enrolledAt = body.enrolled_at || new Date().toISOString();

  if (
    !email ||
    !credentialId ||
    (modality !== 'FINGERPRINT' && modality !== 'FACE_ID') ||
    !SHA256_REGEX.test(templateSha256)
  ) {
    res.status(400).json({
      ok: false,
      error: 'Se requieren `email`, `credential_id`, `modality` (FINGERPRINT | FACE_ID) y `template_sha256` válido.',
    });
    return;
  }

  const recordId = `${email}::${modality}`;
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (!tursoUrl) {
    res.status(200).json({
      ok: true,
      mode: 'VERCEL_AUTONOMOUS',
      persistedInTurso: false,
      id: recordId,
      modality,
      enrolled_at: enrolledAt,
      message: 'Enrolamiento biométrico confirmado en modo Vercel autónomo.',
    });
    return;
  }

  const client = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined,
  });

  try {
    await client.batch(
      [
        {
          sql: `CREATE TABLE IF NOT EXISTS biometria_usuarios (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL,
            credential_id TEXT NOT NULL,
            modality TEXT NOT NULL CHECK (modality IN ('FINGERPRINT', 'FACE_ID')),
            public_key_spki TEXT NOT NULL,
            template_sha256 TEXT NOT NULL,
            webauthn_credential_id TEXT,
            enrolled_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`,
          args: [],
        },
        {
          sql: `INSERT INTO biometria_usuarios (
            id, email, credential_id, modality, public_key_spki,
            template_sha256, webauthn_credential_id, enrolled_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            credential_id = excluded.credential_id,
            public_key_spki = excluded.public_key_spki,
            template_sha256 = excluded.template_sha256,
            webauthn_credential_id = excluded.webauthn_credential_id,
            updated_at = excluded.updated_at`,
          args: [
            recordId,
            email,
            credentialId,
            modality,
            publicKeySpki,
            templateSha256,
            webauthnCredentialId,
            enrolledAt,
            new Date().toISOString(),
          ],
        },
      ],
      'write',
    );

    res.status(200).json({
      ok: true,
      mode: 'TURSO_CLOUD',
      persistedInTurso: true,
      id: recordId,
      modality,
      enrolled_at: enrolledAt,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      mode: 'TURSO_CLOUD',
      persistedInTurso: false,
      error: `Error persistiendo biometría en Turso: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    client.close();
  }
}
