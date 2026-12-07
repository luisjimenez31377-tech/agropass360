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

  const enRetiroCount = animales.filter((a) => a.estado_sanitario === 'EN_RETIRO').length;
  const speciesMap = new Map(SPECIES_CATALOG.map((s) => [s.code, s]));

  container.innerHTML = `
    <div class="space-y-6">
      <!-- Cabecera de Unidad Productiva -->
      <section class="agro-card p-5 sm:p-6 bg-gradient-to-br from-white via-[#FCFBF8] to-[#F4EFE6]">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div class="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2D6A4F] bg-[#E9F2EC] px-3 py-1 rounded-full">
              <span>🛡️</span>
              <span>Criptografía Hardware Activa · Mini-PKI Offline</span>
            </div>
            <h2 class="mt-3 text-2xl sm:text-3xl font-bold text-[#1B4332] tracking-tight">
              ${escapeHtml(activeUnit?.nombre ?? 'Sin Unidad Configurada')}
            </h2>
            <p class="mt-1 text-sm text-[#5C645E]">
              ${
                activeUnit
                  ? `${escapeHtml(activeUnit.municipio)}, <span class="font-mono font-semibold text-[#7F4F24]">${escapeHtml(activeUnit.codigo_estado)}</span> · Vocación ${escapeHtml(activeUnit.vocacion)} · ${escapeHtml(activeUnit.propietario_nombre)}`
                  : 'Crea una unidad de producción desde el panel SUPER_ADMIN.'
              }
            </p>
          </div>
          <div class="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
            <button type="button" data-nav-tab="registro" class="agro-btn-primary w-full sm:w-auto">
              <span>+ Nuevo Registro / Pasaporte</span>
            </button>
            <button type="button" data-nav-tab="auditoria" class="agro-btn-leather w-full sm:w-auto">
              <span>🔍 Auditar NFC / QR</span>
            </button>
          </div>
        </div>

        <div class="mt-5 pt-4 border-t border-[#E2DDD2] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div class="flex items-center justify-between rounded-xl bg-[#F6F4EE] px-3.5 py-2.5 border border-[#E2DDD2]">
            <span class="text-[#5C645E]">Transporte Híbrido</span>
            <span class="font-mono font-semibold ${nfcSupported ? 'text-[#1B4332]' : 'text-[#7F4F24]'}">
              ${nfcSupported ? 'Web NFC + QR' : 'QR Automático'}
            </span>
          </div>
          <div class="flex items-center justify-between rounded-xl bg-[#F6F4EE] px-3.5 py-2.5 border border-[#E2DDD2]">
            <span class="text-[#5C645E]">Llave Raíz Mini-PKI</span>
            <span class="font-mono font-semibold text-[#1B4332]" title="${escapeHtml(appState.rootPublicKeySpki)}">
              ${escapeHtml(shortHash(appState.rootPublicKeySpki, 8))}
            </span>
          </div>
          <div class="flex items-center justify-between rounded-xl bg-[#F6F4EE] px-3.5 py-2.5 border border-[#E2DDD2]">
            <span class="text-[#5C645E]">Estado de Red</span>
            <span class="font-mono font-semibold ${online ? 'text-[#1B4332]' : 'text-[#D97706]'}">
              ${online ? 'SINCRONIZABLE' : 'MODO AVIÓN 100%'}
            </span>
          </div>
        </div>
      </section>

      <!-- KPIs -->
      <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="agro-card p-4">
          <p class="text-xs font-semibold uppercase tracking-wide text-[#5C645E]">Lotes Agrícolas</p>
          <p class="mt-2 text-3xl font-bold text-[#1B4332] font-mono">${lotes.length}</p>
          <p class="mt-1 text-xs text-[#5C645E]">Parcelas y cosechas trazadas</p>
        </div>
        <div class="agro-card p-4">
          <p class="text-xs font-semibold uppercase tracking-wide text-[#5C645E]">Pecuario Multiespecie</p>
          <p class="mt-2 text-3xl font-bold text-[#7F4F24] font-mono">${animales.length}</p>
          <p class="mt-1 text-xs ${enRetiroCount > 0 ? 'text-[#D97706] font-semibold' : 'text-[#5C645E]'}">
            ${enRetiroCount > 0 ? `⚠️ ${enRetiroCount} en retiro sanitario` : '9 especies soportadas'}
          </p>
        </div>
        <div class="agro-card p-4">
          <p class="text-xs font-semibold uppercase tracking-wide text-[#5C645E]">Eventos Hash-Chain</p>
          <p class="mt-2 text-3xl font-bold text-[#1B4332] font-mono">${eventos.length}</p>
          <p class="mt-1 text-xs text-[#5C645E]">Firmados con clave no extraíble</p>
        </div>
        <div class="agro-card p-4">
          <p class="text-xs font-semibold uppercase tracking-wide text-[#5C645E]">Evidencias WebP</p>
          <p class="mt-2 text-3xl font-bold text-[#D97706] font-mono">${evidencias.length}</p>
          <p class="mt-1 text-xs text-[#5C645E]">Almacenadas en IndexedDB (~60-80 KB)</p>
        </div>
      </section>

      <!-- Listados Recientes -->
      <section class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <!-- Animales y Lotes Pecuarios -->
        <div class="agro-card p-5">
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-base font-bold text-[#1B4332]">Rebaño y Lotes Pecuarios</h3>
            <span class="text-xs font-mono text-[#7F4F24] bg-[#F5ECE3] px-2.5 py-1 rounded-full">${animales.length} registros</span>
          </div>
          ${
            animales.length === 0
              ? `<p class="text-sm text-[#5C645E] py-6 text-center bg-[#F6F4EE] rounded-xl border border-dashed border-[#D5CEC0]">
                  Aún no hay animales registrados. Usa <strong>Registro Unificado</strong> para emitir el primer pasaporte.
                </p>`
              : `<div class="space-y-2.5">
                  ${animales
                    .slice(-5)
                    .reverse()
                    .map((animal: AnimalRecord) => {
                      const sp = speciesMap.get(animal.especie);
                      const statusClass =
                        animal.estado_sanitario === 'APTO'
                          ? 'bg-[#E9F2EC] text-[#1B4332]'
                          : animal.estado_sanitario === 'EN_RETIRO'
                            ? 'bg-[#FEF3C7] text-[#B45309]'
                            : 'bg-red-100 text-red-800';
                      return `
                        <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#FCFBF8] border border-[#E2DDD2]">
                          <div class="min-w-0">
                            <div class="flex items-center gap-2">
                              <span class="text-lg">${sp?.icon ?? '🐾'}</span>
                              <span class="font-semibold text-sm text-[#1F2421] truncate">${escapeHtml(animal.nombre || animal.identificador_visual)}</span>
                              <span class="font-mono text-[11px] px-2 py-0.5 rounded bg-[#F5ECE3] text-[#7F4F24]">${escapeHtml(animal.especie)}</span>
                            </div>
                            <p class="mt-1 text-xs text-[#5C645E] font-mono">
                              ID: ${escapeHtml(animal.identificador_visual)} · ${escapeHtml(animal.modalidad_registro)} · seq #${animal.seq_actual}
                            </p>
                          </div>
                          <span class="shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full ${statusClass}">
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
        <div class="agro-card p-5">
          <div class="flex items-center justify-between mb-4">
            <h3 class="text-base font-bold text-[#1B4332]">Lotes Agrícolas Activos</h3>
            <span class="text-xs font-mono text-[#1B4332] bg-[#E9F2EC] px-2.5 py-1 rounded-full">${lotes.length} lotes</span>
          </div>
          ${
            lotes.length === 0
              ? `<p class="text-sm text-[#5C645E] py-6 text-center bg-[#F6F4EE] rounded-xl border border-dashed border-[#D5CEC0]">
                  Aún no hay lotes agrícolas registrados. Registra una parcela para generar su pasaporte QR/NFC.
                </p>`
              : `<div class="space-y-2.5">
                  ${lotes
                    .slice(-5)
                    .reverse()
                    .map(
                      (lote: LoteCultivoRecord) => `
                        <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#FCFBF8] border border-[#E2DDD2]">
                          <div class="min-w-0">
                            <div class="flex items-center gap-2">
                              <span>🌾</span>
                              <span class="font-semibold text-sm text-[#1F2421] truncate">${escapeHtml(lote.rubro)} ${lote.variedad ? `(${escapeHtml(lote.variedad)})` : ''}</span>
                            </div>
                            <p class="mt-1 text-xs text-[#5C645E] font-mono">
                              ${escapeHtml(lote.codigo_lote)} · ${lote.superficie_ha} ha · hash ${escapeHtml(shortHash(lote.ultimo_hash, 6))}
                            </p>
                          </div>
                          <span class="shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#E9F2EC] text-[#1B4332]">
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
      <section class="agro-card p-5">
        <div class="flex items-center justify-between mb-4">
          <div>
            <h3 class="text-base font-bold text-[#1B4332]">Últimos Eventos en Hash-Chain</h3>
            <p class="text-xs text-[#5C645E]">Cada evento encadena su SHA-256 anterior y puede auditarse sin internet.</p>
          </div>
        </div>
        ${
          sortedEventos.length === 0
            ? `<p class="text-sm text-[#5C645E] py-6 text-center bg-[#F6F4EE] rounded-xl border border-dashed border-[#D5CEC0]">
                Sin eventos firmados todavía.
              </p>`
            : `<div class="overflow-x-auto -mx-2 px-2">
                <table class="w-full text-left text-xs whitespace-nowrap">
                  <thead>
                    <tr class="border-b border-[#E2DDD2] text-[#5C645E] uppercase">
                      <th class="py-2 pr-3">Seq / Tipo</th>
                      <th class="py-2 pr-3">Categoría y Detalle</th>
                      <th class="py-2 pr-3">Event Hash (SHA-256)</th>
                      <th class="py-2 pr-3">Sync</th>
                      <th class="py-2 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#EFECE4]">
                    ${sortedEventos
                      .map((ev: EventoTrazabilidadRecord) => {
                        const queueEntry = colaMap.get(ev.event_id);
                        const hasPayload = Boolean(queueEntry?.payload_cbor_b64);
                        return `
                          <tr>
                            <td class="py-2.5 pr-3 font-mono font-semibold text-[#1B4332]">#${ev.seq} · ${escapeHtml(ev.entidad_tipo)}</td>
                            <td class="py-2.5 pr-3">
                              <span class="font-semibold text-[#7F4F24]">${escapeHtml(ev.categoria_evento)}</span>
                              <span class="text-[#5C645E]"> — ${escapeHtml(ev.descripcion)}</span>
                            </td>
                            <td class="py-2.5 pr-3 font-mono text-[#5C645E]">${escapeHtml(shortHash(ev.event_hash, 8))}</td>
                            <td class="py-2.5 pr-3">
                              <span class="font-mono text-[11px] px-2 py-0.5 rounded-full ${
                                queueEntry?.status === 'SYNCED'
                                  ? 'bg-[#E9F2EC] text-[#1B4332]'
                                  : 'bg-[#FEF3C7] text-[#B45309]'
                              }">
                                ${escapeHtml(queueEntry?.status ?? 'LOCAL')}
                              </span>
                            </td>
                            <td class="py-2.5 text-right">
                              ${
                                hasPayload
                                  ? `<button type="button" data-audit-payload="${escapeHtml(queueEntry?.payload_cbor_b64)}" class="text-[#1B4332] hover:text-[#D97706] font-semibold underline cursor-pointer">Auditar</button>`
                                  : `<span class="text-[#9CA3AF]">—</span>`
                              }
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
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
