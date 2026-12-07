import { getLocalDb, type AnimalRecord, type EventoTrazabilidadRecord, type LoteCultivoRecord } from '../../db/localDb';
import { isWebNfcSupported } from '../../nfc/hybridReaderWriter';
import {
  appState,
  escapeHtml,
  isEffectivelyOnline,
  notifyState,
  shortHash,
  SPECIES_CATALOG,
} from '../state';

export async function renderDashboardView(container: HTMLElement): Promise<void> {
  const db = await getLocalDb();
  const [unidades, lotes, animales, eventos, evidencias, cola] = await Promise.all([
    db.getAll('unidades_produccion'),
    db.getAll('lotes_cultivo'),
    db.getAll('animales'),
    db.getAll('eventos_trazabilidad'),
    db.getAll('evidencias_multimedia'),
    db.getAll('cola_sincronizacion'),
  ]);

  const activeUnit =
    unidades.find((u) => u.id === appState.activeUnidadId) ?? unidades[0] ?? null;
  const nfcSupported = isWebNfcSupported();
  const online = isEffectivelyOnline();

  const sortedEventos = [...eventos]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 6);
  const colaMap = new Map(cola.map((c) => [c.event_id, c]));

  const syncedCount = cola.filter((c) => c.status === 'SYNCED').length;
  const pendingCount = cola.filter((c) => c.status !== 'SYNCED').length;
  const enRetiroCount = animales.filter((a) => a.estado_sanitario === 'EN_RETIRO').length;
  const totalTrazabilidad = animales.length + lotes.length;
  const speciesMap = new Map(SPECIES_CATALOG.map((s) => [s.code, s]));

  const bcvFormatted = appState.bcvRate.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  container.innerHTML = `
    <div class="space-y-5 sm:space-y-6">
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
            <p class="text-[11px] font-semibold text-[#556159] truncate">Evidencias Locales</p>
            <p class="mt-0.5 text-2xl sm:text-3xl font-bold text-[#1B4332] font-mono leading-tight">${evidencias.length}</p>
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
                    .slice(-5)
                    .reverse()
                    .map((animal: AnimalRecord) => {
                      const sp = speciesMap.get(animal.especie);
                      const statusClass =
                        animal.estado_sanitario === 'APTO'
                          ? 'bg-emerald-500/14 text-emerald-900'
                          : animal.estado_sanitario === 'EN_RETIRO'
                            ? 'bg-amber-500/18 text-amber-900'
                            : 'bg-red-100 text-red-800';
                      return `
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-2xl bg-white/65 border border-white/75">
                          <div class="min-w-0">
                            <div class="flex items-center flex-wrap gap-1.5">
                              <span class="text-base leading-none">${sp?.icon ?? '🐾'}</span>
                              <span class="font-semibold text-sm text-[#1F2421] truncate max-w-full">${escapeHtml(animal.nombre || animal.identificador_visual)}</span>
                              <span class="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(animal.especie)}</span>
                            </div>
                            <p class="mt-1 text-[11px] text-[#556159] font-mono break-words">
                              ID: ${escapeHtml(animal.identificador_visual)} · ${escapeHtml(animal.modalidad_registro)} · seq #${animal.seq_actual}
                            </p>
                          </div>
                          <span class="self-start sm:self-center shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full ${statusClass}">
                            ${escapeHtml(animal.estado_sanitario)}
                          </span>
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
                    .slice(-5)
                    .reverse()
                    .map(
                      (lote: LoteCultivoRecord) => `
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-2xl bg-white/65 border border-white/75">
                          <div class="min-w-0">
                            <div class="flex items-center gap-1.5 min-w-0">
                              <span class="shrink-0">🌾</span>
                              <span class="font-semibold text-sm text-[#1F2421] truncate">${escapeHtml(lote.rubro)} ${lote.variedad ? `(${escapeHtml(lote.variedad)})` : ''}</span>
                            </div>
                            <p class="mt-1 text-[11px] text-[#556159] font-mono break-words">
                              ${escapeHtml(lote.codigo_lote)} · ${lote.superficie_ha} ha · hash ${escapeHtml(shortHash(lote.ultimo_hash, 6))}
                            </p>
                          </div>
                          <span class="self-start sm:self-center shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/14 text-emerald-900">
                            ${escapeHtml(lote.estado_lote)}
                          </span>
                        </div>
                      `,
                    )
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
                    const queueEntry = colaMap.get(ev.event_id);
                    const hasPayload = Boolean(queueEntry?.payload_cbor_b64);
                    const isSynced = queueEntry?.status === 'SYNCED';
                    return `
                      <div class="p-3.5 rounded-2xl bg-white/65 border border-white/75 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                          <span class="font-mono text-xs font-bold text-[#1B4332]">#${ev.seq} · ${escapeHtml(ev.entidad_tipo)}</span>
                          <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isSynced
                              ? 'bg-emerald-500/15 text-emerald-900'
                              : 'bg-amber-500/18 text-amber-900'
                          }">
                            ${escapeHtml(queueEntry?.status ?? 'LOCAL')}
                          </span>
                        </div>
                        <p class="text-xs text-[#1F2421] leading-snug break-words">
                          <span class="font-semibold text-[#9C4F32]">${escapeHtml(ev.categoria_evento)}</span>
                          <span class="text-[#556159]"> — ${escapeHtml(ev.descripcion)}</span>
                        </p>
                        <div class="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1B4332]/8">
                          <span class="font-mono text-[11px] text-[#556159]">SHA: ${escapeHtml(shortHash(ev.event_hash, 8))}</span>
                          ${
                            hasPayload
                              ? `<button type="button" data-audit-payload="${escapeHtml(queueEntry?.payload_cbor_b64)}" class="px-3 py-1 rounded-full bg-[#1B4332]/10 text-[#1B4332] hover:bg-[#1B4332] hover:text-white text-xs font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer">Auditar</button>`
                              : `<span class="text-xs text-[#9CA3AF]">—</span>`
                          }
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
                      <th class="py-2.5 pr-3">Sync</th>
                      <th class="py-2.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#1B4332]/8">
                    ${sortedEventos
                      .map((ev: EventoTrazabilidadRecord) => {
                        const queueEntry = colaMap.get(ev.event_id);
                        const hasPayload = Boolean(queueEntry?.payload_cbor_b64);
                        const isSynced = queueEntry?.status === 'SYNCED';
                        return `
                          <tr class="hover:bg-white/45 transition-colors">
                            <td class="py-2.5 pr-3 font-mono font-semibold text-[#1B4332] whitespace-nowrap">#${ev.seq} · ${escapeHtml(ev.entidad_tipo)}</td>
                            <td class="py-2.5 pr-3 max-w-md">
                              <span class="font-semibold text-[#9C4F32]">${escapeHtml(ev.categoria_evento)}</span>
                              <span class="text-[#556159]"> — ${escapeHtml(ev.descripcion)}</span>
                            </td>
                            <td class="py-2.5 pr-3 font-mono text-[#556159] whitespace-nowrap">${escapeHtml(shortHash(ev.event_hash, 8))}</td>
                            <td class="py-2.5 pr-3 whitespace-nowrap">
                              <span class="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                isSynced
                                  ? 'bg-emerald-500/15 text-emerald-900'
                                  : 'bg-amber-500/18 text-amber-900'
                              }">
                                ${escapeHtml(queueEntry?.status ?? 'LOCAL')}
                              </span>
                            </td>
                            <td class="py-2.5 text-right whitespace-nowrap">
                              ${
                                hasPayload
                                  ? `<button type="button" data-audit-payload="${escapeHtml(queueEntry?.payload_cbor_b64)}" class="px-3 py-1 rounded-full bg-[#1B4332]/10 text-[#1B4332] hover:bg-[#1B4332] hover:text-white font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer">Auditar</button>`
                                  : `<span class="text-[#9CA3AF]">—</span>`
                              }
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
}
