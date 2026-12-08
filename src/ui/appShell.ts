import { enrollFingerprintOnline } from '../crypto/offlineSecurity';
import {
  deleteBiometriaEnrolada,
  getBiometriasByEmail,
} from '../db/localDb';
import { startAutoSync } from '../sync/syncEngine';
import { enrollFaceIdMultiAngleOnline } from './biometricModal';
import { getCartItemCount, openShoppingCartModal } from './cartAndOrders';
import { renderInstitutionalFooter } from './institutionalFooter';
import { renderAgroPassEmblem } from './logo';
import {
  appState,
  bootstrapLocalEnvironment,
  clearActiveSession,
  escapeHtml,
  hydrateSessionProfileFromTurso,
  isCompradorSession,
  isEffectivelyOnline,
  isSuperAdminSession,
  notifyState,
  pushToast,
  refreshTelemetry,
  shortHash,
  subscribeState,
  type AppTab,
  type DemoRoleProfile,
} from './state';
import { renderAdminView, setActiveAdminTab } from './views/adminView';
import { cleanupAuditoriaResources, renderAuditoriaView } from './views/auditoriaView';
import { renderDashboardView } from './views/dashboardView';
import { renderFavoritosView } from './views/favoritosView';
import {
  getOrdersPendingNotificationCount,
  refreshOrdersNotificationBadge,
  renderOrdenesView,
} from './views/ordenesView';
import { renderPerfilView } from './views/perfilView';
import { renderPqcConsoleView } from './views/pqcConsoleView';
import { renderRegistroView } from './views/registroView';
import { renderVitrinaView } from './views/vitrinaView';

const NAV_ICONS: Record<AppTab, string> = {
  panel: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5"/></svg>`,
  registro: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8"/><path d="M8 12h8"/></svg>`,
  auditoria: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><rect x="7" y="7" width="4" height="4" rx="0.5"/><rect x="13" y="13" width="4" height="4" rx="0.5"/><path d="M13 7h4v4"/><path d="M7 13h4v4"/></svg>`,
  vitrina: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9 4.5 4h15L21 9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/><path d="M10 20v-5h4v5"/></svg>`,
  ordenes: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="m9 14 2 2 4-4"/></svg>`,
  favoritos: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  perfil: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>`,
  admin: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`,
  pqc: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>`,
};

const LOGOUT_ICON_SVG = `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`;

const BUYER_DESKTOP_NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'vitrina', label: 'Vitrina' },
  { id: 'auditoria', label: 'Auditar' },
  { id: 'ordenes', label: 'Órdenes y Guías' },
  { id: 'perfil', label: 'Activar Finca' },
];

const BUYER_MOBILE_NAV_ITEMS: Array<{ id: AppTab; label: string; title: string }> = [
  { id: 'vitrina', label: 'Vitrina', title: 'Vitrina Comercial Pública' },
  { id: 'auditoria', label: 'Auditar', title: 'Auditar Pasaporte QR/NFC' },
  { id: 'ordenes', label: 'Órdenes', title: 'Órdenes y Guías' },
  { id: 'perfil', label: 'Perfil', title: 'Mi Perfil / Activar Finca' },
];

const DESKTOP_NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'vitrina', label: 'Vitrina' },
  { id: 'auditoria', label: 'Auditar' },
  { id: 'ordenes', label: 'Órdenes y Guías' },
  { id: 'panel', label: 'Mi Finca' },
  { id: 'perfil', label: 'Perfil' },
  { id: 'admin', label: 'Admin' },
  { id: 'pqc', label: 'Consola API & PQC' },
];

const MOBILE_NAV_ITEMS: Array<{ id: AppTab; label: string; title: string }> = [
  { id: 'vitrina', label: 'Vitrina', title: 'Vitrina Pública / Mercado' },
  { id: 'auditoria', label: 'Auditar', title: 'Auditar QR/NFC' },
  { id: 'ordenes', label: 'Órdenes', title: 'Órdenes y Guías' },
  { id: 'panel', label: 'Mi Finca', title: 'Mi Finca / Producción' },
];

let lastRenderedTab: AppTab | null = null;
let rootContainer: HTMLElement | null = null;

async function renderActiveView(contentEl: HTMLElement): Promise<void> {
  if (isCompradorSession()) {
    const allowedBuyerTabs: AppTab[] = ['vitrina', 'ordenes', 'auditoria', 'favoritos', 'perfil'];
    if (!allowedBuyerTabs.includes(appState.activeTab)) {
      appState.activeTab = 'vitrina';
    }
  } else if ((appState.activeTab === 'admin' || appState.activeTab === 'pqc') && !isSuperAdminSession()) {
    appState.activeTab = 'panel';
  }
  if (lastRenderedTab === 'auditoria' && appState.activeTab !== 'auditoria') {
    await cleanupAuditoriaResources();
  }
  lastRenderedTab = appState.activeTab;

  contentEl.classList.remove('view-enter');

  if (appState.activeTab === 'vitrina') {
    await renderVitrinaView(contentEl);
  } else if (appState.activeTab === 'ordenes') {
    await renderOrdenesView(contentEl);
  } else if (appState.activeTab === 'favoritos') {
    await renderFavoritosView(contentEl);
  } else if (appState.activeTab === 'auditoria') {
    await renderAuditoriaView(contentEl);
  } else if (appState.activeTab === 'perfil') {
    await renderPerfilView(contentEl);
  } else if (appState.activeTab === 'registro' && !isCompradorSession()) {
    await renderRegistroView(contentEl);
  } else if (appState.activeTab === 'pqc' && isSuperAdminSession()) {
    await renderPqcConsoleView(contentEl);
  } else if (appState.activeTab === 'admin' && isSuperAdminSession()) {
    await renderAdminView(contentEl);
  } else if (isCompradorSession()) {
    await renderVitrinaView(contentEl);
  } else {
    await renderDashboardView(contentEl);
  }

  void contentEl.offsetWidth;
  contentEl.classList.add('view-enter');
}

function renderToastsHtml(): string {
  if (appState.toasts.length === 0) return '';
  return `
    <div class="fixed bottom-24 md:bottom-6 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)]">
      ${appState.toasts
        .map((t) => {
          const style =
            t.kind === 'success'
              ? 'bg-[#1B4332]/95 text-white border-[#2D6A4F]'
              : t.kind === 'error'
                ? 'bg-red-700/95 text-white border-red-800'
                : t.kind === 'warning'
                  ? 'bg-[#D97706]/95 text-white border-[#B45309]'
                  : 'bg-[#1F2421]/95 text-[#F5F7F2] border-[#3A413D]';
          return `
            <div class="px-4 py-3 rounded-2xl border backdrop-blur-md shadow-xl text-xs font-semibold view-enter ${style}">
              ${escapeHtml(t.message)}
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function updateTelemetryAndChrome(): void {
  if (!rootContainer) return;

  const online = isEffectivelyOnline();
  const netPill = rootContainer.querySelector<HTMLElement>('#telemetry-net-pill');
  if (netPill) {
    netPill.className = `inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-semibold backdrop-blur-md whitespace-nowrap ${
      online
        ? 'bg-emerald-500/12 text-emerald-900 border border-emerald-500/25'
        : 'bg-amber-500/15 text-amber-900 border border-amber-500/35'
    }`;
    netPill.innerHTML = `
      <span class="w-2 h-2 rounded-full shrink-0 status-dot-pulse ${online ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]' : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.65)]'}"></span>
      <span class="sm:hidden">${online ? 'En Línea' : 'Sin Red'}</span>
      <span class="hidden sm:inline">${online ? 'En Línea · Turso + R2' : 'Sin Conexión'}</span>
    `;
  }

  const perfilHeaderBtn = rootContainer.querySelector<HTMLButtonElement>('#btn-header-perfil');
  if (perfilHeaderBtn) {
    const isPerfilActive = appState.activeTab === 'perfil';
    perfilHeaderBtn.className = isPerfilActive
      ? 'hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-full bg-[#1B4332] text-white border border-[#1B4332] text-xs font-semibold shadow-sm transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap'
      : 'hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-full bg-white/75 hover:bg-white border border-[#1B4332]/15 text-[#1B4332] text-xs font-semibold backdrop-blur-md transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap';
  }

  const cartBadge = rootContainer.querySelector<HTMLElement>('#header-cart-badge');
  if (cartBadge) {
    const count = getCartItemCount();
    cartBadge.textContent = String(count);
    cartBadge.classList.toggle('hidden', count <= 0);
  }

  const ordersCount = getOrdersPendingNotificationCount();
  rootContainer.querySelectorAll<HTMLElement>('[data-orders-nav-badge]').forEach((badge) => {
    badge.textContent = String(ordersCount);
    badge.classList.toggle('hidden', ordersCount <= 0);
  });

  // Actualizar estilos de navegación (escritorio y barra inferior flotante móvil)
  rootContainer.querySelectorAll<HTMLButtonElement>('[data-shell-nav]').forEach((btn) => {
    const id = btn.dataset.shellTab as AppTab;
    const isActive = id === appState.activeTab;
    const isMobile = btn.dataset.shellNav === 'mobile';
    if (isMobile) {
      btn.className = `relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1.5 px-1 rounded-xl text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
        isActive
          ? 'bg-[#1B4332] text-white shadow-sm'
          : 'text-[#556159] hover:text-[#1B4332] hover:bg-[#1B4332]/8'
      }`;
    } else {
      btn.className = `inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
        isActive
          ? 'bg-[#1B4332] text-white shadow-sm'
          : 'text-[#4B5850] hover:text-[#1B4332] hover:bg-white/75'
      }`;
    }
  });

  const toastHost = rootContainer.querySelector<HTMLElement>('#agro-toast-host');
  if (toastHost) {
    toastHost.innerHTML = renderToastsHtml();
  }
}

async function openBiometricSecurityModal(): Promise<void> {
  const session = appState.currentSession;
  if (!session) {
    pushToast('Inicia sesión para gestionar la biometría del dispositivo.', 'warning');
    return;
  }

  // Elimina cualquier instancia previa del modal para evitar superposiciones
  document.querySelectorAll('[data-agropass-modal="biometric-settings"]').forEach((el) => el.remove());

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'biometric-settings');
  overlay.className =
    'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/55 backdrop-blur-sm overflow-y-auto overlay-enter';

  const closeModal = (): void => {
    document.removeEventListener('keydown', onEscape);
    overlay.remove();
  };

  const onEscape = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      closeModal();
    }
  };
  document.addEventListener('keydown', onEscape);

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      closeModal();
    }
  });

  // Render inmediato de la tarjeta blanca con botón "✕" (nunca queda solo el fondo oscuro)
  overlay.innerHTML = `
    <div class="relative z-10 w-full max-w-md glass-card !bg-white/95 rounded-3xl shadow-2xl p-5 sm:p-6 my-auto space-y-4 modal-enter">
      <div class="flex items-start justify-between gap-3">
        <div>
          <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#E9F2EC] text-[#1B4332]">
            Seguridad Biométrica
          </span>
          <h3 class="mt-2 text-lg font-bold text-[#1B4332]">Cargando estado biométrico…</h3>
        </div>
        <button type="button" id="bio-modal-close" aria-label="Cerrar" class="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#F6F4EE] hover:bg-[#ECE7DC] text-sm font-bold text-[#1F2421] cursor-pointer">
          ✕
        </button>
      </div>
      <p class="text-xs text-[#5C645E]">Consultando bóveda cifrada local…</p>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('#bio-modal-close')?.addEventListener('click', closeModal);

  const hasCameraApi =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const hasWebAuthnApi =
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    window.isSecureContext;

  const renderModal = async (): Promise<void> => {
    const enrolled = await getBiometriasByEmail(session.email);
    const fpRecord = enrolled.find((r) => r.modality === 'FINGERPRINT') ?? null;
    const faceRecord = enrolled.find((r) => r.modality === 'FACE_ID') ?? null;
    const onlineNow = isEffectivelyOnline();

    if (!overlay.isConnected) return;

    overlay.innerHTML = `
      <div class="relative z-10 w-full max-w-md glass-card !bg-white/95 rounded-3xl shadow-2xl p-5 sm:p-6 my-auto space-y-5 modal-enter">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#E9F2EC] text-[#1B4332]">
              Seguridad Biométrica del Dispositivo
            </span>
            <h3 class="mt-2 text-lg font-bold text-[#1B4332]">Huella Dactilar y Face ID Multi-Ángulo</h3>
            <p class="text-xs text-[#5C645E] break-all">${escapeHtml(session.nombre)} · <span class="font-mono">${escapeHtml(session.email)}</span></p>
          </div>
          <button type="button" id="bio-modal-close" aria-label="Cerrar" class="inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-lg bg-[#F6F4EE] hover:bg-[#ECE7DC] text-sm font-bold text-[#1F2421] cursor-pointer">
            ✕
          </button>
        </div>

        ${
          !onlineNow
            ? `<div class="rounded-xl p-3.5 bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] text-xs font-semibold">
                📡 Sin conexión a internet: el enrolamiento biométrico por primera vez requiere red para registrar su llave pública en el servidor. Las biometrías ya enroladas siguen funcionando en Modo Avión.
              </div>`
            : `<div class="rounded-xl p-3 bg-[#E9F2EC] border border-[#B7E4C7] text-[#1B4332] text-xs">
                ✔ En línea: puedes vincular tu Huella (WebAuthn) y Face ID Multi-Ángulo. Se registrará la firma pública en <span class="font-mono">/api/auth/biometrics</span> y una copia cifrada AES-GCM-256 en <span class="font-mono">IndexedDB</span>.
              </div>`
        }

        <div class="space-y-3">
          <!-- Tarjeta Huella Dactilar -->
          <div class="p-4 rounded-2xl bg-[#FCFBF8] border border-[#E2DDD2] space-y-3">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="text-sm font-bold text-[#1B4332]">👆 Huella Dactilar (WebAuthn)</p>
                <p class="text-xs text-[#5C645E]">Autenticación biométrica del elemento seguro del dispositivo.</p>
              </div>
              <span class="shrink-0 font-mono text-[10px] font-bold px-2.5 py-1 rounded-full ${
                fpRecord ? 'bg-[#E9F2EC] text-[#1B4332]' : 'bg-[#ECE7DC] text-[#5C645E]'
              }">
                ${fpRecord ? 'ACTIVA' : 'NO REGISTRADA'}
              </span>
            </div>
            ${
              !hasWebAuthnApi
                ? `<p class="text-[11px] text-[#B45309] bg-[#FEF3C7] px-2.5 py-1.5 rounded-lg">
                    ⚠️ Sensor WebAuthn no detectado en este navegador; se vinculará mediante llave hardware local no extraíble.
                  </p>`
                : ''
            }
            ${
              fpRecord
                ? `<p class="text-[11px] font-mono text-[#5C645E] break-all">
                    Hash: ${escapeHtml(shortHash(fpRecord.template_sha256, 10))} · Enrolada: ${escapeHtml(fpRecord.enrolled_online_at.slice(0, 16).replace('T', ' '))}
                  </p>`
                : ''
            }
            <div class="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                id="btn-enroll-fp"
                ${!onlineNow ? 'disabled' : ''}
                class="agro-btn-leather w-full sm:w-auto text-xs ${!onlineNow ? 'opacity-50 cursor-not-allowed' : ''}"
              >
                <span>${fpRecord ? 'Actualizar Huella Dactilar' : 'Registrar Huella Dactilar'}</span>
              </button>
              ${
                fpRecord
                  ? `<button type="button" id="btn-remove-fp" class="agro-btn-secondary w-full sm:w-auto text-xs text-red-700">Eliminar</button>`
                  : ''
              }
            </div>
          </div>

          <!-- Tarjeta Face ID Multi-Ángulo -->
          <div class="p-4 rounded-2xl bg-[#FCFBF8] border border-[#E2DDD2] space-y-3">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="text-sm font-bold text-[#1B4332]">🙂 Face ID Multi-Ángulo (4 Pasos)</p>
                <p class="text-xs text-[#5C645E]">Análisis geométrico frontal, izquierda, derecha y confirmación de vida.</p>
              </div>
              <span class="shrink-0 font-mono text-[10px] font-bold px-2.5 py-1 rounded-full ${
                faceRecord ? 'bg-[#E9F2EC] text-[#1B4332]' : 'bg-[#ECE7DC] text-[#5C645E]'
              }">
                ${faceRecord ? 'ACTIVO' : 'NO REGISTRADO'}
              </span>
            </div>
            ${
              !hasCameraApi
                ? `<p class="text-[11px] text-red-800 bg-red-50 px-2.5 py-1.5 rounded-lg border border-red-200">
                    ⚠️ Este navegador o contexto no permite acceso a cámara frontal (requiere HTTPS o localhost).
                  </p>`
                : ''
            }
            ${
              faceRecord
                ? `<p class="text-[11px] font-mono text-[#5C645E] break-all">
                    Hash: ${escapeHtml(shortHash(faceRecord.template_sha256, 10))} · Enrolado: ${escapeHtml(faceRecord.enrolled_online_at.slice(0, 16).replace('T', ' '))}
                  </p>`
                : ''
            }
            <div class="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                id="btn-enroll-face"
                ${!onlineNow || !hasCameraApi ? 'disabled' : ''}
                class="agro-btn-amber w-full sm:w-auto text-xs ${!onlineNow || !hasCameraApi ? 'opacity-50 cursor-not-allowed' : ''}"
              >
                <span>${faceRecord ? 'Re-escanear Face ID' : 'Registrar Face ID (Cámara)'}</span>
              </button>
              ${
                faceRecord
                  ? `<button type="button" id="btn-remove-face" class="agro-btn-secondary w-full sm:w-auto text-xs text-red-700">Eliminar</button>`
                  : ''
              }
            </div>
          </div>
        </div>
      </div>
    `;

    overlay.querySelector('#bio-modal-close')?.addEventListener('click', closeModal);

    overlay.querySelector('#btn-enroll-fp')?.addEventListener('click', async () => {
      if (!isEffectivelyOnline()) {
        pushToast('Se requiere conexión a internet para enrolar la huella por primera vez.', 'warning');
        return;
      }
      try {
        const res = await enrollFingerprintOnline({
          email: session.email,
          nombre: session.nombre,
          rol: session.rol,
          credentialId: session.credentialId,
          unidadId: session.unidadId || appState.activeUnidadId,
        });
        pushToast(
          `Huella Dactilar vinculada (${res.usedPlatformWebAuthn ? 'WebAuthn Hardware' : 'Llave Hardware Dispositivo'} · ${res.serverMode}).`,
          'success',
        );
        await renderModal();
      } catch (err) {
        pushToast(
          `Error registrando huella: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
    });

    overlay.querySelector('#btn-remove-fp')?.addEventListener('click', async () => {
      if (!fpRecord) return;
      await deleteBiometriaEnrolada(fpRecord.id);
      pushToast('Huella Dactilar eliminada de este dispositivo.', 'info');
      await renderModal();
    });

    overlay.querySelector('#btn-enroll-face')?.addEventListener('click', async () => {
      if (!isEffectivelyOnline()) {
        pushToast('Se requiere conexión a internet para enrolar Face ID por primera vez.', 'warning');
        return;
      }
      if (!hasCameraApi) {
        pushToast('Este navegador no tiene cámara frontal disponible.', 'error');
        return;
      }
      const res = await enrollFaceIdMultiAngleOnline({
        email: session.email,
        nombre: session.nombre,
        rol: session.rol,
        credentialId: session.credentialId,
        unidadId: session.unidadId || appState.activeUnidadId,
      });
      if (res.cancelled) return;
      if (!res.success) {
        pushToast(res.error ?? 'No se pudo completar el registro Face ID.', 'error');
        return;
      }
      pushToast(
        `Face ID Multi-Ángulo cifrado en IndexedDB (${res.serverMode ?? 'VERCEL_AUTONOMOUS'}). Ya puedes desbloquear incluso en Modo Avión.`,
        'success',
      );
      await renderModal();
    });

    overlay.querySelector('#btn-remove-face')?.addEventListener('click', async () => {
      if (!faceRecord) return;
      await deleteBiometriaEnrolada(faceRecord.id);
      pushToast('Perfil Face ID eliminado de este dispositivo.', 'info');
      await renderModal();
    });
  };

  await renderModal();
}

export async function mountAgroPassApp(
  root: HTMLElement,
  onLogout?: () => void,
): Promise<void> {
  rootContainer = root;
  root.innerHTML = `
    <div class="min-h-screen flex items-center justify-center p-6">
      <div class="glass-card rounded-3xl p-6 max-w-sm w-full text-center view-enter">
        <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
        <h1 class="mt-3 text-lg font-bold text-[#1B4332]">AgroPass 360</h1>
        <p class="mt-1 text-xs text-[#556159]">Inicializando IndexedDB y llaves criptográficas locales…</p>
      </div>
    </div>
  `;

  await bootstrapLocalEnvironment();
  await hydrateSessionProfileFromTurso();

  const canAccessSuperAdmin = isSuperAdminSession();
  const isComprador = isCompradorSession();
  try {
    if (sessionStorage.getItem('agropass360.pending_order_id')) {
      appState.activeTab = 'ordenes';
    }
  } catch {
    // ignore storage errors
  }
  if (isComprador) {
    const allowedBuyerTabs: AppTab[] = ['vitrina', 'ordenes', 'auditoria', 'favoritos', 'perfil'];
    if (!allowedBuyerTabs.includes(appState.activeTab)) {
      appState.activeTab = 'vitrina';
    }
  } else if (!canAccessSuperAdmin && (appState.activeTab === 'admin' || appState.activeTab === 'pqc')) {
    appState.activeTab = 'panel';
  }
  const visibleDesktopNav = isComprador
    ? BUYER_DESKTOP_NAV_ITEMS
    : canAccessSuperAdmin
      ? DESKTOP_NAV_ITEMS
      : DESKTOP_NAV_ITEMS.filter((item) => item.id !== 'admin' && item.id !== 'pqc');
  const visibleMobileNav = isComprador
    ? BUYER_MOBILE_NAV_ITEMS
    : MOBILE_NAV_ITEMS;
  const mobileGridClass = 'grid-cols-4';

  root.innerHTML = `
    <div class="min-h-screen w-full overflow-x-hidden text-[#1F2421] flex flex-col">
      <!-- Encabezado Superior Minimalista Glassmorphism -->
      <header class="sticky top-0 z-30 bg-white/75 backdrop-blur-lg border-b border-white/60 shadow-[0_4px_24px_-12px_rgba(20,48,34,0.14)]">
        <div class="max-w-7xl mx-auto px-2.5 sm:px-6 h-16 flex items-center justify-between gap-1.5 sm:gap-2">
          <!-- Logo Oficial AgroPass 360 -->
          <button
            type="button"
            data-shell-tab="${isComprador ? 'vitrina' : 'panel'}"
            class="flex items-center gap-2 min-w-0 shrink-0 text-left cursor-pointer active:scale-[0.98] transition-all duration-200"
            aria-label="Ir a Inicio de AgroPass 360"
          >
            ${renderAgroPassEmblem({ sizeClass: 'w-8 h-8 sm:w-10 sm:h-10', roundedClass: 'rounded-xl' })}
            <div class="min-w-0">
              <span class="block font-bold text-[13px] sm:text-base tracking-tight text-[#1B4332] leading-tight truncate">AgroPass 360</span>
              <span class="hidden sm:block text-[10px] font-medium text-[#556159] leading-tight">Trazabilidad Certificada</span>
            </div>
          </button>

          <!-- Navegación Superior Limpia (Escritorio) -->
          <nav class="hidden md:flex items-center gap-1 p-1 rounded-full bg-[#1B4332]/6 border border-white/70 backdrop-blur-md" aria-label="Navegación principal">
            ${visibleDesktopNav
              .map(
                (item) => `
                  <button
                    type="button"
                    data-shell-tab="${item.id}"
                    data-shell-nav="desktop"
                    class="inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                  >
                    <span class="w-4 h-4 flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4">${NAV_ICONS[item.id]}</span>
                    <span>${item.label}</span>
                    ${
                      item.id === 'ordenes'
                        ? `<span data-orders-nav-badge class="hidden min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center">0</span>`
                        : ''
                    }
                  </button>
                `,
              )
              .join('')}
          </nav>

          <!-- Estado de Conexión + Mi Perfil / Biometría + Cerrar Sesión -->
          <div class="flex items-center gap-1 sm:gap-2 shrink-0">
            <span
              id="telemetry-net-pill"
              title="Conexión activa en la nube (Turso + Cloudflare R2)"
            ></span>

            <button
              type="button"
              id="btn-header-cart"
              data-action="open-cart"
              title="Carrito Comercial AgroPass"
              aria-label="Abrir Carrito Comercial"
              class="relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[38px] rounded-full bg-white/85 hover:bg-white border border-[#1B4332]/20 text-[#1B4332] text-xs font-semibold backdrop-blur-md transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
            >
              <span>🛒</span>
              <span class="hidden lg:inline">Carrito</span>
              <span
                id="header-cart-badge"
                class="hidden min-w-[18px] h-[18px] px-1 rounded-full bg-[#D4AF37] text-[#143022] text-[10px] font-extrabold inline-flex items-center justify-center"
              >0</span>
            </button>

            <button
              type="button"
              id="btn-header-perfil"
              data-action="open-perfil"
              title="Mi Perfil / Biometría"
              aria-label="Mi Perfil y Biometría"
              class="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-full bg-white/75 hover:bg-white border border-[#1B4332]/15 text-[#1B4332] text-xs font-semibold backdrop-blur-md transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
            >
              <span class="w-4 h-4 flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4">${NAV_ICONS.perfil}</span>
              <span class="hidden lg:inline">Mi Perfil / Biometría</span>
              <span class="lg:hidden">Perfil</span>
            </button>

            <button
              type="button"
              id="btn-header-logout"
              data-action="logout"
              title="Cerrar Sesión"
              aria-label="Cerrar Sesión"
              class="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] rounded-full bg-white/75 border border-stone-200/80 text-[#556159] hover:bg-red-50 hover:text-red-700 hover:border-red-200/80 active:bg-red-100/80 text-xs font-semibold backdrop-blur-md transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
            >
              ${LOGOUT_ICON_SVG}
              <span>Cerrar Sesión</span>
            </button>

            <button
              type="button"
              id="btn-mobile-menu"
              data-action="toggle-mobile-menu"
              aria-expanded="false"
              aria-label="Menú de opciones"
              class="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-full bg-white/85 border border-[#1B4332]/20 text-[#1B4332] text-base font-bold cursor-pointer"
            >
              ☰
            </button>
          </div>
        </div>

        <!-- Menú desplegable móvil (opciones secundarias) -->
        <div
          id="mobile-shell-menu"
          class="hidden md:hidden absolute right-3 top-16 mt-1.5 w-60 rounded-2xl bg-white/95 backdrop-blur-xl border border-stone-200/90 shadow-2xl p-2 space-y-1 z-50"
        >
          <button type="button" data-mobile-menu-tab="perfil" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-[#143022] hover:bg-emerald-50 text-left cursor-pointer">
            <span>👤</span><span>Mi Perfil / Biometría</span>
          </button>
          ${
            !isComprador
              ? `<button type="button" data-mobile-menu-tab="registro" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-[#143022] hover:bg-emerald-50 text-left cursor-pointer">
                  <span>➕</span><span>Registrar Animal / Lote</span>
                </button>`
              : ''
          }
          ${
            canAccessSuperAdmin
              ? `<button type="button" data-mobile-menu-tab="admin" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-[#143022] hover:bg-emerald-50 text-left cursor-pointer">
                  <span>⚙️</span><span>Panel SUPER_ADMIN</span>
                </button>
                <button type="button" data-mobile-menu-action="open-access-logs" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-[#143022] hover:bg-emerald-50 text-left cursor-pointer">
                  <span>🕵️</span><span>Accesos / Bitácora IP</span>
                </button>
                <button type="button" data-mobile-menu-tab="pqc" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-[#143022] hover:bg-emerald-50 text-left cursor-pointer">
                  <span>🛡️</span><span>Consola API & PQC</span>
                </button>`
              : ''
          }
          <div class="my-1 border-t border-stone-200"></div>
          <button type="button" data-action="logout" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold text-red-700 hover:bg-red-50 text-left cursor-pointer">
            <span>🚪</span><span>Cerrar Sesión</span>
          </button>
        </div>
      </header>

      <!-- Contenedor Principal (con espacio inferior seguro para barra móvil y footer) -->
      <div class="flex-1 flex flex-col min-w-0 pb-24 md:pb-8">
        <main id="agro-view-content" class="flex-1 px-3.5 sm:px-6 py-4 sm:py-6 max-w-7xl w-full mx-auto min-w-0"></main>

        <!-- Footer Institucional Unificado (UPTPC, CyT, MinCyT, MPPEU) -->
        ${renderInstitutionalFooter('app')}
      </div>

      <!-- Barra de Navegación Inferior Flotante (Móvil) -->
      <nav
        aria-label="Navegación móvil"
        class="md:hidden fixed bottom-3 inset-x-2.5 z-40 rounded-2xl bg-white/85 backdrop-blur-lg border border-white/65 shadow-[0_14px_34px_-10px_rgba(20,48,34,0.26)] p-1.5 pb-safe grid ${mobileGridClass} gap-0.5"
      >
        ${visibleMobileNav
          .map(
            (item) => `
              <button
                type="button"
                data-shell-tab="${item.id}"
                data-shell-nav="mobile"
                title="${item.title}"
                class="relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1.5 px-1 rounded-xl text-[11px] font-semibold transition-all duration-200 active:scale-[0.98]"
              >
                <span class="flex items-center justify-center leading-none">${NAV_ICONS[item.id]}</span>
                <span class="truncate max-w-full leading-tight">${item.label}</span>
                ${
                  item.id === 'ordenes'
                    ? `<span data-orders-nav-badge class="hidden absolute top-1 right-2 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold inline-flex items-center justify-center">0</span>`
                    : ''
                }
              </button>
            `,
          )
          .join('')}
      </nav>

      <div id="agro-toast-host"></div>
    </div>
  `;

  const contentEl = root.querySelector<HTMLElement>('#agro-view-content');
  if (!contentEl) return;

  // Eventos de navegación
  root.querySelectorAll<HTMLButtonElement>('[data-shell-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.activeTab = btn.dataset.shellTab as AppTab;
      notifyState();
    });
  });

  // Listeners nativos de conectividad del navegador
  const onOnline = (): void => {
    appState.online = true;
    notifyState();
  };
  const onOffline = (): void => {
    appState.online = false;
    notifyState();
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  const autoSync = startAutoSync({
    syncOnStartIfOnline: false,
    onSyncComplete: (res) => {
      appState.lastSyncResult = res;
      void refreshTelemetry();
    },
  });

  let currentRenderedTab: AppTab | null = null;
  let currentRenderedRole: DemoRoleProfile | null = null;

  const unsubscribe = subscribeState(() => {
    const onOrdersBadgeUpdated = (): void => {
    updateTelemetryAndChrome();
  };
  window.addEventListener('agropass:orders-badge-updated', onOrdersBadgeUpdated);

  updateTelemetryAndChrome();
  void refreshOrdersNotificationBadge();
    if (
      currentRenderedTab !== appState.activeTab ||
      currentRenderedRole !== appState.role
    ) {
      currentRenderedTab = appState.activeTab;
      currentRenderedRole = appState.role;
      void renderActiveView(contentEl);
    }
  });

  // Delegación global de eventos para Logout y Configuración Biométrica (inmune a re-renderizados)
  let loggedOut = false;
  const handleDocumentClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    if (target.closest('[data-action="open-perfil"]')) {
      event.preventDefault();
      appState.activeTab = 'perfil';
      notifyState();
      return;
    }

    if (target.closest('[data-action="open-cart"]')) {
      event.preventDefault();
      openShoppingCartModal();
      return;
    }

    const mobileMenuEl = rootContainer?.querySelector<HTMLElement>('#mobile-shell-menu');
    const mobileMenuBtn = rootContainer?.querySelector<HTMLButtonElement>('#btn-mobile-menu');

    if (target.closest('[data-action="toggle-mobile-menu"]')) {
      event.preventDefault();
      if (mobileMenuEl) {
        const nextOpen = mobileMenuEl.classList.contains('hidden');
        mobileMenuEl.classList.toggle('hidden', !nextOpen);
        mobileMenuBtn?.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
      }
      return;
    }

    const menuTabBtn = target.closest<HTMLButtonElement>('[data-mobile-menu-tab]');
    if (menuTabBtn) {
      event.preventDefault();
      const tab = menuTabBtn.dataset.mobileMenuTab as AppTab;
      if (tab) {
        appState.activeTab = tab;
        notifyState();
      }
      mobileMenuEl?.classList.add('hidden');
      mobileMenuBtn?.setAttribute('aria-expanded', 'false');
      return;
    }

    if (target.closest('[data-mobile-menu-action="open-access-logs"]')) {
      event.preventDefault();
      setActiveAdminTab('accesos');
      appState.activeTab = 'admin';
      notifyState();
      mobileMenuEl?.classList.add('hidden');
      mobileMenuBtn?.setAttribute('aria-expanded', 'false');
      return;
    }

    if (mobileMenuEl && !mobileMenuEl.classList.contains('hidden') && !target.closest('#mobile-shell-menu')) {
      mobileMenuEl.classList.add('hidden');
      mobileMenuBtn?.setAttribute('aria-expanded', 'false');
    }

    if (target.closest('[data-action="open-vitrina"]')) {
      event.preventDefault();
      appState.activeTab = 'vitrina';
      notifyState();
      return;
    }

    if (target.closest('[data-biometric-settings]')) {
      event.preventDefault();
      void openBiometricSecurityModal();
      return;
    }

    if (target.closest('[data-action="logout"]')) {
      if (loggedOut) return;
      loggedOut = true;
      event.preventDefault();
      void (async () => {
        document.querySelectorAll('[data-agropass-modal]').forEach((el) => el.remove());
        await cleanupAuditoriaResources();
        autoSync.stop();
        unsubscribe();
        document.removeEventListener('click', handleDocumentClick);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        clearActiveSession();
        onLogout?.();
      })();
    }
  };
  document.addEventListener('click', handleDocumentClick);

  const onOrdersBadgeUpdated = (): void => {
    updateTelemetryAndChrome();
  };
  window.addEventListener('agropass:orders-badge-updated', onOrdersBadgeUpdated);

  updateTelemetryAndChrome();
  void refreshOrdersNotificationBadge();
  currentRenderedTab = appState.activeTab;
  currentRenderedRole = appState.role;
  await renderActiveView(contentEl);
}
