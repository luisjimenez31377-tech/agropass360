import {
  getOrCreateLocalRootAuthority,
  issueLocalDelegationCertificate,
  registerWebAuthnDeviceCredential,
} from '../crypto/offlineSecurity';
import {
  generateUUIDv7,
  getConfigValue,
  getLocalDb,
  SEED_SUPER_ADMIN_ID,
  setConfigValue,
  type EspeciePecuaria,
  type RolDispositivo,
  type UnidadProduccionRecord,
} from '../db/localDb';
import {
  getSyncQueueStats,
  isNavigatorOnline,
  runDeltaSync,
  syncTasaBcvOfflineSafe,
  type SyncRunResult,
} from '../sync/syncEngine';

export type AppTab =
  | 'panel'
  | 'registro'
  | 'auditoria'
  | 'vitrina'
  | 'ordenes'
  | 'favoritos'
  | 'perfil'
  | 'admin'
  | 'pqc';
export type DemoRoleProfile = 'PRODUCTOR' | 'INSPECTOR' | 'SUPER_ADMIN';
export type EntityType = 'FINCA' | 'AGROINDUSTRIA' | 'COMPRADOR';
export type PlanTier =
  | 'SEMILLA'
  | 'FINCA_PRO'
  | 'HACIENDA_ULTRA'
  | 'AGROINDUSTRIA_B2B'
  | 'GRATIS_COMPRADOR';
export type TeamRole = 'PROPIETARIO' | 'VETERINARIO' | 'CAPORAL';
export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';

export type KybStatus = 'NO_ENVIADO' | 'PENDIENTE' | 'APROBADO' | 'RECHAZADO';

export interface ActiveSession {
  email: string;
  nombre: string;
  telefono?: string;
  finca?: string;
  ubicacion?: string;
  correoContacto?: string;
  sitioWeb?: string;
  descripcionEmpresa?: string;
  empresaSlug?: string;
  logoEmpresaUrl?: string;
  rolUnidad?: string;
  latitud?: number | null;
  longitud?: number | null;
  ubicacionPublica?: boolean;
  entityType?: EntityType;
  planTier?: PlanTier;
  farmOwnerId?: string | null;
  teamRole?: TeamRole | null;
  subscriptionCycle?: BillingCycle | null;
  subscriptionExpiresAt?: string | null;
  promoMonthsUsed?: number;
  codigoSanitario?: string;
  rif?: string;
  sectorIndustrial?: string;
  kybStatus?: KybStatus;
  kybRif?: string | null;
  kybRunoppaUrl?: string | null;
  kybHierroUrl?: string | null;
  kybNotas?: string | null;
  rol: DemoRoleProfile;
  credentialId: string;
  unidadId: string;
  provider: 'LOCAL' | 'GOOGLE' | 'BIOMETRIC';
  authenticatedAt: string;
}

const SESSION_STORAGE_KEY = 'agropass360_active_session_v1';

export function getActiveSession(): ActiveSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveSession;
    if (!parsed?.email || !parsed?.credentialId || !parsed?.rol) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildAuthHeaders(
  session?: ActiveSession | null,
  extra?: Record<string, string>,
): Record<string, string> {
  const active = session ?? appState.currentSession ?? getActiveSession();
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (!active) return headers;

  headers['X-User-Email'] = active.email;
  headers['X-Actor-Email'] = active.email;
  if (active.credentialId) {
    headers['X-User-Id'] = active.credentialId;
  }
  if (active.nombre) {
    headers['X-User-Name'] = active.nombre;
  }
  try {
    const tokenPayload = JSON.stringify({
      email: active.email,
      usuario_id: active.credentialId,
      username: active.nombre,
    });
    const encoded = btoa(unescape(encodeURIComponent(tokenPayload)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    headers['Authorization'] = `Bearer ${encoded}`;
  } catch {
    // fallback to header-based identity
  }
  return headers;
}

export function saveActiveSession(
  session: ActiveSession,
  options?: { preserveTab?: boolean },
): void {
  const prevEmail = (appState.currentSession?.email ?? getActiveSession()?.email ?? '')
    .trim()
    .toLowerCase();
  const nextEmail = session.email.trim().toLowerCase();
  if (prevEmail && prevEmail !== nextEmail) {
    try {
      sessionStorage.clear();
    } catch {
      // ignore
    }
    appState.activeUnidadId = session.unidadId || '';
    appState.pendingAuditPayload = '';
    appState.lastSyncResult = null;
  }
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  applySessionToState(session, options);
}

export function updateActiveSession(patch: Partial<ActiveSession>): ActiveSession | null {
  const current = appState.currentSession ?? getActiveSession();
  if (!current) return null;
  const merged: ActiveSession = { ...current, ...patch };
  saveActiveSession(merged, { preserveTab: true });
  return merged;
}

export async function hydrateSessionProfileFromTurso(
  session?: ActiveSession | null,
): Promise<ActiveSession | null> {
  const active = session ?? appState.currentSession ?? getActiveSession();
  if (!active || !active.email || !isEffectivelyOnline()) return active ?? null;

  try {
    const res = await fetch(`/api/empresa?email=${encodeURIComponent(active.email)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'X-User-Email': active.email,
        'X-User-Id': active.credentialId,
      },
    });
    if (!res.ok) return active;
    const payload = (await res.json()) as {
      ok?: boolean;
      found?: boolean;
      empresa?: {
        nombre?: string | null;
        finca?: string | null;
        ubicacion?: string | null;
        telefono?: string | null;
        correo_contacto?: string | null;
        sitio_web?: string | null;
        descripcion_empresa?: string | null;
        empresa_slug?: string | null;
        logo_empresa_url?: string | null;
        rol_unidad?: string | null;
        unidad_id?: string | null;
        latitud?: number | null;
        longitud?: number | null;
        latitude?: number | null;
        longitude?: number | null;
        ubicacion_publica?: number | null;
        entity_type?: EntityType | null;
        plan_tier?: PlanTier | null;
        codigo_sanitario?: string | null;
        rif?: string | null;
        sector_industrial?: string | null;
        subscription_cycle?: BillingCycle | null;
        subscription_expires_at?: string | null;
        promo_months_used?: number | null;
        farm_owner_id?: string | null;
        team_role?: TeamRole | null;
        kyb_status?: KybStatus | null;
        kyb_rif?: string | null;
        kyb_runoppa_url?: string | null;
        kyb_hierro_url?: string | null;
        kyb_notas?: string | null;
      } | null;
    };

    if (!payload.ok || !payload.found || !payload.empresa) {
      return active;
    }

    const e = payload.empresa;
    const lat =
      typeof e.latitud === 'number' && Number.isFinite(e.latitud)
        ? e.latitud
        : typeof e.latitude === 'number' && Number.isFinite(e.latitude)
          ? e.latitude
          : (active.latitud ?? null);
    const lng =
      typeof e.longitud === 'number' && Number.isFinite(e.longitud)
        ? e.longitud
        : typeof e.longitude === 'number' && Number.isFinite(e.longitude)
          ? e.longitude
          : (active.longitud ?? null);

    return updateActiveSession({
      nombre: e.nombre || active.nombre,
      finca: e.finca ?? active.finca,
      ubicacion: e.ubicacion ?? active.ubicacion,
      telefono: e.telefono ?? active.telefono,
      correoContacto: e.correo_contacto ?? active.correoContacto,
      sitioWeb: e.sitio_web ?? active.sitioWeb,
      descripcionEmpresa: e.descripcion_empresa ?? active.descripcionEmpresa,
      empresaSlug: e.empresa_slug ?? active.empresaSlug,
      logoEmpresaUrl: e.logo_empresa_url ?? active.logoEmpresaUrl,
      rolUnidad: e.rol_unidad ?? active.rolUnidad,
      unidadId: e.unidad_id || active.unidadId,
      latitud: lat,
      longitud: lng,
      ubicacionPublica:
        e.ubicacion_publica !== undefined && e.ubicacion_publica !== null
          ? Number(e.ubicacion_publica) === 1
          : active.ubicacionPublica,
      entityType: e.entity_type ?? active.entityType,
      planTier: e.plan_tier ?? active.planTier,
      farmOwnerId: e.farm_owner_id !== undefined ? e.farm_owner_id : (active.farmOwnerId ?? null),
      teamRole: e.team_role !== undefined ? e.team_role : (active.teamRole ?? null),
      subscriptionCycle: e.subscription_cycle ?? active.subscriptionCycle ?? null,
      subscriptionExpiresAt: e.subscription_expires_at ?? active.subscriptionExpiresAt ?? null,
      promoMonthsUsed:
        typeof e.promo_months_used === 'number'
          ? e.promo_months_used
          : (active.promoMonthsUsed ?? 0),
      codigoSanitario: e.codigo_sanitario ?? active.codigoSanitario,
      rif: e.rif ?? active.rif,
      sectorIndustrial: e.sector_industrial ?? active.sectorIndustrial,
      kybStatus: e.kyb_status ?? active.kybStatus ?? 'NO_ENVIADO',
      kybRif: e.kyb_rif !== undefined ? e.kyb_rif : (active.kybRif ?? null),
      kybRunoppaUrl: e.kyb_runoppa_url !== undefined ? e.kyb_runoppa_url : (active.kybRunoppaUrl ?? null),
      kybHierroUrl: e.kyb_hierro_url !== undefined ? e.kyb_hierro_url : (active.kybHierroUrl ?? null),
      kybNotas: e.kyb_notas !== undefined ? e.kyb_notas : (active.kybNotas ?? null),
    });
  } catch {
    return active;
  }
}

export function clearActiveSession(): void {
  localStorage.removeItem(SESSION_STORAGE_KEY);
  try {
    // Limpiar cualquier clave temporal de sesión o caché de perfil/dashboard sin borrar cuentas demo locales
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith('agropass360_cache_') ||
        k.startsWith('agropass360_profile_') ||
        k.startsWith('agropass360_dashboard_') ||
        k.startsWith('agropass360_draft_')
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
  } catch {
    // ignore storage errors
  }
  appState.currentSession = null;
  appState.role = 'PRODUCTOR';
  appState.activeCredentialId = '';
  appState.activeUnidadId = '';
  appState.pendingAuditPayload = '';
  appState.lastSyncResult = null;
  appState.activeTab = 'panel';
  notifyState();
}

export function applySessionToState(
  session: ActiveSession,
  options?: { preserveTab?: boolean },
): void {
  appState.currentSession = session;
  appState.role = session.rol;
  appState.activeCredentialId = session.credentialId;
  if (session.unidadId) {
    appState.activeUnidadId = session.unidadId;
  }
  if (!options?.preserveTab) {
    if (session.rol === 'SUPER_ADMIN') {
      appState.activeTab = 'admin';
    } else if (session.entityType === 'COMPRADOR') {
      appState.activeTab = 'vitrina';
    } else if (session.rol === 'INSPECTOR') {
      appState.activeTab = 'auditoria';
    } else {
      appState.activeTab = 'panel';
    }
  }
  notifyState();
}

export interface ToastItem {
  id: string;
  kind: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

export interface SpeciesMeta {
  code: EspeciePecuaria;
  label: string;
  icon: string;
  defaultMode: 'INDIVIDUAL' | 'LOTE_ANIMAL';
  metaPlaceholder: string;
  metaFields: Array<{ key: string; label: string; placeholder: string }>;
}

export const SPECIES_CATALOG: SpeciesMeta[] = [
  {
    code: 'BOVINO',
    label: 'Bovino',
    icon: '🐄',
    defaultMode: 'INDIVIDUAL',
    metaPlaceholder: 'Hierro, potrero, producción láctea',
    metaFields: [
      { key: 'potrero', label: 'Potrero / Lote', placeholder: 'Potrero Norte 4' },
      { key: 'hierro', label: 'Hierro / Marca', placeholder: 'SR-VE' },
    ],
  },
  {
    code: 'BUFALINO',
    label: 'Bufalino',
    icon: '🐃',
    defaultMode: 'INDIVIDUAL',
    metaPlaceholder: 'Módulo de ordeño, registro genealógico',
    metaFields: [
      { key: 'modulo', label: 'Módulo / Caño', placeholder: 'Módulo Apure 2' },
      { key: 'litros_dia', label: 'Litros / día', placeholder: '8.5' },
    ],
  },
  {
    code: 'EQUINO',
    label: 'Equino',
    icon: '🐎',
    defaultMode: 'INDIVIDUAL',
    metaPlaceholder: 'Caballeriza, disciplina, microchip',
    metaFields: [
      { key: 'caballeriza', label: 'Caballeriza', placeholder: 'Box #12' },
      { key: 'disciplina', label: 'Disciplina', placeholder: 'Coleo / Trabajo' },
    ],
  },
  {
    code: 'PORCINO',
    label: 'Porcino',
    icon: '🐖',
    defaultMode: 'LOTE_ANIMAL',
    metaPlaceholder: 'Camada, nave, cantidad',
    metaFields: [
      { key: 'cantidad_lote', label: 'Cantidad en lote', placeholder: '24' },
      { key: 'nave', label: 'Nave / Corral', placeholder: 'Nave Ceba 3' },
    ],
  },
  {
    code: 'OVINO',
    label: 'Ovino',
    icon: '🐑',
    defaultMode: 'LOTE_ANIMAL',
    metaPlaceholder: 'Rebaño, cantidad, esquema sanitario',
    metaFields: [
      { key: 'cantidad_lote', label: 'Cabezas en lote', placeholder: '40' },
      { key: 'corral', label: 'Corral', placeholder: 'Aprisco Sur' },
    ],
  },
  {
    code: 'CAPRINO',
    label: 'Caprino',
    icon: '🐐',
    defaultMode: 'INDIVIDUAL',
    metaPlaceholder: 'Aprisco, línea láctea',
    metaFields: [
      { key: 'aprisco', label: 'Aprisco', placeholder: 'Aprisco Lara 1' },
      { key: 'litros_dia', label: 'Litros / día', placeholder: '2.8' },
    ],
  },
  {
    code: 'AVICOLA',
    label: 'Avícola',
    icon: '🐓',
    defaultMode: 'LOTE_ANIMAL',
    metaPlaceholder: 'Galpón, número de aves, línea genética',
    metaFields: [
      { key: 'galpon', label: 'Galpón', placeholder: 'Galpón B-02' },
      { key: 'cantidad_lote', label: 'Cantidad de aves', placeholder: '2500' },
    ],
  },
  {
    code: 'CUNICOLA',
    label: 'Cunícola',
    icon: '🐇',
    defaultMode: 'LOTE_ANIMAL',
    metaPlaceholder: 'Jaula/módulo, camada, cantidad',
    metaFields: [
      { key: 'modulo_jaula', label: 'Módulo / Jaulas', placeholder: 'Bloque C-4' },
      { key: 'cantidad_lote', label: 'Ejemplares', placeholder: '60' },
    ],
  },
  {
    code: 'APICOLA',
    label: 'Apícola',
    icon: '🐝',
    defaultMode: 'LOTE_ANIMAL',
    metaPlaceholder: 'Apiario, colmenas, floración',
    metaFields: [
      { key: 'apiario', label: 'Apiario', placeholder: 'Apiario Sierra Nevada' },
      { key: 'colmenas', label: 'Nro. colmenas', placeholder: '18' },
    ],
  },
];

export const ESTADOS_VENEZUELA = [
  { code: 'VE-G', name: 'Carabobo' },
  { code: 'VE-J', name: 'Guárico' },
  { code: 'VE-V', name: 'Zulia' },
  { code: 'VE-E', name: 'Barinas' },
  { code: 'VE-P', name: 'Portuguesa' },
  { code: 'VE-K', name: 'Lara' },
  { code: 'VE-C', name: 'Apure' },
  { code: 'VE-L', name: 'Mérida' },
  { code: 'VE-S', name: 'Táchira' },
  { code: 'VE-D', name: 'Aragua' },
  { code: 'VE-N', name: 'Monagas' },
  { code: 'VE-B', name: 'Anzoátegui' },
  { code: 'VE-U', name: 'Yaracuy' },
  { code: 'VE-H', name: 'Cojedes' },
  { code: 'VE-I', name: 'Falcón' },
  { code: 'VE-T', name: 'Trujillo' },
];

export interface AppState {
  currentSession: ActiveSession | null;
  activeTab: AppTab;
  role: DemoRoleProfile;
  online: boolean;
  simulatedOffline: boolean;
  pendingSync: number;
  syncedCount: number;
  bcvRate: number;
  bcvFecha: string;
  bcvStale: boolean;
  rootPublicKeySpki: string;
  activeCredentialId: string;
  activeUnidadId: string;
  hardwareMode: 'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL';
  pendingAuditPayload: string;
  lastSyncResult: SyncRunResult | null;
  toasts: ToastItem[];
}

export const appState: AppState = {
  currentSession: null,
  activeTab: 'panel',
  role: 'PRODUCTOR',
  online: isNavigatorOnline(),
  simulatedOffline: false,
  pendingSync: 0,
  syncedCount: 0,
  bcvRate: 45.0,
  bcvFecha: new Date().toISOString(),
  bcvStale: true,
  rootPublicKeySpki: '',
  activeCredentialId: 'cred-productor-local-001',
  activeUnidadId: '',
  hardwareMode: 'SIMULATED_LOCAL',
  pendingAuditPayload: '',
  lastSyncResult: null,
  toasts: [],
};

type StateListener = () => void;
const listeners = new Set<StateListener>();

export function subscribeState(listener: StateListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyState(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function pushToast(
  message: string,
  kind: ToastItem['kind'] = 'info',
  durationMs = 4000,
): void {
  const id = generateUUIDv7();
  appState.toasts = [...appState.toasts.slice(-3), { id, kind, message }];
  notifyState();
  setTimeout(() => {
    appState.toasts = appState.toasts.filter((t) => t.id !== id);
    notifyState();
  }, durationMs);
}

export function escapeHtml(input: string | number | null | undefined): string {
  const str = input === null || input === undefined ? '' : String(input);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function shortHash(hash: string | null | undefined, size = 10): string {
  if (!hash) return '—';
  if (hash.length <= size * 2) return hash;
  return `${hash.slice(0, size)}…${hash.slice(-6)}`;
}

export function formatBs(usd: number, bcvRate: number): string {
  if (!Number.isFinite(bcvRate) || bcvRate <= 0) {
    return 'Bs. —';
  }
  const bs = usd * bcvRate;
  return `Bs. ${bs.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatUsd(usd: number): string {
  return `$${usd.toLocaleString('en-US', {
    minimumFractionDigits: usd % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export const PRODUCTION_BASE_URL = 'https://agropass360.vercel.app';

export function buildPublicUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const rawOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.trim()
      : '';
  const base =
    /^https?:\/\//i.test(rawOrigin) && rawOrigin !== 'null'
      ? rawOrigin.replace(/\/+$/, '')
      : PRODUCTION_BASE_URL;
  return `${base}${cleanPath}`;
}

export function isEffectivelyOnline(): boolean {
  return appState.online && !appState.simulatedOffline;
}

export async function refreshTelemetry(): Promise<void> {
  const stats = await getSyncQueueStats();
  appState.pendingSync = stats.pending;
  appState.syncedCount = stats.synced;

  const rateVal = Number.parseFloat((await getConfigValue('tasa_bcv_usd')) ?? '0');
  const fechaVal = (await getConfigValue('tasa_bcv_fecha')) ?? new Date().toISOString();
  if (Number.isFinite(rateVal) && rateVal > 0) {
    appState.bcvRate = rateVal;
    appState.bcvFecha = fechaVal;
  }
  notifyState();
}

export async function triggerManualSync(): Promise<SyncRunResult> {
  if (!isEffectivelyOnline()) {
    pushToast('Modo Offline activo: los eventos permanecen seguros en IndexedDB.', 'warning');
    const res: SyncRunResult = {
      ok: true,
      mode: 'OFFLINE',
      processedCount: 0,
      confirmedCount: 0,
      rejectedCount: 0,
      pendingRemaining: appState.pendingSync,
      mediaUploadedCount: 0,
      mediaPendingRemaining: 0,
      rejected: [],
      message: 'Modo avión / offline activo.',
      timestamp: new Date().toISOString(),
    };
    appState.lastSyncResult = res;
    notifyState();
    return res;
  }

  const result = await runDeltaSync();
  appState.lastSyncResult = result;
  await refreshTelemetry();
  pushToast(result.message, result.ok ? 'success' : 'warning');
  return result;
}

export async function refreshBcvRate(): Promise<void> {
  const bcv = await syncTasaBcvOfflineSafe();
  if (bcv.tasa_bcv_usd > 0) {
    appState.bcvRate = bcv.tasa_bcv_usd;
    appState.bcvFecha = bcv.fecha_actualizacion;
    appState.bcvStale = bcv.stale;
  }
  notifyState();
}

export async function bootstrapLocalEnvironment(): Promise<void> {
  const db = await getLocalDb();

  // 1. Garantizar al menos 1 Unidad de Producción inicial para demo inmediata
  const unidades = await db.getAll('unidades_produccion');
  let defaultUnit: UnidadProduccionRecord;

  if (unidades.length === 0) {
    const now = new Date().toISOString();
    defaultUnit = {
      id: generateUUIDv7(),
      nombre: 'Hacienda San Rafael',
      codigo_estado: 'VE-G',
      municipio: 'Valencia',
      vocacion: 'MIXTA',
      propietario_nombre: 'Agropecuaria San Rafael C.A.',
      created_at: now,
      updated_at: now,
    };
    await db.put('unidades_produccion', defaultUnit);
  } else {
    defaultUnit = unidades[0];
  }
  appState.activeUnidadId = defaultUnit.id;

  // 2. Garantizar Autoridad Raíz Local Mini-PKI y Certificados Delegados para demo offline
  const root = await getOrCreateLocalRootAuthority('Ed25519');
  appState.rootPublicKeySpki = root.publicKeySpki;

  const ensureDeviceProfile = async (
    credentialId: string,
    rol: RolDispositivo,
    titularNombre: string,
    unidadId: string | null,
  ): Promise<'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL'> => {
    const existingKey = await db.get('keystore_local', credentialId);
    const existingCred = await db.get('credenciales_dispositivo', credentialId);

    let mode: 'WEBAUTHN_HARDWARE' | 'SIMULATED_LOCAL' = existingKey?.webAuthnMode ?? 'SIMULATED_LOCAL';

    if (!existingKey) {
      const reg = await registerWebAuthnDeviceCredential({
        credentialId,
        titularNombre,
        preferSimulation: true, // Evita popups biométricos inesperados al arrancar
      });
      mode = reg.webAuthnMode;
    }

    if (!existingCred || !existingCred.delegation_cert) {
      await issueLocalDelegationCertificate({
        credentialId,
        unidadId,
        rol,
        titularNombre,
        codigoEstado: defaultUnit.codigo_estado,
      });
    }

    return mode;
  };

  const prodMode = await ensureDeviceProfile(
    'cred-productor-local-001',
    'PRODUCTOR',
    'Ing. Carlos Mendoza (Productor / Vet.)',
    defaultUnit.id,
  );
  await ensureDeviceProfile(
    'cred-inspector-local-001',
    'INSPECTOR',
    'Dra. Elena Vargas (Inspector Sanitario)',
    defaultUnit.id,
  );
  await ensureDeviceProfile(
    SEED_SUPER_ADMIN_ID,
    'SUPER_ADMIN',
    'Super Admin Nacional (AgroPass 360)',
    null,
  );

  appState.hardwareMode = prodMode;
  appState.activeCredentialId = 'cred-productor-local-001';

  const existingSession = getActiveSession();
  if (existingSession) {
    appState.currentSession = existingSession;
    appState.role = existingSession.rol;
    appState.activeCredentialId = existingSession.credentialId;
    if (existingSession.unidadId) {
      appState.activeUnidadId = existingSession.unidadId;
    }
  }

  // 3. Tasa BCV inicial si sigue en '0'
  const currentRate = Number.parseFloat((await getConfigValue('tasa_bcv_usd')) ?? '0');
  if (!Number.isFinite(currentRate) || currentRate <= 0) {
    await setConfigValue('tasa_bcv_usd', '45.50');
    await setConfigValue('tasa_bcv_fecha', new Date().toISOString());
    appState.bcvRate = 45.5;
  } else {
    appState.bcvRate = currentRate;
  }

  await refreshTelemetry();
  void refreshBcvRate();
}

export function isSuperAdminSession(): boolean {
  return appState.currentSession?.rol === 'SUPER_ADMIN';
}

export function isCompradorSession(): boolean {
  return (
    appState.currentSession?.entityType === 'COMPRADOR' &&
    appState.currentSession?.rol !== 'SUPER_ADMIN'
  );
}

export function isHaciendaUltraSession(session?: ActiveSession | null): boolean {
  const s = session ?? appState.currentSession;
  if (!s) return false;
  return s.rol === 'SUPER_ADMIN' || s.planTier === 'HACIENDA_ULTRA';
}

// ============================================================================
// Favoritos y Contactos Directos para Perfil COMPRADOR (localStorage por correo)
// ============================================================================

export interface BuyerFavoriteItem {
  key: string;
  kind: 'EMPRESA' | 'ANIMAL' | 'LOTE';
  title: string;
  subtitle: string;
  ubicacion?: string;
  telefono?: string | null;
  correoContacto?: string | null;
  empresaSlug?: string | null;
  passportId?: string | null;
  fotoUrl?: string | null;
  savedAt: string;
}

function favoritesStorageKey(email?: string): string {
  const normalized = (email ?? appState.currentSession?.email ?? 'guest').trim().toLowerCase();
  return `agropass360_buyer_favorites_v1::${normalized}`;
}

export function loadBuyerFavorites(email?: string): BuyerFavoriteItem[] {
  try {
    const raw = localStorage.getItem(favoritesStorageKey(email));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as BuyerFavoriteItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isBuyerFavorite(key: string, email?: string): boolean {
  return loadBuyerFavorites(email).some((item) => item.key === key);
}

export function toggleBuyerFavorite(
  item: Omit<BuyerFavoriteItem, 'savedAt'>,
  email?: string,
): { saved: boolean; items: BuyerFavoriteItem[] } {
  const existing = loadBuyerFavorites(email);
  const exists = existing.some((f) => f.key === item.key);
  const updated = exists
    ? existing.filter((f) => f.key !== item.key)
    : [{ ...item, savedAt: new Date().toISOString() }, ...existing];
  try {
    localStorage.setItem(favoritesStorageKey(email), JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
  return { saved: !exists, items: updated };
}

export function switchDemoRole(role: DemoRoleProfile): void {
  if (role === 'SUPER_ADMIN' && !isSuperAdminSession()) {
    return;
  }
  appState.role = role;
  if (role === 'PRODUCTOR') {
    appState.activeCredentialId = 'cred-productor-local-001';
    if (appState.activeTab === 'admin' || appState.activeTab === 'pqc') appState.activeTab = 'registro';
  } else if (role === 'INSPECTOR') {
    appState.activeCredentialId = 'cred-inspector-local-001';
    appState.activeTab = 'auditoria';
  } else {
    appState.activeCredentialId = SEED_SUPER_ADMIN_ID;
    appState.activeTab = 'admin';
  }
  notifyState();
}
