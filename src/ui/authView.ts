import {
  authenticateBiometricDevice,
  issueLocalDelegationCertificate,
  registerWebAuthnDeviceCredential,
  sha256Hex,
} from '../crypto/offlineSecurity';
import {
  generateUUIDv7,
  getLocalDb,
  SEED_SUPER_ADMIN_ID,
  type RolDispositivo,
  type UnidadProduccionRecord,
} from '../db/localDb';
import { isNavigatorOnline } from '../sync/syncEngine';
import { renderAgroPassLogo } from './logo';
import {
  appState,
  bootstrapLocalEnvironment,
  escapeHtml,
  ESTADOS_VENEZUELA,
  saveActiveSession,
  type ActiveSession,
  type DemoRoleProfile,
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
  provider: 'LOCAL' | 'GOOGLE';
  createdAt: string;
}

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
  }): void;
  prompt(): void;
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

export async function mountAuthView(
  root: HTMLElement,
  onAuthenticated: (session: ActiveSession) => void,
): Promise<void> {
  await bootstrapLocalEnvironment();
  await ensureDefaultDemoAccounts();

  let activeTab: AuthModeTab = 'login';
  let showGoogleDemoPicker = false;
  let feedbackMsg = '';
  let feedbackKind: 'error' | 'info' | 'success' = 'info';
  let busy = false;

  const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';

  const completeSignIn = (session: ActiveSession): void => {
    saveActiveSession(session);
    onAuthenticated(session);
  };

  const render = (): void => {
    const online = isNavigatorOnline();
    const gsiReady = Boolean(googleClientId) && online;

    root.innerHTML = `
      <div class="min-h-screen bg-[#F6F4EE] text-[#1F2421] flex flex-col items-center justify-center p-4 sm:p-6">
        <div class="w-full max-w-md space-y-5">
          <!-- Cabecera con Logo Oficial (Maíz + Ganado) -->
          <div class="text-center space-y-2.5">
            <div class="flex justify-center">
              <div class="p-2 rounded-3xl bg-white border border-[#E2DDD2] shadow-sm">
                ${renderAgroPassLogo({ sizeClass: 'w-20 h-20', roundedClass: 'rounded-2xl' })}
              </div>
            </div>
            <div>
              <h1 class="text-2xl sm:text-3xl font-bold tracking-tight text-[#1B4332]">AgroPass 360</h1>
              <p class="mt-1 text-xs sm:text-sm text-[#5C645E]">
                Pasaporte Sanitario, Productivo y Comercial · <span class="font-semibold text-[#7F4F24]">Offline-First</span>
              </p>
            </div>
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-mono border ${
              online
                ? 'bg-[#E9F2EC] text-[#1B4332] border-[#B7E4C7]'
                : 'bg-[#FEF3C7] text-[#B45309] border-[#FCD34D]'
            }">
              <span class="w-2 h-2 rounded-full ${online ? 'bg-[#1B4332]' : 'bg-[#D97706]'}"></span>
              <span>${online ? 'EN LÍNEA · MINI-PKI LISTA' : 'MODO OFFLINE / AVIÓN · ACCESO LOCAL ACTIVO'}</span>
            </div>
          </div>

          <!-- Tarjeta Principal de Acceso -->
          <div class="agro-card p-5 sm:p-6 space-y-5">
            <!-- Selector Iniciar Sesión / Registrarse -->
            <div class="grid grid-cols-2 rounded-xl bg-[#F6F4EE] p-1 border border-[#E2DDD2]">
              <button
                type="button"
                data-auth-tab="login"
                class="py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  activeTab === 'login'
                    ? 'bg-[#1B4332] text-white shadow-sm'
                    : 'text-[#5C645E] hover:text-[#1B4332]'
                }"
              >
                Iniciar Sesión
              </button>
              <button
                type="button"
                data-auth-tab="register"
                class="py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  activeTab === 'register'
                    ? 'bg-[#1B4332] text-white shadow-sm'
                    : 'text-[#5C645E] hover:text-[#1B4332]'
                }"
              >
                Registrarse
              </button>
            </div>

            ${
              feedbackMsg
                ? `<div class="rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
                    feedbackKind === 'error'
                      ? 'bg-red-50 text-red-800 border-red-200'
                      : feedbackKind === 'success'
                        ? 'bg-[#E9F2EC] text-[#1B4332] border-[#B7E4C7]'
                        : 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                  }">${escapeHtml(feedbackMsg)}</div>`
                : ''
            }

            ${
              activeTab === 'login'
                ? `
              <form id="auth-login-form" class="space-y-3.5">
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Usuario o correo electrónico</label>
                  <input
                    name="email"
                    type="text"
                    required
                    autocomplete="username"
                    class="agro-input"
                    placeholder="ejemplo@correo.com o productor@gmail.com"
                  />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Contraseña</label>
                  <input
                    name="password"
                    type="password"
                    required
                    autocomplete="current-password"
                    class="agro-input"
                    placeholder="••••••••"
                  />
                </div>

                <button type="submit" ${busy ? 'disabled' : ''} class="agro-btn-primary w-full py-2.5">
                  <span>${busy ? 'Verificando…' : 'Entrar al Sistema'}</span>
                </button>
              </form>

              <!-- Acceso Rápido Biométrico Offline -->
              <button
                type="button"
                id="btn-biometric-login"
                ${busy ? 'disabled' : ''}
                class="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-xl bg-[#F5ECE3] hover:bg-[#EDE0D1] border border-[#D9C6B2] text-[#7F4F24] text-xs font-bold transition cursor-pointer"
              >
                <span class="text-base">🔐</span>
                <span>Acceso Rápido Offline (Credencial Biométrica / Dispositivo)</span>
              </button>
            `
                : `
              <form id="auth-register-form" class="space-y-3">
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre completo *</label>
                  <input name="nombre" type="text" required class="agro-input" placeholder="Ej. Ing. María Fernanda Rojas" />
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-semibold text-[#5C645E] mb-1">Correo electrónico *</label>
                    <input name="email" type="email" required class="agro-input" placeholder="correo@finca.ve" />
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-[#5C645E] mb-1">Contraseña *</label>
                    <input name="password" type="password" required minlength="6" class="agro-input" placeholder="Mínimo 6 caracteres" />
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre de la Finca / Unidad de Producción *</label>
                  <input name="finca_nombre" type="text" required class="agro-input" placeholder="Ej. Hato La Esperanza" />
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-semibold text-[#5C645E] mb-1">Estado de Venezuela *</label>
                    <select name="codigo_estado" class="agro-input font-mono text-xs" required>
                      ${ESTADOS_VENEZUELA.map((e) => `<option value="${e.code}">${e.code} · ${e.name}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-[#5C645E] mb-1">Rol Inicial *</label>
                    <select name="rol" class="agro-input text-xs font-semibold" required>
                      <option value="PRODUCTOR">PRODUCTOR / VETERINARIO</option>
                      <option value="INSPECTOR">INSPECTOR / COMPRADOR</option>
                    </select>
                  </div>
                </div>

                <p class="text-[11px] text-[#5C645E] bg-[#F6F4EE] p-2.5 rounded-xl border border-[#E2DDD2]">
                  🛡️ Al registrarte se creará automáticamente tu unidad productiva, llave privada no extraíble (<span class="font-mono">extractable: false</span>) y Certificado Mini-PKI en <span class="font-mono">IndexedDB</span>.
                </p>

                <button type="submit" ${busy ? 'disabled' : ''} class="agro-btn-primary w-full py-2.5">
                  <span>${busy ? 'Generando Certificado Mini-PKI…' : 'Crear Cuenta y Emitir Certificado'}</span>
                </button>
              </form>
            `
            }

            <!-- Separador -->
            <div class="relative flex items-center py-0.5">
              <div class="flex-grow border-t border-[#E2DDD2]"></div>
              <span class="shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-[#5C645E]">o continúa con</span>
              <div class="flex-grow border-t border-[#E2DDD2]"></div>
            </div>

            <!-- Botón Continuar con Google (Híbrido OAuth Real + Demo Offline) -->
            <button
              type="button"
              id="btn-google-auth"
              ${busy ? 'disabled' : ''}
              class="w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-xl bg-white hover:bg-[#FCFBF8] border border-[#D5CEC0] text-[#1F2421] text-sm font-semibold shadow-xs transition cursor-pointer"
            >
              <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z"/>
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.02c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.11A12 12 0 0 0 12 24Z"/>
                <path fill="#FBBC05" d="M5.28 14.27A7.22 7.22 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.11Z"/>
                <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.11c.95-2.84 3.6-4.96 6.72-4.96Z"/>
              </svg>
              <span>Continuar con Google</span>
              <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#F6F4EE] text-[#5C645E]">
                ${gsiReady ? 'OAuth' : 'Demo Offline'}
              </span>
            </button>

            ${
              showGoogleDemoPicker
                ? `
              <div class="p-3.5 rounded-2xl bg-[#F6F4EE] border border-[#D5CEC0] space-y-2.5">
                <div class="flex items-center justify-between">
                  <p class="text-xs font-bold text-[#1B4332]">Elige una cuenta Google (Modo Demo Offline)</p>
                  <button type="button" id="btn-close-google-demo" class="text-xs text-[#5C645E] hover:text-[#1F2421] cursor-pointer">✕</button>
                </div>
                <div class="space-y-2">
                  ${GOOGLE_DEMO_ACCOUNTS.map(
                    (acc) => `
                      <button
                        type="button"
                        data-google-demo="${escapeHtml(acc.email)}"
                        class="w-full flex items-center gap-3 p-2.5 rounded-xl bg-white hover:bg-[#FCFBF8] border border-[#E2DDD2] hover:border-[#2D6A4F] text-left transition cursor-pointer"
                      >
                        <span class="w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${acc.avatarBg}">
                          ${escapeHtml(acc.nombre.slice(0, 2).toUpperCase())}
                        </span>
                        <div class="min-w-0 flex-1">
                          <p class="text-xs font-bold text-[#1F2421] truncate">${escapeHtml(acc.nombre)}</p>
                          <p class="text-[11px] font-mono text-[#5C645E] truncate">${escapeHtml(acc.email)}</p>
                        </div>
                        <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#F6F4EE] text-[#7F4F24] shrink-0">
                          ${escapeHtml(acc.rol)}
                        </span>
                      </button>
                    `,
                  ).join('')}
                </div>
              </div>
            `
                : ''
            }
          </div>

          <p class="text-center text-[11px] text-[#5C645E]">
            PWA Instalable · Criptografía Ed25519 / ECDSA P-256 · Web NFC + QR
          </p>
        </div>
      </div>
    `;

    // Tabs Login / Registro
    root.querySelectorAll<HTMLButtonElement>('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.authTab as AuthModeTab;
        feedbackMsg = '';
        showGoogleDemoPicker = false;
        render();
      });
    });

    // Submit Iniciar Sesión
    root.querySelector<HTMLFormElement>('#auth-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const email = String(fd.get('email') || '').trim().toLowerCase();
      const password = String(fd.get('password') || '');

      busy = true;
      feedbackMsg = '';
      render();

      try {
        const accounts = loadLocalAccounts();
        const found = accounts.find((a) => a.email.toLowerCase() === email);
        if (!found) {
          throw new Error('Cuenta no encontrada localmente. Regístrate o usa Continuar con Google.');
        }
        const hashed = await sha256Hex(password);
        if (found.passwordHash !== hashed) {
          throw new Error('Contraseña incorrecta.');
        }

        completeSignIn({
          email: found.email,
          nombre: found.nombre,
          rol: found.rol,
          credentialId: found.credentialId,
          unidadId: found.unidadId || appState.activeUnidadId,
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

    // Acceso Rápido Biométrico Offline (offlineSecurity.ts)
    root.querySelector('#btn-biometric-login')?.addEventListener('click', async () => {
      busy = true;
      feedbackKind = 'info';
      feedbackMsg = 'Validando credencial hardware vinculada al dispositivo…';
      render();

      try {
        const credId = appState.activeCredentialId || 'cred-productor-local-001';
        const assertion = await authenticateBiometricDevice(credId);
        if (!assertion.verified) {
          throw new Error('Verificación biométrica rechazada.');
        }

        const db = await getLocalDb();
        const credRecord = await db.get('credenciales_dispositivo', credId);
        const rol: DemoRoleProfile =
          credRecord?.rol === 'SUPER_ADMIN'
            ? 'SUPER_ADMIN'
            : credRecord?.rol === 'INSPECTOR'
              ? 'INSPECTOR'
              : 'PRODUCTOR';

        completeSignIn({
          email: `${credId}@dispositivo.local`,
          nombre: credRecord?.titular_nombre ?? 'Usuario Dispositivo Vinculado',
          rol,
          credentialId: credId,
          unidadId: credRecord?.unidad_id ?? appState.activeUnidadId,
          provider: 'BIOMETRIC',
          authenticatedAt: new Date().toISOString(),
        });
      } catch (err) {
        busy = false;
        feedbackKind = 'error';
        feedbackMsg = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    // Submit Registro (Crea Unidad + Llave Hardware + Certificado Mini-PKI en IndexedDB)
    root.querySelector<HTMLFormElement>('#auth-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const nombre = String(fd.get('nombre') || '').trim();
      const email = String(fd.get('email') || '').trim().toLowerCase();
      const password = String(fd.get('password') || '');
      const fincaNombre = String(fd.get('finca_nombre') || '').trim();
      const codigoEstado = String(fd.get('codigo_estado') || 'VE-G');
      const rol = String(fd.get('rol') || 'PRODUCTOR') as DemoRoleProfile;

      busy = true;
      feedbackMsg = '';
      render();

      try {
        const accounts = loadLocalAccounts();
        if (accounts.some((a) => a.email.toLowerCase() === email)) {
          throw new Error('Ese correo ya está registrado localmente. Inicia sesión.');
        }

        const db = await getLocalDb();
        const nowIso = new Date().toISOString();
        const unidadId = generateUUIDv7();
        const estadoInfo = ESTADOS_VENEZUELA.find((st) => st.code === codigoEstado);

        const nuevaUnidad: UnidadProduccionRecord = {
          id: unidadId,
          nombre: fincaNombre,
          codigo_estado: codigoEstado,
          municipio: estadoInfo?.name ?? 'Capital',
          vocacion: 'MIXTA',
          propietario_nombre: nombre,
          created_at: nowIso,
          updated_at: nowIso,
        };
        await db.put('unidades_produccion', nuevaUnidad);

        // Registrar llave no extraíble + Certificado Mini-PKI local
        const reg = await registerWebAuthnDeviceCredential({
          titularNombre: nombre,
          preferSimulation: true,
        });
        await issueLocalDelegationCertificate({
          credentialId: reg.credentialId,
          unidadId,
          rol: mapDemoRoleToDbRole(rol),
          titularNombre: nombre,
          codigoEstado,
        });

        const passwordHash = await sha256Hex(password);
        accounts.push({
          email,
          passwordHash,
          nombre,
          rol,
          credentialId: reg.credentialId,
          unidadId,
          codigoEstado,
          provider: 'LOCAL',
          createdAt: nowIso,
        });
        saveLocalAccounts(accounts);

        completeSignIn({
          email,
          nombre,
          rol,
          credentialId: reg.credentialId,
          unidadId,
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

    // Botón Continuar con Google (Híbrido OAuth Real + Demo Offline)
    root.querySelector('#btn-google-auth')?.addEventListener('click', async () => {
      if (!googleClientId || !isNavigatorOnline()) {
        showGoogleDemoPicker = !showGoogleDemoPicker;
        feedbackMsg = '';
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
          throw new Error('Google Identity Services no disponible.');
        }

        gsi.initialize({
          client_id: googleClientId,
          callback: (response) => {
            void (async () => {
              try {
                if (!response.credential) {
                  throw new Error('Google no devolvió credencial.');
                }
                const verifyRes = await fetch('/api/auth/google', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ credential: response.credential }),
                });
                const payload = (await verifyRes.json()) as {
                  ok?: boolean;
                  user?: { email: string; name: string };
                  error?: string;
                };
                if (!verifyRes.ok || !payload.ok || !payload.user) {
                  throw new Error(payload.error || 'No se pudo verificar la cuenta de Google.');
                }

                const reg = await registerWebAuthnDeviceCredential({
                  titularNombre: payload.user.name,
                  preferSimulation: true,
                });
                await issueLocalDelegationCertificate({
                  credentialId: reg.credentialId,
                  unidadId: appState.activeUnidadId,
                  rol: 'PRODUCTOR',
                  titularNombre: payload.user.name,
                  codigoEstado: 'VE-G',
                });

                completeSignIn({
                  email: payload.user.email,
                  nombre: payload.user.name,
                  rol: 'PRODUCTOR',
                  credentialId: reg.credentialId,
                  unidadId: appState.activeUnidadId,
                  provider: 'GOOGLE',
                  authenticatedAt: new Date().toISOString(),
                });
              } catch (innerErr) {
                busy = false;
                showGoogleDemoPicker = true;
                feedbackKind = 'info';
                feedbackMsg = `${innerErr instanceof Error ? innerErr.message : String(innerErr)} — Puedes usar el selector Google Demo Offline.`;
                render();
              }
            })();
          },
        });
        busy = false;
        feedbackMsg = '';
        render();
        gsi.prompt();
      } catch {
        busy = false;
        showGoogleDemoPicker = true;
        feedbackKind = 'info';
        feedbackMsg = 'Sin enlace OAuth activo: selecciona una cuenta Google de demostración offline.';
        render();
      }
    });

    root.querySelector('#btn-close-google-demo')?.addEventListener('click', () => {
      showGoogleDemoPicker = false;
      render();
    });

    root.querySelectorAll<HTMLButtonElement>('[data-google-demo]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const email = btn.dataset.googleDemo;
        const chosen = GOOGLE_DEMO_ACCOUNTS.find((a) => a.email === email);
        if (!chosen) return;

        busy = true;
        render();

        try {
          const db = await getLocalDb();
          const existingKey = await db.get('keystore_local', chosen.credentialId);
          if (!existingKey) {
            await registerWebAuthnDeviceCredential({
              credentialId: chosen.credentialId,
              titularNombre: chosen.nombre,
              preferSimulation: true,
            });
          }
          const existingCred = await db.get('credenciales_dispositivo', chosen.credentialId);
          if (!existingCred || !existingCred.delegation_cert) {
            await issueLocalDelegationCertificate({
              credentialId: chosen.credentialId,
              unidadId: chosen.rol === 'SUPER_ADMIN' ? null : appState.activeUnidadId,
              rol: mapDemoRoleToDbRole(chosen.rol),
              titularNombre: chosen.nombre,
              codigoEstado: 'VE-G',
            });
          }

          completeSignIn({
            email: chosen.email,
            nombre: chosen.nombre,
            rol: chosen.rol,
            credentialId: chosen.credentialId,
            unidadId: appState.activeUnidadId,
            provider: 'GOOGLE',
            authenticatedAt: new Date().toISOString(),
          });
        } catch (err) {
          busy = false;
          feedbackKind = 'error';
          feedbackMsg = err instanceof Error ? err.message : String(err);
          render();
        }
      });
    });
  };

  render();
}
