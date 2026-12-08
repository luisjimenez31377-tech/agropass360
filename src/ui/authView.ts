import {
  issueLocalDelegationCertificate,
  registerWebAuthnDeviceCredential,
  sha256Hex,
  verifyEnrolledFingerprint,
} from '../crypto/offlineSecurity';
import {
  generateUUIDv7,
  getBiometriasByEmail,
  getLocalDb,
  SEED_SUPER_ADMIN_ID,
  type BiometricModality,
  type RolDispositivo,
  type UnidadProduccionRecord,
} from '../db/localDb';
import { isNavigatorOnline } from '../sync/syncEngine';
import { verifyFaceIdOfflineOrOnline } from './biometricModal';
import { renderInstitutionalFooter } from './institutionalFooter';
import { renderAgroPassLogo } from './logo';
import {
  captureCurrentGpsPosition,
  compressAndUploadEnterpriseLogo,
} from './logoUploadHelper';
import {
  getDefaultPlanForEntity,
  getEntityLabel,
  renderConditionalPlansHtml,
  SECTOR_INDUSTRIAL_OPTIONS,
} from './plansSection';
import {
  appState,
  bootstrapLocalEnvironment,
  escapeHtml,
  ESTADOS_VENEZUELA,
  saveActiveSession,
  type ActiveSession,
  type DemoRoleProfile,
  type EntityType,
  type PlanTier,
} from './state';

type AuthModeTab = 'login' | 'register';

interface LocalUserAccount {
  email: string;
  passwordHash: string;
  nombre: string;
  rol: DemoRoleProfile;
  credentialId: string;
  unidadId: string;
  codigoEstado: string;
  entityType?: EntityType;
  planTier?: PlanTier;
  provider: 'LOCAL' | 'GOOGLE';
  createdAt: string;
}

interface GoogleCredentialResponse {
  credential?: string;
}

interface GooglePromptMomentNotification {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
  getNotDisplayedReason?: () => string;
  getSkippedReason?: () => string;
}

interface GoogleAccountsIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    ux_mode?: 'popup' | 'redirect';
    cancel_on_tap_outside?: boolean;
  }): void;
  prompt(momentListener?: (notification: GooglePromptMomentNotification) => void): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      logo_alignment?: 'left' | 'center';
      width?: number | string;
      locale?: string;
    },
  ): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsIdApi;
      };
    };
  }
}

const ACCOUNTS_STORAGE_KEY = 'agropass360_local_accounts_v1';
const DEFAULT_GOOGLE_CLIENT_ID =
  '127186423540-klogdg3q33dk5epmrdv6vlbp9k10vnid.apps.googleusercontent.com';
const ONLINE_REQUIRED_MSG =
  'Se requiere conexión a internet para crear una cuenta por primera vez y emitir su certificado digital';

const EYE_OPEN_SVG = `<svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>`;
const FINGERPRINT_SVG = `<svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>`;
const FACEID_SVG = `<svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/></svg>`;
const USER_MAIL_SVG = `<svg class="w-4 h-4 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`;
const LOCK_SVG = `<svg class="w-4 h-4 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

interface GoogleDemoAccount {
  email: string;
  nombre: string;
  rol: DemoRoleProfile;
  credentialId: string;
  badge: string;
  avatarBg: string;
}

const GOOGLE_DEMO_ACCOUNTS: GoogleDemoAccount[] = [
  {
    email: 'productor@gmail.com',
    nombre: 'Ing. Carlos Mendoza',
    rol: 'PRODUCTOR',
    credentialId: 'cred-productor-local-001',
    badge: 'PRODUCTOR / VETERINARIO',
    avatarBg: 'bg-[#1B4332] text-white',
  },
  {
    email: 'inspector@agropass360.ve',
    nombre: 'Dra. Elena Vargas',
    rol: 'INSPECTOR',
    credentialId: 'cred-inspector-local-001',
    badge: 'INSPECTOR / COMPRADOR',
    avatarBg: 'bg-[#7F4F24] text-white',
  },
  {
    email: 'superadmin@agropass360.ve',
    nombre: 'Super Admin Nacional',
    rol: 'SUPER_ADMIN',
    credentialId: SEED_SUPER_ADMIN_ID,
    badge: 'SUPER_ADMIN (CRUD 100%)',
    avatarBg: 'bg-[#D97706] text-white',
  },
];

function loadLocalAccounts(): LocalUserAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LocalUserAccount[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalAccounts(accounts: LocalUserAccount[]): void {
  localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
}

async function ensureDefaultDemoAccounts(): Promise<LocalUserAccount[]> {
  const existing = loadLocalAccounts();
  const now = new Date().toISOString();
  const [defaultPassHash, superAdminPassHash] = await Promise.all([
    sha256Hex('agropass360'),
    sha256Hex('Edua13$$'),
  ]);

  let accounts: LocalUserAccount[] =
    existing.length > 0
      ? existing.filter((a) => a.email.toLowerCase() !== 'superadmin@agropass360.ve')
      : GOOGLE_DEMO_ACCOUNTS.filter((d) => d.rol !== 'SUPER_ADMIN').map((demo) => ({
          email: demo.email,
          passwordHash: defaultPassHash,
          nombre: demo.nombre,
          rol: demo.rol,
          credentialId: demo.credentialId,
          unidadId: appState.activeUnidadId,
          codigoEstado: 'VE-G',
          provider: 'LOCAL',
          createdAt: now,
        }));

  const superAdminAccount: LocalUserAccount = {
    email: 'luistech',
    passwordHash: superAdminPassHash,
    nombre: 'Luis Tech (Super Admin)',
    rol: 'SUPER_ADMIN',
    credentialId: SEED_SUPER_ADMIN_ID,
    unidadId: appState.activeUnidadId,
    codigoEstado: 'VE-G',
    provider: 'LOCAL',
    createdAt: now,
  };

  const adminIdx = accounts.findIndex((a) => a.email.toLowerCase() === 'luistech');
  if (adminIdx >= 0) {
    accounts[adminIdx] = { ...accounts[adminIdx], ...superAdminAccount };
  } else {
    accounts = [...accounts, superAdminAccount];
  }

  saveLocalAccounts(accounts);
  return accounts;
}

function loadGoogleGsiScript(): Promise<void> {
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="accounts.google.com/gsi/client"]',
    );
    if (existing) {
      let attempts = 0;
      const timer = window.setInterval(() => {
        attempts += 1;
        if (window.google?.accounts?.id) {
          window.clearInterval(timer);
          resolve();
        } else if (attempts >= 50) {
          window.clearInterval(timer);
          reject(new Error('Google Identity Services tardó demasiado en cargar.'));
        }
      }, 100);
      existing.addEventListener(
        'error',
        () => {
          window.clearInterval(timer);
          reject(new Error('No se pudo cargar Google Identity Services.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('No se pudo cargar Google Identity Services.'));
    document.head.appendChild(script);
  });
}

function mapDemoRoleToDbRole(role: DemoRoleProfile): RolDispositivo {
  if (role === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (role === 'INSPECTOR') return 'INSPECTOR';
  return 'PRODUCTOR';
}

function normalizeClientEntityType(raw: unknown): EntityType {
  if (raw === 'AGROINDUSTRIA' || raw === 'COMPRADOR' || raw === 'FINCA') {
    return raw;
  }
  return 'FINCA';
}

export async function mountAuthView(
  root: HTMLElement,
  onAuthenticated: (session: ActiveSession) => void,
): Promise<void> {
  await bootstrapLocalEnvironment();
  await ensureDefaultDemoAccounts();

  interface PendingGoogleOnboarding {
    email: string;
    nombre: string;
    rol: DemoRoleProfile;
    credentialId: string;
    unidadId: string;
    telefono: string;
    finca: string;
    ubicacion: string;
    correoContacto: string;
    sitioWeb: string;
    rolUnidad: string;
    logoEmpresaUrl: string;
    latitud: number | null;
    longitud: number | null;
    ubicacionPublica: boolean;
    entityType: EntityType | null;
    entityConfirmed: boolean;
    planTier: PlanTier;
    codigoSanitario: string;
    rif: string;
    sectorIndustrial: string;
  }

  let activeTab: AuthModeTab = 'login';
  let selectedRegisterEntity: EntityType | null = 'COMPRADOR';
  let registerProfileConfirmed = false;
  let selectedRegisterPlan: PlanTier = getDefaultPlanForEntity('COMPRADOR');
  let recoveryStep: 0 | 1 | 2 | 3 = 0;
  let recoveryEmail = '';
  let recoveryResetToken = '';
  let otpVerifying = false;
  let verifyEmailPending = '';
  let verifyEmailBusy = false;
  let showGoogleOfficialButton = false;
  let pendingOnboarding: PendingGoogleOnboarding | null = null;
  let feedbackMsg = '';
  let feedbackKind: 'error' | 'info' | 'success' = 'info';
  let busy = false;
  let loginEmailDraft = '';

  const googleClientId =
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ||
    DEFAULT_GOOGLE_CLIENT_ID;

  const onNetworkChange = (): void => {
    render();
  };
  window.addEventListener('online', onNetworkChange);
  window.addEventListener('offline', onNetworkChange);

  const completeSignIn = (session: ActiveSession): void => {
    window.removeEventListener('online', onNetworkChange);
    window.removeEventListener('offline', onNetworkChange);
    saveActiveSession(session);
    onAuthenticated(session);
  };

  const completeVerifiedApiUser = (u: {
    id: string;
    email: string;
    name: string;
    rol: DemoRoleProfile;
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
    farm_owner_id?: string | null;
    team_role?: 'PROPIETARIO' | 'VETERINARIO' | 'CAPORAL' | null;
    entity_type?: EntityType | null;
    plan_tier?: PlanTier | null;
    codigo_sanitario?: string | null;
    rif?: string | null;
    sector_industrial?: string | null;
    latitud?: number | null;
    longitud?: number | null;
    ubicacion_publica?: number;
  }): void => {
    const resolvedEntity: EntityType = normalizeClientEntityType(u.entity_type);
    completeSignIn({
      email: u.email,
      nombre: u.name,
      rol: u.rol,
      credentialId: u.id,
      unidadId: u.unidad_id || appState.activeUnidadId,
      farmOwnerId: u.farm_owner_id ?? null,
      teamRole: u.team_role ?? null,
      entityType: resolvedEntity,
      planTier: u.plan_tier || getDefaultPlanForEntity(resolvedEntity),
      codigoSanitario: u.codigo_sanitario || undefined,
      rif: u.rif || undefined,
      sectorIndustrial: u.sector_industrial || undefined,
      finca: u.finca || undefined,
      ubicacion: u.ubicacion || undefined,
      telefono: u.telefono || undefined,
      correoContacto: u.correo_contacto || undefined,
      sitioWeb: u.sitio_web || undefined,
      descripcionEmpresa: u.descripcion_empresa || undefined,
      empresaSlug: u.empresa_slug || undefined,
      logoEmpresaUrl: u.logo_empresa_url || undefined,
      rolUnidad: u.rol_unidad || undefined,
      latitud: u.latitud ?? null,
      longitud: u.longitud ?? null,
      ubicacionPublica: Number(u.ubicacion_publica ?? 0) === 1,
      provider: 'LOCAL',
      authenticatedAt: new Date().toISOString(),
    });
  };

  const renderEntitySelectorCardsHtml = (params: {
    selected: EntityType | null;
    context: 'register' | 'onboarding';
  }): string => {
    const isFinca = params.selected === 'FINCA';
    const isAgro = params.selected === 'AGROINDUSTRIA';
    const isComprador = params.selected === 'COMPRADOR';
    return `
      <div class="space-y-3.5 view-enter">
        <div class="text-center space-y-1">
          <span class="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#E9F2EC] text-[#1B4332]">
            Paso 1 · Selección Obligatoria de Perfil
          </span>
          <h2 class="text-base sm:text-lg font-bold text-[#143022]">¿Cómo te vas a registrar en AgroPass 360?</h2>
          <p class="text-[11px] text-[#556159]">
            Elige tu perfil para adaptar los campos de alta y mostrarte exclusivamente las herramientas diseñadas para ti.
          </p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            data-pick-entity="FINCA"
            data-entity-ctx="${params.context}"
            aria-pressed="${isFinca ? 'true' : 'false'}"
            class="text-left p-3.5 rounded-2xl transition-all duration-200 active:scale-[0.98] cursor-pointer flex flex-col justify-between gap-2.5 ${
              isFinca
                ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-lg'
                : 'bg-white/90 text-[#1F2421] border border-stone-200/90 hover:border-[#1b4332]/60 hover:bg-emerald-50/40'
            }"
          >
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-2xl leading-none">🚜</span>
                <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                  isFinca ? 'bg-[#d4af37] text-[#143022]' : 'bg-emerald-500/12 text-emerald-900'
                }">Opción A</span>
              </div>
              <p class="text-sm font-bold leading-snug">Finca / Productor</p>
              <p class="text-[11px] leading-relaxed ${isFinca ? 'text-emerald-100/85' : 'text-[#556159]'}">
                Registra animales/lotes y emite pasaportes digitales verificables en vitrina.
              </p>
            </div>
            <p class="text-[10px] font-mono font-semibold ${isFinca ? 'text-[#f0d878]' : 'text-[#1b4332]'}">
              Planes: Semilla ($0) · Finca Pro ($20)
            </p>
          </button>

          <button
            type="button"
            data-pick-entity="AGROINDUSTRIA"
            data-entity-ctx="${params.context}"
            aria-pressed="${isAgro ? 'true' : 'false'}"
            class="text-left p-3.5 rounded-2xl transition-all duration-200 active:scale-[0.98] cursor-pointer flex flex-col justify-between gap-2.5 ${
              isAgro
                ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-lg'
                : 'bg-white/90 text-[#1F2421] border border-stone-200/90 hover:border-[#1b4332]/60 hover:bg-emerald-50/40'
            }"
          >
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-2xl leading-none">🏭</span>
                <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                  isAgro ? 'bg-[#d4af37] text-[#143022]' : 'bg-[#F9EBE4] text-[#9C4F32]'
                }">Opción B</span>
              </div>
              <p class="text-sm font-bold leading-snug">Agroindustria / B2B</p>
              <p class="text-[11px] leading-relaxed ${isAgro ? 'text-emerald-100/85' : 'text-[#556159]'}">
                Auditoría multi-lote, trazabilidad industrial y API criptográfica corporativa.
              </p>
            </div>
            <p class="text-[10px] font-mono font-semibold ${isAgro ? 'text-[#f0d878]' : 'text-[#9C4F32]'}">
              Plan: Agroindustria B2B ($80)
            </p>
          </button>

          <button
            type="button"
            data-pick-entity="COMPRADOR"
            data-entity-ctx="${params.context}"
            aria-pressed="${isComprador ? 'true' : 'false'}"
            class="text-left p-3.5 rounded-2xl transition-all duration-200 active:scale-[0.98] cursor-pointer flex flex-col justify-between gap-2.5 ${
              isComprador
                ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-lg'
                : 'bg-white/90 text-[#1F2421] border border-stone-200/90 hover:border-[#1b4332]/60 hover:bg-emerald-50/40'
            }"
          >
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-2xl leading-none">🛒</span>
                <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                  isComprador ? 'bg-[#d4af37] text-[#143022]' : 'bg-sky-500/12 text-sky-900'
                }">Opción C</span>
              </div>
              <p class="text-sm font-bold leading-snug">Comprador / Visitante</p>
              <p class="text-[11px] leading-relaxed ${isComprador ? 'text-emerald-100/85' : 'text-[#556159]'}">
                Consulta vitrina pública, verifica pasaportes QR/NFC, guarda favoritos y contacta directo.
              </p>
            </div>
            <p class="text-[10px] font-mono font-semibold ${isComprador ? 'text-[#f0d878]' : 'text-emerald-700'}">
              100 % Gratuito · Sin planes ni cobros
            </p>
          </button>
        </div>

        <button
          type="button"
          data-confirm-entity="${params.context}"
          ${!params.selected ? 'disabled' : ''}
          class="w-full h-11 rounded-xl text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 ${
            params.selected
              ? 'bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white shadow-md active:scale-[0.98] cursor-pointer'
              : 'bg-stone-200 text-stone-500 cursor-not-allowed'
          }"
        >
          <span>${
            params.selected
              ? `Continuar como ${getEntityLabel(params.selected)} →`
              : 'Selecciona una opción para continuar'
          }</span>
        </button>

        <p class="text-[11px] text-center text-[#556159]">
          ¿Solo quieres consultar lotes o comprar en la vitrina pública? Es <strong>100 % gratuito y sin registro</strong>.
        </p>

        <button
          type="button"
          data-activate-productive="${params.context}"
          class="w-full text-center text-[11px] font-medium text-[#556159] hover:text-[#1B4332] underline cursor-pointer"
        >
          ¿Eres Finca o Agroindustria? Activa tu cuenta productiva aquí
        </button>
      </div>
    `;
  };

  const render = (): void => {
    const online = isNavigatorOnline();
    const isWideMode = Boolean(pendingOnboarding) || activeTab === 'register';

    root.innerHTML = `
      <div class="auth-atmosphere min-h-[100dvh] w-full overflow-x-hidden text-[#1F2421] flex flex-col items-center justify-center px-4 py-6 sm:p-8 lg:px-6 lg:py-4">
        <div class="w-full ${isWideMode ? 'max-w-2xl' : 'max-w-md'} lg:max-w-5xl space-y-5 lg:space-y-0 view-enter transition-all duration-200">
          <!-- Tarjeta Principal Unificada: Vertical en Móvil, Split-Screen en Escritorio (lg:grid-cols-2) -->
          <div class="glass-card !bg-white/95 backdrop-blur-xl border border-white/70 rounded-3xl shadow-[0_24px_60px_-15px_rgba(8,24,16,0.52)] overflow-hidden lg:grid lg:grid-cols-12 lg:min-h-[600px] lg:max-h-[calc(100dvh-2rem)]">
            <!-- Halo Superior Decorativo (solo móvil/tablet) -->
            <div class="h-1.5 w-full bg-gradient-to-r from-[#143022] via-[#2D6A4F] to-[#B85D3B] lg:hidden"></div>

            <!-- Columna Izquierda (Solo Laptop / Escritorio >= 1024px): Identidad, Confianza y Logotipos Institucionales -->
            <aside class="hidden lg:flex lg:col-span-5 flex-col justify-between gap-5 p-7 xl:p-8 bg-gradient-to-br from-[#0e2a1d] via-[#1b4332] to-[#265942] text-white relative overflow-hidden">
              <div class="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#d4af37] via-[#52b788] to-[#B85D3B]"></div>

              <div class="space-y-5 pt-1">
                <div class="flex items-center gap-3.5">
                  <div class="p-2 rounded-2xl bg-white/95 shadow-lg shrink-0">
                    ${renderAgroPassLogo({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-xl' })}
                  </div>
                  <div class="min-w-0">
                    <h1 class="text-3xl font-extrabold tracking-tight text-white leading-none">AgroPass 360</h1>
                    <p class="mt-1.5 text-sm font-medium text-emerald-100/90 leading-snug">
                      Trazabilidad Agropecuaria Inmutable y Vitrina Comercial Inteligente
                    </p>
                  </div>
                </div>

                <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-semibold border ${
                  online
                    ? 'bg-emerald-400/15 text-emerald-50 border-emerald-300/35'
                    : 'bg-amber-400/20 text-amber-50 border-amber-300/45'
                }">
                  <span class="w-2.5 h-2.5 rounded-full status-dot-pulse ${online ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]' : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]'}"></span>
                  <span>${online ? 'En Línea • Turso + R2' : 'Sin Conexión'}</span>
                </div>

                <!-- 3 Insignias Claras de Confianza -->
                <ul class="space-y-2.5 pt-1 text-sm font-semibold text-emerald-50">
                  <li class="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15">
                    <span class="text-[#f0d878] text-base leading-none">✔</span>
                    <span>Validación Documental Previa</span>
                  </li>
                  <li class="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15">
                    <span class="text-[#f0d878] text-base leading-none">🛡️</span>
                    <span>Firma Post-Cuántica NIST</span>
                  </li>
                  <li class="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15">
                    <span class="text-[#f0d878] text-base leading-none">🛒</span>
                    <span>Consulta Pública Gratuita</span>
                  </li>
                </ul>
              </div>

              <!-- Logotipos Institucionales integrados en la columna izquierda -->
              <div class="space-y-2.5">
                ${renderInstitutionalFooter('split')}
                <p class="text-center text-xs text-emerald-100/80 font-medium tracking-wide">
                  Plataforma en la Nube · Turso + Cloudflare R2 · QR & Web NFC
                </p>
              </div>
            </aside>

            <!-- Columna Derecha (Formulario de Acceso / Registro en Escritorio; Completo en Móvil) -->
            <div class="lg:col-span-7 flex flex-col justify-center bg-white/95 lg:overflow-y-auto">
              <div class="p-5 sm:p-7 lg:p-8 space-y-4 lg:space-y-5">
                <!-- Cabecera de Marca (Visible solo en Móvil / Tablet < 1024px) -->
                <div class="text-center space-y-2.5 lg:hidden">
                  <div class="flex justify-center">
                    <div class="p-2 rounded-3xl bg-white/90 backdrop-blur-md border border-white/80 shadow-[0_12px_28px_-10px_rgba(20,48,34,0.32)]">
                      ${renderAgroPassLogo({ sizeClass: 'w-18 h-18 sm:w-20 sm:h-20', roundedClass: 'rounded-2xl' })}
                    </div>
                  </div>
                  <div>
                    <h1 class="text-2xl sm:text-[28px] font-bold tracking-tight text-[#143022] leading-tight">AgroPass 360</h1>
                    <p class="mt-1 text-sm font-medium text-[#3C4B42]">
                      Trazabilidad Agropecuaria Inteligente
                    </p>
                  </div>
                  <div class="inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs sm:text-sm font-semibold border ${
                    online
                      ? 'bg-emerald-500/12 text-emerald-950 border-emerald-600/30'
                      : 'bg-amber-500/15 text-amber-950 border-amber-600/35'
                  }">
                    <span class="w-2 h-2 rounded-full status-dot-pulse ${online ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]' : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.65)]'}"></span>
                    <span>${online ? 'En Línea • Turso + R2' : 'Sin Conexión'}</span>
                  </div>
                </div>

                <!-- Encabezado Compacto en Escritorio (>= 1024px) -->
                <div class="hidden lg:flex items-center justify-between gap-2 pb-1">
                  <div>
                    <h2 class="text-xl font-bold text-[#143022] leading-tight">
                      ${
                        pendingOnboarding
                          ? 'Completa tu Perfil'
                          : activeTab === 'register'
                            ? 'Crear Cuenta en AgroPass 360'
                            : 'Bienvenido de Nuevo'
                      }
                    </h2>
                    <p class="text-sm text-[#4B5850]">
                      ${
                        activeTab === 'register'
                          ? 'Selecciona tu perfil y accede en menos de un minuto.'
                          : 'Inicia sesión con tu correo, biometría o Google.'
                      }
                    </p>
                  </div>
                </div>

              ${
                pendingOnboarding
                  ? !pendingOnboarding.entityConfirmed
                    ? `
                  <div class="space-y-4 view-enter">
                    <div class="rounded-2xl p-3 bg-emerald-50/90 border border-emerald-200/80 text-center">
                      <p class="text-[11px] text-[#3C4B42]">
                        Conectado con Google como <span class="font-semibold">${escapeHtml(pendingOnboarding.nombre)}</span> (<span class="font-mono">${escapeHtml(pendingOnboarding.email)}</span>)
                      </p>
                    </div>
                    ${renderEntitySelectorCardsHtml({ selected: pendingOnboarding.entityType, context: 'onboarding' })}
                  </div>
                `
                    : `
                <div class="space-y-4 view-enter">
                  <div class="rounded-2xl p-3.5 bg-emerald-50/90 border border-emerald-200/80 space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#1b4332] text-white border border-[#d4af37]">
                        <span>${pendingOnboarding.entityType === 'AGROINDUSTRIA' ? '🏭' : pendingOnboarding.entityType === 'COMPRADOR' ? '🛒' : '🚜'}</span>
                        <span>Registrando como: ${escapeHtml(getEntityLabel(pendingOnboarding.entityType ?? 'FINCA'))}</span>
                      </span>
                      <button
                        type="button"
                        data-change-entity="onboarding"
                        class="text-[11px] font-semibold text-[#1b4332] hover:text-[#9C4F32] underline cursor-pointer"
                      >
                        Cambiar perfil
                      </button>
                    </div>
                    <p class="text-[11px] text-[#3C4B42]">
                      Conectado como <span class="font-semibold">${escapeHtml(pendingOnboarding.nombre)}</span> (<span class="font-mono">${escapeHtml(pendingOnboarding.email)}</span>). Completa tus datos para activar la vitrina QR / NFC.
                    </p>
                  </div>

                  ${
                    feedbackMsg
                      ? `<div class="rounded-2xl px-3.5 py-2.5 text-xs font-semibold border ${
                          feedbackKind === 'error'
                            ? 'bg-red-50/95 text-red-800 border-red-200'
                            : feedbackKind === 'success'
                              ? 'bg-emerald-50/95 text-emerald-900 border-emerald-200'
                              : 'bg-amber-50/95 text-amber-900 border-amber-200'
                        }">${escapeHtml(feedbackMsg)}</div>`
                      : ''
                  }

                  <form id="auth-onboarding-form" class="space-y-3">
                    ${
                      pendingOnboarding.entityType === 'COMPRADOR'
                        ? `
                      <div class="rounded-2xl px-3.5 py-3 bg-emerald-50/95 border border-emerald-200/80 text-xs text-emerald-950">
                        <strong>🛒 Cuenta de Comprador / Consultor (100 % Gratis):</strong> No necesitas registrar finca ni seleccionar planes. Solo confirma tu teléfono de contacto opcional y entra directo a la vitrina pública.
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Teléfono / WhatsApp (opcional)</label>
                        <input
                          name="telefono"
                          type="tel"
                          value="${escapeHtml(pendingOnboarding.telefono)}"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="+58 412-555-0192"
                        />
                      </div>
                      <button
                        type="submit"
                        ${busy ? 'disabled' : ''}
                        class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold shadow-md transition-all duration-200 active:scale-[0.98] cursor-pointer"
                      >
                        ${busy ? 'Activando acceso…' : 'Entrar a la Vitrina Pública →'}
                      </button>
                    `
                        : `
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">
                        ${
                          pendingOnboarding.entityType === 'AGROINDUSTRIA'
                            ? 'Razón Social de la Empresa / Agroindustria *'
                            : 'Nombre de la Finca / Unidad de Producción *'
                        }
                      </label>
                      <input
                        name="finca"
                        type="text"
                        required
                        value="${escapeHtml(pendingOnboarding.finca)}"
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="${
                          pendingOnboarding.entityType === 'AGROINDUSTRIA'
                            ? 'Ej. Agroindustrial Los Llanos C.A.'
                            : 'Ej. Hacienda San Rafael'
                        }"
                      />
                    </div>

                    ${
                      pendingOnboarding.entityType === 'AGROINDUSTRIA'
                        ? `
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label class="block text-xs font-semibold text-[#3C4B42] mb-1">RIF / ID Fiscal *</label>
                          <input
                            name="rif"
                            type="text"
                            required
                            value="${escapeHtml(pendingOnboarding.rif)}"
                            class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono uppercase text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                            placeholder="Ej. J-30482910-4"
                          />
                        </div>
                        <div>
                          <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Sector Industrial *</label>
                          <select
                            name="sector_industrial"
                            required
                            class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3 text-xs font-semibold text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          >
                            ${SECTOR_INDUSTRIAL_OPTIONS.map(
                              (sec) =>
                                `<option value="${escapeHtml(sec)}" ${pendingOnboarding?.sectorIndustrial === sec ? 'selected' : ''}>${escapeHtml(sec)}</option>`,
                            ).join('')}
                          </select>
                        </div>
                      </div>
                    `
                        : `
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Hierro / Código Sanitario INSAI (opcional)</label>
                        <input
                          name="codigo_sanitario"
                          type="text"
                          value="${escapeHtml(pendingOnboarding.codigoSanitario)}"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="Ej. HSR-VE-CAR-2026"
                        />
                      </div>
                    `
                    }

                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Ubicación (Estado y Municipio) *</label>
                      <input
                        name="ubicacion"
                        type="text"
                        required
                        value="${escapeHtml(pendingOnboarding.ubicacion)}"
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="Ej. Carabobo, Municipio Valencia"
                      />
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Teléfono / WhatsApp *</label>
                        <input
                          name="telefono"
                          type="tel"
                          required
                          value="${escapeHtml(pendingOnboarding.telefono)}"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="+58 412-555-0192"
                        />
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Rol en la Unidad *</label>
                        <select
                          name="rol_unidad"
                          required
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3 text-xs font-semibold text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        >
                          <option value="Productor / Propietario" ${pendingOnboarding.rolUnidad === 'Productor / Propietario' ? 'selected' : ''}>Productor / Propietario</option>
                          <option value="Director / Comprador B2B" ${pendingOnboarding.rolUnidad === 'Director / Comprador B2B' ? 'selected' : ''}>Director / Comprador B2B</option>
                          <option value="Médico Veterinario / Técnico" ${pendingOnboarding.rolUnidad === 'Médico Veterinario / Técnico' ? 'selected' : ''}>Médico Veterinario / Técnico</option>
                          <option value="Administrador" ${pendingOnboarding.rolUnidad === 'Administrador' ? 'selected' : ''}>Administrador</option>
                        </select>
                      </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Correo de Contacto</label>
                        <input
                          name="correo_contacto"
                          type="email"
                          value="${escapeHtml(pendingOnboarding.correoContacto)}"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="contacto@finca.ve"
                        />
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Sitio Web / Red Social (opcional)</label>
                        <input
                          name="sitio_web"
                          type="text"
                          value="${escapeHtml(pendingOnboarding.sitioWeb)}"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="instagram.com/mifinca"
                        />
                      </div>
                    </div>

                    <!-- Planes Condicionales según Perfil Elegido -->
                    <div class="pt-2 space-y-2">
                      <label class="block text-xs font-bold uppercase tracking-wide text-[#1B4332]">
                        Selecciona tu Plan (${escapeHtml(getEntityLabel(pendingOnboarding.entityType ?? 'FINCA'))})
                      </label>
                      ${renderConditionalPlansHtml({
                        entityType: pendingOnboarding.entityType ?? 'FINCA',
                        selectedPlan: pendingOnboarding.planTier,
                        mode: 'onboarding',
                      })}
                    </div>

                    <!-- Logo Opcional de la Finca / Empresa (R2) -->
                    <div class="p-3 rounded-2xl bg-white/80 border border-stone-200/80 space-y-2.5">
                      <label class="block text-xs font-semibold text-[#3C4B42]">Logo de la Finca / Empresa (opcional)</label>
                      <div class="flex items-center gap-3">
                        ${
                          pendingOnboarding.logoEmpresaUrl
                            ? `<img src="${escapeHtml(pendingOnboarding.logoEmpresaUrl)}" alt="Logo empresa" class="w-14 h-14 rounded-full object-cover border-2 border-[#d4af37] shrink-0 bg-white" />`
                            : `<div class="w-14 h-14 rounded-full bg-[#0f3d24]/10 border-2 border-dashed border-[#0f3d24]/30 flex items-center justify-center text-lg shrink-0">🌿</div>`
                        }
                        <div class="grid grid-cols-2 gap-2 flex-1">
                          <label class="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white border border-stone-300/90 text-[#143022] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer hover:bg-stone-50">
                            <span>🖼️ Galería</span>
                            <input data-onboarding-logo-input type="file" accept="image/*" class="hidden" />
                          </label>
                          <label class="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#143022]/10 border border-[#143022]/20 text-[#143022] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer hover:bg-[#143022]/15">
                            <span>📸 Cámara</span>
                            <input data-onboarding-logo-input type="file" accept="image/*" capture="environment" class="hidden" />
                          </label>
                        </div>
                      </div>
                    </div>

                    <!-- Geolocalización GPS Opcional -->
                    <div class="p-3 rounded-2xl bg-white/80 border border-stone-200/80 space-y-2.5">
                      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <span class="text-xs font-semibold text-[#3C4B42]">Ubicación GPS Exacta (opcional)</span>
                        <button
                          type="button"
                          id="btn-onboarding-gps"
                          class="px-3 py-1.5 rounded-xl bg-[#0f3d24]/10 hover:bg-[#0f3d24]/18 text-[#0f3d24] text-[11px] font-bold transition cursor-pointer"
                        >
                          📍 Capturar Ubicación GPS Actual
                        </button>
                      </div>
                      ${
                        pendingOnboarding.latitud !== null && pendingOnboarding.longitud !== null
                          ? `<p class="text-[11px] font-mono text-emerald-800">✔ Coordenadas capturadas: ${pendingOnboarding.latitud.toFixed(5)}, ${pendingOnboarding.longitud.toFixed(5)}</p>`
                          : `<p class="text-[11px] text-[#556159]">Si no capturas GPS, se mostrará únicamente tu ubicación manual (Estado/Municipio).</p>`
                      }
                      <label class="flex items-center gap-2 text-[11px] text-[#3C4B42] cursor-pointer">
                        <input
                          type="checkbox"
                          name="ubicacion_publica"
                          ${pendingOnboarding.ubicacionPublica ? 'checked' : ''}
                          class="rounded border-stone-300 text-emerald-700 focus:ring-emerald-700"
                        />
                        <span>Autorizar mostrar ubicación exacta en la vitrina pública</span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      ${busy ? 'disabled' : ''}
                      class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold ring-1 ring-inset ring-white/15 shadow-[0_12px_24px_-8px_rgba(20,48,34,0.55)] transition-all duration-200 active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2"
                    >
                      <span>${busy ? 'Guardando en Turso…' : 'Guardar y Entrar al Panel'}</span>
                    </button>
                    `
                    }
                  </form>
                </div>
              `
                  : `
              <!-- Selector Segmentado Iniciar Sesión / Registrarse -->
              <div class="grid grid-cols-2 rounded-full bg-[#143022]/8 p-1 border border-[#143022]/10">
                <button
                  type="button"
                  data-auth-tab="login"
                  class="py-2 rounded-full text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                    activeTab === 'login'
                      ? 'bg-[#143022] text-white shadow-sm'
                      : 'text-[#556159] hover:text-[#143022]'
                  }"
                >
                  Iniciar Sesión
                </button>
                <button
                  type="button"
                  data-auth-tab="register"
                  class="py-2 rounded-full text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                    activeTab === 'register'
                      ? 'bg-[#143022] text-white shadow-sm'
                      : 'text-[#556159] hover:text-[#143022]'
                  }"
                >
                  Registrarse
                </button>
              </div>

              ${
                feedbackMsg
                  ? `<div class="rounded-2xl px-3.5 py-2.5 text-xs font-semibold border ${
                      feedbackKind === 'error'
                        ? 'bg-red-50/95 text-red-800 border-red-200'
                        : feedbackKind === 'success'
                          ? 'bg-emerald-50/95 text-emerald-900 border-emerald-200'
                          : 'bg-amber-50/95 text-amber-900 border-amber-200'
                    }">${escapeHtml(feedbackMsg)}</div>`
                  : ''
              }

              ${
                verifyEmailPending
                  ? `
                <!-- Verificación Obligatoria de Correo Electrónico -->
                <div class="space-y-4 view-enter">
                  <div class="rounded-2xl p-4 bg-[#E9F2EC] border border-[#B7E4C7] text-center space-y-1">
                    <p class="text-sm font-bold text-[#143022]">✉️ Confirma tu Correo Electrónico</p>
                    <p class="text-xs text-[#3C4B42]">
                      Ingresa el código de 6 dígitos enviado a <strong>${escapeHtml(verifyEmailPending)}</strong>.
                    </p>
                  </div>

                  <form id="form-verify-email" class="space-y-3.5">
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1.5 text-center">
                        Código de confirmación (6 dígitos)
                      </label>
                      <input
                        id="verify-email-code-input"
                        name="verify_code"
                        type="text"
                        inputmode="numeric"
                        maxlength="6"
                        required
                        autocomplete="one-time-code"
                        ${verifyEmailBusy ? 'disabled' : ''}
                        class="w-full h-14 rounded-2xl border-2 border-[#1B4332]/35 bg-white/95 px-4 text-center font-mono text-2xl font-bold tracking-[0.45em] text-[#143022] focus:outline-none focus:border-[#d4af37] focus:ring-2 focus:ring-[#1B4332]/25 transition"
                        placeholder="000000"
                      />
                    </div>

                    <button
                      type="submit"
                      ${verifyEmailBusy ? 'disabled' : ''}
                      class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold shadow-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <span>${verifyEmailBusy ? 'Confirmando cuenta…' : '✅ Confirmar Cuenta'}</span>
                    </button>
                  </form>

                  <div class="flex flex-col sm:flex-row items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      id="btn-resend-verify-email"
                      ${verifyEmailBusy ? 'disabled' : ''}
                      class="text-xs font-semibold text-[#1B4332] hover:underline cursor-pointer"
                    >
                      📧 Reenviar código al correo
                    </button>
                    <button
                      type="button"
                      id="btn-cancel-verify-email"
                      class="text-xs font-medium text-[#556159] hover:text-[#143022] underline cursor-pointer"
                    >
                      ← Volver a Iniciar Sesión
                    </button>
                  </div>
                </div>
              `
                  : recoveryStep > 0
                  ? `
                <!-- Flujo de Recuperación de Contraseña en Pantallas Independientes -->
                <div class="space-y-4 view-enter">
                  <div class="rounded-2xl p-3.5 bg-[#E9F2EC] border border-[#B7E4C7] text-center space-y-1">
                    <p class="text-xs font-bold text-[#143022]">
                      ${
                        recoveryStep === 1
                          ? '🔑 Recuperar Contraseña'
                          : recoveryStep === 2
                            ? '🔐 Verificar Código de 6 Dígitos'
                            : '✅ Crear Nueva Contraseña'
                      }
                    </p>
                    <p class="text-[11px] text-[#3C4B42]">
                      ${
                        recoveryStep === 1
                          ? 'Ingresa tu correo vinculado en AgroPass 360 para recibir un código de 6 dígitos.'
                          : recoveryStep === 2
                            ? `Ingresa o pega el código de 6 dígitos enviado a ${escapeHtml(recoveryEmail)} (vigencia: 5 minutos).`
                            : `Código verificado para ${escapeHtml(recoveryEmail)}. Define ahora tu nueva contraseña.`
                      }
                    </p>
                  </div>

                  ${
                    recoveryStep === 1
                      ? `
                    <form id="auth-otp-request-form" class="space-y-3.5">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1.5">Correo electrónico registrado *</label>
                        <input
                          name="recovery_email"
                          type="email"
                          required
                          value="${escapeHtml(recoveryEmail || loginEmailDraft)}"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="tu-correo@ejemplo.com"
                        />
                      </div>
                      <button
                        type="submit"
                        ${busy ? 'disabled' : ''}
                        class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold shadow-md transition-all active:scale-[0.98] cursor-pointer"
                      >
                        <span>${busy ? 'Enviando código…' : '📧 Enviar Código de 6 Dígitos'}</span>
                      </button>
                    </form>
                  `
                      : recoveryStep === 2
                        ? `
                    <!-- Pantalla 1 de Verificación: SOLO Código de 6 Dígitos con Auto-Verificación -->
                    <div class="space-y-3.5">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1.5 text-center">
                          Código de verificación (6 dígitos · vigencia 5 minutos)
                        </label>
                        <input
                          id="otp-auto-input"
                          name="otp_code"
                          type="text"
                          inputmode="numeric"
                          maxlength="6"
                          autocomplete="one-time-code"
                          ${otpVerifying ? 'disabled' : ''}
                          class="w-full h-14 rounded-2xl border-2 border-[#1B4332]/35 bg-white/95 px-4 text-center font-mono text-2xl font-bold tracking-[0.45em] text-[#143022] focus:outline-none focus:border-[#d4af37] focus:ring-2 focus:ring-[#1B4332]/25 transition"
                          placeholder="000000"
                        />
                      </div>

                      <p id="otp-auto-status" class="text-xs font-semibold text-center ${
                        otpVerifying ? 'text-[#1B4332] animate-pulse' : 'text-[#556159]'
                      }">
                        ${
                          otpVerifying
                            ? '⏳ Verificando código…'
                            : 'Al completar o pegar el 6.º dígito se verificará automáticamente.'
                        }
                      </p>

                      <button
                        type="button"
                        id="btn-otp-resend"
                        ${otpVerifying ? 'disabled' : ''}
                        class="w-full py-2 text-xs font-semibold text-[#1B4332] hover:underline cursor-pointer"
                      >
                        ¿No llegó el código? Solicitar uno nuevo
                      </button>
                    </div>
                  `
                        : `
                    <!-- Pantalla 2 de Nueva Contraseña: SOLO Crear y Confirmar Contraseña -->
                    <form id="auth-reset-password-form" class="space-y-3.5">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Nueva Contraseña (mínimo 8 caracteres) *</label>
                        <div class="relative">
                          <input
                            name="new_password"
                            type="password"
                            required
                            minlength="8"
                            autocomplete="new-password"
                            class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 pr-10 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            tabindex="-1"
                            data-toggle-password
                            aria-label="Mostrar contraseña"
                            class="absolute inset-y-0 right-0 flex items-center justify-center w-10 text-[#556159] hover:text-[#143022] cursor-pointer"
                          >
                            ${EYE_OPEN_SVG}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Confirmar Nueva Contraseña *</label>
                        <div class="relative">
                          <input
                            name="confirm_password"
                            type="password"
                            required
                            minlength="8"
                            autocomplete="new-password"
                            class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 pr-10 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                            placeholder="••••••••"
                          />
                          <button
                            type="button"
                            tabindex="-1"
                            data-toggle-password
                            aria-label="Mostrar contraseña"
                            class="absolute inset-y-0 right-0 flex items-center justify-center w-10 text-[#556159] hover:text-[#143022] cursor-pointer"
                          >
                            ${EYE_OPEN_SVG}
                          </button>
                        </div>
                      </div>
                      <button
                        type="submit"
                        ${busy ? 'disabled' : ''}
                        class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold shadow-md transition-all active:scale-[0.98] cursor-pointer"
                      >
                        <span>${busy ? 'Guardando contraseña…' : '✅ Guardar Nueva Contraseña'}</span>
                      </button>
                    </form>
                  `
                  }

                  <button
                    type="button"
                    id="btn-back-to-login"
                    class="w-full py-2 rounded-xl border border-stone-200 bg-white/75 hover:bg-white text-xs font-semibold text-[#556159] transition cursor-pointer"
                  >
                    ← Volver a Iniciar Sesión
                  </button>
                </div>
              `
                  : activeTab === 'login'
                    ? `
                <form id="auth-login-form" class="space-y-4">
                  <div>
                    <label class="block text-sm font-semibold text-[#1F2421] mb-1.5">Usuario o correo electrónico</label>
                    <div class="relative">
                      <span class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-[#3C4B42]">
                        ${USER_MAIL_SVG}
                      </span>
                      <input
                        id="login-email-input"
                        name="email"
                        type="text"
                        required
                        autocomplete="username"
                        class="w-full h-11 rounded-xl border border-stone-300 bg-white pl-10 pr-3.5 text-sm text-[#1F2421] placeholder:text-[#6B756F] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="ejemplo@correo.com o productor@gmail.com"
                        value="${escapeHtml(loginEmailDraft)}"
                      />
                    </div>
                  </div>

                  <div>
                    <label class="block text-sm font-semibold text-[#1F2421] mb-1.5">Contraseña</label>
                    <div class="flex items-center gap-2">
                      <div class="relative flex-1 min-w-0">
                        <span class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-[#3C4B42]">
                          ${LOCK_SVG}
                        </span>
                        <input
                          name="password"
                          type="password"
                          required
                          autocomplete="current-password"
                          class="w-full h-11 rounded-xl border border-stone-300 bg-white pl-10 pr-10 text-sm text-[#1F2421] placeholder:text-[#6B756F] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          tabindex="-1"
                          data-toggle-password
                          aria-label="Mostrar contraseña"
                          class="absolute inset-y-0 right-0 flex items-center justify-center w-10 text-[#3C4B42] hover:text-[#143022] transition-all duration-200 active:scale-[0.95] cursor-pointer"
                        >
                          ${EYE_OPEN_SVG}
                        </button>
                      </div>
                      <button
                        type="button"
                        id="btn-login-fingerprint"
                        ${busy ? 'disabled' : ''}
                        title="Iniciar sesión con Huella Dactilar"
                        aria-label="Iniciar sesión con Huella Dactilar"
                        class="shrink-0 h-11 w-11 rounded-xl bg-[#F9EBE4] hover:bg-[#F3DDD1] border border-[#B85D3B]/35 text-[#9C4F32] flex items-center justify-center shadow-xs transition-all duration-200 active:scale-[0.98] cursor-pointer"
                      >
                        ${FINGERPRINT_SVG}
                      </button>
                      <button
                        type="button"
                        id="btn-login-faceid"
                        ${busy ? 'disabled' : ''}
                        title="Iniciar sesión con Face ID"
                        aria-label="Iniciar sesión con Face ID"
                        class="shrink-0 h-11 w-11 rounded-xl bg-amber-100/90 hover:bg-amber-200/90 border border-amber-400/50 text-amber-800 flex items-center justify-center shadow-xs transition-all duration-200 active:scale-[0.98] cursor-pointer"
                      >
                        ${FACEID_SVG}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    ${busy ? 'disabled' : ''}
                    class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold ring-1 ring-inset ring-white/15 shadow-[0_12px_24px_-8px_rgba(20,48,34,0.55)] transition-all duration-200 active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2"
                  >
                    <span>${busy ? 'Verificando…' : 'Entrar al Sistema'}</span>
                  </button>

                  <div class="text-center pt-0.5">
                    <button
                      type="button"
                      id="btn-forgot-password"
                      class="text-sm font-semibold text-[#1B4332] hover:text-[#9C4F32] underline underline-offset-2 transition cursor-pointer"
                    >
                      ¿Has olvidado tu contraseña?
                    </button>
                  </div>
                </form>
              `
                  : !registerProfileConfirmed || !selectedRegisterEntity
                    ? `
                ${
                  !online
                    ? `<div class="rounded-2xl p-3.5 bg-amber-50/95 border border-amber-300/70 text-amber-900 text-xs font-semibold">
                        📡 ${escapeHtml(ONLINE_REQUIRED_MSG)}
                      </div>`
                    : ''
                }
                ${renderEntitySelectorCardsHtml({ selected: selectedRegisterEntity, context: 'register' })}
              `
                    : `
                ${
                  !online
                    ? `<div class="rounded-2xl p-3.5 bg-amber-50/95 border border-amber-300/70 text-amber-900 text-xs font-semibold">
                        📡 ${escapeHtml(ONLINE_REQUIRED_MSG)}
                      </div>`
                    : ''
                }
                <div class="rounded-2xl px-3.5 py-2.5 bg-[#E9F2EC] border border-[#B7E4C7] flex flex-wrap items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#143022]">
                    <span>${selectedRegisterEntity === 'AGROINDUSTRIA' ? '🏭' : selectedRegisterEntity === 'COMPRADOR' ? '🛒' : '🚜'}</span>
                    <span>Registrando como: ${escapeHtml(getEntityLabel(selectedRegisterEntity))}</span>
                  </span>
                  <button
                    type="button"
                    data-change-entity="register"
                    class="text-[11px] font-semibold text-[#1B4332] hover:text-[#9C4F32] underline cursor-pointer"
                  >
                    Cambiar perfil
                  </button>
                </div>

                <form id="auth-register-form" class="space-y-3 view-enter">
                  <div>
                    <label class="block text-xs font-semibold text-[#3C4B42] mb-1">
                      ${selectedRegisterEntity === 'AGROINDUSTRIA' ? 'Nombre del Representante / Responsable *' : 'Nombre completo *'}
                    </label>
                    <div class="relative">
                      <span class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-[#556159]">
                        ${USER_MAIL_SVG}
                      </span>
                      <input
                        name="nombre"
                        type="text"
                        required
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 pl-10 pr-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="Ej. Ing. María Fernanda Rojas"
                      />
                    </div>
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Correo electrónico *</label>
                      <input
                        name="email"
                        type="email"
                        required
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="${selectedRegisterEntity === 'AGROINDUSTRIA' ? 'compras@agroindustria.ve' : 'correo@finca.ve'}"
                      />
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Contraseña (mín. 8 caracteres) *</label>
                      <div class="relative">
                        <span class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-[#556159]">
                          ${LOCK_SVG}
                        </span>
                        <input
                          name="password"
                          type="password"
                          required
                          minlength="8"
                          autocomplete="new-password"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 pl-9 pr-10 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="Mínimo 8 caracteres"
                        />
                        <button
                          type="button"
                          tabindex="-1"
                          data-toggle-password
                          aria-label="Mostrar contraseña"
                          class="absolute inset-y-0 right-0 flex items-center justify-center w-10 text-[#556159] hover:text-[#143022] transition-all duration-200 active:scale-[0.95] cursor-pointer"
                        >
                          ${EYE_OPEN_SVG}
                        </button>
                      </div>
                    </div>
                  </div>

                  ${
                    selectedRegisterEntity === 'COMPRADOR'
                      ? `
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Teléfono / WhatsApp (opcional)</label>
                      <input
                        name="telefono"
                        type="tel"
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="Ej. +58 412-555-0192"
                      />
                    </div>
                    <input type="hidden" name="rol" value="INSPECTOR" />
                  `
                      : selectedRegisterEntity === 'AGROINDUSTRIA'
                      ? `
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Razón Social de la Empresa / Agroindustria *</label>
                      <input
                        name="finca_nombre"
                        type="text"
                        required
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        placeholder="Ej. Procesadora Agroindustrial Carabobo C.A."
                      />
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">RIF / ID Fiscal *</label>
                        <input
                          name="rif"
                          type="text"
                          required
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono uppercase text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="Ej. J-30482910-4"
                        />
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Sector Industrial *</label>
                        <select
                          name="sector_industrial"
                          required
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3 text-xs font-semibold text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        >
                          ${SECTOR_INDUSTRIAL_OPTIONS.map((sec) => `<option value="${escapeHtml(sec)}">${escapeHtml(sec)}</option>`).join('')}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Estado de Operación Principal *</label>
                      <select
                        name="codigo_estado"
                        class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3 font-mono text-xs text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                        required
                      >
                        ${ESTADOS_VENEZUELA.map((e) => `<option value="${e.code}">${e.code} · ${e.name}</option>`).join('')}
                      </select>
                    </div>
                    <input type="hidden" name="rol" value="PRODUCTOR" />
                  `
                      : `
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Nombre de la Finca / Unidad de Producción *</label>
                        <input
                          name="finca_nombre"
                          type="text"
                          required
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="Ej. Hato La Esperanza"
                        />
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Hierro / Código Sanitario (opcional)</label>
                        <input
                          name="codigo_sanitario"
                          type="text"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3.5 text-sm font-mono text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          placeholder="Ej. HLE-VE-01"
                        />
                      </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Estado de Venezuela *</label>
                        <select
                          name="codigo_estado"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3 font-mono text-xs text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          required
                        >
                          ${ESTADOS_VENEZUELA.map((e) => `<option value="${e.code}">${e.code} · ${e.name}</option>`).join('')}
                        </select>
                      </div>
                      <div>
                        <label class="block text-xs font-semibold text-[#3C4B42] mb-1">Rol Inicial *</label>
                        <select
                          name="rol"
                          class="w-full h-11 rounded-xl border border-stone-300/90 bg-white/90 px-3 text-xs font-semibold text-[#1F2421] focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/30 transition"
                          required
                        >
                          <option value="PRODUCTOR">PRODUCTOR / VETERINARIO</option>
                          <option value="INSPECTOR">INSPECTOR / COMPRADOR</option>
                        </select>
                      </div>
                    </div>
                  `
                  }

                  <!-- Planes Condicionales según Perfil Elegido -->
                  <div class="pt-1 space-y-2">
                    <label class="block text-xs font-bold uppercase tracking-wide text-[#1B4332]">
                      Planes Disponibles para ${escapeHtml(getEntityLabel(selectedRegisterEntity))}
                    </label>
                    ${renderConditionalPlansHtml({
                      entityType: selectedRegisterEntity,
                      selectedPlan: selectedRegisterPlan,
                      mode: 'onboarding',
                    })}
                  </div>

                  <p class="text-[11px] text-[#556159] bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-900/10">
                    🛡️ Enrolamiento inicial online: persiste tu perfil <strong>${escapeHtml(selectedRegisterEntity)}</strong> en Turso y genera tu llave hardware no extraíble (<span class="font-mono">extractable: false</span>) + Certificado Mini-PKI.
                  </p>

                  <button
                    type="submit"
                    ${busy ? 'disabled' : ''}
                    class="w-full h-11 rounded-xl bg-gradient-to-r from-[#143022] via-[#1B4332] to-[#2D6A4F] hover:from-[#1B4332] hover:to-[#34785A] text-white text-sm font-semibold ring-1 ring-inset ring-white/15 shadow-[0_12px_24px_-8px_rgba(20,48,34,0.55)] transition-all duration-200 active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2"
                  >
                    <span>${busy ? 'Creando cuenta y certificado…' : 'Crear Cuenta y Emitir Certificado'}</span>
                  </button>
                </form>
              `
              }

              <!-- Separador -->
              <div class="relative flex items-center py-0.5">
                <div class="flex-grow border-t border-[#143022]/15"></div>
                <span class="shrink mx-3 text-xs sm:text-sm font-bold uppercase tracking-wider text-[#3C4B42]">O CONTINÚA CON</span>
                <div class="flex-grow border-t border-[#143022]/15"></div>
              </div>

              <!-- Botón Continuar con Google (Requiere conexión para enrolamiento inicial) -->
              <button
                type="button"
                id="btn-google-auth"
                ${busy ? 'disabled' : ''}
                class="w-full h-11 flex items-center justify-center gap-3 px-4 rounded-xl bg-white hover:bg-stone-50 border border-stone-300 text-[#1F2421] text-sm font-semibold shadow-xs transition-all duration-200 active:scale-[0.98] cursor-pointer"
              >
                <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z"/>
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.02c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.11A12 12 0 0 0 12 24Z"/>
                  <path fill="#FBBC05" d="M5.28 14.27A7.22 7.22 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.11Z"/>
                  <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.11c.95-2.84 3.6-4.96 6.72-4.96Z"/>
                </svg>
                <span>Continuar con Google</span>
              </button>

              ${
                showGoogleOfficialButton
                  ? `
                <div class="p-3 rounded-2xl bg-white/95 border border-stone-200 space-y-2 text-center view-enter">
                  <p class="text-xs sm:text-sm font-semibold text-[#3C4B42]">Selecciona tu cuenta con el botón oficial de Google:</p>
                  <div id="google-gsi-btn-slot" class="flex justify-center min-h-[44px]"></div>
                </div>
              `
                  : ''
              }
            `
              }
              </div>
            </div>
          </div>

          <p class="text-center text-xs sm:text-sm font-medium text-white/90 tracking-wide lg:hidden">
            Plataforma en la Nube · Turso + Cloudflare R2 · QR & Web NFC
          </p>
        </div>

        <!-- Footer Institucional Armonioso (Solo Móvil / Tablet < 1024px; en escritorio vive integrado en la columna izquierda) -->
        <div class="lg:hidden w-full max-w-md sm:max-w-2xl mt-5 rounded-2xl bg-white/90 backdrop-blur-md border border-white/60 px-2.5 py-1 shadow-[0_14px_34px_-12px_rgba(8,24,16,0.45)] overflow-x-hidden">
          ${renderInstitutionalFooter('auth')}
        </div>
      </div>
    `;

    // Botón Mostrar/Ocultar Contraseña (Ojito) en Login y Registro
    root.querySelectorAll<HTMLButtonElement>('[data-toggle-password]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = btn.parentElement?.querySelector<HTMLInputElement>('input');
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.innerHTML = showing ? EYE_OPEN_SVG : EYE_OFF_SVG;
        btn.setAttribute('aria-label', showing ? 'Mostrar contraseña' : 'Ocultar contraseña');
      });
    });

    // Tabs Login / Registro
    root.querySelectorAll<HTMLButtonElement>('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.authTab as AuthModeTab;
        recoveryStep = 0;
        feedbackMsg = '';
        showGoogleOfficialButton = false;
        render();
      });
    });

    // Paso 1 Obligatorio: Seleccionar Perfil (FINCA | AGROINDUSTRIA | COMPRADOR)
    root.querySelectorAll<HTMLButtonElement>('[data-pick-entity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.pickEntity as EntityType;
        const ctx = btn.dataset.entityCtx;
        if (picked !== 'FINCA' && picked !== 'AGROINDUSTRIA' && picked !== 'COMPRADOR') return;
        feedbackMsg = '';
        if (ctx === 'onboarding' && pendingOnboarding) {
          pendingOnboarding = {
            ...pendingOnboarding,
            entityType: picked,
            planTier: getDefaultPlanForEntity(picked),
            rolUnidad:
              picked === 'COMPRADOR'
                ? 'Comprador / Visitante'
                : picked === 'AGROINDUSTRIA'
                  ? 'Director / Comprador B2B'
                  : 'Productor / Propietario',
          };
        } else {
          selectedRegisterEntity = picked;
          selectedRegisterPlan = getDefaultPlanForEntity(picked);
        }
        render();
      });
    });

    // Confirmar Perfil Elegido -> Habilitar Formulario Adaptativo y Planes Condicionales
    root.querySelectorAll<HTMLButtonElement>('[data-confirm-entity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ctx = btn.dataset.confirmEntity;
        feedbackMsg = '';
        if (ctx === 'onboarding' && pendingOnboarding) {
          if (!pendingOnboarding.entityType) return;
          pendingOnboarding = {
            ...pendingOnboarding,
            entityConfirmed: true,
          };
        } else {
          if (!selectedRegisterEntity) return;
          registerProfileConfirmed = true;
        }
        render();
      });
    });

    // Enlace discreto para activar cuenta productiva (Finca / Agroindustria)
    root.querySelectorAll<HTMLButtonElement>('[data-activate-productive]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ctx = btn.dataset.activateProductive;
        feedbackMsg = '';
        if (ctx === 'onboarding' && pendingOnboarding) {
          pendingOnboarding = {
            ...pendingOnboarding,
            entityType: 'FINCA',
            planTier: getDefaultPlanForEntity('FINCA'),
            rolUnidad: 'Productor / Propietario',
            entityConfirmed: false,
          };
        } else {
          selectedRegisterEntity = 'FINCA';
          selectedRegisterPlan = getDefaultPlanForEntity('FINCA');
          registerProfileConfirmed = false;
        }
        render();
      });
    });

    // Cambiar Perfil en cualquier momento antes de finalizar el alta
    root.querySelectorAll<HTMLButtonElement>('[data-change-entity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ctx = btn.dataset.changeEntity;
        feedbackMsg = '';
        if (ctx === 'onboarding' && pendingOnboarding) {
          syncOnboardingDraftFromDom();
          pendingOnboarding = {
            ...pendingOnboarding,
            entityConfirmed: false,
          };
        } else {
          registerProfileConfirmed = false;
        }
        render();
      });
    });

    // Selección de Plan Condicional (Registro normal u Onboarding Google) preservando borradores
    root.querySelectorAll<HTMLButtonElement>('[data-select-plan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const plan = btn.dataset.selectPlan as PlanTier;
        if (
          plan !== 'SEMILLA' &&
          plan !== 'FINCA_PRO' &&
          plan !== 'HACIENDA_ULTRA' &&
          plan !== 'AGROINDUSTRIA_B2B'
        ) {
          return;
        }
        if (pendingOnboarding) {
          syncOnboardingDraftFromDom();
          pendingOnboarding = {
            ...pendingOnboarding,
            planTier: plan,
          };
          render();
          return;
        }
        // Preservar campos escritos en #auth-register-form al cambiar plan
        const regForm = root.querySelector<HTMLFormElement>('#auth-register-form');
        const snapshot: Record<string, string> = {};
        if (regForm) {
          new FormData(regForm).forEach((v, k) => {
            snapshot[k] = String(v);
          });
        }
        selectedRegisterPlan = plan;
        render();
        const nextForm = root.querySelector<HTMLFormElement>('#auth-register-form');
        if (nextForm) {
          Object.entries(snapshot).forEach(([k, v]) => {
            const el = nextForm.elements.namedItem(k) as
              | HTMLInputElement
              | HTMLSelectElement
              | null;
            if (el) el.value = v;
          });
        }
      });
    });

    root.querySelector('#btn-cancel-verify-email')?.addEventListener('click', () => {
      verifyEmailPending = '';
      verifyEmailBusy = false;
      activeTab = 'login';
      feedbackMsg = '';
      render();
    });

    root.querySelector('#btn-resend-verify-email')?.addEventListener('click', async () => {
      if (!verifyEmailPending || verifyEmailBusy) return;
      verifyEmailBusy = true;
      feedbackMsg = '';
      render();
      try {
        const res = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'resend_verification',
            email: verifyEmailPending,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'No se pudo reenviar el código.');
        }
        feedbackKind = 'success';
        feedbackMsg = data.message || `Nuevo código enviado a ${verifyEmailPending}.`;
      } catch (err) {
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : 'Error reenviando el código.';
      } finally {
        verifyEmailBusy = false;
        render();
      }
    });

    root.querySelector<HTMLFormElement>('#form-verify-email')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!verifyEmailPending || verifyEmailBusy) return;
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const code = String(fd.get('verify_code') || '').replace(/\D/g, '').slice(0, 6);
      if (code.length !== 6) {
        feedbackKind = 'error';
        feedbackMsg = 'Ingresa los 6 dígitos del código recibido en tu correo.';
        render();
        return;
      }

      verifyEmailBusy = true;
      feedbackMsg = '';
      render();
      try {
        const res = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'verify_email',
            email: verifyEmailPending,
            code,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          user?: Parameters<typeof completeVerifiedApiUser>[0];
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Código incorrecto o expirado.');
        }
        if (data.user) {
          verifyEmailPending = '';
          verifyEmailBusy = false;
          completeVerifiedApiUser(data.user);
          return;
        }
        loginEmailDraft = verifyEmailPending;
        verifyEmailPending = '';
        activeTab = 'login';
        feedbackKind = 'success';
        feedbackMsg = '✅ Cuenta confirmada correctamente. Ya puedes iniciar sesión.';
      } catch (err) {
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : 'Error verificando la cuenta.';
      } finally {
        verifyEmailBusy = false;
        render();
      }
    });

    // Abrir flujo "¿Has olvidado tu contraseña?"
    root.querySelector('#btn-forgot-password')?.addEventListener('click', () => {
      recoveryStep = 1;
      recoveryResetToken = '';
      otpVerifying = false;
      recoveryEmail = loginEmailDraft.trim();
      feedbackMsg = '';
      render();
    });

    root.querySelector('#btn-back-to-login')?.addEventListener('click', () => {
      recoveryStep = 0;
      recoveryResetToken = '';
      otpVerifying = false;
      feedbackMsg = '';
      render();
    });

    root.querySelector('#btn-otp-resend')?.addEventListener('click', () => {
      recoveryStep = 1;
      recoveryResetToken = '';
      otpVerifying = false;
      feedbackMsg = '';
      render();
    });

    // Paso 1: Solicitar código OTP de 6 dígitos por correo
    root.querySelector<HTMLFormElement>('#auth-otp-request-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const targetEmail = String(fd.get('recovery_email') || '').trim().toLowerCase();
      if (!targetEmail) return;

      recoveryEmail = targetEmail;
      recoveryResetToken = '';
      otpVerifying = false;
      busy = true;
      feedbackMsg = '';
      render();

      try {
        const res = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'request_otp',
            email: targetEmail,
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; message?: string; error?: string };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'No se pudo enviar el código de verificación.');
        }
        busy = false;
        recoveryStep = 2;
        feedbackKind = 'success';
        feedbackMsg = payload.message || 'Código de 6 dígitos enviado. Vigencia: 5 minutos.';
        render();
        root.querySelector<HTMLInputElement>('#otp-auto-input')?.focus();
      } catch (err) {
        busy = false;
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    // Pantalla 1 (Paso 2): Auto-verificación instantánea al escribir o pegar el 6.º dígito
    const otpAutoInput = root.querySelector<HTMLInputElement>('#otp-auto-input');
    if (otpAutoInput) {
      const verifyOtpAutomatically = async (digits: string): Promise<void> => {
        if (otpVerifying || digits.length !== 6) return;
        otpVerifying = true;
        feedbackMsg = '';
        render();

        try {
          const res = await fetch('/api/auth/password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'verify_otp',
              email: recoveryEmail,
              otp: digits,
            }),
          });
          const payload = (await res.json()) as {
            ok?: boolean;
            reset_token?: string;
            message?: string;
            error?: string;
          };
          if (!res.ok || !payload.ok || !payload.reset_token) {
            throw new Error(payload.error || 'Código de verificación incorrecto o expirado.');
          }

          otpVerifying = false;
          recoveryResetToken = payload.reset_token;
          recoveryStep = 3;
          feedbackKind = 'success';
          feedbackMsg = payload.message || 'Código verificado. Crea ahora tu nueva contraseña.';
          render();
        } catch (err) {
          otpVerifying = false;
          feedbackKind = 'error';
          feedbackMsg = err instanceof Error ? err.message : String(err);
          render();
          root.querySelector<HTMLInputElement>('#otp-auto-input')?.focus();
        }
      };

      otpAutoInput.addEventListener('input', () => {
        const cleanDigits = otpAutoInput.value.replace(/\D/g, '').slice(0, 6);
        if (otpAutoInput.value !== cleanDigits) {
          otpAutoInput.value = cleanDigits;
        }
        if (cleanDigits.length === 6) {
          void verifyOtpAutomatically(cleanDigits);
        }
      });
    }

    // Pantalla 2 (Paso 3): Guardar Nueva Contraseña con reset_token verificado -> entrar al panel
    root.querySelector<HTMLFormElement>('#auth-reset-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const newPassword = String(fd.get('new_password') || '');
      const confirmPassword = String(fd.get('confirm_password') || '');

      if (newPassword.length < 8) {
        feedbackKind = 'error';
        feedbackMsg = 'La nueva contraseña debe tener al menos 8 caracteres.';
        render();
        return;
      }
      if (newPassword !== confirmPassword) {
        feedbackKind = 'error';
        feedbackMsg = 'Las contraseñas no coinciden.';
        render();
        return;
      }

      busy = true;
      feedbackMsg = '';
      render();

      try {
        const res = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'reset_password',
            email: recoveryEmail,
            reset_token: recoveryResetToken,
            password: newPassword,
            confirm_password: confirmPassword,
          }),
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          error?: string;
          user?: {
            id: string;
            email: string;
            name: string;
            rol: DemoRoleProfile;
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
            entity_type?: EntityType | null;
            plan_tier?: PlanTier | null;
            codigo_sanitario?: string | null;
            rif?: string | null;
            sector_industrial?: string | null;
            latitud?: number | null;
            longitud?: number | null;
            ubicacion_publica?: number;
          };
        };
        if (!res.ok || !payload.ok || !payload.user) {
          throw new Error(payload.error || 'No se pudo actualizar la contraseña.');
        }

        const u = payload.user;
        const resolvedEntity: EntityType = normalizeClientEntityType(u.entity_type);
        completeSignIn({
          email: u.email,
          nombre: u.name,
          rol: u.rol,
          credentialId: u.id,
          unidadId: u.unidad_id || appState.activeUnidadId,
          entityType: resolvedEntity,
          planTier: u.plan_tier || getDefaultPlanForEntity(resolvedEntity),
          codigoSanitario: u.codigo_sanitario || undefined,
          rif: u.rif || undefined,
          sectorIndustrial: u.sector_industrial || undefined,
          finca: u.finca || undefined,
          ubicacion: u.ubicacion || undefined,
          telefono: u.telefono || undefined,
          correoContacto: u.correo_contacto || undefined,
          sitioWeb: u.sitio_web || undefined,
          descripcionEmpresa: u.descripcion_empresa || undefined,
          empresaSlug: u.empresa_slug || undefined,
          logoEmpresaUrl: u.logo_empresa_url || undefined,
          rolUnidad: u.rol_unidad || undefined,
          latitud: u.latitud ?? null,
          longitud: u.longitud ?? null,
          ubicacionPublica: Number(u.ubicacion_publica ?? 0) === 1,
          provider: 'LOCAL',
          authenticatedAt: new Date().toISOString(),
        });
      } catch (err) {
        busy = false;
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    // Submit Iniciar Sesión (valida contra password_hash en Turso si hay red, con fallback local/offline)
    root.querySelector<HTMLFormElement>('#auth-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const email = String(fd.get('email') || '').trim().toLowerCase();
      const password = String(fd.get('password') || '');

      busy = true;
      feedbackMsg = '';
      render();

      try {
        // 1. Intentar autenticación contra Turso (password_hash scrypt) si hay red y parece correo
        if (isNavigatorOnline() && email.includes('@')) {
          const apiRes = await fetch('/api/auth/password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'login', email, password }),
          });
          const apiData = (await apiRes.json()) as {
            ok?: boolean;
            error?: string;
            message?: string;
            email?: string;
            user?: Parameters<typeof completeVerifiedApiUser>[0];
          };
          if (apiRes.status === 403 && apiData.error === 'EMAIL_NOT_VERIFIED') {
            busy = false;
            verifyEmailPending = apiData.email || email;
            loginEmailDraft = verifyEmailPending;
            feedbackKind = 'info';
            feedbackMsg =
              apiData.message || 'Debes confirmar tu correo electrónico antes de ingresar.';
            render();
            return;
          }
          if (apiRes.ok && apiData.ok && apiData.user) {
            completeVerifiedApiUser(apiData.user);
            return;
          }
          // Si Turso respondió error explícito y no existe en cuentas locales, mostrar ese error
          const localMatch = loadLocalAccounts().find((a) => a.email.toLowerCase() === email);
          if (!localMatch && apiData.error) {
            throw new Error(apiData.error);
          }
        }

        const accounts = loadLocalAccounts();
        const found = accounts.find((a) => a.email.toLowerCase() === email);
        if (!found) {
          throw new Error('Cuenta no encontrada. Inicia sesión con Google o usa "¿Has olvidado tu contraseña?".');
        }
        const hashed = await sha256Hex(password);
        if (found.passwordHash !== hashed) {
          throw new Error('Contraseña incorrecta.');
        }

        const localEntity: EntityType = found.entityType ?? 'FINCA';
        completeSignIn({
          email: found.email,
          nombre: found.nombre,
          rol: found.rol,
          credentialId: found.credentialId,
          unidadId: found.unidadId || appState.activeUnidadId,
          entityType: localEntity,
          planTier: found.planTier ?? getDefaultPlanForEntity(localEntity),
          provider: 'LOCAL',
          authenticatedAt: new Date().toISOString(),
        });
      } catch (err) {
        busy = false;
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    const emailInputEl = root.querySelector<HTMLInputElement>('#login-email-input');
    emailInputEl?.addEventListener('input', () => {
      loginEmailDraft = emailInputEl.value;
    });

    // Validación estricta previa antes de activar sensores biométricos (Huella o Face ID)
    const handleStrictBiometricLogin = async (modality: BiometricModality): Promise<void> => {
      const identifier = (emailInputEl?.value ?? loginEmailDraft).trim().toLowerCase();
      loginEmailDraft = identifier;
      const incognitoOrUnlinkedMsg =
        'Inicia sesión primero con Google para vincular tu huella o Face ID en este dispositivo/ventana.';

      if (!identifier) {
        feedbackKind = 'info';
        feedbackMsg = incognitoOrUnlinkedMsg;
        render();
        return;
      }

      const userBiometrics = await getBiometriasByEmail(identifier);
      const enrolledRecord = userBiometrics.find((b) => b.modality === modality);

      if (!enrolledRecord) {
        feedbackKind = 'info';
        feedbackMsg = incognitoOrUnlinkedMsg;
        render();
        return;
      }

      busy = true;
      feedbackKind = 'info';
      feedbackMsg =
        modality === 'FINGERPRINT'
          ? 'Verificando Huella Dactilar vinculada…'
          : 'Mira de frente al centro para verificar Face ID…';
      render();

      if (modality === 'FINGERPRINT') {
        try {
          const check = await verifyEnrolledFingerprint(enrolledRecord);
          if (!check.verified) {
            throw new Error('No se pudo validar la huella dactilar en este dispositivo.');
          }
          completeSignIn({
            email: enrolledRecord.email,
            nombre: enrolledRecord.nombre,
            rol: enrolledRecord.rol,
            credentialId: enrolledRecord.credential_id,
            unidadId: enrolledRecord.unidad_id || appState.activeUnidadId,
            provider: 'BIOMETRIC',
            authenticatedAt: new Date().toISOString(),
          });
        } catch (err) {
          busy = false;
          feedbackKind = 'error';
          feedbackMsg = err instanceof Error ? err.message : String(err);
          render();
        }
        return;
      }

      const res = await verifyFaceIdOfflineOrOnline(identifier);
      if (res.cancelled) {
        busy = false;
        feedbackMsg = '';
        render();
        return;
      }

      if (!res.verified || !res.matchedRecord) {
        busy = false;
        feedbackKind = 'error';
        feedbackMsg = res.error ?? 'Verificación Face ID rechazada.';
        render();
        return;
      }

      completeSignIn({
        email: res.matchedRecord.email,
        nombre: res.matchedRecord.nombre,
        rol: res.matchedRecord.rol,
        credentialId: res.matchedRecord.credential_id,
        unidadId: res.matchedRecord.unidad_id || appState.activeUnidadId,
        provider: 'BIOMETRIC',
        authenticatedAt: new Date().toISOString(),
      });
    };

    root.querySelector('#btn-login-fingerprint')?.addEventListener('click', () => {
      void handleStrictBiometricLogin('FINGERPRINT');
    });

    root.querySelector('#btn-login-faceid')?.addEventListener('click', () => {
      void handleStrictBiometricLogin('FACE_ID');
    });

    // Submit Registro (OBLIGATORIAMENTE ONLINE + Validación de entity_type en Backend Turso)
    root.querySelector<HTMLFormElement>('#auth-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();

      if (!isNavigatorOnline()) {
        feedbackKind = 'error';
        feedbackMsg = ONLINE_REQUIRED_MSG;
        render();
        return;
      }

      if (!selectedRegisterEntity || !registerProfileConfirmed) {
        feedbackKind = 'error';
        feedbackMsg = 'Selecciona primero si te registras como Finca / Productor o Agroindustria / Empresa B2B.';
        render();
        return;
      }

      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const nombre = String(fd.get('nombre') || '').trim();
      const email = String(fd.get('email') || '').trim().toLowerCase();
      const password = String(fd.get('password') || '');
      const fincaNombre = String(fd.get('finca_nombre') || '').trim();
      const telefonoReg = String(fd.get('telefono') || '').trim();
      const codigoEstado = String(fd.get('codigo_estado') || 'VE-G');
      const rol = String(fd.get('rol') || 'PRODUCTOR') as DemoRoleProfile;
      const codigoSanitario = String(fd.get('codigo_sanitario') || '').trim();
      const rif = String(fd.get('rif') || '').trim().toUpperCase();
      const sectorIndustrial = String(fd.get('sector_industrial') || '').trim();
      const isCompradorReg = selectedRegisterEntity === 'COMPRADOR';

      if (password.length < 8) {
        feedbackKind = 'error';
        feedbackMsg = 'La contraseña debe tener al menos 8 caracteres.';
        render();
        return;
      }

      if (selectedRegisterEntity === 'AGROINDUSTRIA' && !rif) {
        feedbackKind = 'error';
        feedbackMsg = 'El RIF / ID Fiscal es obligatorio para cuentas de Agroindustria / Empresa B2B.';
        render();
        return;
      }

      busy = true;
      feedbackMsg = '';
      render();

      try {
        const db = await getLocalDb();
        const nowIso = new Date().toISOString();
        const unidadId = isCompradorReg ? '' : generateUUIDv7();
        const estadoInfo = ESTADOS_VENEZUELA.find((st) => st.code === codigoEstado);
        const ubicacionTexto = estadoInfo ? `${estadoInfo.name}, Venezuela` : 'Venezuela';

        // 1. Registrar en Backend Turso con validación estricta de entity_type y plan_tier
        const regRes = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register',
            nombre,
            email,
            password,
            entity_type: selectedRegisterEntity,
            plan_tier: selectedRegisterPlan,
            finca: isCompradorReg ? undefined : fincaNombre,
            ubicacion: isCompradorReg ? undefined : ubicacionTexto,
            telefono: telefonoReg || undefined,
            unidad_id: isCompradorReg ? undefined : unidadId,
            rol: isCompradorReg ? 'INSPECTOR' : rol,
            codigo_sanitario: selectedRegisterEntity === 'FINCA' ? codigoSanitario || undefined : undefined,
            rif: selectedRegisterEntity === 'AGROINDUSTRIA' ? rif : undefined,
            sector_industrial:
              selectedRegisterEntity === 'AGROINDUSTRIA' ? sectorIndustrial || undefined : undefined,
          }),
        });
        const regPayload = (await regRes.json()) as {
          ok?: boolean;
          requiresVerification?: boolean;
          email?: string;
          warning?: string;
          error?: string;
          user?: {
            id: string;
            email: string;
            name: string;
            rol: DemoRoleProfile;
            finca?: string | null;
            ubicacion?: string | null;
            telefono?: string | null;
            empresa_slug?: string | null;
            rol_unidad?: string | null;
            unidad_id?: string | null;
            entity_type?: EntityType | null;
            plan_tier?: PlanTier | null;
            codigo_sanitario?: string | null;
            rif?: string | null;
            sector_industrial?: string | null;
          };
        };

        if (regRes.ok && regPayload.ok && regPayload.requiresVerification) {
          busy = false;
          verifyEmailPending = regPayload.email || email;
          loginEmailDraft = verifyEmailPending;
          feedbackKind = regPayload.warning ? 'info' : 'success';
          feedbackMsg = regPayload.warning
            ? `Cuenta creada, pero hubo un aviso al enviar el correo: ${regPayload.warning}`
            : `Te enviamos un código de 6 dígitos a ${verifyEmailPending}.`;
          render();
          return;
        }

        if (!regRes.ok || !regPayload.ok || !regPayload.user) {
          throw new Error(regPayload.error || 'No se pudo completar el registro en Turso.');
        }

        const createdUser = regPayload.user;
        const resolvedEntity: EntityType = normalizeClientEntityType(
          createdUser.entity_type ?? selectedRegisterEntity,
        );
        const resolvedUnidadId = isCompradorReg ? '' : createdUser.unidad_id || unidadId;
        const resolvedPlan: PlanTier =
          createdUser.plan_tier || selectedRegisterPlan || getDefaultPlanForEntity(resolvedEntity);

        if (!isCompradorReg && resolvedUnidadId) {
          const nuevaUnidad: UnidadProduccionRecord = {
            id: resolvedUnidadId,
            nombre: fincaNombre,
            codigo_estado: codigoEstado,
            municipio: estadoInfo?.name ?? 'Capital',
            vocacion: 'MIXTA',
            propietario_nombre: nombre,
            created_at: nowIso,
            updated_at: nowIso,
          };
          await db.put('unidades_produccion', nuevaUnidad);
        }

        // 2. Mantener intacto el flujo WebAuthn / Passkeys + Certificado Mini-PKI local
        const reg = await registerWebAuthnDeviceCredential({
          credentialId: createdUser.id,
          titularNombre: nombre,
          preferSimulation: true,
        });
        await issueLocalDelegationCertificate({
          credentialId: reg.credentialId,
          unidadId: resolvedUnidadId || null,
          rol: mapDemoRoleToDbRole(createdUser.rol),
          titularNombre: nombre,
          codigoEstado,
        });

        const passwordHash = await sha256Hex(password);
        const accounts = loadLocalAccounts().filter((a) => a.email.toLowerCase() !== email);
        accounts.push({
          email,
          passwordHash,
          nombre,
          rol: createdUser.rol,
          credentialId: reg.credentialId,
          unidadId: resolvedUnidadId,
          codigoEstado,
          entityType: resolvedEntity,
          planTier: resolvedPlan,
          provider: 'LOCAL',
          createdAt: nowIso,
        });
        saveLocalAccounts(accounts);

        completeSignIn({
          email: createdUser.email,
          nombre: createdUser.name,
          rol: createdUser.rol,
          credentialId: reg.credentialId,
          unidadId: resolvedUnidadId,
          telefono: createdUser.telefono || telefonoReg || undefined,
          finca: isCompradorReg ? undefined : createdUser.finca || fincaNombre,
          ubicacion: isCompradorReg ? undefined : createdUser.ubicacion || ubicacionTexto,
          empresaSlug: isCompradorReg ? undefined : createdUser.empresa_slug || undefined,
          rolUnidad: createdUser.rol_unidad || undefined,
          entityType: resolvedEntity,
          planTier: resolvedPlan,
          codigoSanitario: isCompradorReg ? undefined : createdUser.codigo_sanitario || codigoSanitario || undefined,
          rif: isCompradorReg ? undefined : createdUser.rif || rif || undefined,
          sectorIndustrial: isCompradorReg ? undefined : createdUser.sector_industrial || sectorIndustrial || undefined,
          provider: 'LOCAL',
          authenticatedAt: nowIso,
        });
      } catch (err) {
        busy = false;
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    // Procesar ID Token JWT real de Google Identity Services -> /api/auth/google -> Turso + IndexedDB + State
    const handleGoogleCredential = (response: GoogleCredentialResponse): void => {
      void (async () => {
        busy = true;
        feedbackKind = 'info';
        feedbackMsg = 'Verificando credencial de Google y sincronizando con Turso…';
        render();

        try {
          if (!response.credential) {
            throw new Error('Google no devolvió una credencial válida.');
          }

          const verifyRes = await fetch('/api/auth/google', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              credential: response.credential,
              entity_type: selectedRegisterEntity || undefined,
              plan_tier: selectedRegisterEntity ? selectedRegisterPlan : undefined,
            }),
          });

          const payload = (await verifyRes.json()) as {
            ok?: boolean;
            needsOnboarding?: boolean;
            user?: {
              id?: string;
              sub?: string;
              email: string;
              name: string;
              rol?: DemoRoleProfile;
              picture?: string | null;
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
              entity_type?: EntityType | null;
              plan_tier?: PlanTier | null;
              codigo_sanitario?: string | null;
              rif?: string | null;
              sector_industrial?: string | null;
              latitud?: number | null;
              longitud?: number | null;
              ubicacion_publica?: number | null;
            };
            error?: string;
          };

          if (!verifyRes.ok || !payload.ok || !payload.user?.email) {
            throw new Error(payload.error || 'No se pudo verificar la cuenta de Google.');
          }

          const verifiedEmail = payload.user.email.trim().toLowerCase();
          const verifiedName = (payload.user.name || verifiedEmail.split('@')[0]).trim();
          const verifiedRol: DemoRoleProfile =
            payload.user.rol === 'SUPER_ADMIN' || payload.user.rol === 'INSPECTOR'
              ? payload.user.rol
              : 'PRODUCTOR';
          const nowIso = new Date().toISOString();

          const deterministicCredId =
            payload.user.id || `google-${payload.user.sub || verifiedEmail}`;
          const targetUnidadId = payload.user.unidad_id || appState.activeUnidadId;

          const db = await getLocalDb();
          const existingKey = await db.get('keystore_local', deterministicCredId);
          if (!existingKey) {
            await registerWebAuthnDeviceCredential({
              credentialId: deterministicCredId,
              titularNombre: verifiedName,
              preferSimulation: true,
            });
          }

          const existingCred = await db.get('credenciales_dispositivo', deterministicCredId);
          if (!existingCred || !existingCred.delegation_cert) {
            await issueLocalDelegationCertificate({
              credentialId: deterministicCredId,
              unidadId: verifiedRol === 'SUPER_ADMIN' ? null : targetUnidadId,
              rol: mapDemoRoleToDbRole(verifiedRol),
              titularNombre: verifiedName,
              codigoEstado: 'VE-G',
            });
          }

          const resolvedGoogleEntity: EntityType = normalizeClientEntityType(
            payload.user.entity_type ?? selectedRegisterEntity ?? 'FINCA',
          );
          const resolvedGooglePlan: PlanTier =
            payload.user.plan_tier ||
            (selectedRegisterEntity ? selectedRegisterPlan : getDefaultPlanForEntity(resolvedGoogleEntity));

          // Si es COMPRADOR, entra directo sin onboarding de finca; si es FINCA/AGROINDUSTRIA sin datos, despliega Onboarding
          if (
            resolvedGoogleEntity !== 'COMPRADOR' &&
            (payload.needsOnboarding || !payload.user.finca || !payload.user.ubicacion)
          ) {
            busy = false;
            showGoogleOfficialButton = false;
            feedbackMsg = '';
            pendingOnboarding = {
              email: verifiedEmail,
              nombre: verifiedName,
              rol: verifiedRol,
              credentialId: deterministicCredId,
              unidadId: targetUnidadId,
              finca: payload.user.finca ?? '',
              ubicacion: payload.user.ubicacion ?? '',
              telefono: payload.user.telefono ?? '',
              correoContacto: payload.user.correo_contacto || verifiedEmail,
              sitioWeb: payload.user.sitio_web ?? '',
              rolUnidad:
                payload.user.rol_unidad ||
                (selectedRegisterEntity === 'AGROINDUSTRIA'
                  ? 'Director / Comprador B2B'
                  : 'Productor / Propietario'),
              logoEmpresaUrl: payload.user.logo_empresa_url ?? '',
              latitud: payload.user.latitud ?? null,
              longitud: payload.user.longitud ?? null,
              ubicacionPublica: Number(payload.user.ubicacion_publica ?? 0) === 1,
              entityType:
                selectedRegisterEntity ??
                (payload.user.entity_type === 'AGROINDUSTRIA' ? 'AGROINDUSTRIA' : null),
              entityConfirmed: Boolean(selectedRegisterEntity && registerProfileConfirmed),
              planTier: resolvedGooglePlan,
              codigoSanitario: payload.user.codigo_sanitario ?? '',
              rif: payload.user.rif ?? '',
              sectorIndustrial: payload.user.sector_industrial ?? SECTOR_INDUSTRIAL_OPTIONS[0],
            };
            render();
            return;
          }

          completeSignIn({
            email: verifiedEmail,
            nombre: verifiedName,
            telefono: payload.user.telefono ?? undefined,
            finca: payload.user.finca ?? undefined,
            ubicacion: payload.user.ubicacion ?? undefined,
            correoContacto: payload.user.correo_contacto ?? verifiedEmail,
            sitioWeb: payload.user.sitio_web ?? undefined,
            descripcionEmpresa: payload.user.descripcion_empresa ?? undefined,
            empresaSlug: payload.user.empresa_slug ?? undefined,
            logoEmpresaUrl: payload.user.logo_empresa_url ?? undefined,
            rolUnidad: payload.user.rol_unidad ?? undefined,
            entityType: resolvedGoogleEntity,
            planTier: resolvedGooglePlan,
            codigoSanitario: payload.user.codigo_sanitario ?? undefined,
            rif: payload.user.rif ?? undefined,
            sectorIndustrial: payload.user.sector_industrial ?? undefined,
            latitud: payload.user.latitud ?? null,
            longitud: payload.user.longitud ?? null,
            ubicacionPublica: Number(payload.user.ubicacion_publica ?? 0) === 1,
            rol: verifiedRol,
            credentialId: deterministicCredId,
            unidadId: targetUnidadId,
            provider: 'GOOGLE',
            authenticatedAt: nowIso,
          });
        } catch (innerErr) {
          busy = false;
          feedbackKind = 'error';
          feedbackMsg =
            innerErr instanceof Error
              ? innerErr.message
              : 'Error autenticando con Google. Intenta nuevamente.';
          render();
        }
      })();
    };

    const renderOfficialGoogleButtonIfVisible = (): void => {
      if (!showGoogleOfficialButton) return;
      const slot = root.querySelector<HTMLElement>('#google-gsi-btn-slot');
      const gsi = window.google?.accounts?.id;
      if (!slot || !gsi) return;
      slot.innerHTML = '';
      gsi.renderButton(slot, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        logo_alignment: 'left',
        width: 280,
        locale: 'es',
      });
    };

    // Botón Continuar con Google (Google Identity Services real — OBLIGATORIAMENTE ONLINE)
    root.querySelector('#btn-google-auth')?.addEventListener('click', async () => {
      if (!isNavigatorOnline()) {
        feedbackKind = 'error';
        feedbackMsg = 'Sin conexión a internet. Conéctate para iniciar sesión con Google.';
        showGoogleOfficialButton = false;
        render();
        return;
      }

      busy = true;
      feedbackKind = 'info';
      feedbackMsg = 'Conectando con Google Identity Services…';
      render();

      try {
        await loadGoogleGsiScript();
        const gsi = window.google?.accounts?.id;
        if (!gsi) {
          throw new Error('No se pudo inicializar Google Identity Services.');
        }

        gsi.initialize({
          client_id: googleClientId,
          callback: handleGoogleCredential,
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        busy = false;
        feedbackMsg = '';
        render();

        gsi.prompt((notification) => {
          const suppressed =
            Boolean(notification.isNotDisplayed?.()) ||
            Boolean(notification.isSkippedMoment?.());
          if (suppressed) {
            showGoogleOfficialButton = true;
            feedbackKind = 'info';
            feedbackMsg = 'Pulsa el botón oficial de Google abajo para elegir tu cuenta.';
            render();
            renderOfficialGoogleButtonIfVisible();
          }
        });
      } catch (err) {
        busy = false;
        showGoogleOfficialButton = false;
        feedbackKind = 'error';
        feedbackMsg =
          err instanceof Error
            ? `Error con Google: ${err.message}`
            : 'No se pudo conectar con Google. Usa tu correo o biometría.';
        render();
      }
    });

    // Helper para preservar borradores del formulario de onboarding antes de re-renderizar
    const syncOnboardingDraftFromDom = (): void => {
      const form = root.querySelector<HTMLFormElement>('#auth-onboarding-form');
      if (!form || !pendingOnboarding) return;
      const fd = new FormData(form);
      pendingOnboarding = {
        ...pendingOnboarding,
        finca: String(fd.get('finca') || pendingOnboarding.finca).trim(),
        ubicacion: String(fd.get('ubicacion') || pendingOnboarding.ubicacion).trim(),
        telefono: String(fd.get('telefono') || pendingOnboarding.telefono).trim(),
        correoContacto: String(fd.get('correo_contacto') || pendingOnboarding.correoContacto).trim(),
        sitioWeb: String(fd.get('sitio_web') || pendingOnboarding.sitioWeb).trim(),
        rolUnidad: String(fd.get('rol_unidad') || pendingOnboarding.rolUnidad).trim(),
        codigoSanitario: String(fd.get('codigo_sanitario') ?? pendingOnboarding.codigoSanitario).trim(),
        rif: String(fd.get('rif') ?? pendingOnboarding.rif).trim().toUpperCase(),
        sectorIndustrial: String(fd.get('sector_industrial') || pendingOnboarding.sectorIndustrial).trim(),
        ubicacionPublica:
          form.querySelector<HTMLInputElement>('input[name="ubicacion_publica"]')?.checked ??
          pendingOnboarding.ubicacionPublica,
      };
    };

    // Subida opcional de logotipo de empresa (Galería / Cámara -> WebP cuadrado -> R2)
    root.querySelectorAll<HTMLInputElement>('[data-onboarding-logo-input]').forEach((input) => {
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file || !pendingOnboarding) return;
        syncOnboardingDraftFromDom();
        busy = true;
        feedbackKind = 'info';
        feedbackMsg = 'Comprimiendo logotipo y subiendo a Cloudflare R2…';
        render();
        try {
          const uploaded = await compressAndUploadEnterpriseLogo({
            file,
            unidadId: pendingOnboarding.unidadId || 'unidad-onboarding',
            entityKey: pendingOnboarding.email,
          });
          pendingOnboarding = {
            ...pendingOnboarding,
            logoEmpresaUrl: uploaded.urlR2,
          };
          busy = false;
          feedbackKind = 'success';
          feedbackMsg = `Logotipo subido correctamente (${uploaded.sizeKb.toFixed(1)} KB WebP).`;
          render();
        } catch (err) {
          busy = false;
          feedbackKind = 'error';
          feedbackMsg = err instanceof Error ? err.message : 'No se pudo subir el logotipo.';
          render();
        }
      });
    });

    // Captura opcional de ubicación GPS actual
    root.querySelector('#btn-onboarding-gps')?.addEventListener('click', async () => {
      if (!pendingOnboarding) return;
      syncOnboardingDraftFromDom();
      feedbackKind = 'info';
      feedbackMsg = 'Solicitando señal GPS del dispositivo…';
      render();
      try {
        const pos = await captureCurrentGpsPosition();
        pendingOnboarding = {
          ...pendingOnboarding,
          latitud: pos.latitud,
          longitud: pos.longitud,
        };
        feedbackKind = 'success';
        feedbackMsg = `Coordenadas GPS capturadas (${pos.latitud.toFixed(5)}, ${pos.longitud.toFixed(5)}).`;
        render();
      } catch (err) {
        feedbackKind = 'info';
        feedbackMsg = err instanceof Error ? err.message : 'No se obtuvo señal GPS.';
        render();
      }
    });

    // Submit Onboarding Obligatorio de Unidad de Producción / Empresa (Turso)
    root
      .querySelector<HTMLFormElement>('#auth-onboarding-form')
      ?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!pendingOnboarding) return;

        const chosenEntity: EntityType = pendingOnboarding.entityType ?? 'FINCA';
        const chosenPlan: PlanTier =
          pendingOnboarding.planTier || getDefaultPlanForEntity(chosenEntity);

        const formEl = e.currentTarget as HTMLFormElement;
        const fd = new FormData(formEl);
        const telefono = String(fd.get('telefono') || '').trim();

        // Alta simplificada para COMPRADOR desde Onboarding Google (sin finca ni planes)
        if (chosenEntity === 'COMPRADOR') {
          busy = true;
          feedbackKind = 'info';
          feedbackMsg = 'Activando tu acceso gratuito de Comprador en Turso…';
          render();
          try {
            const nowIso = new Date().toISOString();
            await fetch('/api/empresa', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-User-Email': pendingOnboarding.email,
                'X-User-Id': pendingOnboarding.credentialId,
              },
              body: JSON.stringify({
                email: pendingOnboarding.email,
                usuario_id: pendingOnboarding.credentialId,
                nombre: pendingOnboarding.nombre,
                telefono: telefono || undefined,
                entity_type: 'COMPRADOR',
                plan_tier: 'GRATIS_COMPRADOR',
              }),
            });
            completeSignIn({
              email: pendingOnboarding.email,
              nombre: pendingOnboarding.nombre,
              telefono: telefono || undefined,
              entityType: 'COMPRADOR',
              planTier: 'GRATIS_COMPRADOR',
              rolUnidad: 'Comprador / Visitante',
              rol: 'INSPECTOR',
              credentialId: pendingOnboarding.credentialId,
              unidadId: '',
              provider: 'GOOGLE',
              authenticatedAt: nowIso,
            });
          } catch (err) {
            busy = false;
            feedbackKind = 'error';
            feedbackMsg =
              err instanceof Error ? err.message : 'Error activando perfil comprador.';
            render();
          }
          return;
        }

        const finca = String(fd.get('finca') || '').trim();
        const ubicacion = String(fd.get('ubicacion') || '').trim();
        const correoContacto =
          String(fd.get('correo_contacto') || '').trim() || pendingOnboarding.email;
        const sitioWeb = String(fd.get('sitio_web') || '').trim();
        const rolUnidad =
          String(fd.get('rol_unidad') || '').trim() || 'Productor / Propietario';
        const codigoSanitario = String(fd.get('codigo_sanitario') || '').trim();
        const rif = String(fd.get('rif') || '').trim().toUpperCase();
        const sectorIndustrial = String(fd.get('sector_industrial') || '').trim();
        const ubicacionPublica = Boolean(
          formEl.querySelector<HTMLInputElement>('input[name="ubicacion_publica"]')?.checked,
        );

        if (!finca || !ubicacion || !telefono) {
          feedbackKind = 'error';
          feedbackMsg = 'Completa el nombre/razón social, ubicación y teléfono de contacto.';
          render();
          return;
        }
        if (chosenEntity === 'AGROINDUSTRIA' && !rif) {
          feedbackKind = 'error';
          feedbackMsg = 'El RIF / ID Fiscal es obligatorio para cuentas de Agroindustria / Empresa B2B.';
          render();
          return;
        }

        pendingOnboarding = {
          ...pendingOnboarding,
          finca,
          ubicacion,
          telefono,
          correoContacto,
          sitioWeb,
          rolUnidad,
          codigoSanitario,
          rif,
          sectorIndustrial,
          entityType: chosenEntity,
          planTier: chosenPlan,
          ubicacionPublica,
        };
        busy = true;
        feedbackKind = 'info';
        feedbackMsg = 'Guardando tu perfil de entidad en Turso…';
        render();

        try {
          const nowIso = new Date().toISOString();
          const unidadId = pendingOnboarding.unidadId || generateUUIDv7();

          const res = await fetch('/api/empresa', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-User-Email': pendingOnboarding.email,
            },
            body: JSON.stringify({
              email: pendingOnboarding.email,
              nombre: pendingOnboarding.nombre,
              finca,
              ubicacion,
              telefono,
              correo_contacto: correoContacto,
              sitio_web: sitioWeb || undefined,
              logo_empresa_url: pendingOnboarding.logoEmpresaUrl || undefined,
              rol_unidad: rolUnidad,
              unidad_id: unidadId,
              entity_type: chosenEntity,
              plan_tier: chosenPlan,
              codigo_sanitario: chosenEntity === 'FINCA' ? codigoSanitario || undefined : undefined,
              rif: chosenEntity === 'AGROINDUSTRIA' ? rif : undefined,
              sector_industrial:
                chosenEntity === 'AGROINDUSTRIA' ? sectorIndustrial || undefined : undefined,
              latitud: pendingOnboarding.latitud,
              longitud: pendingOnboarding.longitud,
              ubicacion_publica: ubicacionPublica ? 1 : 0,
            }),
          });

          const payload = (await res.json()) as {
            ok?: boolean;
            error?: string;
            empresa?: {
              empresa_slug?: string;
              finca?: string;
              ubicacion?: string;
              telefono?: string;
              correo_contacto?: string;
              sitio_web?: string | null;
              logo_empresa_url?: string | null;
              rol_unidad?: string;
              entity_type?: EntityType;
              plan_tier?: PlanTier;
              codigo_sanitario?: string | null;
              rif?: string | null;
              sector_industrial?: string | null;
              latitud?: number | null;
              longitud?: number | null;
              ubicacion_publica?: number;
            };
          };

          if (!res.ok || !payload.ok || !payload.empresa) {
            throw new Error(payload.error || 'No se pudo guardar la unidad de producción en Turso.');
          }

          const finalEntity: EntityType = payload.empresa.entity_type || chosenEntity;
          const finalPlan: PlanTier =
            payload.empresa.plan_tier || chosenPlan || getDefaultPlanForEntity(finalEntity);

          completeSignIn({
            email: pendingOnboarding.email,
            nombre: pendingOnboarding.nombre,
            telefono,
            finca,
            ubicacion,
            correoContacto,
            sitioWeb: sitioWeb || undefined,
            logoEmpresaUrl: payload.empresa.logo_empresa_url || pendingOnboarding.logoEmpresaUrl || undefined,
            empresaSlug: payload.empresa.empresa_slug,
            rolUnidad,
            entityType: finalEntity,
            planTier: finalPlan,
            codigoSanitario: payload.empresa.codigo_sanitario || codigoSanitario || undefined,
            rif: payload.empresa.rif || rif || undefined,
            sectorIndustrial: payload.empresa.sector_industrial || sectorIndustrial || undefined,
            latitud: pendingOnboarding.latitud,
            longitud: pendingOnboarding.longitud,
            ubicacionPublica,
            rol: pendingOnboarding.rol,
            credentialId: pendingOnboarding.credentialId,
            unidadId,
            provider: 'GOOGLE',
            authenticatedAt: nowIso,
          });
        } catch (err) {
          busy = false;
          feedbackKind = 'error';
          feedbackMsg =
            err instanceof Error ? err.message : 'Error guardando la unidad de producción.';
          render();
        }
      });

    renderOfficialGoogleButtonIfVisible();
  };

  render();

  try {
    const searchParams = new URLSearchParams(window.location.search);
    const verifyTokenParam = (searchParams.get('verify_token') || '').trim();
    const verifyEmailParam = (searchParams.get('email') || searchParams.get('verify_email') || '')
      .trim()
      .toLowerCase();
    if (verifyTokenParam) {
      if (verifyEmailParam) {
        verifyEmailPending = verifyEmailParam;
        verifyEmailBusy = true;
        feedbackKind = 'info';
        feedbackMsg = 'Validando enlace de confirmación...';
        render();
        void fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'verify_email',
            email: verifyEmailParam,
            token: verifyTokenParam,
            code: verifyTokenParam,
          }),
        })
          .then((r) => r.json())
          .then((data: { ok?: boolean; error?: string; user?: Parameters<typeof completeVerifiedApiUser>[0] }) => {
            window.history.replaceState({}, '', window.location.pathname);
            verifyEmailBusy = false;
            if (data?.ok) {
              verifyEmailPending = '';
              loginEmailDraft = verifyEmailParam;
              activeTab = 'login';
              feedbackKind = 'success';
              feedbackMsg = '✅ Cuenta confirmada correctamente. Lista para ingresar.';
              if (data.user) {
                completeVerifiedApiUser(data.user);
                return;
              }
            } else {
              feedbackKind = 'error';
              feedbackMsg = data?.error || 'El enlace de confirmación es inválido o expiró.';
            }
            render();
          })
          .catch(() => {
            verifyEmailBusy = false;
            feedbackKind = 'error';
            feedbackMsg = 'No se pudo validar el enlace de confirmación.';
            render();
          });
      } else {
        feedbackKind = 'info';
        feedbackMsg = `Ingresa tu correo en Iniciar Sesión para completar la confirmación con el código ${verifyTokenParam}.`;
        render();
      }
    }
  } catch {
    // ignore URL param errors
  }
}
