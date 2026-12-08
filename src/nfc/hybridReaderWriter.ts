import { Html5Qrcode } from 'html5-qrcode';
import QRCode from 'qrcode';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  normalizeNfcUid,
  signChainedEvent,
  verifyOfflineTrustChain,
  type DelegationCertificatePayload,
  type SignedDelegationCertificate,
  type SignedEventEnvelope,
  type TrustChainVerificationOptions,
  type TrustChainVerificationResult,
} from '../crypto/offlineSecurity';
import type {
  CategoriaEvento,
  EntidadTrazabilidad,
  EventoTrazabilidadRecord,
  RolDispositivo,
  SigningAlgorithm,
} from '../db/localDb';

// ============================================================================
// Declaraciones Mínimas Web NFC API (W3C Web NFC)
// ============================================================================

interface NDEFRecordData {
  readonly recordType: string;
  readonly mediaType?: string;
  readonly id?: string;
  readonly data?: DataView;
  readonly encoding?: string;
  readonly lang?: string;
}

interface NDEFMessageData {
  readonly records: ReadonlyArray<NDEFRecordData>;
}

interface NDEFReadingEventLike extends Event {
  readonly serialNumber: string;
  readonly message: NDEFMessageData;
}

interface NDEFRecordWriteInit {
  recordType: string;
  mediaType?: string;
  id?: string;
  data?: string | BufferSource;
}

interface NDEFMessageWriteInit {
  records: NDEFRecordWriteInit[];
}

interface NDEFScanOptions {
  signal?: AbortSignal;
}

interface NDEFWriteOptions {
  overwrite?: boolean;
  signal?: AbortSignal;
}

interface NDEFReaderLike extends EventTarget {
  scan(options?: NDEFScanOptions): Promise<void>;
  write(message: string | BufferSource | NDEFMessageWriteInit, options?: NDEFWriteOptions): Promise<void>;
  onreading: ((event: NDEFReadingEventLike) => void) | null;
  onreadingerror: ((event: Event) => void) | null;
}

interface NDEFReaderConstructor {
  new (): NDEFReaderLike;
}

declare global {
  interface Window {
    NDEFReader?: NDEFReaderConstructor;
  }
}

// ============================================================================
// Constantes y Tipos del Módulo Híbrido NFC + QR
// ============================================================================

export const PAYLOAD_PREFIX = 'AP360.1.';
export const NTAG213_MAX_BYTES = 144;
export const NTAG215_MAX_BYTES = 504;

export type HybridTransportMode = 'NFC' | 'QR';

export interface TagCapacityInfo {
  byteLength: number;
  fitsNTAG213: boolean;
  fitsNTAG215: boolean;
}

export interface HybridVerificationResult {
  transport: HybridTransportMode;
  physicalNfcUid: string | null;
  isClonedTag: boolean;
  rawPayload: string;
  envelope: SignedEventEnvelope;
  verification: TrustChainVerificationResult;
}

export interface BindAndWriteNfcParams {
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
  fotoSha256?: string | null;
  eventId?: string;
  requireBiometric?: boolean;
  /** Si ya se leyó el UID físico previamente; si se omite, se escanea el chip antes de firmar */
  physicalNfcUid?: string;
  signal?: AbortSignal;
}

export interface WriteNfcResult {
  transport: 'NFC';
  physicalNfcUid: string;
  payload: string;
  capacity: TagCapacityInfo;
  envelope: SignedEventEnvelope;
  eventRecord: EventoTrazabilidadRecord;
}

export interface EmitHybridPassportResult {
  transport: HybridTransportMode;
  physicalNfcUid: string | null;
  payload: string;
  capacity: TagCapacityInfo;
  qrDataUrl: string | null;
  envelope: SignedEventEnvelope;
  eventRecord: EventoTrazabilidadRecord;
}

export interface QrRenderOptions {
  width?: number;
  margin?: number;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
}

export interface StartQrScannerParams {
  elementId: string;
  trustedRootPublicKeySpki: string;
  verificationOptions?: Omit<TrustChainVerificationOptions, 'physicalNfcUid'>;
  fps?: number;
  qrbox?: number | { width: number; height: number };
  facingMode?: 'environment' | 'user';
  onVerified: (result: HybridVerificationResult) => void;
  onUrlDetected?: (url: string, rawText: string) => void;
  onParseError?: (error: Error, rawText: string) => void;
}

// ============================================================================
// Codec Compacto Lossless (Exactamente el mismo payload para NFC y QR)
// ============================================================================

interface CompactDelegationPayload {
  v: 1;
  cid: string;
  uid: string | null;
  r: RolDispositivo;
  tn: string;
  st: string;
  da: SigningAlgorithm;
  dpk: string;
  iat: string;
  exp: string;
}

interface CompactDelegationCert {
  p: CompactDelegationPayload;
  rkid: string;
  ra: SigningAlgorithm;
  rs: string;
}

interface CompactEvent {
  eid: string;
  uid: string;
  cid: string;
  et: EntidadTrazabilidad;
  enid: string;
  s: number;
  ph: string;
  cat: CategoriaEvento;
  d: string;
  pa: string | null;
  ds: string | null;
  dr: number;
  fe: string;
  nfc: string | null;
  fsh: string | null;
}

interface CompactEnvelope {
  e: CompactEvent;
  eh: string;
  a: SigningAlgorithm;
  fh: string;
  c: CompactDelegationCert;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function serializeEnvelopePayload(envelope: SignedEventEnvelope): string {
  const compact: CompactEnvelope = {
    e: {
      eid: envelope.event.event_id,
      uid: envelope.event.unidad_id,
      cid: envelope.event.credential_id,
      et: envelope.event.entidad_tipo,
      enid: envelope.event.entidad_id,
      s: envelope.event.seq,
      ph: envelope.event.prev_hash,
      cat: envelope.event.categoria_evento,
      d: envelope.event.descripcion,
      pa: envelope.event.producto_aplicado,
      ds: envelope.event.dosis,
      dr: envelope.event.dias_retiro,
      fe: envelope.event.fecha_evento,
      nfc: envelope.event.nfc_uid,
      fsh: envelope.event.foto_sha256,
    },
    eh: envelope.event_hash,
    a: envelope.alg,
    fh: envelope.firma_hardware,
    c: {
      p: {
        v: envelope.delegation_cert.payload.version,
        cid: envelope.delegation_cert.payload.credential_id,
        uid: envelope.delegation_cert.payload.unidad_id,
        r: envelope.delegation_cert.payload.rol,
        tn: envelope.delegation_cert.payload.titular_nombre,
        st: envelope.delegation_cert.payload.codigo_estado,
        da: envelope.delegation_cert.payload.device_alg,
        dpk: envelope.delegation_cert.payload.device_public_key_spki,
        iat: envelope.delegation_cert.payload.issued_at,
        exp: envelope.delegation_cert.payload.expires_at,
      },
      rkid: envelope.delegation_cert.root_key_id,
      ra: envelope.delegation_cert.root_alg,
      rs: envelope.delegation_cert.root_signature,
    },
  };

  const jsonBytes = textEncoder.encode(JSON.stringify(compact));
  return `${PAYLOAD_PREFIX}${bytesToBase64Url(jsonBytes)}`;
}

export function deserializeEnvelopePayload(raw: string | Uint8Array): SignedEventEnvelope {
  const text = typeof raw === 'string' ? raw.trim() : textDecoder.decode(raw).trim();

  if (text.startsWith(PAYLOAD_PREFIX)) {
    const encoded = text.slice(PAYLOAD_PREFIX.length);
    const decodedJson = textDecoder.decode(base64UrlToBytes(encoded));
    const compact = JSON.parse(decodedJson) as CompactEnvelope;

    if (!compact?.e || !compact?.c?.p || !compact.eh || !compact.fh) {
      throw new Error('Payload compacto AgroPass360 inválido o incompleto.');
    }

    const certPayload: DelegationCertificatePayload = {
      version: compact.c.p.v,
      credential_id: compact.c.p.cid,
      unidad_id: compact.c.p.uid,
      rol: compact.c.p.r,
      titular_nombre: compact.c.p.tn,
      codigo_estado: compact.c.p.st,
      device_alg: compact.c.p.da,
      device_public_key_spki: compact.c.p.dpk,
      issued_at: compact.c.p.iat,
      expires_at: compact.c.p.exp,
    };

    const cert: SignedDelegationCertificate = {
      payload: certPayload,
      root_key_id: compact.c.rkid,
      root_alg: compact.c.ra,
      root_signature: compact.c.rs,
    };

    return {
      event: {
        event_id: compact.e.eid,
        unidad_id: compact.e.uid,
        credential_id: compact.e.cid,
        entidad_tipo: compact.e.et,
        entidad_id: compact.e.enid,
        seq: compact.e.s,
        prev_hash: compact.e.ph,
        categoria_evento: compact.e.cat,
        descripcion: compact.e.d,
        producto_aplicado: compact.e.pa,
        dosis: compact.e.ds,
        dias_retiro: compact.e.dr,
        fecha_evento: compact.e.fe,
        nfc_uid: compact.e.nfc,
        foto_sha256: compact.e.fsh,
      },
      event_hash: compact.eh,
      alg: compact.a,
      firma_hardware: compact.fh,
      delegation_cert: cert,
    };
  }

  // Compatibilidad con SignedEventEnvelope en JSON plano
  const parsed = JSON.parse(text) as SignedEventEnvelope;
  if (!parsed?.event || !parsed?.delegation_cert || !parsed.event_hash || !parsed.firma_hardware) {
    throw new Error('Formato de pasaporte AgroPass360 no reconocido.');
  }
  return parsed;
}

export function measureTagCapacity(payload: string): TagCapacityInfo {
  const byteLength = textEncoder.encode(payload).byteLength;
  return {
    byteLength,
    fitsNTAG213: byteLength <= NTAG213_MAX_BYTES,
    fitsNTAG215: byteLength <= NTAG215_MAX_BYTES,
  };
}

// ============================================================================
// Detección Web NFC y Verificación Unificada Offline
// ============================================================================

const DEFAULT_NFC_TIMEOUT_MS = 15_000;

export interface WebNfcDiagnostics {
  supported: boolean;
  secureContext: boolean;
  hasNdefReader: boolean;
  reason: string | null;
}

export function getWebNfcDiagnostics(): WebNfcDiagnostics {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      secureContext: false,
      hasNdefReader: false,
      reason: 'Web NFC requiere un navegador móvil compatible (Chrome en Android).',
    };
  }
  const secureContext = Boolean(window.isSecureContext);
  const hasNdefReader = 'NDEFReader' in window && typeof window.NDEFReader === 'function';
  if (!secureContext) {
    return {
      supported: false,
      secureContext: false,
      hasNdefReader,
      reason: 'Web NFC requiere contexto HTTPS seguro (isSecureContext). Abre AgroPass 360 vía HTTPS.',
    };
  }
  if (!hasNdefReader) {
    return {
      supported: false,
      secureContext: true,
      hasNdefReader: false,
      reason: 'Este navegador/equipo no soporta Web NFC (NDEFReader solo funciona en Chrome Android, no en iOS ni escritorio).',
    };
  }
  return {
    supported: true,
    secureContext: true,
    hasNdefReader: true,
    reason: null,
  };
}

export function isWebNfcSupported(): boolean {
  return getWebNfcDiagnostics().supported;
}

export function mapWebNfcError(err: unknown, timedOut = false): Error {
  if (timedOut) {
    return new Error(
      'Tiempo de espera agotado (15 s): no se detectó etiqueta NFC física. Recuerda que Web NFC no transfiere directo teléfono a teléfono.',
    );
  }
  if (err instanceof Error) {
    switch (err.name) {
      case 'NotAllowedError':
        return new Error('Permiso NFC denegado o cancelado en el dispositivo.');
      case 'NotSupportedError':
        return new Error('Chip NFC no compatible o Web NFC no habilitado en este equipo/Android.');
      case 'NetworkError':
        return new Error('Error de comunicación RF con el chip NFC. Mantén la etiqueta inmóvil 2 segundos.');
      case 'SecurityError':
        return new Error('Contexto de seguridad inválido para Web NFC (verifica HTTPS/TWA).');
      case 'InvalidStateError':
        return new Error('Ya hay otra operación NFC en curso o el lector NFC está bloqueado.');
      case 'AbortError':
        return new Error('Operación NFC cancelada.');
      default:
        return err;
    }
  }
  return new Error(String(err));
}

export function extractAgroPassUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (/^\/(?:v|pasaporte|empresa)\/[a-zA-Z0-9._~%-]+/i.test(trimmed)) {
    return typeof window !== 'undefined' ? `${window.location.origin}${trimmed}` : trimmed;
  }
  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch?.[0]) {
    try {
      const parsed = new URL(urlMatch[0]);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function getPreferredTransportMode(): HybridTransportMode {
  return isWebNfcSupported() ? 'NFC' : 'QR';
}

function createNdefReader(): NDEFReaderLike {
  const diag = getWebNfcDiagnostics();
  if (!diag.supported || !window.NDEFReader) {
    throw new Error(diag.reason ?? 'Web NFC (NDEFReader) no está soportado en este navegador o dispositivo.');
  }
  return new window.NDEFReader();
}

function extractPayloadFromNdefMessage(message: NDEFMessageData): string {
  for (const record of message.records) {
    if (!record.data) continue;
    const bytes = new Uint8Array(
      record.data.buffer,
      record.data.byteOffset,
      record.data.byteLength,
    );
    const decoded = textDecoder.decode(bytes).trim();
    if (decoded.startsWith(PAYLOAD_PREFIX) || decoded.startsWith('{')) {
      return decoded;
    }
  }
  throw new Error('La etiqueta NFC no contiene un pasaporte AgroPass360 válido.');
}

function extractUrlFromNdefMessage(message: NDEFMessageData): string | null {
  for (const record of message.records) {
    if (!record.data) continue;
    const bytes = new Uint8Array(
      record.data.buffer,
      record.data.byteOffset,
      record.data.byteLength,
    );
    const decoded = textDecoder.decode(bytes).trim();
    const url = extractAgroPassUrl(decoded);
    if (url) return url;
  }
  return null;
}

export async function verifyRawPayloadOffline(
  rawPayload: string,
  trustedRootPublicKeySpki: string,
  options: TrustChainVerificationOptions & { transport?: HybridTransportMode } = {},
): Promise<HybridVerificationResult> {
  const envelope = deserializeEnvelopePayload(rawPayload);
  const transport = options.transport ?? (options.physicalNfcUid ? 'NFC' : 'QR');
  const physicalNfcUid = normalizeNfcUid(options.physicalNfcUid);

  const verification = await verifyOfflineTrustChain(envelope, trustedRootPublicKeySpki, {
    ...options,
    physicalNfcUid: transport === 'NFC' ? physicalNfcUid : undefined,
  });

  const isClonedTag =
    transport === 'NFC' &&
    (!verification.checks.nfcUidValid || verification.errors.includes('NFC_UID_MISMATCH'));

  return {
    transport,
    physicalNfcUid,
    isClonedTag,
    rawPayload,
    envelope,
    verification,
  };
}

// ============================================================================
// Operación Web NFC (NTAG213 / NTAG215 + Anti-Clonación por UID Físico)
// ============================================================================

export async function readPhysicalNfcUid(signal?: AbortSignal, timeoutMs = DEFAULT_NFC_TIMEOUT_MS): Promise<string> {
  const reader = createNdefReader();
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = (): void => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    return await new Promise<string>((resolve, reject) => {
      const handleReading = (event: Event): void => {
        const ndefEvent = event as NDEFReadingEventLike;
        const uid = normalizeNfcUid(ndefEvent.serialNumber);
        clearTimeout(timer);
        controller.abort();
        if (!uid) {
          reject(new Error('La etiqueta NFC no expuso un número de serie físico (UID).'));
          return;
        }
        resolve(uid);
      };

      const handleError = (): void => {
        clearTimeout(timer);
        controller.abort();
        reject(new Error('NetworkError: Error de lectura física al aproximar la etiqueta NFC.'));
      };

      controller.signal.addEventListener(
        'abort',
        () => {
          reader.removeEventListener('reading', handleReading);
          reader.removeEventListener('readingerror', handleError);
          if (timedOut) {
            reject(mapWebNfcError(null, true));
          } else if (signal?.aborted) {
            reject(new Error('Lectura NFC cancelada por el usuario.'));
          }
        },
        { once: true },
      );

      reader.addEventListener('reading', handleReading, { once: true });
      reader.addEventListener('readingerror', handleError, { once: true });

      reader.scan({ signal: controller.signal }).catch((err: unknown) => {
        clearTimeout(timer);
        controller.abort();
        reject(mapWebNfcError(err, timedOut));
      });
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function writeSignedEventToNfc(
  params: BindAndWriteNfcParams,
): Promise<WriteNfcResult> {
  const reader = createNdefReader();

  // 1. Obtener UID físico inmutable de fábrica antes de firmar para sellado anti-clonación
  const physicalNfcUid =
    normalizeNfcUid(params.physicalNfcUid) ?? (await readPhysicalNfcUid(params.signal));

  // 2. Firmar criptográficamente vinculando el UID físico dentro del bloque firmado
  const { envelope, eventRecord } = await signChainedEvent({
    credentialId: params.credentialId,
    unidadId: params.unidadId,
    entidadTipo: params.entidadTipo,
    entidadId: params.entidadId,
    seq: params.seq,
    prevHash: params.prevHash,
    categoriaEvento: params.categoriaEvento,
    descripcion: params.descripcion,
    productoAplicado: params.productoAplicado,
    dosis: params.dosis,
    diasRetiro: params.diasRetiro,
    fechaEvento: params.fechaEvento,
    nfcUid: physicalNfcUid,
    fotoSha256: params.fotoSha256,
    eventId: params.eventId,
    requireBiometric: params.requireBiometric,
  });

  // 3. Serializar payload compacto y grabar registro NDEF en el chip
  const payload = serializeEnvelopePayload(envelope);
  const capacity = measureTagCapacity(payload);

  await reader.write(
    {
      records: [
        {
          recordType: 'text',
          data: payload,
        },
      ],
    },
    {
      overwrite: true,
      signal: params.signal,
    },
  );

  return {
    transport: 'NFC',
    physicalNfcUid,
    payload,
    capacity,
    envelope,
    eventRecord,
  };
}

export type FlexibleNfcScanResult =
  | { kind: 'PAYLOAD'; result: HybridVerificationResult }
  | { kind: 'URL'; url: string; physicalNfcUid: string | null };

export async function scanNfcTagFlexible(
  trustedRootPublicKeySpki: string,
  options: Omit<TrustChainVerificationOptions, 'physicalNfcUid'> & {
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<FlexibleNfcScanResult> {
  const reader = createNdefReader();
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_NFC_TIMEOUT_MS;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    return await new Promise<FlexibleNfcScanResult>((resolve, reject) => {
      const handleReading = (event: Event): void => {
        const ndefEvent = event as NDEFReadingEventLike;
        clearTimeout(timer);
        controller.abort();

        try {
          const physicalNfcUid = normalizeNfcUid(ndefEvent.serialNumber);
          try {
            const rawPayload = extractPayloadFromNdefMessage(ndefEvent.message);
            verifyRawPayloadOffline(rawPayload, trustedRootPublicKeySpki, {
              ...options,
              transport: 'NFC',
              physicalNfcUid,
            })
              .then((result) => resolve({ kind: 'PAYLOAD', result }))
              .catch((err) => reject(mapWebNfcError(err)));
            return;
          } catch {
            // Intentar detectar registro NDEF de tipo URL / ruta pública AgroPass
          }

          const url = extractUrlFromNdefMessage(ndefEvent.message);
          if (url) {
            resolve({ kind: 'URL', url, physicalNfcUid });
            return;
          }
          reject(new Error('La etiqueta NFC no contiene un pasaporte ni URL de AgroPass 360.'));
        } catch (err) {
          reject(mapWebNfcError(err));
        }
      };

      const handleError = (): void => {
        clearTimeout(timer);
        controller.abort();
        reject(new Error('NetworkError: No se pudo leer el contenido NDEF de la etiqueta NFC.'));
      };

      controller.signal.addEventListener(
        'abort',
        () => {
          reader.removeEventListener('reading', handleReading);
          reader.removeEventListener('readingerror', handleError);
          if (timedOut) {
            reject(mapWebNfcError(null, true));
          } else if (options.signal?.aborted) {
            reject(new Error('Escaneo NFC cancelado por el usuario.'));
          }
        },
        { once: true },
      );

      reader.addEventListener('reading', handleReading, { once: true });
      reader.addEventListener('readingerror', handleError, { once: true });

      reader.scan({ signal: controller.signal }).catch((err: unknown) => {
        clearTimeout(timer);
        controller.abort();
        reject(mapWebNfcError(err, timedOut));
      });
    });
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function readAndVerifyNfcTagOnce(
  trustedRootPublicKeySpki: string,
  options: Omit<TrustChainVerificationOptions, 'physicalNfcUid'> & {
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<HybridVerificationResult> {
  const res = await scanNfcTagFlexible(trustedRootPublicKeySpki, options);
  if (res.kind === 'PAYLOAD') {
    return res.result;
  }
  throw new Error(`La etiqueta NFC contiene una URL pública (${res.url}) sin bloque AP360.1 offline.`);
}

export async function startNfcVerificationWatcher(params: {
  trustedRootPublicKeySpki: string;
  verificationOptions?: Omit<TrustChainVerificationOptions, 'physicalNfcUid'>;
  onVerified: (result: HybridVerificationResult) => void;
  onError?: (error: Error) => void;
}): Promise<{ stop: () => void }> {
  const reader = createNdefReader();
  const controller = new AbortController();

  const handleReading = (event: Event): void => {
    const ndefEvent = event as NDEFReadingEventLike;
    try {
      const physicalNfcUid = normalizeNfcUid(ndefEvent.serialNumber);
      const rawPayload = extractPayloadFromNdefMessage(ndefEvent.message);
      void verifyRawPayloadOffline(rawPayload, params.trustedRootPublicKeySpki, {
        ...params.verificationOptions,
        transport: 'NFC',
        physicalNfcUid,
      })
        .then(params.onVerified)
        .catch((err: unknown) => {
          params.onError?.(err instanceof Error ? err : new Error(String(err)));
        });
    } catch (err) {
      params.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const handleError = (): void => {
    params.onError?.(new Error('Error al leer etiqueta NFC aproximada.'));
  };

  reader.addEventListener('reading', handleReading);
  reader.addEventListener('readingerror', handleError);

  await reader.scan({ signal: controller.signal });

  return {
    stop: () => {
      controller.abort();
      reader.removeEventListener('reading', handleReading);
      reader.removeEventListener('readingerror', handleError);
    },
  };
}

// ============================================================================
// Fallback Automático a QR (Generación con qrcode + Escáner html5-qrcode)
// ============================================================================

export async function generateSignedQrDataUrl(
  envelope: SignedEventEnvelope,
  options: QrRenderOptions = {},
): Promise<{ payload: string; dataUrl: string; capacity: TagCapacityInfo }> {
  const payload = serializeEnvelopePayload(envelope);
  const dataUrl = await QRCode.toDataURL(payload, {
    errorCorrectionLevel: options.errorCorrectionLevel ?? 'M',
    margin: options.margin ?? 2,
    width: options.width ?? 320,
  });

  return {
    payload,
    dataUrl,
    capacity: measureTagCapacity(payload),
  };
}

export async function renderSignedQrToCanvas(
  canvas: HTMLCanvasElement,
  envelope: SignedEventEnvelope,
  options: QrRenderOptions = {},
): Promise<{ payload: string; capacity: TagCapacityInfo }> {
  const payload = serializeEnvelopePayload(envelope);
  await QRCode.toCanvas(canvas, payload, {
    errorCorrectionLevel: options.errorCorrectionLevel ?? 'M',
    margin: options.margin ?? 2,
    width: options.width ?? 320,
  });

  return {
    payload,
    capacity: measureTagCapacity(payload),
  };
}

export async function startQrScannerAndVerify(
  params: StartQrScannerParams,
): Promise<{ stop: () => Promise<void> }> {
  const scanner = new Html5Qrcode(params.elementId);
  let lastDecodedPayload = '';
  let lastDecodedAt = 0;
  let stopped = false;

  await scanner.start(
    { facingMode: params.facingMode ?? 'environment' },
    {
      fps: params.fps ?? 10,
      qrbox: params.qrbox ?? { width: 250, height: 250 },
    },
    (decodedText) => {
      if (stopped) return;
      const now = Date.now();
      // Evita disparos duplicados consecutivos sobre el mismo código en pantalla
      if (decodedText === lastDecodedPayload && now - lastDecodedAt < 2000) {
        return;
      }
      lastDecodedPayload = decodedText;
      lastDecodedAt = now;

      void verifyRawPayloadOffline(decodedText, params.trustedRootPublicKeySpki, {
        ...params.verificationOptions,
        transport: 'QR',
      })
        .then(params.onVerified)
        .catch((err: unknown) => {
          const detectedUrl = extractAgroPassUrl(decodedText);
          if (detectedUrl && params.onUrlDetected) {
            params.onUrlDetected(detectedUrl, decodedText);
            return;
          }
          params.onParseError?.(
            err instanceof Error ? err : new Error(String(err)),
            decodedText,
          );
        });
    },
    () => {
      // Errores de frame sin QR visible son esperados en escaneo continuo
    },
  );

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      try {
        if (scanner.isScanning) {
          await scanner.stop();
        }
      } finally {
        scanner.clear();
      }
    },
  };
}

// ============================================================================
// Emisión Híbrida Automática (NFC Nativo si existe; si no, QR inmediato)
// ============================================================================

export async function emitHybridPassport(
  params: Omit<BindAndWriteNfcParams, 'physicalNfcUid'> & {
    forceTransport?: HybridTransportMode;
    qrOptions?: QrRenderOptions;
  },
): Promise<EmitHybridPassportResult> {
  const mode: HybridTransportMode =
    params.forceTransport ?? (isWebNfcSupported() ? 'NFC' : 'QR');

  if (mode === 'NFC' && isWebNfcSupported()) {
    const nfcResult = await writeSignedEventToNfc(params);
    return {
      transport: 'NFC',
      physicalNfcUid: nfcResult.physicalNfcUid,
      payload: nfcResult.payload,
      capacity: nfcResult.capacity,
      qrDataUrl: null,
      envelope: nfcResult.envelope,
      eventRecord: nfcResult.eventRecord,
    };
  }

  // Fallback automático a QR con el mismo payload compacto firmado (nfc_uid = null)
  const { envelope, eventRecord } = await signChainedEvent({
    credentialId: params.credentialId,
    unidadId: params.unidadId,
    entidadTipo: params.entidadTipo,
    entidadId: params.entidadId,
    seq: params.seq,
    prevHash: params.prevHash,
    categoriaEvento: params.categoriaEvento,
    descripcion: params.descripcion,
    productoAplicado: params.productoAplicado,
    dosis: params.dosis,
    diasRetiro: params.diasRetiro,
    fechaEvento: params.fechaEvento,
    nfcUid: null,
    fotoSha256: params.fotoSha256,
    eventId: params.eventId,
    requireBiometric: params.requireBiometric,
  });

  const qr = await generateSignedQrDataUrl(envelope, params.qrOptions);

  return {
    transport: 'QR',
    physicalNfcUid: null,
    payload: qr.payload,
    capacity: qr.capacity,
    qrDataUrl: qr.dataUrl,
    envelope,
    eventRecord,
  };
}
