import {
  getLocalDb,
  generateUUIDv7,
  saveBiometriaEnrolada,
  type BiometriaEnroladaRecord,
  type BiometricModality,
  type CategoriaEvento,
  type CredencialDispositivoRecord,
  type EntidadTrazabilidad,
  type EventoTrazabilidadRecord,
  type KeystoreEntryRecord,
  type RolDispositivo,
  type SigningAlgorithm,
} from '../db/localDb';

// ============================================================================
// Constantes y Tipos de Seguridad Offline (Mini-PKI + Hash-Chain + WebAuthn)
// ============================================================================

export const GENESIS_HASH = '0'.repeat(64);
export const LOCAL_ROOT_KEY_ID = 'agropass360-local-root-v1';
export const BIOMETRIC_VAULT_KEY_ID = 'agropass360-biometric-vault-v1';
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export type SecurityErrorCode =
  | 'INVALID_CERT_FORMAT'
  | 'ROOT_SIGNATURE_INVALID'
  | 'CERT_EXPIRED'
  | 'CERT_NOT_YET_VALID'
  | 'CREDENTIAL_REVOKED'
  | 'CREDENTIAL_MISMATCH'
  | 'EVENT_SIGNATURE_INVALID'
  | 'EVENT_HASH_MISMATCH'
  | 'HASH_CHAIN_BROKEN'
  | 'SEQUENCE_MISMATCH'
  | 'NFC_UID_MISMATCH'
  | 'FOTO_SHA256_MISMATCH';

export interface DelegationCertificatePayload {
  version: 1;
  credential_id: string;
  unidad_id: string | null;
  rol: RolDispositivo;
  titular_nombre: string;
  codigo_estado: string;
  device_alg: SigningAlgorithm;
  device_public_key_spki: string;
  issued_at: string;
  expires_at: string;
}

export interface SignedDelegationCertificate {
  payload: DelegationCertificatePayload;
  root_key_id: string;
  root_alg: SigningAlgorithm;
  root_signature: string;
}

export interface ChainedEventPayload {
  event_id: string;
  unidad_id: string;
  credential_id: string;
  entidad_tipo: EntidadTrazabilidad;
  entidad_id: string;
  seq: number;
  prev_hash: string;
  categoria_evento: CategoriaEvento;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  fecha_evento: string;
  nfc_uid: string | null;
  foto_sha256: string | null;
}

export interface SignedEventEnvelope {
  event: ChainedEventPayload;
  event_hash: string;
  alg: SigningAlgorithm;
  firma_hardware: string;
  delegation_cert: SignedDelegationCertificate;
}

export interface WebAuthnRegistrationResult {
  credentialId: string;
  webAuthnCredentialId: string | null;
  webAuthnMode: 'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL';
  algorithm: SigningAlgorithm;
  publicKeySpki: string;
}

export interface WebAuthnAssertionResult {
  verified: boolean;
  mode: 'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL';
  credentialId: string;
  challengeB64Url: string;
  timestamp: string;
}

export interface DelegationCertVerificationResult {
  valid: boolean;
  rootSignatureValid: boolean;
  withinValidityWindow: boolean;
  errors: SecurityErrorCode[];
}

export interface TrustChainVerificationOptions {
  nowMs?: number;
  revokedCredentialIds?: ReadonlySet<string>;
  expectedPrevHash?: string;
  expectedSeq?: number;
  physicalNfcUid?: string | null;
  actualFotoSha256?: string | null;
}

export interface TrustChainVerificationResult {
  valid: boolean;
  checks: {
    rootCertValid: boolean;
    certNotExpired: boolean;
    notRevoked: boolean;
    eventSignatureValid: boolean;
    eventHashValid: boolean;
    hashChainValid: boolean;
    nfcUidValid: boolean;
    fotoHashValid: boolean;
  };
  errors: SecurityErrorCode[];
}

export interface HashChainVerificationNode {
  event: ChainedEventPayload;
  event_hash: string;
}

export interface HashChainVerificationResult {
  valid: boolean;
  brokenAtIndex: number | null;
  errors: SecurityErrorCode[];
}

// ============================================================================
// Utilidades Binarias, Base64URL y Serialización Canónica Determinista
// ============================================================================

const textEncoder = new TextEncoder();

function toArrayBuffer(data: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (data instanceof ArrayBuffer) {
    return data;
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function normalizeNfcUid(uid: string | null | undefined): string | null {
  if (!uid) return null;
  const cleaned = uid.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function sortValueRecursively(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sortValueRecursively);
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const sorted: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    sorted[k] = sortValueRecursively(v);
  }
  return sorted;
}

export function canonicalStringify(value: unknown): string {
  return JSON.stringify(sortValueRecursively(value));
}

export async function sha256Hex(data: string | Uint8Array | ArrayBuffer): Promise<string> {
  const buffer =
    typeof data === 'string'
      ? toArrayBuffer(textEncoder.encode(data))
      : toArrayBuffer(data);
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ============================================================================
// Web Crypto API (Llaves No Extraíbles: Ed25519 / ECDSA P-256)
// ============================================================================

function getKeyGenAlgorithm(alg: SigningAlgorithm): AlgorithmIdentifier | EcKeyGenParams {
  if (alg === 'Ed25519') {
    return { name: 'Ed25519' };
  }
  return { name: 'ECDSA', namedCurve: 'P-256' };
}

function getSignVerifyAlgorithm(alg: SigningAlgorithm): AlgorithmIdentifier | EcdsaParams {
  if (alg === 'Ed25519') {
    return { name: 'Ed25519' };
  }
  return { name: 'ECDSA', hash: 'SHA-256' };
}

function isCryptoKeyPair(value: CryptoKey | CryptoKeyPair): value is CryptoKeyPair {
  return 'privateKey' in value && 'publicKey' in value;
}

export async function generateNonExtractableKeyPair(
  preferredAlgorithm: SigningAlgorithm = 'Ed25519',
): Promise<{ algorithm: SigningAlgorithm; keyPair: CryptoKeyPair; publicKeySpki: string }> {
  const candidates: SigningAlgorithm[] =
    preferredAlgorithm === 'Ed25519' ? ['Ed25519', 'ECDSA-P256'] : ['ECDSA-P256', 'Ed25519'];

  let lastError: unknown = null;

  for (const alg of candidates) {
    try {
      const generated = await crypto.subtle.generateKey(
        getKeyGenAlgorithm(alg),
        false, // extractable: false — llave privada no extraíble
        ['sign', 'verify'],
      );
      if (!isCryptoKeyPair(generated)) {
        throw new Error(`El algoritmo ${alg} no devolvió un par de llaves asimétrico.`);
      }
      const spkiBuffer = await crypto.subtle.exportKey('spki', generated.publicKey);
      return {
        algorithm: alg,
        keyPair: generated,
        publicKeySpki: bytesToBase64Url(new Uint8Array(spkiBuffer)),
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Web Crypto API no soporta Ed25519 ni ECDSA P-256 en este entorno: ${String(lastError)}`,
  );
}

export async function importPublicKeySpki(
  publicKeySpkiB64Url: string,
  alg: SigningAlgorithm,
): Promise<CryptoKey> {
  const spkiBytes = base64UrlToBytes(publicKeySpkiB64Url);
  return crypto.subtle.importKey(
    'spki',
    toArrayBuffer(spkiBytes),
    getKeyGenAlgorithm(alg),
    true,
    ['verify'],
  );
}

export async function signCanonicalPayload(
  privateKey: CryptoKey,
  alg: SigningAlgorithm,
  payload: unknown,
): Promise<string> {
  const data = toArrayBuffer(textEncoder.encode(canonicalStringify(payload)));
  const signature = await crypto.subtle.sign(getSignVerifyAlgorithm(alg), privateKey, data);
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function verifyCanonicalPayload(
  publicKey: CryptoKey,
  alg: SigningAlgorithm,
  payload: unknown,
  signatureB64Url: string,
): Promise<boolean> {
  try {
    const data = toArrayBuffer(textEncoder.encode(canonicalStringify(payload)));
    const sigBytes = toArrayBuffer(base64UrlToBytes(signatureB64Url));
    return await crypto.subtle.verify(getSignVerifyAlgorithm(alg), publicKey, sigBytes, data);
  } catch {
    return false;
  }
}

// ============================================================================
// WebAuthn Biométrico + Respaldo Local Determinista
// ============================================================================

export function isWebAuthnAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials?.get === 'function' &&
    window.isSecureContext
  );
}

export async function registerWebAuthnDeviceCredential(params: {
  credentialId?: string;
  titularNombre: string;
  preferredAlgorithm?: SigningAlgorithm;
  preferSimulation?: boolean;
}): Promise<WebAuthnRegistrationResult> {
  const credentialId = params.credentialId ?? generateUUIDv7();
  const { algorithm, keyPair, publicKeySpki } = await generateNonExtractableKeyPair(
    params.preferredAlgorithm ?? 'Ed25519',
  );

  let webAuthnCredentialId: string | null = null;
  let webAuthnMode: 'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL' = 'SIMULATED_LOCAL';

  if (!params.preferSimulation && isWebAuthnAvailable()) {
    try {
      const challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);
      const userIdBytes = textEncoder.encode(credentialId).slice(0, 64);

      const created = await navigator.credentials.create({
        publicKey: {
          challenge: toArrayBuffer(challenge),
          rp: {
            name: 'AgroPass 360',
            id: window.location.hostname || 'localhost',
          },
          user: {
            id: toArrayBuffer(userIdBytes),
            name: credentialId,
            displayName: params.titularNombre,
          },
          pubKeyCredParams: [
            { alg: -8, type: 'public-key' }, // Ed25519
            { alg: -7, type: 'public-key' }, // ES256 (ECDSA P-256)
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60000,
          attestation: 'none',
        },
      });

      if (created && created instanceof PublicKeyCredential) {
        webAuthnCredentialId = bytesToBase64Url(new Uint8Array(created.rawId));
        webAuthnMode = 'WEBAUTHN_HARDWARE';
      }
    } catch {
      // Fallback limpio a modo simulado local protegido por CryptoKey no extraíble
      webAuthnCredentialId = null;
      webAuthnMode = 'SIMULATED_LOCAL';
    }
  }

  const db = await getLocalDb();
  const entry: KeystoreEntryRecord = {
    id: credentialId,
    kind: 'DEVICE',
    algorithm,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicKeySpki,
    webAuthnCredentialId,
    webAuthnMode,
    created_at: new Date().toISOString(),
  };
  await db.put('keystore_local', entry);

  return {
    credentialId,
    webAuthnCredentialId,
    webAuthnMode,
    algorithm,
    publicKeySpki,
  };
}

export async function authenticateBiometricDevice(
  credentialId: string,
  customChallenge?: Uint8Array,
): Promise<WebAuthnAssertionResult> {
  const db = await getLocalDb();
  const keyEntry = await db.get('keystore_local', credentialId);
  if (!keyEntry || keyEntry.algorithm === 'AES-GCM-256') {
    throw new Error(`No existe llave hardware registrada localmente para ${credentialId}`);
  }

  const signingAlg: SigningAlgorithm = keyEntry.algorithm;
  const challenge = customChallenge ?? crypto.getRandomValues(new Uint8Array(32));
  const challengeB64Url = bytesToBase64Url(challenge);

  if (
    keyEntry.webAuthnMode === 'WEBAUTHN_HARDWARE' &&
    keyEntry.webAuthnCredentialId &&
    isWebAuthnAvailable()
  ) {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: toArrayBuffer(challenge),
        rpId: window.location.hostname || 'localhost',
        allowCredentials: [
          {
            id: toArrayBuffer(base64UrlToBytes(keyEntry.webAuthnCredentialId)),
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });

    if (!assertion) {
      throw new Error('Autenticación biométrica WebAuthn rechazada o cancelada.');
    }

    return {
      verified: true,
      mode: 'WEBAUTHN_HARDWARE',
      credentialId,
      challengeB64Url,
      timestamp: new Date().toISOString(),
    };
  }

  // Verificación simulada offline: firma el reto con la llave privada no extraíble
  const proofSig = await signCanonicalPayload(keyEntry.privateKey, signingAlg, {
    challenge: challengeB64Url,
    credentialId,
  });
  const verified = await verifyCanonicalPayload(
    keyEntry.publicKey,
    signingAlg,
    { challenge: challengeB64Url, credentialId },
    proofSig,
  );

  return {
    verified,
    mode: 'SIMULATED_LOCAL',
    credentialId,
    challengeB64Url,
    timestamp: new Date().toISOString(),
  };
}

// ============================================================================
// Mini-PKI Offline (Autoridad Raíz Local + Certificados de Delegación)
// ============================================================================

export async function getOrCreateLocalRootAuthority(
  preferredAlgorithm: SigningAlgorithm = 'Ed25519',
): Promise<KeystoreEntryRecord> {
  const db = await getLocalDb();
  const existing = await db.get('keystore_local', LOCAL_ROOT_KEY_ID);
  if (existing) {
    return existing;
  }

  const { algorithm, keyPair, publicKeySpki } =
    await generateNonExtractableKeyPair(preferredAlgorithm);

  const rootEntry: KeystoreEntryRecord = {
    id: LOCAL_ROOT_KEY_ID,
    kind: 'LOCAL_ROOT',
    algorithm,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicKeySpki,
    webAuthnCredentialId: null,
    webAuthnMode: 'SIMULATED_LOCAL',
    created_at: new Date().toISOString(),
  };

  await db.put('keystore_local', rootEntry);
  return rootEntry;
}

export async function issueLocalDelegationCertificate(params: {
  credentialId: string;
  unidadId: string | null;
  rol: RolDispositivo;
  titularNombre: string;
  codigoEstado: string;
  registroColegio?: string | null;
  validityDays?: number;
}): Promise<{
  certificate: SignedDelegationCertificate;
  credentialRecord: CredencialDispositivoRecord;
  rootPublicKeySpki: string;
}> {
  const db = await getLocalDb();
  const deviceKey = await db.get('keystore_local', params.credentialId);
  if (!deviceKey || deviceKey.kind !== 'DEVICE' || deviceKey.algorithm === 'AES-GCM-256') {
    throw new Error(
      `Debe registrar primero la llave no extraíble del dispositivo ${params.credentialId}.`,
    );
  }

  const deviceAlg: SigningAlgorithm = deviceKey.algorithm;
  const rootAuthority = await getOrCreateLocalRootAuthority(deviceAlg);
  const rootAlg: SigningAlgorithm =
    rootAuthority.algorithm === 'AES-GCM-256' ? 'Ed25519' : rootAuthority.algorithm;
  const now = Date.now();
  const validityDays = params.validityDays ?? 30;
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + validityDays * 24 * 60 * 60 * 1000).toISOString();

  const payload: DelegationCertificatePayload = {
    version: 1,
    credential_id: params.credentialId,
    unidad_id: params.unidadId,
    rol: params.rol,
    titular_nombre: params.titularNombre,
    codigo_estado: params.codigoEstado,
    device_alg: deviceAlg,
    device_public_key_spki: deviceKey.publicKeySpki,
    issued_at: issuedAt,
    expires_at: expiresAt,
  };

  const rootSignature = await signCanonicalPayload(
    rootAuthority.privateKey,
    rootAlg,
    payload,
  );

  const certificate: SignedDelegationCertificate = {
    payload,
    root_key_id: rootAuthority.id,
    root_alg: rootAlg,
    root_signature: rootSignature,
  };

  const credentialRecord: CredencialDispositivoRecord = {
    credential_id: params.credentialId,
    unidad_id: params.unidadId,
    rol: params.rol,
    titular_nombre: params.titularNombre,
    registro_colegio: params.registroColegio ?? null,
    public_key_spki: deviceKey.publicKeySpki,
    delegation_cert: JSON.stringify(certificate),
    expires_at: expiresAt,
    revoked: 0,
    created_at: issuedAt,
  };

  await db.put('credenciales_dispositivo', credentialRecord);

  return {
    certificate,
    credentialRecord,
    rootPublicKeySpki: rootAuthority.publicKeySpki,
  };
}

export async function verifyDelegationCertificate(
  certificate: SignedDelegationCertificate,
  trustedRootPublicKeySpki: string,
  nowMs: number = Date.now(),
): Promise<DelegationCertVerificationResult> {
  const errors: SecurityErrorCode[] = [];

  if (!certificate?.payload || !certificate.root_signature || !certificate.root_alg) {
    return {
      valid: false,
      rootSignatureValid: false,
      withinValidityWindow: false,
      errors: ['INVALID_CERT_FORMAT'],
    };
  }

  let rootSignatureValid = false;
  try {
    const rootPubKey = await importPublicKeySpki(
      trustedRootPublicKeySpki,
      certificate.root_alg,
    );
    rootSignatureValid = await verifyCanonicalPayload(
      rootPubKey,
      certificate.root_alg,
      certificate.payload,
      certificate.root_signature,
    );
  } catch {
    rootSignatureValid = false;
  }

  if (!rootSignatureValid) {
    errors.push('ROOT_SIGNATURE_INVALID');
  }

  const issuedMs = Date.parse(certificate.payload.issued_at);
  const expiresMs = Date.parse(certificate.payload.expires_at);
  let withinValidityWindow = true;

  if (Number.isNaN(issuedMs) || Number.isNaN(expiresMs)) {
    withinValidityWindow = false;
    errors.push('INVALID_CERT_FORMAT');
  } else {
    if (nowMs + CLOCK_SKEW_MS < issuedMs) {
      withinValidityWindow = false;
      errors.push('CERT_NOT_YET_VALID');
    }
    if (nowMs > expiresMs) {
      withinValidityWindow = false;
      errors.push('CERT_EXPIRED');
    }
  }

  return {
    valid: rootSignatureValid && withinValidityWindow && errors.length === 0,
    rootSignatureValid,
    withinValidityWindow,
    errors,
  };
}

// ============================================================================
// Hash-Chain (prev_hash -> SHA-256) y Firma/Verificación Completa Offline
// ============================================================================

export async function computeEventHash(event: ChainedEventPayload): Promise<string> {
  const normalizedEvent: ChainedEventPayload = {
    ...event,
    nfc_uid: normalizeNfcUid(event.nfc_uid),
  };
  return sha256Hex(canonicalStringify(normalizedEvent));
}

export async function signChainedEvent(params: {
  credentialId: string;
  unidadId: string;
  entidadTipo: EntidadTrazabilidad;
  entidadId: string;
  seq: number;
  prevHash: string;
  categoriaEvento: CategoriaEvento;
  descripcion: string;
  productoAplicado?: string | null;
  dosis?: string | null;
  diasRetiro?: number;
  fechaEvento?: string;
  nfcUid?: string | null;
  fotoSha256?: string | null;
  eventId?: string;
  requireBiometric?: boolean;
}): Promise<{
  envelope: SignedEventEnvelope;
  eventRecord: EventoTrazabilidadRecord;
}> {
  const db = await getLocalDb();
  const [keyEntry, credRecord] = await Promise.all([
    db.get('keystore_local', params.credentialId),
    db.get('credenciales_dispositivo', params.credentialId),
  ]);

  if (!keyEntry || keyEntry.kind !== 'DEVICE' || keyEntry.algorithm === 'AES-GCM-256') {
    throw new Error(`No existe llave privada no extraíble para ${params.credentialId}.`);
  }
  const signingAlg: SigningAlgorithm = keyEntry.algorithm;
  if (!credRecord || !credRecord.delegation_cert) {
    throw new Error(
      `El dispositivo ${params.credentialId} no posee un Certificado de Delegación Mini-PKI.`,
    );
  }
  if (credRecord.revoked === 1) {
    throw new Error(`La credencial ${params.credentialId} se encuentra revocada.`);
  }

  if (params.requireBiometric !== false) {
    const auth = await authenticateBiometricDevice(params.credentialId);
    if (!auth.verified) {
      throw new Error('Verificación biométrica fallida; firma de evento abortada.');
    }
  }

  const delegationCert = JSON.parse(credRecord.delegation_cert) as SignedDelegationCertificate;
  const nowIso = new Date().toISOString();

  const event: ChainedEventPayload = {
    event_id: params.eventId ?? generateUUIDv7(),
    unidad_id: params.unidadId,
    credential_id: params.credentialId,
    entidad_tipo: params.entidadTipo,
    entidad_id: params.entidadId,
    seq: params.seq,
    prev_hash: params.prevHash,
    categoria_evento: params.categoriaEvento,
    descripcion: params.descripcion,
    producto_aplicado: params.productoAplicado ?? null,
    dosis: params.dosis ?? null,
    dias_retiro: params.diasRetiro ?? 0,
    fecha_evento: params.fechaEvento ?? nowIso,
    nfc_uid: normalizeNfcUid(params.nfcUid),
    foto_sha256: params.fotoSha256 ?? null,
  };

  const eventHash = await computeEventHash(event);
  const signedBlock = { event, event_hash: eventHash };
  const firmaHardware = await signCanonicalPayload(
    keyEntry.privateKey,
    signingAlg,
    signedBlock,
  );

  const envelope: SignedEventEnvelope = {
    event,
    event_hash: eventHash,
    alg: signingAlg,
    firma_hardware: firmaHardware,
    delegation_cert: delegationCert,
  };

  const eventRecord: EventoTrazabilidadRecord = {
    event_id: event.event_id,
    unidad_id: event.unidad_id,
    credential_id: event.credential_id,
    entidad_tipo: event.entidad_tipo,
    entidad_id: event.entidad_id,
    seq: event.seq,
    prev_hash: event.prev_hash,
    event_hash: eventHash,
    categoria_evento: event.categoria_evento,
    descripcion: event.descripcion,
    producto_aplicado: event.producto_aplicado,
    dosis: event.dosis,
    dias_retiro: event.dias_retiro,
    firma_hardware: firmaHardware,
    fecha_evento: event.fecha_evento,
    created_at: nowIso,
  };

  return { envelope, eventRecord };
}

export async function verifyHashChain(
  nodes: ReadonlyArray<HashChainVerificationNode>,
  anchorPrevHash: string = GENESIS_HASH,
  startSeq = 1,
): Promise<HashChainVerificationResult> {
  const errors: SecurityErrorCode[] = [];
  let expectedPrevHash = anchorPrevHash;
  let expectedSeq = startSeq;

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.event.seq !== expectedSeq) {
      errors.push('SEQUENCE_MISMATCH');
      return { valid: false, brokenAtIndex: i, errors };
    }
    if (node.event.prev_hash !== expectedPrevHash) {
      errors.push('HASH_CHAIN_BROKEN');
      return { valid: false, brokenAtIndex: i, errors };
    }

    const recomputedHash = await computeEventHash(node.event);
    if (recomputedHash !== node.event_hash) {
      errors.push('EVENT_HASH_MISMATCH');
      return { valid: false, brokenAtIndex: i, errors };
    }

    expectedPrevHash = node.event_hash;
    expectedSeq += 1;
  }

  return { valid: true, brokenAtIndex: null, errors: [] };
}

export async function verifyOfflineTrustChain(
  envelope: SignedEventEnvelope,
  trustedRootPublicKeySpki: string,
  options: TrustChainVerificationOptions = {},
): Promise<TrustChainVerificationResult> {
  const errors: SecurityErrorCode[] = [];

  // 1. Raíz -> Certificado Delegado
  const certResult = await verifyDelegationCertificate(
    envelope.delegation_cert,
    trustedRootPublicKeySpki,
    options.nowMs,
  );
  errors.push(...certResult.errors);

  const certCredentialId = envelope.delegation_cert?.payload?.credential_id;
  const notRevoked = !(
    options.revokedCredentialIds &&
    certCredentialId &&
    options.revokedCredentialIds.has(certCredentialId)
  );
  if (!notRevoked) {
    errors.push('CREDENTIAL_REVOKED');
  }

  if (certCredentialId !== envelope.event.credential_id) {
    errors.push('CREDENTIAL_MISMATCH');
  }

  // 2. Certificado Delegado -> Firma del Evento
  let eventSignatureValid = false;
  if (certResult.rootSignatureValid && envelope.delegation_cert?.payload?.device_public_key_spki) {
    try {
      const devicePubKey = await importPublicKeySpki(
        envelope.delegation_cert.payload.device_public_key_spki,
        envelope.delegation_cert.payload.device_alg,
      );
      eventSignatureValid = await verifyCanonicalPayload(
        devicePubKey,
        envelope.delegation_cert.payload.device_alg,
        { event: envelope.event, event_hash: envelope.event_hash },
        envelope.firma_hardware,
      );
    } catch {
      eventSignatureValid = false;
    }
  }
  if (!eventSignatureValid) {
    errors.push('EVENT_SIGNATURE_INVALID');
  }

  // 3. Integridad Hash-Chain del Evento
  const recomputedHash = await computeEventHash(envelope.event);
  const eventHashValid = recomputedHash === envelope.event_hash;
  if (!eventHashValid) {
    errors.push('EVENT_HASH_MISMATCH');
  }

  let hashChainValid = true;
  if (
    options.expectedPrevHash !== undefined &&
    envelope.event.prev_hash !== options.expectedPrevHash
  ) {
    hashChainValid = false;
    errors.push('HASH_CHAIN_BROKEN');
  }
  if (options.expectedSeq !== undefined && envelope.event.seq !== options.expectedSeq) {
    hashChainValid = false;
    errors.push('SEQUENCE_MISMATCH');
  }

  // 4. Validación Anti-Clonación de UID NFC físico
  let nfcUidValid = true;
  if (options.physicalNfcUid !== undefined) {
    const expectedUid = normalizeNfcUid(envelope.event.nfc_uid);
    const actualUid = normalizeNfcUid(options.physicalNfcUid);
    if (expectedUid !== actualUid) {
      nfcUidValid = false;
      errors.push('NFC_UID_MISMATCH');
    }
  }

  // 5. Validación de integridad fotográfica (foto_sha256)
  let fotoHashValid = true;
  if (options.actualFotoSha256 !== undefined && envelope.event.foto_sha256 !== null) {
    if (envelope.event.foto_sha256.toLowerCase() !== (options.actualFotoSha256 ?? '').toLowerCase()) {
      fotoHashValid = false;
      errors.push('FOTO_SHA256_MISMATCH');
    }
  }

  const dedupedErrors = Array.from(new Set(errors));

  return {
    valid:
      certResult.rootSignatureValid &&
      certResult.withinValidityWindow &&
      notRevoked &&
      certCredentialId === envelope.event.credential_id &&
      eventSignatureValid &&
      eventHashValid &&
      hashChainValid &&
      nfcUidValid &&
      fotoHashValid &&
      dedupedErrors.length === 0,
    checks: {
      rootCertValid: certResult.rootSignatureValid,
      certNotExpired: certResult.withinValidityWindow,
      notRevoked,
      eventSignatureValid,
      eventHashValid,
      hashChainValid,
      nfcUidValid,
      fotoHashValid,
    },
    errors: dedupedErrors,
  };
}


// ============================================================================
// Bóveda Biométrica Cifrada (AES-GCM-256 No Extraíble) y Huella WebAuthn
// ============================================================================

async function getOrCreateBiometricVaultKey(): Promise<CryptoKey> {
  const db = await getLocalDb();
  const existing = await db.get('keystore_local', BIOMETRIC_VAULT_KEY_ID);
  if (existing && existing.kind === 'BIOMETRIC_VAULT') {
    return existing.privateKey;
  }

  const aesKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // extractable: false — clave simétrica protegida en IndexedDB
    ['encrypt', 'decrypt'],
  );

  const entry: KeystoreEntryRecord = {
    id: BIOMETRIC_VAULT_KEY_ID,
    kind: 'BIOMETRIC_VAULT',
    algorithm: 'AES-GCM-256',
    privateKey: aesKey,
    publicKey: aesKey,
    publicKeySpki: '',
    webAuthnCredentialId: null,
    webAuthnMode: 'SIMULATED_LOCAL',
    created_at: new Date().toISOString(),
  };

  await db.put('keystore_local', entry);
  return aesKey;
}

export async function encryptBiometricPayload(data: unknown): Promise<{
  encrypted_payload_b64: string;
  iv_b64: string;
  template_sha256: string;
}> {
  const canonical = canonicalStringify(data);
  const templateSha256 = await sha256Hex(canonical);
  const vaultKey = await getOrCreateBiometricVaultKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    vaultKey,
    toArrayBuffer(textEncoder.encode(canonical)),
  );

  return {
    encrypted_payload_b64: bytesToBase64Url(new Uint8Array(ciphertext)),
    iv_b64: bytesToBase64Url(iv),
    template_sha256: templateSha256,
  };
}

export async function decryptBiometricPayload<T>(
  encryptedPayloadB64: string,
  ivB64: string,
): Promise<T> {
  const vaultKey = await getOrCreateBiometricVaultKey();
  const iv = base64UrlToBytes(ivB64);
  const ciphertext = base64UrlToBytes(encryptedPayloadB64);

  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    vaultKey,
    toArrayBuffer(ciphertext),
  );

  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

export async function syncBiometricEnrollmentToServer(params: {
  email: string;
  credentialId: string;
  modality: BiometricModality;
  publicKeySpki: string;
  templateSha256: string;
  webAuthnCredentialId: string | null;
  enrolledAt: string;
}): Promise<{ synced: boolean; mode: 'TURSO_CLOUD' | 'VERCEL_AUTONOMOUS' | 'LOCAL_ONLY' }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'Se requiere conexión a internet para completar el enrolamiento biométrico inicial.',
    );
  }

  try {
    const response = await fetch('/api/auth/biometrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        email: params.email.toLowerCase(),
        credential_id: params.credentialId,
        modality: params.modality,
        public_key_spki: params.publicKeySpki,
        template_sha256: params.templateSha256,
        webauthn_credential_id: params.webAuthnCredentialId,
        enrolled_at: params.enrolledAt,
      }),
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.includes('application/json')) {
      return { synced: false, mode: 'LOCAL_ONLY' };
    }

    const payload = (await response.json()) as {
      ok?: boolean;
      mode?: 'TURSO_CLOUD' | 'VERCEL_AUTONOMOUS';
    };
    return {
      synced: Boolean(payload.ok),
      mode: payload.mode ?? 'VERCEL_AUTONOMOUS',
    };
  } catch {
    return { synced: false, mode: 'LOCAL_ONLY' };
  }
}

export async function enrollFingerprintOnline(params: {
  email: string;
  nombre: string;
  rol: 'PRODUCTOR' | 'INSPECTOR' | 'SUPER_ADMIN';
  credentialId: string;
  unidadId: string;
}): Promise<{
  record: BiometriaEnroladaRecord;
  usedPlatformWebAuthn: boolean;
  serverMode: 'TURSO_CLOUD' | 'VERCEL_AUTONOMOUS' | 'LOCAL_ONLY';
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'El registro de Huella Dactilar por primera vez requiere conexión a internet.',
    );
  }

  const db = await getLocalDb();
  const deviceKey = await db.get('keystore_local', params.credentialId);
  const publicKeySpki = deviceKey?.publicKeySpki ?? '';

  let webAuthnCredentialId: string | null = null;
  let usedPlatformWebAuthn = false;

  if (isWebAuthnAvailable()) {
    const platformAvailable =
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
        ? await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(
            () => false,
          )
        : false;

    if (platformAvailable) {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userIdBytes = textEncoder.encode(`${params.email}:fp`).slice(0, 64);

      const created = await navigator.credentials.create({
        publicKey: {
          challenge: toArrayBuffer(challenge),
          rp: {
            name: 'AgroPass 360',
            id: window.location.hostname || 'localhost',
          },
          user: {
            id: toArrayBuffer(userIdBytes),
            name: params.email,
            displayName: params.nombre,
          },
          pubKeyCredParams: [
            { alg: -8, type: 'public-key' },
            { alg: -7, type: 'public-key' },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60000,
          attestation: 'none',
        },
      });

      if (created && created instanceof PublicKeyCredential) {
        webAuthnCredentialId = bytesToBase64Url(new Uint8Array(created.rawId));
        usedPlatformWebAuthn = true;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const secretToken = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const encrypted = await encryptBiometricPayload({
    version: 1,
    modality: 'FINGERPRINT',
    email: params.email.toLowerCase(),
    credential_id: params.credentialId,
    webauthn_credential_id: webAuthnCredentialId,
    hardware_bound: usedPlatformWebAuthn,
    binding_nonce: secretToken,
    enrolled_at: nowIso,
  });

  const serverRes = await syncBiometricEnrollmentToServer({
    email: params.email,
    credentialId: params.credentialId,
    modality: 'FINGERPRINT',
    publicKeySpki,
    templateSha256: encrypted.template_sha256,
    webAuthnCredentialId,
    enrolledAt: nowIso,
  });

  const record: BiometriaEnroladaRecord = {
    id: `${params.email.toLowerCase()}::FINGERPRINT`,
    email: params.email.toLowerCase(),
    credential_id: params.credentialId,
    nombre: params.nombre,
    rol: params.rol,
    unidad_id: params.unidadId,
    modality: 'FINGERPRINT',
    encrypted_payload_b64: encrypted.encrypted_payload_b64,
    iv_b64: encrypted.iv_b64,
    template_sha256: encrypted.template_sha256,
    webauthn_credential_id: webAuthnCredentialId,
    enrolled_online_at: nowIso,
    synced_to_server: serverRes.synced ? 1 : 0,
  };

  await saveBiometriaEnrolada(record);
  return { record, usedPlatformWebAuthn, serverMode: serverRes.mode };
}

export async function verifyEnrolledFingerprint(
  record: BiometriaEnroladaRecord,
): Promise<{ verified: boolean; usedPlatformWebAuthn: boolean }> {
  let usedPlatformWebAuthn = false;

  if (record.webauthn_credential_id && isWebAuthnAvailable()) {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: toArrayBuffer(challenge),
        rpId: window.location.hostname || 'localhost',
        allowCredentials: [
          {
            id: toArrayBuffer(base64UrlToBytes(record.webauthn_credential_id)),
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    if (!assertion) {
      return { verified: false, usedPlatformWebAuthn: true };
    }
    usedPlatformWebAuthn = true;
  }

  // Descifra el payload biométrico en IndexedDB y verifica su hash íntegro offline
  const decrypted = await decryptBiometricPayload<{
    email: string;
    credential_id: string;
  }>(record.encrypted_payload_b64, record.iv_b64);

  const recomputedHash = await sha256Hex(canonicalStringify(decrypted));
  const verified =
    recomputedHash === record.template_sha256 &&
    decrypted.email.toLowerCase() === record.email.toLowerCase() &&
    decrypted.credential_id === record.credential_id;

  return { verified, usedPlatformWebAuthn };
}
