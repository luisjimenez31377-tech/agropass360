import { enrollFingerprintOnline } from '../crypto/offlineSecurity';
import {
  deleteBiometriaEnrolada,
  getBiometriasByEmail,
} from '../db/localDb';
import { startAutoSync } from '../sync/syncEngine';
import { enrollFaceIdMultiAngleOnline } from './biometricModal';
import { renderInstitutionalFooter } from './institutionalFooter';
import { renderAgroPassEmblem } from './logo';
import {
  appState,
  bootstrapLocalEnvironment,
  clearActiveSession,
  escapeHtml,
  isEffectivelyOnline,
  isSuperAdminSession,
  notifyState,
  pushToast,
  refreshTelemetry,
  shortHash,
  subscribeState,
  switchDemoRole,
  triggerManualSync,
  type AppTab,
  type DemoRoleProfile,
} from './state';
import { renderAdminView } from './views/adminView';
import { cleanupAuditoriaResources, renderAuditoriaView } from './views/auditoriaView';
import { renderDashboardView } from './views/dashboardView';
import { renderPerfilView } from './views/perfilView';
import { renderRegistroView } from './views/registroView';

const NAV_ITEMS: Array<{ id: AppTab; label: string; shortLabel: string; icon: string }> = [
  { id: 'panel', label: 'Panel Productivo', shortLabel: 'Panel', icon: '🌿' },
  { id: 'registro', label: 'Registro Unificado', shortLabel: 'Registro', icon: '📝' },
  { id: 'auditoria', label: 'Auditoría NFC / QR', shortLabel: 'Auditar', icon: '🛡️' },
  { id: 'admin', label: 'Panel SUPER_ADMIN', shortLabel: 'Admin', icon: '⚙️' },
];

let lastRenderedTab: AppTab | null = null;
let rootContainer: HTMLElement | null = null;

async function renderActiveView(contentEl: HTMLElement): Promise<void> {
  if (appState.activeTab === 'admin' && !isSuperAdminSession()) {
    appState.activeTab = 'panel';
  }
  if (lastRenderedTab === 'auditoria' && appState.activeTab !== 'auditoria') {
    await cleanupAuditoriaResources();
  }
  lastRenderedTab = appState.activeTab;

  if (appState.activeTab === 'panel') {
    await renderDashboardView(contentEl);
  } else if (appState.activeTab === 'registro') {
    await renderRegistroView(contentEl);
  } else if (appState.activeTab === 'auditoria') {
    await renderAuditoriaView(contentEl);
  } else if (appState.activeTab === 'perfil') {
    await renderPerfilView(contentEl);
  } else if (isSuperAdminSession()) {
    await renderAdminView(contentEl);
  } else {
    await renderDashboardView(contentEl);
  }
}

function renderToastsHtml(): string {
  if (appState.toasts.length === 0) return '';
  return `
    <div class="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)]">
      ${appState.toasts
        .map((t) => {
          const style =
            t.kind === 'success'
              ? 'bg-[#1B4332] text-white border-[#2D6A4F]'
              : t.kind === 'error'
                ? 'bg-red-700 text-white border-red-800'
                : t.kind === 'warning'
                  ? 'bg-[#D97706] text-white border-[#B45309]'
                  : 'bg-[#1F2421] text-[#F6F4EE] border-[#3A413D]';
          return `
            <div class="px-4 py-3 rounded-xl border shadow-lg text-xs font-semibold ${style}">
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
  const netPill = rootContainer.querySelector<HTMLButtonElement>('#telemetry-net-pill');
  if (netPill) {
    netPill.className = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
      online
        ? 'bg-[#E9F2EC] text-[#1B4332] border border-[#B7E4C7]'
        : 'bg-[#FEF3C7] text-[#B45309] border border-[#FCD34D]'
    }`;
    netPill.innerHTML = `
      <span class="w-2 h-2 rounded-full ${online ? 'bg-[#1B4332]' : 'bg-[#D97706] animate-pulse'}"></span>
      <span>${online ? 'EN LÍNEA' : 'MODO OFFLINE / AVIÓN'}</span>
    `;
  }

  const pendingBadge = rootContainer.querySelector<HTMLElement>('#telemetry-pending-count');
  if (pendingBadge) {
    pendingBadge.textContent = String(appState.pendingSync);
  }

  const bcvEl = rootContainer.querySelector<HTMLElement>('#telemetry-bcv-rate');
  if (bcvEl) {
    bcvEl.textContent = `Bs. ${appState.bcvRate.toLocaleString('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  const roleSelect = rootContainer.querySelector<HTMLSelectElement>('#telemetry-role-select');
  if (roleSelect && roleSelect.value !== appState.role) {
    roleSelect.value = appState.role;
  }

  const sidebarNameEl = rootContainer.querySelector<HTMLElement>('#sidebar-session-name');
  if (sidebarNameEl && appState.currentSession?.nombre) {
    sidebarNameEl.textContent = appState.currentSession.nombre;
  }

  const perfilHeaderBtn = rootContainer.querySelector<HTMLButtonElement>('#btn-header-perfil');
  if (perfilHeaderBtn) {
    const isPerfilActive = appState.activeTab === 'perfil';
    perfilHeaderBtn.className = isPerfilActive
      ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1B4332] text-white border border-[#1B4332] text-xs font-bold shadow-xs transition cursor-pointer'
      : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E9F2EC] hover:bg-[#D8F3DC] border border-[#B7E4C7] text-[#1B4332] text-xs font-bold transition cursor-pointer';
  }

  // Actualizar estilos de navegación (sidebar y barra inferior móvil)
  rootContainer.querySelectorAll<HTMLButtonElement>('[data-shell-tab]').forEach((btn) => {
    const id = btn.dataset.shellTab as AppTab;
    const isActive = id === appState.activeTab;
    const isMobile = btn.dataset.shellNav === 'mobile';
    if (isMobile) {
      btn.className = `flex flex-col items-center justify-center min-h-[48px] py-2 px-1 text-[11px] font-bold transition cursor-pointer ${
        isActive ? 'text-[#1B4332]' : 'text-[#5C645E]'
      }`;
    } else {
      btn.className = `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
        isActive
          ? 'bg-[#2D6A4F] text-white shadow-sm'
          : 'text-[#D8F3DC]/85 hover:bg-white/10 hover:text-white'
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
    'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto';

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
    <div class="relative z-10 w-full max-w-md bg-[#FFFFFF] rounded-2xl border border-[#E2DDD2] shadow-2xl p-5 sm:p-6 my-auto space-y-4">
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
      <div class="relative z-10 w-full max-w-md bg-[#FFFFFF] rounded-2xl border border-[#E2DDD2] shadow-2xl p-5 sm:p-6 my-auto space-y-5">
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
    <div class="min-h-screen flex items-center justify-center bg-[#F6F4EE] p-6">
      <div class="agro-card p-6 max-w-sm w-full text-center">
        <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
        <h1 class="mt-3 text-lg font-bold text-[#1B4332]">AgroPass 360</h1>
        <p class="mt-1 text-xs text-[#5C645E]">Inicializando IndexedDB y llaves criptográficas locales…</p>
      </div>
    </div>
  `;

  await bootstrapLocalEnvironment();

  const canAccessSuperAdmin = isSuperAdminSession();
  if (!canAccessSuperAdmin && appState.activeTab === 'admin') {
    appState.activeTab = 'panel';
  }
  const visibleNavItems = canAccessSuperAdmin
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => item.id !== 'admin');

  const sessionName = appState.currentSession?.nombre ?? 'Productor Local';
  const sessionEmail = appState.currentSession?.email ?? 'modo-local@agropass360.ve';

  root.innerHTML = `
    <div class="min-h-screen w-full overflow-x-hidden bg-[#F6F4EE] text-[#1F2421] flex">
      <!-- Barra Lateral Elegante (Escritorio) -->
      <aside class="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#1B4332] text-[#F6F4EE] border-r border-[#143325] z-30">
        <div class="px-5 py-5 border-b border-white/10">
          <div class="flex items-center gap-3.5">
            ${renderAgroPassEmblem({ sizeClass: 'w-14 h-14', roundedClass: 'rounded-2xl' })}
            <div class="min-w-0">
              <h1 class="text-lg font-bold tracking-tight text-white leading-tight truncate">AgroPass 360</h1>
              <p class="mt-0.5 text-[11px] font-mono text-[#B7E4C7]">Offline-First · Mini-PKI</p>
            </div>
          </div>
        </div>

        <nav class="flex-1 px-3 py-4 space-y-1.5">
          ${visibleNavItems
            .map(
              (item) => `
                <button type="button" data-shell-tab="${item.id}" data-shell-nav="desktop" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer">
                  <span class="text-base">${item.icon}</span>
                  <span>${item.label}</span>
                </button>
              `,
            )
            .join('')}
        </nav>

        <div class="p-3.5 m-3 rounded-xl bg-white/8 border border-white/10 text-[11px] space-y-2">
          <div>
            <p class="font-bold text-[#FDE68A]">🔐 Seguridad Biométrica</p>
            <p class="text-[#D8F3DC]/80">Gestiona tu perfil, Huella WebAuthn y Face ID offline.</p>
          </div>
          <button
            type="button"
            data-action="open-perfil"
            class="w-full py-2 px-3 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-bold transition cursor-pointer"
          >
            Mi Perfil / Biometría
          </button>
        </div>

        <!-- Sesión Activa y Botón Discreto de Cerrar Sesión -->
        <div class="px-4 py-3.5 border-t border-white/10 space-y-2.5">
          <div class="min-w-0">
            <p id="sidebar-session-name" class="text-xs font-semibold text-white truncate">${escapeHtml(sessionName)}</p>
            <p class="text-[11px] font-mono text-[#B7E4C7]/80 truncate">${escapeHtml(sessionEmail)}</p>
          </div>
          <button
            type="button"
            data-action="logout"
            data-logout-btn="desktop"
            class="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[#F6F4EE] text-xs font-semibold transition cursor-pointer"
          >
            <span>⎋</span>
            <span>Cerrar Sesión</span>
          </button>
        </div>
      </aside>

      <!-- Contenedor Principal -->
      <div class="flex-1 flex flex-col lg:pl-64 min-w-0">
        <!-- Barra Superior de Telemetría y Roles -->
        <header class="sticky top-0 z-20 bg-[#F6F4EE]/95 backdrop-blur border-b border-[#E2DDD2] px-4 sm:px-6 py-3">
          <div class="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <!-- Marca en móvil + Píldora de Red -->
            <div class="flex items-center gap-2.5">
              <span class="lg:hidden font-bold text-sm text-[#1B4332] flex items-center gap-2">
                ${renderAgroPassEmblem({ sizeClass: 'w-8 h-8', roundedClass: 'rounded-xl' })}
                <span>AgroPass 360</span>
              </span>
              <button
                type="button"
                id="telemetry-net-pill"
                title="Clic para alternar simulación Modo Avión / En Línea"
              ></button>
            </div>

            <!-- Telemetría Sync, BCV y Selector de Perfil -->
            <div class="flex flex-wrap items-center gap-2">
              <!-- Tasa BCV -->
              <div class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-[#E2DDD2] text-xs">
                <span class="text-[#5C645E] font-semibold">BCV:</span>
                <span id="telemetry-bcv-rate" class="font-mono font-bold text-[#D97706]">Bs. —</span>
              </div>

              <!-- Cola Sync + Botón Manual -->
              <button
                type="button"
                id="btn-manual-sync"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#ECE7DC] border border-[#E2DDD2] text-xs font-bold text-[#1B4332] transition cursor-pointer"
                title="Sincronizar eventos pendientes en cola_sincronizacion"
              >
                <span>🔄 Sync</span>
                <span id="telemetry-pending-count" class="font-mono px-1.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] text-[11px]">0</span>
              </button>

              <!-- Selector Rápido de Perfil Demo (SUPER_ADMIN exclusivo para cuentas SUPER_ADMIN) -->
              <select
                id="telemetry-role-select"
                aria-label="Selector rápido de perfil demo"
                class="rounded-xl border border-[#D5CEC0] bg-white px-2.5 py-1.5 text-xs font-bold text-[#1B4332] focus:outline-none focus:border-[#2D6A4F] cursor-pointer"
              >
                <option value="PRODUCTOR">👨‍🌾 PRODUCTOR / VETERINARIO</option>
                <option value="INSPECTOR">🛡️ INSPECTOR / COMPRADOR</option>
                ${canAccessSuperAdmin ? '<option value="SUPER_ADMIN">⚙️ SUPER_ADMIN</option>' : ''}
              </select>

              <!-- Acceso Directo a Mi Perfil / Biometría (Escritorio y Móvil) -->
              <button
                type="button"
                id="btn-header-perfil"
                data-action="open-perfil"
                title="Abrir Mi Perfil y Seguridad Biométrica"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E9F2EC] hover:bg-[#D8F3DC] border border-[#B7E4C7] text-[#1B4332] text-xs font-bold transition cursor-pointer"
              >
                <span>🛡️</span>
                <span>Mi Perfil / Biometría</span>
              </button>

              <!-- Botón discreto Cerrar Sesión en móvil -->
              <button
                type="button"
                data-action="logout"
                data-logout-btn="mobile"
                title="Cerrar Sesión"
                class="lg:hidden inline-flex items-center justify-center px-2.5 py-1.5 rounded-xl bg-white hover:bg-[#ECE7DC] border border-[#E2DDD2] text-xs font-semibold text-[#5C645E] cursor-pointer"
              >
                ⎋ Salir
              </button>
            </div>
          </div>
        </header>

        <!-- Contenido de la Vista Activa -->
        <main id="agro-view-content" class="flex-1 px-4 sm:px-6 py-5 max-w-7xl w-full mx-auto"></main>

        <!-- Footer Institucional Unificado -->
        ${renderInstitutionalFooter('app')}
      </div>

      <!-- Navegación Inferior Tipo App Móvil -->
      <nav class="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-[#E2DDD2] grid ${canAccessSuperAdmin ? 'grid-cols-4' : 'grid-cols-3'} pb-safe shadow-md">
        ${visibleNavItems
          .map(
            (item) => `
              <button type="button" data-shell-tab="${item.id}" data-shell-nav="mobile" class="flex flex-col items-center justify-center min-h-[48px] py-2 px-1 text-[11px] font-bold">
                <span class="text-lg leading-none mb-0.5">${item.icon}</span>
                <span class="truncate max-w-full">${item.shortLabel}</span>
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

  // Alternar simulación Modo Avión al hacer clic en la píldora de red
  root.querySelector('#telemetry-net-pill')?.addEventListener('click', () => {
    appState.simulatedOffline = !appState.simulatedOffline;
    pushToast(
      appState.simulatedOffline
        ? 'Modo Avión simulado activado: 100 % offline en IndexedDB.'
        : 'Simulación offline desactivada.',
      appState.simulatedOffline ? 'warning' : 'success',
    );
    notifyState();
  });

  // Sincronización manual
  root.querySelector('#btn-manual-sync')?.addEventListener('click', () => {
    void triggerManualSync();
  });

  // Selector de rol rápido
  root.querySelector<HTMLSelectElement>('#telemetry-role-select')?.addEventListener('change', (e) => {
    const val = (e.currentTarget as HTMLSelectElement).value as DemoRoleProfile;
    switchDemoRole(val);
    pushToast(`Perfil activo cambiado a ${val}.`, 'info');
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
    updateTelemetryAndChrome();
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

  updateTelemetryAndChrome();
  currentRenderedTab = appState.activeTab;
  currentRenderedRole = appState.role;
  await renderActiveView(contentEl);
}
