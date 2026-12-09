import { addToCart, getCartItemCount, openShoppingCartModal } from '../cartAndOrders';
import { renderInstitutionalFooter } from '../institutionalFooter';
import { renderAgroPassEmblem } from '../logo';
import { mountReadOnlyMiniMap } from '../mapPicker';
import { appState, escapeHtml, formatBs, formatUsd, getActiveSession, shortHash } from '../state';

interface PublicPassportEvent {
  event_id: string;
  seq: number;
  event_hash: string;
  categoria_evento: string;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  fecha_evento: string;
}

interface PublicPassportPayload {
  ok: boolean;
  tipo: 'ANIMAL' | 'LOTE';
  registro: Record<string, unknown>;
  foto_url: string | null;
  foto_activo_url?: string | null;
  doc_origen_url?: string | null;
  eventos: PublicPassportEvent[];
  empresa: {
    seller_owner_id?: string | null;
    finca: string;
    ubicacion: string;
    propietario_nombre: string;
    telefono: string | null;
    empresa_slug: string | null;
    ubicacion_publica?: number;
    latitud?: number | null;
    longitud?: number | null;
  } | null;
  verificacion: {
    valida: boolean;
    total_eventos: number;
    ultimo_hash: string | null;
    detalle: string;
  };
  pqcVerified?: boolean;
  pqc?: {
    pqcVerified: boolean;
    algoritmo: string;
    hash_sha3_256: string | null;
    firma_ed25519_preview: string | null;
    firma_mldsa65_preview: string | null;
    nonce_unico: string | null;
    ed25519Valid: boolean;
    mldsa65Valid: boolean;
    hashMatches: boolean;
    verifyDurationMs: number;
  } | null;
}

export async function mountPublicPasaporteView(
  root: HTMLElement,
  id: string,
): Promise<void> {
  root.innerHTML = `
    <div class="min-h-screen w-full flex items-center justify-center p-6">
      <div class="glass-card rounded-3xl p-6 max-w-sm w-full text-center space-y-3 view-enter">
        <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
        <h1 class="text-lg font-bold text-[#143022]">Verificando Pasaporte Digital…</h1>
        <p class="text-xs text-[#556159]">Consultando trazabilidad certificada en Turso</p>
      </div>
    </div>
  `;

  let data: PublicPassportPayload | null = null;
  let errorMsg = 'No se encontró el pasaporte digital solicitado.';

  try {
    const res = await fetch(`/api/pasaporte?id=${encodeURIComponent(id)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as Partial<PublicPassportPayload> & { error?: string };
    if (res.ok && payload.ok && payload.tipo && payload.registro && payload.verificacion) {
      data = payload as PublicPassportPayload;
    } else if (payload.error) {
      errorMsg = payload.error;
    }
  } catch {
    errorMsg = 'No se pudo conectar con la base de datos pública de AgroPass 360. Verifica tu conexión.';
  }

  if (!data) {
    root.innerHTML = `
      <div class="min-h-screen w-full flex items-center justify-center p-6">
        <div class="glass-card rounded-3xl p-6 max-w-md w-full text-center space-y-4 view-enter">
          <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
          <h1 class="text-xl font-bold text-[#143022]">Pasaporte no encontrado</h1>
          <p class="text-xs sm:text-sm text-[#556159]">${escapeHtml(errorMsg)}</p>
          <a href="/" class="agro-btn-primary w-full">Ir a AgroPass 360</a>
        </div>
      </div>
    `;
    return;
  }

  const isAnimal = data.tipo === 'ANIMAL';
  const r = data.registro;
  const title = isAnimal
    ? String(r.nombre || r.identificador_visual || 'Ejemplar Pecuario')
    : `${String(r.rubro || 'Lote Agrícola')}${r.variedad ? ` (${String(r.variedad)})` : ''}`;
  const subtitle = isAnimal
    ? `${String(r.especie || '')} · ID ${String(r.identificador_visual || '')}`
    : `Lote ${String(r.codigo_lote || '')} · ${String(r.superficie_ha ?? '—')} ha`;
  const statusLabel = isAnimal
    ? String(r.estado_sanitario || 'APTO')
    : String(r.estado_lote || 'ACTIVO');
  const isHealthy = statusLabel === 'APTO' || statusLabel === 'ACTIVO' || statusLabel === 'COSECHADO';

  const specs: Array<{ label: string; value: string }> = isAnimal
    ? [
        { label: 'Especie', value: String(r.especie || '—') },
        { label: 'Raza / Línea Genética', value: String(r.raza || '—') },
        { label: 'Propósito Productivo', value: String(r.proposito || '—') },
        { label: 'Sexo', value: String(r.sexo || '—') },
        { label: 'Peso Actual', value: r.peso_actual_kg ? `${String(r.peso_actual_kg)} kg` : 'No registrado' },
        { label: 'Fecha Nac. / Ingreso', value: String(r.fecha_nacimiento || '—') },
      ]
    : [
        { label: 'Rubro Agrícola', value: String(r.rubro || '—') },
        { label: 'Variedad / Híbrido', value: String(r.variedad || 'No especificada') },
        { label: 'Código de Parcela', value: String(r.codigo_lote || '—') },
        { label: 'Superficie', value: `${String(r.superficie_ha ?? '—')} ha` },
        { label: 'Fecha de Siembra', value: String(r.fecha_siembra || '—') },
        { label: 'Cosecha Estimada', value: String(r.fecha_cosecha_estimada || 'Por definir') },
      ];

  const hasActiveUser = Boolean(getActiveSession());
  const rawPriceUsd = Number(r.price_usd);
  const hasPublicPrice =
    Number(r.show_price_public) === 1 && Number.isFinite(rawPriceUsd) && rawPriceUsd > 0;
  const priceUnit = typeof r.price_unit === 'string' && r.price_unit.trim() ? r.price_unit.trim() : null;
  const cartCount = getCartItemCount();
  const realAssetPhotoUrl = data.foto_url || data.foto_activo_url || null;
  const docOrigenUrl = data.doc_origen_url || null;
  const hasPublicMapCoords =
    Boolean(data.empresa) &&
    Number(data.empresa?.ubicacion_publica ?? 0) === 1 &&
    typeof data.empresa?.latitud === 'number' &&
    Number.isFinite(data.empresa.latitud) &&
    typeof data.empresa?.longitud === 'number' &&
    Number.isFinite(data.empresa.longitud);

  root.innerHTML = `
    <div class="min-h-screen w-full overflow-x-hidden flex flex-col text-[#1F2421]">
      <!-- Cabecera Pública -->
      <header class="sticky top-0 z-30 bg-white/80 backdrop-blur-lg border-b border-white/60 shadow-xs">
        <div class="max-w-4xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <a href="/" class="flex items-center gap-2.5 min-w-0">
            ${renderAgroPassEmblem({ sizeClass: 'w-9 h-9', roundedClass: 'rounded-xl' })}
            <div class="min-w-0">
              <span class="block text-sm font-bold text-[#143022] leading-tight truncate">AgroPass 360</span>
              <span class="block text-[10px] font-semibold text-emerald-700 leading-tight">Pasaporte Digital Certificado</span>
            </div>
          </a>
          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              id="btn-public-cart"
              class="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-white hover:bg-emerald-50 border border-[#1B4332]/25 text-[#1B4332] text-xs font-bold transition cursor-pointer"
            >
              <span>🛒</span>
              <span class="hidden sm:inline">Carrito</span>
              <span id="public-cart-badge" class="${cartCount > 0 ? '' : 'hidden'} min-w-[18px] h-[18px] px-1 rounded-full bg-[#D4AF37] text-[#143022] text-[10px] font-extrabold inline-flex items-center justify-center">${cartCount}</span>
            </button>
            <a
              href="/"
              class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#143022] hover:bg-[#1B4332] text-white text-xs font-semibold transition-all duration-200 active:scale-[0.98] whitespace-nowrap"
            >
              <span>${hasActiveUser ? '← Volver al Panel' : 'Entrar a AgroPass'}</span>
            </a>
          </div>
        </div>
      </header>

      <main class="flex-1 max-w-4xl w-full mx-auto px-4 py-6 space-y-5 view-enter">
        <!-- Ficha Principal del Pasaporte -->
        <section class="glass-card rounded-3xl overflow-hidden">
          <div class="h-2 w-full bg-gradient-to-r from-[#0f3d24] via-[#2D6A4F] to-[#B85D3B]"></div>

          ${
            realAssetPhotoUrl
              ? `<div class="p-3 sm:p-4 bg-[#0f3d24]/[0.06] border-b border-stone-200/70">
                  <img
                    src="${escapeHtml(realAssetPhotoUrl)}"
                    alt="${escapeHtml(title)}"
                    class="w-full max-h-[360px] object-contain rounded-2xl bg-[#0f3d24]/[0.06] mx-auto"
                  />
                </div>`
              : ''
          }

          <div class="p-5 sm:p-7 space-y-5">
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div class="min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    data.verificacion.valida
                      ? 'bg-emerald-500/15 text-emerald-900 border border-emerald-500/25'
                      : 'bg-amber-500/18 text-amber-900 border border-amber-500/30'
                  }">
                    <span>${data.verificacion.valida ? '✔' : '⚠️'}</span>
                    <span>${data.verificacion.valida ? 'Verificado Criptográficamente' : 'Pendiente de Verificación'}</span>
                  </span>
                  <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    isHealthy ? 'bg-emerald-500/12 text-emerald-900' : 'bg-amber-500/20 text-amber-900'
                  }">
                    ${escapeHtml(statusLabel)}
                  </span>
                  ${
                    docOrigenUrl
                      ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#FEF3C7] text-[#92400E] border border-[#D4AF37]/50">
                          <span>📑</span>
                          <span>Respaldo Documental Verificado</span>
                        </span>
                        <button
                          type="button"
                          id="btn-view-public-origin-doc"
                          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#143022] text-white hover:bg-[#1B4332] transition cursor-pointer"
                        >
                          <span>📄 Ver Respaldo (Certificado / INSAI)</span>
                        </button>`
                      : ''
                  }
                </div>
                <h1 class="text-2xl sm:text-3xl font-bold text-[#143022] tracking-tight break-words">
                  ${escapeHtml(title)}
                </h1>
                <p class="text-xs sm:text-sm font-mono text-[#556159]">${escapeHtml(subtitle)}</p>
              </div>
              <div class="shrink-0 p-3 rounded-2xl bg-white/75 border border-stone-200/80 text-[11px] font-mono">
                <span class="block text-[#556159]">${data.pqc?.hash_sha3_256 ? 'Huella SHA3-256 (PQC)' : 'Hash Cabecera (SHA-256)'}</span>
                <span class="font-bold text-[#143022]">${escapeHtml(shortHash(data.pqc?.hash_sha3_256 || data.verificacion.ultimo_hash, 10))}</span>
              </div>
            </div>

            <!-- Bloque de Precio Público y Carrito Comercial -->
            <div class="p-4 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span class="text-[10px] font-bold uppercase tracking-wider text-[#2D6A4F]">Condición Comercial</span>
                ${
                  hasPublicPrice
                    ? `<p class="text-lg font-extrabold text-[#143022]">
                        ${escapeHtml(formatUsd(rawPriceUsd))}${priceUnit ? ` <span class="text-xs font-semibold text-[#5C645E]">${escapeHtml(priceUnit)}</span>` : ''}
                      </p>
                      <p class="text-xs font-mono text-[#2D6A4F]">${escapeHtml(formatBs(rawPriceUsd, appState.bcvRate))} (Tasa BCV)</p>`
                    : `<p class="text-sm font-bold text-amber-800">💬 Precio a convenir con la finca</p>
                       <p class="text-[11px] text-[#5C645E]">Agrégala al carrito para iniciar acuerdo directo sin comisiones.</p>`
                }
              </div>
              ${
                data.empresa?.seller_owner_id
                  ? `<button
                      type="button"
                      id="btn-pasaporte-add-cart"
                      class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs sm:text-sm font-bold shadow-sm transition cursor-pointer"
                    >
                      🛒 Agregar al Carrito
                    </button>`
                  : ''
              }
            </div>

            ${
              data.pqc?.hash_sha3_256
                ? `
              <details class="group rounded-2xl border ${
                data.pqc.pqcVerified
                  ? 'bg-[#0b1f16] text-emerald-50 border-emerald-500/40'
                  : 'bg-amber-950/90 text-amber-50 border-amber-500/40'
              } overflow-hidden shadow-sm">
                <summary class="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer select-none list-none">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="shrink-0 w-7 h-7 rounded-xl ${
                      data.pqc.pqcVerified ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                    } flex items-center justify-center text-sm">🛡️</span>
                    <div class="min-w-0">
                      <p class="text-xs sm:text-sm font-bold leading-snug">
                        ${
                          data.pqc.pqcVerified
                            ? 'Sello Híbrido Post-Cuántico Verificado · NIST ML-DSA-65 + Ed25519'
                            : 'Sello Híbrido Post-Cuántico · Pendiente de Re-firma'
                        }
                      </p>
                      <p class="text-[10px] font-mono text-emerald-200/80 truncate">
                        SHA3-256: ${escapeHtml(shortHash(data.pqc.hash_sha3_256, 12))} · Verificado en ${data.pqc.verifyDurationMs} ms
                      </p>
                    </div>
                  </div>
                  <span class="shrink-0 text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-emerald-200 group-open:hidden">Ver huella</span>
                  <span class="shrink-0 text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-emerald-200 hidden group-open:inline">Ocultar</span>
                </summary>
                <div class="px-4 pb-4 pt-2 border-t border-white/10 space-y-2 text-[11px] font-mono">
                  <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div class="p-2 rounded-xl bg-black/30">
                      <span class="block text-[10px] text-emerald-300/70">NIST FIPS 204 (ML-DSA-65)</span>
                      <span class="font-bold ${data.pqc.mldsa65Valid ? 'text-emerald-300' : 'text-red-300'}">
                        ${data.pqc.mldsa65Valid ? '✔ VÁLIDA (3309 B)' : '✖ INVÁLIDA'}
                      </span>
                    </div>
                    <div class="p-2 rounded-xl bg-black/30">
                      <span class="block text-[10px] text-emerald-300/70">Clásica Ed25519</span>
                      <span class="font-bold ${data.pqc.ed25519Valid ? 'text-emerald-300' : 'text-red-300'}">
                        ${data.pqc.ed25519Valid ? '✔ VÁLIDA (64 B)' : '✖ INVÁLIDA'}
                      </span>
                    </div>
                    <div class="p-2 rounded-xl bg-black/30">
                      <span class="block text-[10px] text-emerald-300/70">Nonce Anti-Clonación</span>
                      <span class="font-bold text-emerald-100 break-all">${escapeHtml(data.pqc.nonce_unico || '—')}</span>
                    </div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-black/35 break-all space-y-1">
                    <p><span class="text-emerald-300/70">SHA3-256:</span> <span class="text-emerald-100">${escapeHtml(data.pqc.hash_sha3_256)}</span></p>
                    ${data.pqc.firma_ed25519_preview ? `<p><span class="text-emerald-300/70">Ed25519:</span> <span class="text-emerald-100/90">${escapeHtml(data.pqc.firma_ed25519_preview)}</span></p>` : ''}
                    ${data.pqc.firma_mldsa65_preview ? `<p><span class="text-emerald-300/70">ML-DSA-65:</span> <span class="text-emerald-100/90">${escapeHtml(data.pqc.firma_mldsa65_preview)}</span></p>` : ''}
                  </div>
                </div>
              </details>
            `
                : ''
            }

            <!-- Cuadrícula de Especificaciones -->
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
              ${specs
                .map(
                  (s) => `
                    <div class="p-3 rounded-2xl bg-white/70 border border-white/80">
                      <span class="block text-[11px] font-semibold text-[#556159]">${escapeHtml(s.label)}</span>
                      <span class="mt-0.5 block text-xs sm:text-sm font-bold text-[#143022] break-words">${escapeHtml(s.value)}</span>
                    </div>
                  `,
                )
                .join('')}
            </div>

            <!-- Datos Básicos de la Finca / Empresa Propietaria -->
            ${
              data.empresa
                ? `
              <div class="p-4 rounded-2xl bg-[#143022]/6 border border-[#143022]/12 space-y-3">
                <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div class="min-w-0">
                    <p class="text-[11px] font-semibold uppercase tracking-wide text-[#556159]">Unidad de Producción / Empresa</p>
                    <p class="text-sm sm:text-base font-bold text-[#143022] truncate">${escapeHtml(data.empresa.finca)}</p>
                    <p class="text-xs text-[#556159]">
                      📍 ${escapeHtml(data.empresa.ubicacion || 'Venezuela')}${data.empresa.propietario_nombre ? ` · ${escapeHtml(data.empresa.propietario_nombre)}` : ''}
                    </p>
                  </div>
                  ${
                    data.empresa.empresa_slug
                      ? `<a href="/empresa/${encodeURIComponent(data.empresa.empresa_slug)}" class="agro-btn-primary text-xs w-full sm:w-auto shrink-0">
                          <span>Ver Vitrina de Empresa</span>
                        </a>`
                      : ''
                  }
                </div>
                ${
                  hasPublicMapCoords
                    ? `
                  <div class="space-y-1.5 pt-2 border-t border-[#143022]/10">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[11px] font-bold text-[#143022]">🗺️ Ubicación Georreferenciada (OpenStreetMap)</span>
                      <span class="text-[10px] font-mono text-[#556159]">${(data.empresa.latitud as number).toFixed(5)}, ${(data.empresa.longitud as number).toFixed(5)}</span>
                    </div>
                    <div id="public-pasaporte-minimap" class="w-full h-48 rounded-2xl overflow-hidden border border-[#143022]/15 z-0"></div>
                  </div>
                `
                    : ''
                }
              </div>
            `
                : ''
            }
          </div>
        </section>

        <!-- Historial de Vacunas / Eventos Sanitarios o Insumos -->
        <section class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h2 class="text-base sm:text-lg font-bold text-[#143022]">Historial Certificado (Hash-Chain)</h2>
              <p class="text-xs text-[#556159]">${escapeHtml(data.verificacion.detalle)}</p>
            </div>
            <span class="text-xs font-mono font-semibold px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
              ${data.eventos.length} registros
            </span>
          </div>

          ${
            data.eventos.length === 0
              ? `<p class="text-xs sm:text-sm text-[#556159] py-5 text-center rounded-2xl bg-white/60 border border-dashed border-[#143022]/15">
                  Sin eventos sanitarios o insumos adicionales registrados todavía.
                </p>`
              : `<div class="space-y-2.5">
                  ${data.eventos
                    .map(
                      (ev) => `
                        <div class="p-3.5 rounded-2xl bg-white/75 border border-white/80 space-y-1.5">
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2">
                              <span class="font-mono text-xs font-bold text-[#143022]">#${ev.seq}</span>
                              <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(ev.categoria_evento)}</span>
                            </div>
                            <span class="text-[11px] font-mono text-[#556159]">${escapeHtml(ev.fecha_evento.slice(0, 16).replace('T', ' '))}</span>
                          </div>
                          <p class="text-xs sm:text-sm text-[#1F2421]">${escapeHtml(ev.descripcion)}</p>
                          ${
                            ev.producto_aplicado || ev.dosis || ev.dias_retiro > 0
                              ? `<p class="text-[11px] text-[#556159]">
                                  ${ev.producto_aplicado ? `Producto: <strong>${escapeHtml(ev.producto_aplicado)}</strong>` : ''}
                                  ${ev.dosis ? ` · Dosis: ${escapeHtml(ev.dosis)}` : ''}
                                  ${ev.dias_retiro > 0 ? ` · <span class="text-amber-800 font-semibold">Retiro: ${ev.dias_retiro} días</span>` : ''}
                                </p>`
                              : ''
                          }
                          <p class="text-[10px] font-mono text-[#556159]">SHA-256: ${escapeHtml(shortHash(ev.event_hash, 10))}</p>
                        </div>
                      `,
                    )
                    .join('')}
                </div>`
          }
        </section>
      </main>

      <div class="max-w-4xl w-full mx-auto px-4 pb-8">
        ${renderInstitutionalFooter('app')}
      </div>
    </div>
  `;

  const updatePublicCartBadge = () => {
    const badge = root.querySelector<HTMLElement>('#public-cart-badge');
    if (!badge) return;
    const cnt = getCartItemCount();
    badge.textContent = String(cnt);
    badge.classList.toggle('hidden', cnt <= 0);
  };

  window.addEventListener('agropass:cart-updated', updatePublicCartBadge);
  root.querySelector('#btn-public-cart')?.addEventListener('click', () => {
    openShoppingCartModal();
  });

  root.querySelector('#btn-pasaporte-add-cart')?.addEventListener('click', () => {
    const sellerOwnerId = data?.empresa?.seller_owner_id;
    if (!sellerOwnerId || !data) return;
    addToCart({
      id: String(r.id || id),
      tipo: data.tipo,
      title,
      subtitle,
      foto_url: realAssetPhotoUrl,
      price_usd: hasPublicPrice ? rawPriceUsd : null,
      price_unit: hasPublicPrice ? priceUnit : null,
      show_price_public: hasPublicPrice ? 1 : 0,
      seller_owner_id: sellerOwnerId,
      seller_finca: data.empresa?.finca || 'Finca Verificada',
      seller_phone: data.empresa?.telefono || null,
      seller_slug: data.empresa?.empresa_slug || null,
    });
    updatePublicCartBadge();
  });

  if (docOrigenUrl) {
    root.querySelector('#btn-view-public-origin-doc')?.addEventListener('click', () => {
      const isPdf = /^data:application\/pdf/i.test(docOrigenUrl) || /\.pdf(\?|$)/i.test(docOrigenUrl);
      const modal = document.createElement('div');
      modal.className =
        'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/70 backdrop-blur-sm';
      modal.innerHTML = `
        <div class="w-full max-w-2xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
          <div class="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between gap-3">
            <h4 class="text-sm font-bold text-[#1B4332] truncate">📑 Respaldo Documental Verificado · ${escapeHtml(title)}</h4>
            <div class="flex items-center gap-2">
              <a href="${escapeHtml(docOrigenUrl)}" download="respaldo-documental-agropass" class="px-2.5 py-1 rounded-lg bg-[#E9F2EC] text-[#1B4332] text-xs font-bold hover:bg-[#D8EAE0]">⬇ Descargar</a>
              <button type="button" data-close-origin-doc class="w-7 h-7 rounded-full bg-stone-100 hover:bg-stone-200 text-xs font-bold cursor-pointer">✕</button>
            </div>
          </div>
          <div class="p-4 overflow-auto flex-1 bg-stone-50 flex items-center justify-center">
            ${
              isPdf
                ? `<iframe src="${escapeHtml(docOrigenUrl)}" class="w-full h-[65vh] rounded-xl border border-stone-200 bg-white"></iframe>`
                : `<img src="${escapeHtml(docOrigenUrl)}" alt="Respaldo documental de ${escapeHtml(title)}" class="max-h-[68vh] w-auto rounded-xl border border-stone-200 shadow-sm" />`
            }
          </div>
        </div>
      `;
      document.body.appendChild(modal);
      modal.querySelector('[data-close-origin-doc]')?.addEventListener('click', () => modal.remove());
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.remove();
      });
    });
  }

  if (hasPublicMapCoords && data.empresa) {
    const miniMapEl = root.querySelector<HTMLElement>('#public-pasaporte-minimap');
    if (miniMapEl) {
      mountReadOnlyMiniMap({
        container: miniMapEl,
        lat: data.empresa.latitud as number,
        lng: data.empresa.longitud as number,
        popupTitle: escapeHtml(data.empresa.finca),
        popupSubtitle: escapeHtml(data.empresa.ubicacion || 'Venezuela'),
      });
    }
  }
}
