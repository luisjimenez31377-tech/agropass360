import QRCode from 'qrcode';
import { type AnimalRecord, type EventoTrazabilidadRecord, type LoteCultivoRecord, type UnidadProduccionRecord } from '../../db/localDb';
import { isWebNfcSupported } from '../../nfc/hybridReaderWriter';
import {
  hasNativeWebNfc,
  scanNfcTagAndOpen,
  sharePassportDirect,
  writeUrlToNfcTag,
} from '../shareNfcHelper';
import {
  appState,
  buildPublicUrl,
  escapeHtml,
  isEffectivelyOnline,
  notifyState,
  pushToast,
  shortHash,
  SPECIES_CATALOG,
} from '../state';

async function openPersistentQrModal(params: {
  id: string;
  title: string;
  subtitle: string;
}): Promise<void> {
  document.querySelectorAll('[data-agropass-modal="persistent-qr"]').forEach((el) => el.remove());

  const publicUrl = buildPublicUrl(`/v/${encodeURIComponent(params.id)}`);
  const qrDataUrl = await QRCode.toDataURL(publicUrl, {
    errorCorrectionLevel: 'M',
    width: 340,
    margin: 2,
    color: { dark: '#000000', light: '#FFFFFF' },
  });
  const hasWebNfc = hasNativeWebNfc();

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'persistent-qr');
  overlay.className =
    'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/65 backdrop-blur-sm overflow-y-auto overlay-enter';

  const closeModal = (): void => {
    document.removeEventListener('keydown', onEscape);
    overlay.remove();
  };
  const onEscape = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', onEscape);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  overlay.innerHTML = `
    <div class="relative z-10 w-full max-w-md glass-card !bg-white/96 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
      <div class="h-1.5 w-full bg-gradient-to-r from-[#0f3d24] via-[#2D6A4F] to-[#B85D3B]"></div>
      <div class="p-5 sm:p-6 space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
              Pasaporte QR / NFC
            </span>
            <h3 class="mt-2 text-lg font-bold text-[#143022] truncate">${escapeHtml(params.title)}</h3>
            <p class="text-xs text-[#556159] truncate">${escapeHtml(params.subtitle)}</p>
          </div>
          <button type="button" id="qr-modal-close" aria-label="Cerrar" class="inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">
            ✕
          </button>
        </div>

        <!-- QR de Alto Contraste para Escaneo Directo en Pantalla -->
        <div class="flex flex-col items-center p-4 rounded-2xl bg-white border-2 border-[#143022]/15 shadow-inner">
          <img
            src="${qrDataUrl}"
            alt="Código QR Pasaporte ${escapeHtml(params.title)}"
            class="w-60 h-60 sm:w-64 sm:h-64 rounded-xl bg-white"
          />
          <a
            href="${escapeHtml(publicUrl)}"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-2.5 text-[11px] font-mono font-semibold text-[#0f3d24] underline break-all text-center"
          >
            ${escapeHtml(publicUrl)}
          </a>
        </div>

        <!-- Acciones Directas -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button type="button" id="qr-modal-share" class="agro-btn-primary w-full sm:col-span-2 text-xs">
            <span>📤 Enviar / Pasar Pasaporte</span>
          </button>
          <a
            href="${qrDataUrl}"
            download="agropass360-${escapeHtml(params.id.slice(0, 8))}.png"
            class="agro-btn-secondary w-full text-xs"
          >
            <span>⬇️ Descargar QR (PNG)</span>
          </a>
          <button type="button" id="qr-modal-copy" class="agro-btn-secondary w-full text-xs">
            <span>📋 Copiar Enlace</span>
          </button>
          <button
            type="button"
            id="qr-modal-nfc"
            class="${hasWebNfc ? 'agro-btn-leather' : 'agro-btn-secondary'} w-full text-xs"
          >
            <span>📡 Grabar en Tag / Arete NFC</span>
          </button>
          <button
            type="button"
            id="qr-modal-nfc-scan"
            class="${hasWebNfc ? 'agro-btn-amber' : 'agro-btn-secondary'} w-full text-xs"
          >
            <span>📲 Recibir / Leer Tag NFC</span>
          </button>
        </div>

        <p id="qr-modal-nfc-status" class="text-[11px] text-center text-[#556159]">
          Escanea este QR desde otro teléfono, envíalo por Nearby Share / WhatsApp o grábalo en un Tag NFC.
        </p>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('#qr-modal-close')?.addEventListener('click', closeModal);

  overlay.querySelector('#qr-modal-share')?.addEventListener('click', () => {
    void sharePassportDirect({
      title: `Pasaporte AgroPass 360 — ${params.title}`,
      text: `${params.title} (${params.subtitle})`,
      url: publicUrl,
    });
  });

  overlay.querySelector('#qr-modal-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      pushToast('Enlace público copiado al portapapeles.', 'success');
    } catch {
      pushToast('No se pudo copiar automáticamente.', 'warning');
    }
  });

  const setStatus = (msg: string): void => {
    const statusEl = overlay.querySelector<HTMLElement>('#qr-modal-nfc-status');
    if (statusEl) statusEl.textContent = msg;
  };

  overlay.querySelector('#qr-modal-nfc')?.addEventListener('click', () => {
    void writeUrlToNfcTag(publicUrl, setStatus);
  });

  overlay.querySelector('#qr-modal-nfc-scan')?.addEventListener('click', () => {
    void scanNfcTagAndOpen(setStatus);
  });
}

export async function renderDashboardView(container: HTMLElement): Promise<void> {
  const nfcSupported = isWebNfcSupported();
  const online = isEffectivelyOnline();

  let unidades: UnidadProduccionRecord[] = [];
  let lotes: LoteCultivoRecord[] = [];
  let animales: AnimalRecord[] = [];
  let eventos: EventoTrazabilidadRecord[] = [];
  let evidenciasCount = 0;
  let serverError = '';

  try {
    const res = await fetch('/api/pasaporte?list=1', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      unidades?: UnidadProduccionRecord[];
      animales?: AnimalRecord[];
      lotes?: LoteCultivoRecord[];
      eventos?: EventoTrazabilidadRecord[];
      evidenciasCount?: number;
    };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || `Error del servidor (${res.status}) al consultar Turso.`);
    }
    unidades = payload.unidades ?? [];
    animales = payload.animales ?? [];
    lotes = payload.lotes ?? [];
    eventos = payload.eventos ?? [];
    evidenciasCount = payload.evidenciasCount ?? 0;
  } catch (err) {
    serverError =
      err instanceof Error ? err.message : 'No se pudo conectar con la base de datos Turso.';
  }

  const session = appState.currentSession;
  const activeUnit =
    unidades.find((u) => u.id === (session?.unidadId || appState.activeUnidadId)) ??
    unidades[0] ??
    (session?.finca
      ? ({
          id: session.unidadId || appState.activeUnidadId,
          nombre: session.finca,
          municipio: session.ubicacion || 'Venezuela',
          codigo_estado: 'VE',
          vocacion: 'MIXTA',
          propietario_nombre: session.nombre,
          created_at: '',
          updated_at: '',
        } as UnidadProduccionRecord)
      : null);

  const sortedEventos = [...eventos]
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
    .slice(0, 6);

  const syncedCount = eventos.length;
  const pendingCount = 0;
  const enRetiroCount = animales.filter((a) => a.estado_sanitario === 'EN_RETIRO').length;
  const totalTrazabilidad = animales.length + lotes.length;
  const speciesMap = new Map(SPECIES_CATALOG.map((s) => [s.code, s]));

  const bcvFormatted = appState.bcvRate.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  container.innerHTML = `
    <div class="space-y-5 sm:space-y-6">
      ${
        serverError
          ? `<div class="rounded-2xl p-4 bg-red-50/95 border border-red-200 text-red-900 text-xs sm:text-sm font-semibold">
              ⚠️ Error de conexión con Turso: ${escapeHtml(serverError)}
            </div>`
          : ''
      }
      <!-- Cabecera de Unidad Productiva -->
      <section class="glass-card rounded-3xl p-4 sm:p-6 relative overflow-hidden">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div class="min-w-0">
            <div class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-900 bg-emerald-500/12 border border-emerald-500/20 px-3 py-1 rounded-full">
              <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
              <span class="truncate">Mini-PKI Hardware · Trazabilidad Offline</span>
            </div>
            <h2 class="mt-2.5 text-xl sm:text-3xl font-bold text-[#1B4332] tracking-tight break-words">
              ${escapeHtml(activeUnit?.nombre ?? 'Sin Unidad Configurada')}
            </h2>
            <p class="mt-1 text-xs sm:text-sm text-[#556159] leading-relaxed">
              ${
                activeUnit
                  ? `${escapeHtml(activeUnit.municipio)}, <span class="font-mono font-semibold text-[#B85D3B]">${escapeHtml(activeUnit.codigo_estado)}</span> · Vocación ${escapeHtml(activeUnit.vocacion)} · ${escapeHtml(activeUnit.propietario_nombre)}`
                  : 'Crea una unidad de producción desde el panel SUPER_ADMIN.'
              }
            </p>
          </div>

          <!-- Botones de Acción Rápida (Apilados en móvil, en línea en escritorio) -->
          <div class="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              data-nav-tab="registro"
              class="agro-btn-primary w-full sm:w-auto active:scale-[0.98] transition-all duration-200"
            >
              <span>+ Nuevo Registro / Pasaporte</span>
            </button>
            <button
              type="button"
              data-nav-tab="auditoria"
              class="agro-btn-leather w-full sm:w-auto active:scale-[0.98] transition-all duration-200"
            >
              <span>Auditar QR / NFC</span>
            </button>
          </div>
        </div>

        <div class="mt-4 pt-4 border-t border-[#1B4332]/10 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div class="flex items-center justify-between gap-2 rounded-2xl bg-white/60 px-3.5 py-2.5 border border-white/70">
            <span class="text-[#556159]">Transporte</span>
            <span class="font-mono font-semibold ${nfcSupported ? 'text-emerald-800' : 'text-[#B85D3B]'}">
              ${nfcSupported ? 'Web NFC + QR' : 'QR Automático'}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 rounded-2xl bg-white/60 px-3.5 py-2.5 border border-white/70">
            <span class="text-[#556159]">Llave Raíz</span>
            <span class="font-mono font-semibold text-[#1B4332]" title="${escapeHtml(appState.rootPublicKeySpki)}">
              ${escapeHtml(shortHash(appState.rootPublicKeySpki, 8))}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 rounded-2xl bg-white/60 px-3.5 py-2.5 border border-white/70">
            <span class="text-[#556159]">Sincronización</span>
            <span class="font-mono font-semibold ${online ? 'text-emerald-800' : 'text-amber-700'}">
              ${online ? 'Lista para Nube' : 'Respaldo Local'}
            </span>
          </div>
        </div>
      </section>

      <!-- KPIs Ejecutivos Tipo Semáforo (2 columnas en móvil, 4 en escritorio) -->
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <!-- Verde Esmeralda: Certificados en Nube -->
        <div class="glass-card p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 border-t-2 border-t-emerald-500/70">
          <div class="flex items-start justify-between gap-2">
            <div class="w-10 h-10 rounded-full bg-emerald-500/15 backdrop-blur-md ring-1 ring-emerald-500/25 text-emerald-700 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>
                <path d="m9 12 2 2 4-4"/>
              </svg>
            </div>
            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-800">
              Nube
            </span>
          </div>
          <div class="min-w-0">
            <p class="text-[11px] font-semibold text-[#556159] truncate">Certificados Nube</p>
            <p class="mt-0.5 text-2xl sm:text-3xl font-bold text-emerald-900 font-mono leading-tight">${syncedCount}</p>
            <p class="mt-1 text-[11px] text-[#556159] truncate">
              ${pendingCount > 0 ? `${pendingCount} en cola local` : `${eventos.length} eventos firmados`}
            </p>
          </div>
        </div>

        <!-- Ámbar: Tasa BCV / Alertas Sanitarias -->
        <div class="glass-card p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 border-t-2 border-t-amber-500/75">
          <div class="flex items-start justify-between gap-2">
            <div class="w-10 h-10 rounded-full bg-amber-500/15 backdrop-blur-md ring-1 ring-amber-500/30 text-amber-700 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 7v10"/>
                <path d="M15 9.5c0-1.1-1.3-2-3-2s-3 .9-3 2 1.3 2 3 2 3 .9 3 2-1.3 2-3 2-3-.9-3-2"/>
              </svg>
            </div>
            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${enRetiroCount > 0 ? 'bg-amber-500/20 text-amber-900' : 'bg-amber-500/12 text-amber-800'}">
              ${enRetiroCount > 0 ? `${enRetiroCount} Alerta` : 'BCV'}
            </span>
          </div>
          <div class="min-w-0">
            <p class="text-[11px] font-semibold text-[#556159] truncate">Tasa BCV / Alertas</p>
            <p class="mt-0.5 text-xl sm:text-2xl font-bold text-amber-900 font-mono leading-tight truncate">Bs. ${bcvFormatted}</p>
            <p class="mt-1 text-[11px] ${enRetiroCount > 0 ? 'text-amber-800 font-semibold' : 'text-[#556159]'} truncate">
              ${enRetiroCount > 0 ? `${enRetiroCount} en retiro sanitario` : 'Sin alertas activas'}
            </p>
          </div>
        </div>

        <!-- Terracota: Trazabilidad Activa -->
        <div class="glass-card p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 border-t-2 border-t-[#B85D3B]/80">
          <div class="flex items-start justify-between gap-2">
            <div class="w-10 h-10 rounded-full bg-[#B85D3B]/15 backdrop-blur-md ring-1 ring-[#B85D3B]/25 text-[#9C4F32] flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M7 20h10"/>
                <path d="M12 20V10"/>
                <path d="M12 14c-4.2 0-7-2.8-7-7 4.2 0 7 2.8 7 7Z"/>
                <path d="M12 11c3.8 0 6.5-2.5 6.5-6.5-3.8 0-6.5 2.5-6.5 6.5Z"/>
              </svg>
            </div>
            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#B85D3B]/12 text-[#9C4F32]">
              Activos
            </span>
          </div>
          <div class="min-w-0">
            <p class="text-[11px] font-semibold text-[#556159] truncate">Trazabilidad Activa</p>
            <p class="mt-0.5 text-2xl sm:text-3xl font-bold text-[#9C4F32] font-mono leading-tight">${totalTrazabilidad}</p>
            <p class="mt-1 text-[11px] text-[#556159] truncate">
              ${animales.length} pecuario · ${lotes.length} lotes
            </p>
          </div>
        </div>

        <!-- Bosque: Cadena Hash y Evidencias -->
        <div class="glass-card p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 border-t-2 border-t-[#1B4332]/75">
          <div class="flex items-start justify-between gap-2">
            <div class="w-10 h-10 rounded-full bg-[#1B4332]/12 backdrop-blur-md ring-1 ring-[#1B4332]/20 text-[#1B4332] flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="3"/>
                <circle cx="9" cy="10" r="1.5"/>
                <path d="m21 15-4.5-4.5L9 18"/>
              </svg>
            </div>
            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#1B4332]/10 text-[#1B4332]">
              WebP
            </span>
          </div>
          <div class="min-w-0">
            <p class="text-[11px] font-semibold text-[#556159] truncate">Evidencias en R2</p>
            <p class="mt-0.5 text-2xl sm:text-3xl font-bold text-[#1B4332] font-mono leading-tight">${evidenciasCount}</p>
            <p class="mt-1 text-[11px] text-[#556159] truncate">
              ${eventos.length} bloques Hash-Chain
            </p>
          </div>
        </div>
      </section>

      <!-- Listados Recientes -->
      <section class="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <!-- Animales y Lotes Pecuarios -->
        <div class="glass-card p-4 sm:p-5">
          <div class="flex items-center justify-between gap-2 mb-3.5">
            <h3 class="text-sm sm:text-base font-bold text-[#1B4332] truncate">Rebaño y Lotes Pecuarios</h3>
            <span class="shrink-0 text-[11px] font-mono font-semibold text-[#9C4F32] bg-[#F9EBE4] px-2.5 py-1 rounded-full">${animales.length} registros</span>
          </div>
          ${
            animales.length === 0
              ? `<p class="text-xs sm:text-sm text-[#556159] py-6 px-3 text-center bg-white/55 rounded-2xl border border-dashed border-[#1B4332]/20">
                  Aún no hay animales registrados. Usa <strong>Registrar</strong> para emitir el primer pasaporte.
                </p>`
              : `<div class="space-y-2.5">
                  ${animales
                    .slice(-20)
                    .reverse()
                    .map((animal: AnimalRecord) => {
                      const sp = speciesMap.get(animal.especie);
                      const statusClass =
                        animal.estado_sanitario === 'APTO'
                          ? 'bg-emerald-500/14 text-emerald-900'
                          : animal.estado_sanitario === 'EN_RETIRO'
                            ? 'bg-amber-500/18 text-amber-900'
                            : 'bg-red-100 text-red-800';
                      const displayTitle = animal.nombre || animal.identificador_visual;
                      const displaySub = `${animal.especie} · ID ${animal.identificador_visual} · Raza ${animal.raza}`;
                      return `
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-2xl bg-white/65 border border-white/75">
                          <div class="min-w-0">
                            <div class="flex items-center flex-wrap gap-1.5">
                              <span class="text-base leading-none">${sp?.icon ?? '🐾'}</span>
                              <span class="font-semibold text-sm text-[#1F2421] truncate max-w-full">${escapeHtml(displayTitle)}</span>
                              <span class="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(animal.especie)}</span>
                            </div>
                            <p class="mt-1 text-[11px] text-[#556159] font-mono break-words">
                              ID: ${escapeHtml(animal.identificador_visual)} · ${escapeHtml(animal.modalidad_registro)} · seq #${animal.seq_actual}
                            </p>
                          </div>
                          <div class="flex items-center flex-wrap gap-2 shrink-0">
                            <span class="text-[10px] font-bold px-2.5 py-1 rounded-full ${statusClass}">
                              ${escapeHtml(animal.estado_sanitario)}
                            </span>
                            <button
                              type="button"
                              data-open-qr-id="${escapeHtml(animal.id)}"
                              data-open-qr-title="${escapeHtml(displayTitle)}"
                              data-open-qr-subtitle="${escapeHtml(displaySub)}"
                              class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#143022] hover:bg-[#1B4332] text-white text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                            >
                              <span>📱 Ver QR / NFC</span>
                            </button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>

        <!-- Lotes Agrícolas -->
        <div class="glass-card p-4 sm:p-5">
          <div class="flex items-center justify-between gap-2 mb-3.5">
            <h3 class="text-sm sm:text-base font-bold text-[#1B4332] truncate">Lotes Agrícolas Activos</h3>
            <span class="shrink-0 text-[11px] font-mono font-semibold text-emerald-900 bg-emerald-500/12 px-2.5 py-1 rounded-full">${lotes.length} lotes</span>
          </div>
          ${
            lotes.length === 0
              ? `<p class="text-xs sm:text-sm text-[#556159] py-6 px-3 text-center bg-white/55 rounded-2xl border border-dashed border-[#1B4332]/20">
                  Aún no hay lotes agrícolas registrados. Registra una parcela para generar su pasaporte QR/NFC.
                </p>`
              : `<div class="space-y-2.5">
                  ${lotes
                    .slice(-20)
                    .reverse()
                    .map((lote: LoteCultivoRecord) => {
                      const displayTitle = `${lote.rubro}${lote.variedad ? ` (${lote.variedad})` : ''}`;
                      const displaySub = `Lote ${lote.codigo_lote} · ${lote.superficie_ha} ha · Siembra ${lote.fecha_siembra}`;
                      return `
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-2xl bg-white/65 border border-white/75">
                          <div class="min-w-0">
                            <div class="flex items-center gap-1.5 min-w-0">
                              <span class="shrink-0">🌾</span>
                              <span class="font-semibold text-sm text-[#1F2421] truncate">${escapeHtml(displayTitle)}</span>
                            </div>
                            <p class="mt-1 text-[11px] text-[#556159] font-mono break-words">
                              ${escapeHtml(lote.codigo_lote)} · ${lote.superficie_ha} ha · hash ${escapeHtml(shortHash(lote.ultimo_hash, 6))}
                            </p>
                          </div>
                          <div class="flex items-center flex-wrap gap-2 shrink-0">
                            <span class="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/14 text-emerald-900">
                              ${escapeHtml(lote.estado_lote)}
                            </span>
                            <button
                              type="button"
                              data-open-qr-id="${escapeHtml(lote.id)}"
                              data-open-qr-title="${escapeHtml(displayTitle)}"
                              data-open-qr-subtitle="${escapeHtml(displaySub)}"
                              class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#143022] hover:bg-[#1B4332] text-white text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                            >
                              <span>📱 Ver QR / NFC</span>
                            </button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      </section>

      <!-- Libro Mayor Encadenado Reciente -->
      <section class="glass-card p-4 sm:p-5">
        <div class="flex items-center justify-between gap-2 mb-3.5">
          <div class="min-w-0">
            <h3 class="text-sm sm:text-base font-bold text-[#1B4332]">Últimos Eventos en Hash-Chain</h3>
            <p class="text-xs text-[#556159]">Cada evento encadena su SHA-256 anterior y puede auditarse sin internet.</p>
          </div>
        </div>
        ${
          sortedEventos.length === 0
            ? `<p class="text-xs sm:text-sm text-[#556159] py-6 px-3 text-center bg-white/55 rounded-2xl border border-dashed border-[#1B4332]/20">
                Sin eventos firmados todavía.
              </p>`
            : `
              <!-- Tarjetas Apiladas para Móvil (Sin scroll horizontal) -->
              <div class="md:hidden space-y-2.5">
                ${sortedEventos
                  .map((ev: EventoTrazabilidadRecord) => {
                    return `
                      <div class="p-3.5 rounded-2xl bg-white/65 border border-white/75 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                          <span class="font-mono text-xs font-bold text-[#1B4332]">#${ev.seq} · ${escapeHtml(ev.entidad_tipo)}</span>
                          <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-900">
                            TURSO
                          </span>
                        </div>
                        <p class="text-xs text-[#1F2421] leading-snug break-words">
                          <span class="font-semibold text-[#9C4F32]">${escapeHtml(ev.categoria_evento)}</span>
                          <span class="text-[#556159]"> — ${escapeHtml(ev.descripcion)}</span>
                        </p>
                        <div class="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1B4332]/8">
                          <span class="font-mono text-[11px] text-[#556159]">SHA: ${escapeHtml(shortHash(ev.event_hash, 8))}</span>
                          <a href="/v/${encodeURIComponent(ev.entidad_id)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1 rounded-full bg-[#1B4332]/10 text-[#1B4332] hover:bg-[#1B4332] hover:text-white text-xs font-semibold transition-all duration-200 active:scale-[0.98]">Ver Pasaporte</a>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>

              <!-- Tabla Limpia para Escritorio -->
              <div class="hidden md:block overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead>
                    <tr class="border-b border-[#1B4332]/12 text-[#556159] uppercase">
                      <th class="py-2.5 pr-3">Seq / Tipo</th>
                      <th class="py-2.5 pr-3">Categoría y Detalle</th>
                      <th class="py-2.5 pr-3">Event Hash (SHA-256)</th>
                      <th class="py-2.5 pr-3">Estado</th>
                      <th class="py-2.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#1B4332]/8">
                    ${sortedEventos
                      .map((ev: EventoTrazabilidadRecord) => {
                        return `
                          <tr class="hover:bg-white/45 transition-colors">
                            <td class="py-2.5 pr-3 font-mono font-semibold text-[#1B4332] whitespace-nowrap">#${ev.seq} · ${escapeHtml(ev.entidad_tipo)}</td>
                            <td class="py-2.5 pr-3 max-w-md">
                              <span class="font-semibold text-[#9C4F32]">${escapeHtml(ev.categoria_evento)}</span>
                              <span class="text-[#556159]"> — ${escapeHtml(ev.descripcion)}</span>
                            </td>
                            <td class="py-2.5 pr-3 font-mono text-[#556159] whitespace-nowrap">${escapeHtml(shortHash(ev.event_hash, 8))}</td>
                            <td class="py-2.5 pr-3 whitespace-nowrap">
                              <span class="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-900">
                                TURSO
                              </span>
                            </td>
                            <td class="py-2.5 text-right whitespace-nowrap">
                              <a href="/v/${encodeURIComponent(ev.entidad_id)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1 rounded-full bg-[#1B4332]/10 text-[#1B4332] hover:bg-[#1B4332] hover:text-white font-semibold transition-all duration-200 active:scale-[0.98]">Ver Pasaporte</a>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
        }
      </section>
    </div>
  `;

  container.querySelectorAll<HTMLButtonElement>('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.navTab as 'panel' | 'registro' | 'auditoria' | 'admin';
      appState.activeTab = target;
      notifyState();
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-audit-payload]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.pendingAuditPayload = btn.dataset.auditPayload ?? '';
      appState.activeTab = 'auditoria';
      notifyState();
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-open-qr-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.openQrId ?? '';
      if (!id) return;
      void openPersistentQrModal({
        id,
        title: btn.dataset.openQrTitle ?? 'Pasaporte AgroPass 360',
        subtitle: btn.dataset.openQrSubtitle ?? '',
      });
    });
  });
}
