import { startAutoSync } from '../sync/syncEngine';
import {
  appState,
  bootstrapLocalEnvironment,
  escapeHtml,
  isEffectivelyOnline,
  notifyState,
  pushToast,
  refreshTelemetry,
  subscribeState,
  switchDemoRole,
  triggerManualSync,
  type AppTab,
  type DemoRoleProfile,
} from './state';
import { renderAdminView } from './views/adminView';
import { cleanupAuditoriaResources, renderAuditoriaView } from './views/auditoriaView';
import { renderDashboardView } from './views/dashboardView';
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
  } else {
    await renderAdminView(contentEl);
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

  // Actualizar estilos de navegación (sidebar y barra inferior móvil)
  rootContainer.querySelectorAll<HTMLButtonElement>('[data-shell-tab]').forEach((btn) => {
    const id = btn.dataset.shellTab as AppTab;
    const isActive = id === appState.activeTab;
    const isMobile = btn.dataset.shellNav === 'mobile';
    if (isMobile) {
      btn.className = `flex flex-col items-center justify-center py-2 px-1 text-[11px] font-bold transition cursor-pointer ${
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

export async function mountAgroPassApp(root: HTMLElement): Promise<void> {
  rootContainer = root;
  root.innerHTML = `
    <div class="min-h-screen flex items-center justify-center bg-[#F6F4EE] p-6">
      <div class="agro-card p-6 max-w-sm w-full text-center">
        <div class="text-3xl">🌿</div>
        <h1 class="mt-2 text-lg font-bold text-[#1B4332]">AgroPass 360</h1>
        <p class="mt-1 text-xs text-[#5C645E]">Inicializando IndexedDB y llaves criptográficas locales…</p>
      </div>
    </div>
  `;

  await bootstrapLocalEnvironment();

  root.innerHTML = `
    <div class="min-h-screen bg-[#F6F4EE] text-[#1F2421] flex">
      <!-- Barra Lateral Elegante (Escritorio) -->
      <aside class="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#1B4332] text-[#F6F4EE] border-r border-[#143325] z-30">
        <div class="px-5 py-5 border-b border-white/10">
          <div class="flex items-center gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-[#2D6A4F] flex items-center justify-center text-xl shadow-sm">🌿</div>
            <div>
              <h1 class="text-base font-bold tracking-tight text-white">AgroPass 360</h1>
              <p class="text-[11px] font-mono text-[#B7E4C7]">Offline-First · Mini-PKI</p>
            </div>
          </div>
        </div>

        <nav class="flex-1 px-3 py-4 space-y-1.5">
          ${NAV_ITEMS.map(
            (item) => `
              <button type="button" data-shell-tab="${item.id}" data-shell-nav="desktop" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer">
                <span class="text-base">${item.icon}</span>
                <span>${item.label}</span>
              </button>
            `,
          ).join('')}
        </nav>

        <div class="p-4 m-3 rounded-xl bg-white/8 border border-white/10 text-[11px] space-y-1">
          <p class="font-bold text-[#FDE68A]">🔐 Seguridad Hardware</p>
          <p class="text-[#D8F3DC]/80">Llaves no extraíbles + Hash-Chain SHA-256 + Web NFC/QR.</p>
        </div>
      </aside>

      <!-- Contenedor Principal -->
      <div class="flex-1 flex flex-col lg:pl-64 min-w-0">
        <!-- Barra Superior de Telemetría y Roles -->
        <header class="sticky top-0 z-20 bg-[#F6F4EE]/95 backdrop-blur border-b border-[#E2DDD2] px-4 sm:px-6 py-3">
          <div class="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
            <!-- Marca en móvil + Píldora de Red -->
            <div class="flex items-center gap-2.5">
              <span class="lg:hidden font-bold text-sm text-[#1B4332] flex items-center gap-1.5">
                <span>🌿</span> AgroPass 360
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

              <!-- Selector Rápido de Perfil Demo -->
              <select
                id="telemetry-role-select"
                aria-label="Selector rápido de perfil demo"
                class="rounded-xl border border-[#D5CEC0] bg-white px-2.5 py-1.5 text-xs font-bold text-[#1B4332] focus:outline-none focus:border-[#2D6A4F] cursor-pointer"
              >
                <option value="PRODUCTOR">👨‍🌾 PRODUCTOR / VETERINARIO</option>
                <option value="INSPECTOR">🛡️ INSPECTOR / COMPRADOR</option>
                <option value="SUPER_ADMIN">⚙️ SUPER_ADMIN</option>
              </select>
            </div>
          </div>
        </header>

        <!-- Contenido de la Vista Activa -->
        <main id="agro-view-content" class="flex-1 px-4 sm:px-6 py-5 pb-24 lg:pb-8 max-w-7xl w-full mx-auto"></main>
      </div>

      <!-- Navegación Inferior Tipo App Móvil -->
      <nav class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-[#E2DDD2] grid grid-cols-4 pb-safe shadow-sm">
        ${NAV_ITEMS.map(
          (item) => `
            <button type="button" data-shell-tab="${item.id}" data-shell-nav="mobile" class="flex flex-col items-center justify-center py-2 px-1 text-[11px] font-bold">
              <span class="text-lg leading-none mb-0.5">${item.icon}</span>
              <span>${item.shortLabel}</span>
            </button>
          `,
        ).join('')}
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
  window.addEventListener('online', () => {
    appState.online = true;
    notifyState();
  });
  window.addEventListener('offline', () => {
    appState.online = false;
    notifyState();
  });

  startAutoSync({
    syncOnStartIfOnline: false,
    onSyncComplete: (res) => {
      appState.lastSyncResult = res;
      void refreshTelemetry();
    },
  });

  let currentRenderedTab: AppTab | null = null;
  let currentRenderedRole: DemoRoleProfile | null = null;

  subscribeState(() => {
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

  updateTelemetryAndChrome();
  currentRenderedTab = appState.activeTab;
  currentRenderedRole = appState.role;
  await renderActiveView(contentEl);
}
