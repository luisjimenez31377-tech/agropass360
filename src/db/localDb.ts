import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

// ============================================================================
// Tipos de Dominio (Espejo estricto de src/db/schema.sql)
// ============================================================================

export type VocacionUnidad = 'AGRICOLA' | 'PECUARIA' | 'MIXTA' | 'EQUINA';
export type RolDispositivo = 'SUPER_ADMIN' | 'PRODUCTOR' | 'VETERINARIO' | 'INSPECTOR';
export type EstadoLote = 'ACTIVO' | 'COSECHADO' | 'DESPACHADO';

export const ESPECIES_PECUARIAS = [
  'BOVINO',
  'BUFALINO',
  'EQUINO',
  'PORCINO',
  'OVINO',
  'CAPRINO',
  'AVICOLA',
  'CUNICOLA',
  'APICOLA',
] as const;

export type EspeciePecuaria = (typeof ESPECIES_PECUARIAS)[number];
export type ModalidadRegistro = 'INDIVIDUAL' | 'LOTE_ANIMAL';
export type SexoAnimal = 'M' | 'H' | 'MIXTO';
export type PropositoAnimal =
  | 'LECHE'
  | 'CEBA'
  | 'CRIA'
  | 'DEPORTE'
  | 'TRABAJO'
  | 'POSTURA'
  | 'MIEL';
export type EstadoSanitario = 'APTO' | 'EN_RETIRO' | 'CUARENTENA';
export type EntidadTrazabilidad = 'LOTE' | 'ANIMAL';
export type EntidadMultimedia = 'LOTE' | 'ANIMAL' | 'EVENTO';
export type CategoriaEvento =
  | 'VACUNA'
  | 'DESPARASITACION'
  | 'HERRAJE'
  | 'COSECHA'
  | 'INSUMO'
  | 'MOVILIZACION';
export type OperacionSync = 'INSERT' | 'UPDATE';
export type EstadoSync = 'PENDING' | 'SYNCED' | 'ERROR';
export type EstadoSubidaMedia = 'LOCAL_INDEXEDDB' | 'SYNCED_R2' | 'ERROR';
export type EstadoSuscripcion = 'ACTIVA' | 'PENDIENTE' | 'SUSPENDIDA' | 'CANCELADA';
export type SigningAlgorithm = 'Ed25519' | 'ECDSA-P256';

export interface UnidadProduccionRecord {
  id: string;
  nombre: string;
  codigo_estado: string;
  municipio: string;
  vocacion: VocacionUnidad;
  propietario_nombre: string;
  created_at: string;
  updated_at: string;
}

export interface CredencialDispositivoRecord {
  credential_id: string;
  unidad_id: string | null;
  rol: RolDispositivo;
  titular_nombre: string;
  registro_colegio: string | null;
  public_key_spki: string;
  delegation_cert: string;
  expires_at: string;
  revoked: 0 | 1;
  created_at: string;
}

export interface LoteCultivoRecord {
  id: string;
  unidad_id: string;
  codigo_lote: string;
  nfc_uid: string | null;
  rubro: string;
  variedad: string | null;
  superficie_ha: number;
  fecha_siembra: string;
  fecha_cosecha_estimada: string | null;
  estado_lote: EstadoLote;
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
  ultimo_hash: string;
  seq_actual: number;
  created_at: string;
  updated_at: string;
}

export interface AnimalRecord {
  id: string;
  unidad_id: string;
  especie: EspeciePecuaria;
  modalidad_registro: ModalidadRegistro;
  identificador_visual: string;
  nfc_uid: string | null;
  nombre: string | null;
  raza: string;
  sexo: SexoAnimal | null;
  fecha_nacimiento: string | null;
  proposito: PropositoAnimal;
  peso_actual_kg: number | null;
  metadatos_especie: string | null; // JSON serializado
  estado_sanitario: EstadoSanitario;
  fecha_fin_retiro: string | null;
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
  ultimo_hash: string;
  seq_actual: number;
  created_at: string;
  updated_at: string;
}

export interface EventoTrazabilidadRecord {
  event_id: string;
  unidad_id: string;
  credential_id: string;
  entidad_tipo: EntidadTrazabilidad;
  entidad_id: string;
  seq: number;
  prev_hash: string;
  event_hash: string;
  categoria_evento: CategoriaEvento;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  firma_hardware: string;
  fecha_evento: string;
  created_at: string;
}

export interface ColaSincronizacionRecord {
  event_id: string;
  tabla_destino: string;
  operacion: OperacionSync;
  payload_cbor_b64: string;
  firma_hardware: string;
  status: EstadoSync;
  intentos: number;
  created_at: string;
}

export interface EvidenciaMultimediaRecord {
  id: string;
  unidad_id: string;
  entidad_tipo: EntidadMultimedia;
  entidad_id: string;
  formato: 'image/webp';
  peso_bytes: number;
  foto_sha256: string;
  url_r2: string | null;
  /** Alias sincronizado con url_r2 devuelto por /api/upload-media */
  url_nube?: string | null;
  estado_subida: EstadoSubidaMedia;
  created_at: string;
  /** Binario WebP almacenado localmente en IndexedDB para operación 100 % offline */
  blob?: Blob;
}

export interface ConfiguracionSistemaRecord {
  clave: string;
  valor: string;
  updated_by: string | null;
  updated_at: string;
}

export interface PlanSuscripcionRecord {
  id: string;
  nombre: string;
  descripcion: string | null;
  precio_usd: number;
  es_gratuito: 0 | 1;
  max_registros: number | null;
  activo: 0 | 1;
  orden: number;
  created_at: string;
  updated_at: string;
}

export interface SuscripcionUnidadRecord {
  id: string;
  unidad_id: string;
  plan_id: string;
  estado: EstadoSuscripcion;
  monto_usd: number;
  tasa_bcv_aplicada: number | null;
  monto_bs: number | null;
  fecha_inicio: string;
  fecha_fin: string | null;
  created_at: string;
  updated_at: string;
}

export type BiometricModality = 'FINGERPRINT' | 'FACE_ID';

export interface BiometriaEnroladaRecord {
  id: string; // `${email.toLowerCase()}::${modality}`
  email: string;
  credential_id: string;
  nombre: string;
  rol: 'PRODUCTOR' | 'INSPECTOR' | 'SUPER_ADMIN';
  unidad_id: string;
  modality: BiometricModality;
  encrypted_payload_b64: string;
  iv_b64: string;
  template_sha256: string;
  webauthn_credential_id: string | null;
  enrolled_online_at: string;
  synced_to_server: 0 | 1;
}

export interface KeystoreEntryRecord {
  id: string;
  kind: 'DEVICE' | 'LOCAL_ROOT' | 'BIOMETRIC_VAULT';
  algorithm: SigningAlgorithm | 'AES-GCM-256';
  privateKey: CryptoKey; // extractable: false (clonado estructurado en IndexedDB)
  publicKey: CryptoKey;
  publicKeySpki: string;
  webAuthnCredentialId: string | null;
  webAuthnMode: 'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL';
  created_at: string;
}

// ============================================================================
// Esquema IndexedDB (idb)
// ============================================================================

export interface AgroPassDBSchema extends DBSchema {
  unidades_produccion: {
    key: string;
    value: UnidadProduccionRecord;
    indexes: {
      'by-estado': string;
    };
  };
  credenciales_dispositivo: {
    key: string;
    value: CredencialDispositivoRecord;
    indexes: {
      'by-unidad': string;
      'by-rol': RolDispositivo;
    };
  };
  lotes_cultivo: {
    key: string;
    value: LoteCultivoRecord;
    indexes: {
      'by-unidad': string;
      'by-nfc': string;
    };
  };
  animales: {
    key: string;
    value: AnimalRecord;
    indexes: {
      'by-unidad': string;
      'by-especie': EspeciePecuaria;
      'by-nfc': string;
    };
  };
  eventos_trazabilidad: {
    key: string;
    value: EventoTrazabilidadRecord;
    indexes: {
      'by-entidad': [EntidadTrazabilidad, string];
      'by-unidad': string;
    };
  };
  cola_sincronizacion: {
    key: string;
    value: ColaSincronizacionRecord;
    indexes: {
      'by-status': EstadoSync;
      'by-created': string;
    };
  };
  evidencias_multimedia: {
    key: string;
    value: EvidenciaMultimediaRecord;
    indexes: {
      'by-entidad': [EntidadMultimedia, string];
      'by-sha256': string;
      'by-estado': EstadoSubidaMedia;
    };
  };
  configuracion_sistema: {
    key: string;
    value: ConfiguracionSistemaRecord;
  };
  planes_suscripcion: {
    key: string;
    value: PlanSuscripcionRecord;
    indexes: {
      'by-orden': number;
    };
  };
  suscripciones_unidad: {
    key: string;
    value: SuscripcionUnidadRecord;
    indexes: {
      'by-unidad': string;
      'by-estado': EstadoSuscripcion;
    };
  };
  keystore_local: {
    key: string;
    value: KeystoreEntryRecord;
  };
  biometria_enrolada: {
    key: string;
    value: BiometriaEnroladaRecord;
    indexes: {
      'by-email': string;
      'by-modality': BiometricModality;
    };
  };
}

// ============================================================================
// Generador UUIDv7 (RFC 9562 — Ordenable cronológicamente y monotónico)
// ============================================================================

let lastUuidTimestamp = 0;
let lastUuidSeq = 0;

export function generateUUIDv7(nowMs: number = Date.now()): string {
  let ts = Math.floor(nowMs);
  const randomBytes = new Uint8Array(10);
  crypto.getRandomValues(randomBytes);

  if (ts <= lastUuidTimestamp) {
    ts = lastUuidTimestamp;
    lastUuidSeq = (lastUuidSeq + 1) & 0x0fff;
    if (lastUuidSeq === 0) {
      ts += 1;
      lastUuidTimestamp = ts;
    }
  } else {
    lastUuidTimestamp = ts;
    lastUuidSeq = ((randomBytes[0] & 0x0f) << 8) | randomBytes[1];
  }

  const bytes = new Uint8Array(16);

  // 48 bits de timestamp Unix en milisegundos (big-endian)
  bytes[0] = Math.floor(ts / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(ts / 0x100000000) & 0xff;
  bytes[2] = (ts >>> 24) & 0xff;
  bytes[3] = (ts >>> 16) & 0xff;
  bytes[4] = (ts >>> 8) & 0xff;
  bytes[5] = ts & 0xff;

  // 4 bits versión (0x7) + 12 bits secuencia monotónica (rand_a)
  bytes[6] = 0x70 | ((lastUuidSeq >>> 8) & 0x0f);
  bytes[7] = lastUuidSeq & 0xff;

  // 2 bits variante RFC 4122 (0b10) + 62 bits aleatorios CSPRNG (rand_b)
  bytes[8] = 0x80 | (randomBytes[2] & 0x3f);
  bytes[9] = randomBytes[3];
  bytes[10] = randomBytes[4];
  bytes[11] = randomBytes[5];
  bytes[12] = randomBytes[6];
  bytes[13] = randomBytes[7];
  bytes[14] = randomBytes[8];
  bytes[15] = randomBytes[9];

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ============================================================================
// Inicialización de Base de Datos Local y Datos Semilla
// ============================================================================

export const DB_NAME = 'agropass360_local_db';
export const DB_VERSION = 2;

export const SEED_SUPER_ADMIN_ID = 'super-admin-local-001';
export const SEED_PLAN_SEMILLA_ID = 'plan-semilla';

let dbPromise: Promise<IDBPDatabase<AgroPassDBSchema>> | null = null;
let seeded = false;

export async function getLocalDb(): Promise<IDBPDatabase<AgroPassDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<AgroPassDBSchema>(DB_NAME, DB_VERSION, {
      blocking(_currentVersion, _blockedVersion, event) {
        (event.target as IDBDatabase | null)?.close();
        dbPromise = null;
      },
      upgrade(db) {
        if (!db.objectStoreNames.contains('unidades_produccion')) {
          const store = db.createObjectStore('unidades_produccion', { keyPath: 'id' });
          store.createIndex('by-estado', 'codigo_estado');
        }

        if (!db.objectStoreNames.contains('credenciales_dispositivo')) {
          const store = db.createObjectStore('credenciales_dispositivo', {
            keyPath: 'credential_id',
          });
          store.createIndex('by-unidad', 'unidad_id');
          store.createIndex('by-rol', 'rol');
        }

        if (!db.objectStoreNames.contains('lotes_cultivo')) {
          const store = db.createObjectStore('lotes_cultivo', { keyPath: 'id' });
          store.createIndex('by-unidad', 'unidad_id');
          store.createIndex('by-nfc', 'nfc_uid', { unique: true });
        }

        if (!db.objectStoreNames.contains('animales')) {
          const store = db.createObjectStore('animales', { keyPath: 'id' });
          store.createIndex('by-unidad', 'unidad_id');
          store.createIndex('by-especie', 'especie');
          store.createIndex('by-nfc', 'nfc_uid', { unique: true });
        }

        if (!db.objectStoreNames.contains('eventos_trazabilidad')) {
          const store = db.createObjectStore('eventos_trazabilidad', {
            keyPath: 'event_id',
          });
          store.createIndex('by-entidad', ['entidad_tipo', 'entidad_id']);
          store.createIndex('by-unidad', 'unidad_id');
        }

        if (!db.objectStoreNames.contains('cola_sincronizacion')) {
          const store = db.createObjectStore('cola_sincronizacion', {
            keyPath: 'event_id',
          });
          store.createIndex('by-status', 'status');
          store.createIndex('by-created', 'created_at');
        }

        if (!db.objectStoreNames.contains('evidencias_multimedia')) {
          const store = db.createObjectStore('evidencias_multimedia', { keyPath: 'id' });
          store.createIndex('by-entidad', ['entidad_tipo', 'entidad_id']);
          store.createIndex('by-sha256', 'foto_sha256');
          store.createIndex('by-estado', 'estado_subida');
        }

        if (!db.objectStoreNames.contains('configuracion_sistema')) {
          db.createObjectStore('configuracion_sistema', { keyPath: 'clave' });
        }

        if (!db.objectStoreNames.contains('planes_suscripcion')) {
          const store = db.createObjectStore('planes_suscripcion', { keyPath: 'id' });
          store.createIndex('by-orden', 'orden');
        }

        if (!db.objectStoreNames.contains('suscripciones_unidad')) {
          const store = db.createObjectStore('suscripciones_unidad', { keyPath: 'id' });
          store.createIndex('by-unidad', 'unidad_id');
          store.createIndex('by-estado', 'estado');
        }

        if (!db.objectStoreNames.contains('keystore_local')) {
          db.createObjectStore('keystore_local', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('biometria_enrolada')) {
          const store = db.createObjectStore('biometria_enrolada', { keyPath: 'id' });
          store.createIndex('by-email', 'email');
          store.createIndex('by-modality', 'modality');
        }
      },
    });
  }

  const db = await dbPromise;
  if (!seeded) {
    await seedInitialData(db);
    seeded = true;
  }
  return db;
}

export async function seedInitialData(
  dbInstance?: IDBPDatabase<AgroPassDBSchema>,
): Promise<void> {
  const db = dbInstance ?? (await getLocalDb());
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const tx = db.transaction(
    ['planes_suscripcion', 'configuracion_sistema', 'credenciales_dispositivo'],
    'readwrite',
  );

  const planesStore = tx.objectStore('planes_suscripcion');
  const existingPlan = await planesStore.get(SEED_PLAN_SEMILLA_ID);
  if (!existingPlan) {
    await planesStore.put({
      id: SEED_PLAN_SEMILLA_ID,
      nombre: 'Plan Semilla',
      descripcion: 'Plan inicial gratuito $0 para despliegue y operación en campo.',
      precio_usd: 0,
      es_gratuito: 1,
      max_registros: null,
      activo: 1,
      orden: 1,
      created_at: now,
      updated_at: now,
    });
  }

  const configStore = tx.objectStore('configuracion_sistema');
  const defaultConfigs: ConfiguracionSistemaRecord[] = [
    {
      clave: 'monetizacion_activa',
      valor: '0',
      updated_by: SEED_SUPER_ADMIN_ID,
      updated_at: now,
    },
    {
      clave: 'cobro_activo',
      valor: '0',
      updated_by: SEED_SUPER_ADMIN_ID,
      updated_at: now,
    },
    {
      clave: 'tasa_bcv_usd',
      valor: '0',
      updated_by: SEED_SUPER_ADMIN_ID,
      updated_at: now,
    },
    {
      clave: 'tasa_bcv_fecha',
      valor: now,
      updated_by: SEED_SUPER_ADMIN_ID,
      updated_at: now,
    },
  ];

  for (const item of defaultConfigs) {
    const existing = await configStore.get(item.clave);
    if (!existing) {
      await configStore.put(item);
    }
  }

  const credStore = tx.objectStore('credenciales_dispositivo');
  const existingAdmin = await credStore.get(SEED_SUPER_ADMIN_ID);
  if (!existingAdmin) {
    await credStore.put({
      credential_id: SEED_SUPER_ADMIN_ID,
      unidad_id: null,
      rol: 'SUPER_ADMIN',
      titular_nombre: 'Super Admin Local (AgroPass 360)',
      registro_colegio: null,
      public_key_spki: '',
      delegation_cert: '',
      expires_at: expiresAt,
      revoked: 0,
      created_at: now,
    });
  }

  await tx.done;
}

// ============================================================================
// Helpers de Acceso Local (Configuración, Cola Sync, Eventos y Multimedia)
// ============================================================================

export async function getConfigValue(clave: string): Promise<string | null> {
  const db = await getLocalDb();
  const record = await db.get('configuracion_sistema', clave);
  return record ? record.valor : null;
}

export async function setConfigValue(
  clave: string,
  valor: string,
  updatedBy: string | null = SEED_SUPER_ADMIN_ID,
): Promise<ConfiguracionSistemaRecord> {
  const db = await getLocalDb();
  const record: ConfiguracionSistemaRecord = {
    clave,
    valor,
    updated_by: updatedBy,
    updated_at: new Date().toISOString(),
  };
  await db.put('configuracion_sistema', record);
  return record;
}

export async function enqueueSyncItem(
  item: Omit<ColaSincronizacionRecord, 'status' | 'intentos' | 'created_at'> & {
    created_at?: string;
  },
): Promise<ColaSincronizacionRecord> {
  const db = await getLocalDb();
  const record: ColaSincronizacionRecord = {
    ...item,
    status: 'PENDING',
    intentos: 0,
    created_at: item.created_at ?? new Date().toISOString(),
  };
  await db.put('cola_sincronizacion', record);
  return record;
}

export async function getPendingSyncItems(): Promise<ColaSincronizacionRecord[]> {
  const db = await getLocalDb();
  return db.getAllFromIndex('cola_sincronizacion', 'by-status', 'PENDING');
}

export async function updateSyncItemStatus(
  eventId: string,
  status: EstadoSync,
  incrementAttempts = false,
): Promise<void> {
  const db = await getLocalDb();
  const tx = db.transaction('cola_sincronizacion', 'readwrite');
  const existing = await tx.store.get(eventId);
  if (existing) {
    existing.status = status;
    if (incrementAttempts) {
      existing.intentos += 1;
    }
    await tx.store.put(existing);
  }
  await tx.done;
}

export async function getEventsForEntity(
  entidadTipo: EntidadTrazabilidad,
  entidadId: string,
): Promise<EventoTrazabilidadRecord[]> {
  const db = await getLocalDb();
  const events = await db.getAllFromIndex('eventos_trazabilidad', 'by-entidad', [
    entidadTipo,
    entidadId,
  ]);
  return events.sort((a, b) => a.seq - b.seq);
}

export async function getLatestEventForEntity(
  entidadTipo: EntidadTrazabilidad,
  entidadId: string,
): Promise<EventoTrazabilidadRecord | null> {
  const events = await getEventsForEntity(entidadTipo, entidadId);
  return events.length > 0 ? events[events.length - 1] : null;
}

export async function saveEvidenciaLocal(
  record: EvidenciaMultimediaRecord,
): Promise<EvidenciaMultimediaRecord> {
  const db = await getLocalDb();
  await db.put('evidencias_multimedia', record);
  return record;
}

export async function getEvidenciaById(
  id: string,
): Promise<EvidenciaMultimediaRecord | undefined> {
  const db = await getLocalDb();
  return db.get('evidencias_multimedia', id);
}

export async function getEvidenciasByEntity(
  entidadTipo: EntidadMultimedia,
  entidadId: string,
): Promise<EvidenciaMultimediaRecord[]> {
  const db = await getLocalDb();
  return db.getAllFromIndex('evidencias_multimedia', 'by-entidad', [
    entidadTipo,
    entidadId,
  ]);
}

export async function getPendingEvidenciasLocal(
  includeErrored = true,
): Promise<EvidenciaMultimediaRecord[]> {
  const db = await getLocalDb();
  const localPending = await db.getAllFromIndex(
    'evidencias_multimedia',
    'by-estado',
    'LOCAL_INDEXEDDB',
  );
  if (!includeErrored) {
    return localPending;
  }
  const errored = await db.getAllFromIndex('evidencias_multimedia', 'by-estado', 'ERROR');
  return [...localPending, ...errored].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
}

export async function markEvidenciaSynced(
  id: string,
  urlNube: string,
): Promise<void> {
  const db = await getLocalDb();
  const tx = db.transaction('evidencias_multimedia', 'readwrite');
  const existing = await tx.store.get(id);
  if (existing) {
    existing.url_r2 = urlNube;
    existing.url_nube = urlNube;
    existing.estado_subida = 'SYNCED_R2';
    await tx.store.put(existing);
  }
  await tx.done;
}

export async function markEvidenciaError(id: string): Promise<void> {
  const db = await getLocalDb();
  const tx = db.transaction('evidencias_multimedia', 'readwrite');
  const existing = await tx.store.get(id);
  if (existing && existing.estado_subida !== 'SYNCED_R2') {
    existing.estado_subida = 'ERROR';
    await tx.store.put(existing);
  }
  await tx.done;
}

export async function saveBiometriaEnrolada(
  record: BiometriaEnroladaRecord,
): Promise<BiometriaEnroladaRecord> {
  const db = await getLocalDb();
  await db.put('biometria_enrolada', record);
  return record;
}

export async function getAllBiometriasEnroladas(): Promise<BiometriaEnroladaRecord[]> {
  try {
    const db = await getLocalDb();
    if (!db.objectStoreNames.contains('biometria_enrolada')) return [];
    return await db.getAll('biometria_enrolada');
  } catch {
    return [];
  }
}

export async function getBiometriasByEmail(
  identifier: string,
): Promise<BiometriaEnroladaRecord[]> {
  try {
    const normalized = identifier.trim().toLowerCase();
    if (!normalized) return [];
    const db = await getLocalDb();
    if (!db.objectStoreNames.contains('biometria_enrolada')) return [];
    const exact = await db.getAllFromIndex('biometria_enrolada', 'by-email', normalized);
    if (exact.length > 0) return exact;

    // Respaldo tolerante para username / email normalizado (ej. 'luistech' o prefijo de correo)
    const all = await db.getAll('biometria_enrolada');
    return all.filter((rec) => {
      const recEmail = rec.email.trim().toLowerCase();
      const recUser = recEmail.includes('@') ? recEmail.split('@')[0] : recEmail;
      return (
        recEmail === normalized ||
        recUser === normalized ||
        rec.credential_id.trim().toLowerCase() === normalized
      );
    });
  } catch {
    return [];
  }
}

export async function getBiometriasByModality(
  modality: BiometricModality,
): Promise<BiometriaEnroladaRecord[]> {
  const db = await getLocalDb();
  return db.getAllFromIndex('biometria_enrolada', 'by-modality', modality);
}

export async function deleteBiometriaEnrolada(id: string): Promise<void> {
  const db = await getLocalDb();
  await db.delete('biometria_enrolada', id);
}
