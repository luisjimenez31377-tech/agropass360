import { addToCart, getCartItemCount, openShoppingCartModal } from '../cartAndOrders';
import { mountReadOnlyMiniMap } from '../mapPicker';
import {
  appState,
  buildPublicUrl,
  escapeHtml,
  formatBs,
  formatUsd,
  isBuyerFavorite,
  isCompradorSession,
  notifyState,
  pushToast,
  toggleBuyerFavorite,
} from '../state';

interface VitrinaEmpresaItem {
  seller_owner_id?: string;
  finca: string;
  propietario_nombre: string;
  rol_unidad: string;
  ubicacion: string;
  telefono: string | null;
  correo_contacto: string | null;
  sitio_web: string | null;
  descripcion_empresa: string | null;
  empresa_slug: string;
  logo_empresa_url: string | null;
  ubicacion_publica?: number;
  latitud?: number | null;
  longitud?: number | null;
  entity_type?: string;
  plan_tier?: string;
}

interface VitrinaAnimalItem {
  id: string;
  especie: string;
  nombre: string | null;
  identificador_visual: string;
  raza: string;
  proposito: string;
  estado_sanitario: string;
  peso_actual_kg: number | null;
  foto_url: string | null;
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
  seller_owner_id?: string;
  seller_finca?: string;
  seller_phone?: string | null;
  seller_slug?: string | null;
}

interface VitrinaLoteItem {
  id: string;
  codigo_lote: string;
  rubro: string;
  variedad: string | null;
  superficie_ha: number;
  estado_lote: string;
  fecha_siembra: string;
  foto_url: string | null;
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
  seller_owner_id?: string;
  seller_finca?: string;
  seller_phone?: string | null;
  seller_slug?: string | null;
}

function hasPublicShowcasePrice(item: {
  price_usd?: number | null;
  show_price_public?: number;
}): boolean {
  return (
    Number(item.show_price_public) === 1 &&
    typeof item.price_usd === 'number' &&
    Number.isFinite(item.price_usd) &&
    item.price_usd > 0
  );
}

function renderPublicPriceTagHtml(item: {
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
}): string {
  const isPublic =
    Number(item.show_price_public) === 1 &&
    typeof item.price_usd === 'number' &&
    Number.isFinite(item.price_usd) &&
    item.price_usd > 0;
  if (!isPublic) {
    return `<p class="text-[11px] font-semibold text-amber-800 mt-1">💬 Precio a convenir con la finca</p>`;
  }
  const usd = Number(item.price_usd);
  return `
    <p class="text-xs font-extrabold text-[#1B4332] mt-1">
      ${escapeHtml(formatUsd(usd))}${item.price_unit ? ` <span class="font-medium text-[#5C645E]">${escapeHtml(item.price_unit)}</span>` : ''}
      <span class="block text-[10px] font-mono font-normal text-[#2D6A4F]">${escapeHtml(formatBs(usd, appState.bcvRate))}</span>
    </p>
  `;
}

type VitrinaSubTab = 'mi-vitrina' | 'mercado';

let activeSubTab: VitrinaSubTab = 'mi-vitrina';
let inspectingSlug: string | null = null;
let marketSearchRubro = '';
let marketSearchUbicacion = '';
let marketFilterEstado = 'ALL';

function normalizeWhatsAppUrl(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '#';
  const normalized = digits.startsWith('0') ? `58${digits.slice(1)}` : digits;
  return `https://wa.me/${normalized}`;
}

export async function renderVitrinaView(container: HTMLElement): Promise<void> {
  const session = appState.currentSession;
  const isComprador = isCompradorSession();
  const ownSlug = isComprador ? '' : session?.empresaSlug?.trim() || '';

  // Para COMPRADOR o usuarios sin vitrina propia, abrir Mercado Público directamente
  if ((isComprador || !ownSlug) && !inspectingSlug && activeSubTab === 'mi-vitrina') {
    activeSubTab = 'mercado';
  }

  const targetSlug = inspectingSlug || (!isComprador && activeSubTab === 'mi-vitrina' ? ownSlug : '');

  container.innerHTML = `
    <div class="space-y-5">
      <section class="agro-card p-5 bg-gradient-to-br from-white via-[#FCFBF8] to-[#F4EFE6]">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="min-w-0">
            <span class="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#1B4332] bg-[#E9F2EC] px-3 py-1 rounded-full">
              <span>🏪</span>
              <span>Vitrina Pública y Mercado AgroPass 360</span>
            </span>
            <h2 class="mt-2 text-2xl font-bold text-[#1B4332] tracking-tight">
              ${inspectingSlug ? 'Vista de Vitrina Verificada' : !isComprador && activeSubTab === 'mi-vitrina' ? 'Mi Vitrina Pública' : 'Mercado Público Verificado'}
            </h2>
            <p class="text-xs text-[#5C645E]">
              ${
                isComprador
                  ? 'Consulta fincas y lotes verificados criptográficamente, guarda tus favoritos y contacta directo al productor (100 % gratuito).'
                  : 'Explora vitrinas y lotes certificados sin cerrar tu sesión. Los compradores públicos acceden 100 % gratis.'
              }
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            ${
              isComprador
                ? `
                  <button type="button" id="btn-vitrina-go-auditoria" class="agro-btn-secondary text-xs">
                    <span>🛡️ Auditar QR/NFC</span>
                  </button>
                  <button type="button" id="btn-vitrina-go-favoritos" class="agro-btn-primary text-xs">
                    <span>⭐ Mis Favoritos</span>
                  </button>
                `
                : `
                  <button type="button" id="btn-vitrina-back-panel" class="agro-btn-secondary text-xs">
                    <span>← Volver al Panel</span>
                  </button>
                  ${
                    ownSlug
                      ? `<button type="button" id="btn-vitrina-copy-own" class="agro-btn-primary text-xs">
                          <span>📋 Copiar Mi Enlace</span>
                        </button>`
                      : `<button type="button" id="btn-vitrina-go-perfil" class="agro-btn-primary text-xs">
                          <span>⚙️ Configurar Mi Vitrina</span>
                        </button>`
                  }
                `
            }
          </div>
        </div>

        <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-[#143022]/10 pt-3">
          ${
            !isComprador
              ? `
            <button
              type="button"
              data-vitrina-subtab="mi-vitrina"
              class="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeSubTab === 'mi-vitrina' && !inspectingSlug
                  ? 'bg-[#1b4332] text-white shadow-sm'
                  : 'bg-white border border-stone-200 text-[#3C4B42] hover:bg-emerald-50'
              }"
            >
              🏪 Mi Vitrina Pública
            </button>
          `
              : ''
          }
          <button
            type="button"
            data-vitrina-subtab="mercado"
            class="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'mercado' && !inspectingSlug
                ? 'bg-[#1b4332] text-white shadow-sm'
                : 'bg-white border border-stone-200 text-[#3C4B42] hover:bg-emerald-50'
            }"
          >
            🌎 Mercado Público
          </button>
          ${
            inspectingSlug
              ? `<button
                  type="button"
                  id="btn-vitrina-clear-inspect"
                  class="px-3 py-2 rounded-xl text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-300/70 hover:bg-amber-100 cursor-pointer"
                >
                  ← Volver al listado del Mercado
                </button>`
              : ''
          }
        </div>
      </section>

      <div id="vitrina-dynamic-body" class="agro-card p-6 text-center text-xs text-[#556159]">
        Cargando vitrina certificada desde Turso…
      </div>

      <!-- Botón Flotante del Carrito (FAB) -->
      <button
        type="button"
        id="vitrina-cart-fab"
        class="${getCartItemCount() > 0 ? 'inline-flex' : 'hidden'} fixed bottom-20 right-4 md:bottom-6 md:right-6 z-40 items-center gap-2 px-4 py-3 rounded-full bg-[#1B4332] hover:bg-[#143022] text-white text-xs sm:text-sm font-extrabold shadow-[0_14px_30px_-8px_rgba(20,48,34,0.5)] border-2 border-[#D4AF37] transition-all duration-200 active:scale-[0.97] cursor-pointer"
        aria-label="Ver Carrito Comercial"
      >
        <span class="text-base leading-none">🛒</span>
        <span>Ver Carrito</span>
        <span id="vitrina-cart-fab-count" class="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#D4AF37] text-[#143022] text-[11px] font-extrabold inline-flex items-center justify-center">
          ${getCartItemCount()}
        </span>
      </button>
    </div>
  `;

  const fabBtn = container.querySelector<HTMLButtonElement>('#vitrina-cart-fab');
  const fabCountEl = container.querySelector<HTMLElement>('#vitrina-cart-fab-count');
  const syncVitrinaFab = () => {
    if (!fabBtn || !fabBtn.isConnected) {
      window.removeEventListener('agropass:cart-updated', syncVitrinaFab);
      return;
    }
    const cnt = getCartItemCount();
    if (fabCountEl) fabCountEl.textContent = String(cnt);
    fabBtn.classList.toggle('hidden', cnt <= 0);
    fabBtn.classList.toggle('inline-flex', cnt > 0);
  };
  window.addEventListener('agropass:cart-updated', syncVitrinaFab);
  fabBtn?.addEventListener('click', () => {
    openShoppingCartModal();
  });

  container.querySelector('#btn-vitrina-back-panel')?.addEventListener('click', () => {
    inspectingSlug = null;
    appState.activeTab = 'panel';
    notifyState();
  });

  container.querySelector('#btn-vitrina-go-auditoria')?.addEventListener('click', () => {
    inspectingSlug = null;
    appState.activeTab = 'auditoria';
    notifyState();
  });

  container.querySelector('#btn-vitrina-go-favoritos')?.addEventListener('click', () => {
    inspectingSlug = null;
    appState.activeTab = 'favoritos';
    notifyState();
  });

  container.querySelector('#btn-vitrina-go-perfil')?.addEventListener('click', () => {
    inspectingSlug = null;
    appState.activeTab = 'perfil';
    notifyState();
  });

  container.querySelector('#btn-vitrina-copy-own')?.addEventListener('click', async () => {
    if (!ownSlug) return;
    const url = buildPublicUrl(`/empresa/${encodeURIComponent(ownSlug)}`);
    try {
      await navigator.clipboard.writeText(url);
      pushToast('Enlace público de tu vitrina copiado al portapapeles.', 'success');
    } catch {
      pushToast(url, 'info');
    }
  });

  container.querySelector('#btn-vitrina-clear-inspect')?.addEventListener('click', () => {
    inspectingSlug = null;
    activeSubTab = 'mercado';
    void renderVitrinaView(container);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-vitrina-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      inspectingSlug = null;
      activeSubTab = btn.dataset.vitrinaSubtab as VitrinaSubTab;
      void renderVitrinaView(container);
    });
  });

  const bodyEl = container.querySelector<HTMLElement>('#vitrina-dynamic-body');
  if (!bodyEl) return;

  // Vista A: Mi Vitrina Pública o inspección de una empresa específica
  if (targetSlug) {
    try {
      const res = await fetch(`/api/empresa/${encodeURIComponent(targetSlug)}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        error?: string;
        empresa?: VitrinaEmpresaItem;
        animales?: VitrinaAnimalItem[];
        lotes?: VitrinaLoteItem[];
      };
      if (!res.ok || !payload.ok || !payload.empresa) {
        throw new Error(payload.error || 'No se pudo cargar la vitrina.');
      }

      const emp = payload.empresa;
      const animales = (payload.animales ?? []).filter(hasPublicShowcasePrice);
      const lotes = (payload.lotes ?? []).filter(hasPublicShowcasePrice);
      const hasCoords =
        Number(emp.ubicacion_publica ?? 0) === 1 &&
        typeof emp.latitud === 'number' &&
        Number.isFinite(emp.latitud) &&
        typeof emp.longitud === 'number' &&
        Number.isFinite(emp.longitud);
      const whatsappHref = emp.telefono ? normalizeWhatsAppUrl(emp.telefono) : null;
      const telHref = emp.telefono ? `tel:${emp.telefono.replace(/\s+/g, '')}` : null;
      const publicHref = buildPublicUrl(`/empresa/${encodeURIComponent(emp.empresa_slug)}`);
      const empFavKey = `empresa::${emp.empresa_slug}`;
      const isEmpSaved = isBuyerFavorite(empFavKey);

      bodyEl.className = 'space-y-5';
      bodyEl.innerHTML = `
        <section class="glass-card rounded-3xl p-5 sm:p-6 space-y-4 text-left">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div class="flex items-center gap-3.5 min-w-0">
              ${
                emp.logo_empresa_url && /^https?:\/\//i.test(emp.logo_empresa_url)
                  ? `<img src="${escapeHtml(emp.logo_empresa_url)}" alt="${escapeHtml(emp.finca)}" class="w-16 h-16 rounded-full object-cover border-2 border-[#d4af37] bg-white shrink-0" />`
                  : `<div class="w-16 h-16 rounded-full bg-gradient-to-br from-[#0f3d24] to-[#2D6A4F] border-2 border-[#d4af37] text-white font-bold text-lg flex items-center justify-center shrink-0">
                      ${escapeHtml(emp.finca.slice(0, 2).toUpperCase())}
                    </div>`
              }
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-900">
                    ✔ Verificado por AgroPass 360
                  </span>
                  ${
                    emp.plan_tier === 'HACIENDA_ULTRA'
                      ? `<span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-[#D4AF37]/25 text-[#7F4F24] border border-[#D4AF37]/60">👑 Top Vitrina · Hacienda Ultra IA</span>`
                      : emp.plan_tier === 'FINCA_PRO'
                        ? `<span class="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-[#1B4332]/10 text-[#1B4332]">⭐ Finca Verificada Pro</span>`
                        : ''
                  }
                </div>
                <h3 class="mt-1 text-xl font-bold text-[#143022] truncate">${escapeHtml(emp.finca)}</h3>
                <p class="text-xs font-semibold text-[#1B4332]">📍 ${escapeHtml(emp.ubicacion || 'Venezuela')}</p>
                ${emp.descripcion_empresa ? `<p class="mt-1 text-xs text-[#556159]">${escapeHtml(emp.descripcion_empresa)}</p>` : ''}
              </div>
            </div>
            <div class="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                id="btn-fav-inspect-emp"
                class="px-3 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  isEmpSaved
                    ? 'bg-amber-100 text-amber-900 border-amber-400'
                    : 'bg-white text-[#143022] border-stone-300 hover:bg-amber-50'
                }"
              >
                ${isEmpSaved ? '★ Guardado' : '☆ Guardar'}
              </button>
              ${
                whatsappHref
                  ? `<a href="${escapeHtml(whatsappHref)}" target="_blank" rel="noopener noreferrer" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">💬 WhatsApp</a>`
                  : ''
              }
              ${
                telHref
                  ? `<a href="${escapeHtml(telHref)}" class="px-3.5 py-2 rounded-xl bg-[#143022] hover:bg-[#1B4332] text-white text-xs font-bold">📞 Llamar</a>`
                  : ''
              }
              <a href="${escapeHtml(publicHref)}" target="_blank" rel="noopener noreferrer" class="agro-btn-secondary text-xs">
                ↗️ Enlace Público
              </a>
            </div>
          </div>

          ${
            hasCoords
              ? `
            <div class="space-y-2 pt-2 border-t border-[#143022]/10">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-[#143022]">🗺️ Ubicación Georreferenciada (Mapa Embebido)</span>
                <span class="text-[11px] font-mono text-[#556159]">${(emp.latitud as number).toFixed(5)}, ${(emp.longitud as number).toFixed(5)}</span>
              </div>
              <div id="vitrina-embedded-minimap" class="w-full h-56 rounded-2xl overflow-hidden border border-[#143022]/15 z-0"></div>
            </div>
          `
              : ''
          }
        </section>

        <section class="agro-card p-5 space-y-3 text-left">
          <div class="flex items-center justify-between">
            <h3 class="text-base font-bold text-[#143022]">🐄 Catálogo Pecuario Certificado</h3>
            <span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${animales.length} activos</span>
          </div>
          ${
            animales.length === 0
              ? `<p class="text-xs text-[#556159] py-4 text-center rounded-xl bg-white/70 border border-dashed border-stone-300">Sin ejemplares pecuarios publicados aún.</p>`
              : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${animales
                    .map((a) => {
                      const favKey = `animal::${a.id}`;
                      const saved = isBuyerFavorite(favKey);
                      return `
                        <div class="rounded-2xl bg-white border border-stone-200/80 overflow-hidden flex flex-col justify-between">
                          <a href="/v/${encodeURIComponent(a.id)}" target="_blank" rel="noopener noreferrer" class="block hover:opacity-95 transition">
                            ${
                              a.foto_url
                                ? `<img src="${escapeHtml(a.foto_url)}" alt="${escapeHtml(a.nombre || a.identificador_visual)}" class="w-full h-40 object-cover bg-[#0f3d24]/5" loading="lazy" />`
                                : `<div class="w-full h-24 bg-[#E9F2EC] flex items-center justify-center text-3xl">🐄</div>`
                            }
                            <div class="p-3 space-y-1">
                              <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(a.especie)}</span>
                              <p class="text-sm font-bold text-[#143022] truncate">${escapeHtml(a.nombre || a.identificador_visual)}</p>
                              <p class="text-xs text-[#556159]">Raza: ${escapeHtml(a.raza)} · ${escapeHtml(a.proposito)}</p>
                              ${renderPublicPriceTagHtml(a)}
                            </div>
                          </a>
                          <div class="px-3 pb-3 space-y-2">
                            ${
                              emp.seller_owner_id
                                ? `<button
                                    type="button"
                                    data-inspect-add-cart-tipo="ANIMAL"
                                    data-inspect-add-cart-id="${escapeHtml(a.id)}"
                                    class="w-full py-2 px-3 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer"
                                  >🛒 Agregar al Carrito</button>`
                                : ''
                            }
                            <div class="flex items-center justify-between gap-2">
                              <a href="/v/${encodeURIComponent(a.id)}" target="_blank" rel="noopener noreferrer" class="text-[11px] font-bold text-[#1B4332] hover:underline">🔍 Verificar Pasaporte</a>
                              <button
                                type="button"
                                data-fav-animal="${escapeHtml(a.id)}"
                                class="text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer ${
                                  saved ? 'bg-amber-100 text-amber-900 border-amber-400' : 'bg-white text-[#556159] border-stone-200'
                                }"
                              >${saved ? '★ Guardado' : '☆ Guardar'}</button>
                            </div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </section>

        <section class="agro-card p-5 space-y-3 text-left">
          <div class="flex items-center justify-between">
            <h3 class="text-base font-bold text-[#143022]">🌾 Lotes Agrícolas y Cosechas</h3>
            <span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-900">${lotes.length} lotes</span>
          </div>
          ${
            lotes.length === 0
              ? `<p class="text-xs text-[#556159] py-4 text-center rounded-xl bg-white/70 border border-dashed border-stone-300">Sin lotes agrícolas publicados aún.</p>`
              : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${lotes
                    .map((l) => {
                      const favKey = `lote::${l.id}`;
                      const saved = isBuyerFavorite(favKey);
                      return `
                        <div class="rounded-2xl bg-white border border-stone-200/80 overflow-hidden flex flex-col justify-between">
                          <a href="/v/${encodeURIComponent(l.id)}" target="_blank" rel="noopener noreferrer" class="block hover:opacity-95 transition">
                            ${
                              l.foto_url
                                ? `<img src="${escapeHtml(l.foto_url)}" alt="${escapeHtml(l.rubro)}" class="w-full h-40 object-cover bg-[#0f3d24]/5" loading="lazy" />`
                                : `<div class="w-full h-24 bg-emerald-50 flex items-center justify-center text-3xl">🌾</div>`
                            }
                            <div class="p-3 space-y-1">
                              <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-900">${escapeHtml(l.estado_lote)}</span>
                              <p class="text-sm font-bold text-[#143022] truncate">${escapeHtml(l.rubro)}${l.variedad ? ` (${escapeHtml(l.variedad)})` : ''}</p>
                              <p class="text-[11px] font-mono text-[#556159]">Lote ${escapeHtml(l.codigo_lote)} · ${l.superficie_ha} ha</p>
                              ${renderPublicPriceTagHtml(l)}
                            </div>
                          </a>
                          <div class="px-3 pb-3 space-y-2">
                            ${
                              emp.seller_owner_id
                                ? `<button
                                    type="button"
                                    data-inspect-add-cart-tipo="LOTE"
                                    data-inspect-add-cart-id="${escapeHtml(l.id)}"
                                    class="w-full py-2 px-3 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer"
                                  >🛒 Agregar al Carrito</button>`
                                : ''
                            }
                            <div class="flex items-center justify-between gap-2">
                              <a href="/v/${encodeURIComponent(l.id)}" target="_blank" rel="noopener noreferrer" class="text-[11px] font-bold text-[#1B4332] hover:underline">🔍 Verificar Pasaporte</a>
                              <button
                                type="button"
                                data-fav-lote="${escapeHtml(l.id)}"
                                class="text-[11px] font-bold px-2.5 py-1 rounded-lg border cursor-pointer ${
                                  saved ? 'bg-amber-100 text-amber-900 border-amber-400' : 'bg-white text-[#556159] border-stone-200'
                                }"
                              >${saved ? '★ Guardado' : '☆ Guardar'}</button>
                            </div>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </section>
      `;

      bodyEl.querySelector('#btn-fav-inspect-emp')?.addEventListener('click', () => {
        const resFav = toggleBuyerFavorite({
          key: empFavKey,
          kind: 'EMPRESA',
          title: emp.finca,
          subtitle: emp.descripcion_empresa || emp.rol_unidad || 'Finca Verificada',
          ubicacion: emp.ubicacion,
          telefono: emp.telefono,
          correoContacto: emp.correo_contacto,
          empresaSlug: emp.empresa_slug,
          fotoUrl: emp.logo_empresa_url,
        });
        pushToast(resFav.saved ? 'Finca guardada en Mis Favoritos.' : 'Finca removida de favoritos.', 'info');
        void renderVitrinaView(container);
      });

      bodyEl.querySelectorAll<HTMLButtonElement>('[data-fav-animal]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.favAnimal;
          const item = animales.find((a) => a.id === id);
          if (!item) return;
          const resFav = toggleBuyerFavorite({
            key: `animal::${item.id}`,
            kind: 'ANIMAL',
            title: item.nombre || item.identificador_visual,
            subtitle: `${item.especie} · ${item.raza} · ${item.proposito}`,
            ubicacion: emp.ubicacion,
            telefono: emp.telefono,
            correoContacto: emp.correo_contacto,
            passportId: item.id,
            fotoUrl: item.foto_url,
          });
          pushToast(resFav.saved ? 'Ejemplar guardado en Mis Favoritos.' : 'Removido de favoritos.', 'info');
          void renderVitrinaView(container);
        });
      });

      bodyEl.querySelectorAll<HTMLButtonElement>('[data-fav-lote]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.favLote;
          const item = lotes.find((l) => l.id === id);
          if (!item) return;
          const resFav = toggleBuyerFavorite({
            key: `lote::${item.id}`,
            kind: 'LOTE',
            title: `${item.rubro}${item.variedad ? ` (${item.variedad})` : ''}`,
            subtitle: `Lote ${item.codigo_lote} · ${item.superficie_ha} ha`,
            ubicacion: emp.ubicacion,
            telefono: emp.telefono,
            correoContacto: emp.correo_contacto,
            passportId: item.id,
            fotoUrl: item.foto_url,
          });
          pushToast(resFav.saved ? 'Lote guardado en Mis Favoritos.' : 'Removido de favoritos.', 'info');
          void renderVitrinaView(container);
        });
      });

      bodyEl.querySelectorAll<HTMLButtonElement>('[data-inspect-add-cart-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tipo = btn.dataset.inspectAddCartTipo as 'ANIMAL' | 'LOTE';
          const id = btn.dataset.inspectAddCartId || '';
          if (!emp.seller_owner_id) return;
          if (tipo === 'ANIMAL') {
            const a = animales.find((x) => x.id === id);
            if (!a) return;
            addToCart({
              id: a.id,
              tipo: 'ANIMAL',
              title: a.nombre || a.identificador_visual,
              subtitle: `${a.especie} · ${a.raza}`,
              foto_url: a.foto_url,
              price_usd: a.show_price_public === 1 ? (a.price_usd ?? null) : null,
              price_unit: a.show_price_public === 1 ? (a.price_unit ?? null) : null,
              show_price_public: a.show_price_public === 1 ? 1 : 0,
              seller_owner_id: emp.seller_owner_id,
              seller_finca: emp.finca,
              seller_phone: emp.telefono,
              seller_slug: emp.empresa_slug,
            });
          } else {
            const l = lotes.find((x) => x.id === id);
            if (!l) return;
            addToCart({
              id: l.id,
              tipo: 'LOTE',
              title: `${l.rubro}${l.variedad ? ` (${l.variedad})` : ''}`,
              subtitle: `Lote ${l.codigo_lote} · ${l.superficie_ha} ha`,
              foto_url: l.foto_url,
              price_usd: l.show_price_public === 1 ? (l.price_usd ?? null) : null,
              price_unit: l.show_price_public === 1 ? (l.price_unit ?? null) : null,
              show_price_public: l.show_price_public === 1 ? 1 : 0,
              seller_owner_id: emp.seller_owner_id,
              seller_finca: emp.finca,
              seller_phone: emp.telefono,
              seller_slug: emp.empresa_slug,
            });
          }
        });
      });

      if (hasCoords) {
        const mapEl = bodyEl.querySelector<HTMLElement>('#vitrina-embedded-minimap');
        if (mapEl) {
          mountReadOnlyMiniMap({
            container: mapEl,
            lat: emp.latitud as number,
            lng: emp.longitud as number,
            popupTitle: escapeHtml(emp.finca),
            popupSubtitle: escapeHtml(emp.ubicacion || 'Venezuela'),
          });
        }
      }
    } catch (err) {
      bodyEl.innerHTML = `
        <div class="space-y-3">
          <p class="text-sm font-bold text-[#143022]">No se pudo cargar la vitrina</p>
          <p class="text-xs text-[#556159]">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
        </div>
      `;
    }
    return;
  }

  // Vista B: Productor sin vitrina aún
  if (!isComprador && activeSubTab === 'mi-vitrina') {
    bodyEl.innerHTML = `
      <div class="space-y-3 max-w-md mx-auto py-4">
        <p class="text-base font-bold text-[#143022]">Tu vitrina pública aún no está activada</p>
        <p class="text-xs text-[#556159]">
          Completa el Nombre de tu Finca/Empresa, Ubicación y Teléfono en <strong>Mi Perfil</strong> para activar tu catálogo público, código QR y tarjeta NFC.
        </p>
        <button type="button" id="btn-vitrina-setup-now" class="agro-btn-primary text-xs">
          ⚙️ Completar Mi Perfil Ahora
        </button>
      </div>
    `;
    bodyEl.querySelector('#btn-vitrina-setup-now')?.addEventListener('click', () => {
      appState.activeTab = 'perfil';
      notifyState();
    });
    return;
  }

  // Vista C: Mercado Público General con Búsqueda y Filtros (GET /api/empresa?scope=market)
  try {
    const res = await fetch('/api/empresa?scope=market', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      empresas?: VitrinaEmpresaItem[];
      animales?: VitrinaAnimalItem[];
      lotes?: VitrinaLoteItem[];
    };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || 'No se pudo cargar el mercado público.');
    }

    const allEmpresas = payload.empresas ?? [];
    const allAnimales = (payload.animales ?? []).filter(hasPublicShowcasePrice);
    const allLotes = (payload.lotes ?? []).filter(hasPublicShowcasePrice);

    const qRubro = marketSearchRubro.trim().toLowerCase();
    const qUbi = marketSearchUbicacion.trim().toLowerCase();

    const empresas = allEmpresas.filter((emp) => {
      if (qUbi && !`${emp.ubicacion} ${emp.finca}`.toLowerCase().includes(qUbi)) return false;
      if (qRubro && !`${emp.finca} ${emp.descripcion_empresa ?? ''}`.toLowerCase().includes(qRubro)) {
        // mantener empresas si coinciden con nombre/descripción
        return false;
      }
      if (marketFilterEstado === 'FINCA' && emp.entity_type !== 'FINCA') return false;
      if (marketFilterEstado === 'AGROINDUSTRIA' && emp.entity_type !== 'AGROINDUSTRIA') return false;
      return true;
    });

    const animales = allAnimales.filter((a) => {
      if (qRubro && !`${a.especie} ${a.raza} ${a.nombre ?? ''} ${a.proposito}`.toLowerCase().includes(qRubro)) {
        return false;
      }
      if (marketFilterEstado === 'VERIFICADO_APTO' && a.estado_sanitario !== 'APTO') return false;
      return true;
    });

    const lotes = allLotes.filter((l) => {
      if (qRubro && !`${l.rubro} ${l.variedad ?? ''} ${l.codigo_lote}`.toLowerCase().includes(qRubro)) {
        return false;
      }
      if (marketFilterEstado === 'VERIFICADO_APTO' && l.estado_lote !== 'ACTIVO' && l.estado_lote !== 'COSECHADO') {
        return false;
      }
      return true;
    });

    bodyEl.className = 'space-y-5 text-left';
    bodyEl.innerHTML = `
      <!-- Barra de Búsqueda y Filtros por Rubro, Ubicación y Estado Verificado -->
      <section class="agro-card p-4 space-y-3">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            type="text"
            id="market-filter-rubro"
            value="${escapeHtml(marketSearchRubro)}"
            placeholder="Buscar rubro, especie o finca..."
            class="agro-input text-xs"
          />
          <input
            type="text"
            id="market-filter-ubicacion"
            value="${escapeHtml(marketSearchUbicacion)}"
            placeholder="Filtrar ubicación (ej. Carabobo)..."
            class="agro-input text-xs"
          />
          <select id="market-filter-estado" class="agro-input text-xs font-semibold">
            <option value="ALL" ${marketFilterEstado === 'ALL' ? 'selected' : ''}>Todos los verificados</option>
            <option value="VERIFICADO_APTO" ${marketFilterEstado === 'VERIFICADO_APTO' ? 'selected' : ''}>✔ Solo Aptos / Activos</option>
            <option value="FINCA" ${marketFilterEstado === 'FINCA' ? 'selected' : ''}>🚜 Solo Fincas</option>
            <option value="AGROINDUSTRIA" ${marketFilterEstado === 'AGROINDUSTRIA' ? 'selected' : ''}>🏭 Solo Agroindustrias</option>
          </select>
          <button type="button" id="btn-market-apply-filters" class="agro-btn-primary text-xs">
            🔍 Filtrar Mercado
          </button>
        </div>
      </section>

      <section class="agro-card p-5 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-bold text-[#143022]">🏡 Fincas y Agroindustrias Verificadas</h3>
          <span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#E9F2EC] text-[#1B4332]">${empresas.length} activas</span>
        </div>
        ${
          empresas.length === 0
            ? `<p class="text-xs text-[#556159] py-4 text-center">No se encontraron fincas con los filtros aplicados.</p>`
            : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                ${empresas
                  .map((emp) => {
                    const favKey = `empresa::${emp.empresa_slug}`;
                    const saved = isBuyerFavorite(favKey);
                    const waHref = emp.telefono ? normalizeWhatsAppUrl(emp.telefono) : null;
                    return `
                      <div class="p-4 rounded-2xl bg-white border border-stone-200/80 shadow-xs flex flex-col justify-between gap-3">
                        <div class="flex items-start justify-between gap-2">
                          <div class="flex items-center gap-3 min-w-0">
                            ${
                              emp.logo_empresa_url && /^https?:\/\//i.test(emp.logo_empresa_url)
                                ? `<img src="${escapeHtml(emp.logo_empresa_url)}" alt="${escapeHtml(emp.finca)}" class="w-12 h-12 rounded-full object-cover border-2 border-[#d4af37] shrink-0" />`
                                : `<div class="w-12 h-12 rounded-full bg-[#1b4332] border-2 border-[#d4af37] text-white font-bold text-sm flex items-center justify-center shrink-0">
                                    ${escapeHtml(emp.finca.slice(0, 2).toUpperCase())}
                                  </div>`
                            }
                            <div class="min-w-0">
                              <div class="flex flex-wrap items-center gap-1">
                                <span class="text-[10px] font-bold uppercase text-emerald-800">${emp.entity_type === 'AGROINDUSTRIA' ? '🏭 Agroindustria B2B' : '🚜 Finca Verificada'}</span>
                                ${
                                  emp.plan_tier === 'HACIENDA_ULTRA'
                                    ? `<span class="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-[#D4AF37]/25 text-[#7F4F24] border border-[#D4AF37]/50">👑 Top Vitrina</span>`
                                    : ''
                                }
                              </div>
                              <p class="text-sm font-bold text-[#143022] truncate">${escapeHtml(emp.finca)}</p>
                              <p class="text-[11px] text-[#556159] truncate">📍 ${escapeHtml(emp.ubicacion || 'Venezuela')}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            data-market-fav-emp="${escapeHtml(emp.empresa_slug)}"
                            title="Guardar en Favoritos"
                            class="shrink-0 text-sm font-bold px-2 py-1 rounded-lg border cursor-pointer ${
                              saved ? 'bg-amber-100 text-amber-800 border-amber-400' : 'bg-white text-stone-500 border-stone-200 hover:bg-amber-50'
                            }"
                          >${saved ? '★' : '☆'}</button>
                        </div>
                        <div class="flex gap-2">
                          <button
                            type="button"
                            data-inspect-slug="${escapeHtml(emp.empresa_slug)}"
                            class="agro-btn-secondary flex-1 text-xs"
                          >
                            🏪 Ver Catálogo
                          </button>
                          ${
                            waHref
                              ? `<a href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center">💬</a>`
                              : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>

      <section class="agro-card p-5 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-bold text-[#143022]">🐄 Ejemplares y Lotes Destacados</h3>
          <span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-900">${animales.length + lotes.length} certificados</span>
        </div>
        ${
          animales.length + lotes.length === 0
            ? `<p class="text-xs text-[#556159] py-4 text-center">Sin pasaportes públicos que coincidan con el filtro.</p>`
            : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                ${animales
                  .slice(0, 9)
                  .map((a) => {
                    const saved = isBuyerFavorite(`animal::${a.id}`);
                    return `
                      <div class="p-3.5 rounded-2xl bg-white border border-stone-200/80 flex flex-col justify-between gap-2.5">
                        <div class="flex items-start justify-between gap-2">
                          <a href="/v/${encodeURIComponent(a.id)}" target="_blank" rel="noopener noreferrer" class="flex items-center gap-3 min-w-0 flex-1">
                            ${
                              a.foto_url
                                ? `<img src="${escapeHtml(a.foto_url)}" alt="${escapeHtml(a.nombre || a.identificador_visual)}" class="w-14 h-14 rounded-xl object-cover shrink-0" />`
                                : `<div class="w-14 h-14 rounded-xl bg-[#F9EBE4] flex items-center justify-center text-2xl shrink-0">🐄</div>`
                            }
                            <div class="min-w-0">
                              <span class="text-[10px] font-mono font-bold text-[#9C4F32]">${escapeHtml(a.especie)}</span>
                              <p class="text-sm font-bold text-[#143022] truncate">${escapeHtml(a.nombre || a.identificador_visual)}</p>
                              <p class="text-[11px] text-[#556159] truncate">${escapeHtml(a.raza)} · ${escapeHtml(a.estado_sanitario)}</p>
                              ${renderPublicPriceTagHtml(a)}
                            </div>
                          </a>
                          <button
                            type="button"
                            data-market-fav-animal="${escapeHtml(a.id)}"
                            class="shrink-0 text-sm font-bold px-2 py-1 rounded-lg border cursor-pointer ${
                              saved ? 'bg-amber-100 text-amber-800 border-amber-400' : 'bg-white text-stone-500 border-stone-200 hover:bg-amber-50'
                            }"
                          >${saved ? '★' : '☆'}</button>
                        </div>
                        ${
                          a.seller_owner_id
                            ? `<button
                                type="button"
                                data-market-add-cart-tipo="ANIMAL"
                                data-market-add-cart-id="${escapeHtml(a.id)}"
                                class="w-full py-1.5 px-3 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer"
                              >🛒 Agregar al Carrito</button>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
                ${lotes
                  .slice(0, 9)
                  .map((l) => {
                    const saved = isBuyerFavorite(`lote::${l.id}`);
                    return `
                      <div class="p-3.5 rounded-2xl bg-white border border-stone-200/80 flex flex-col justify-between gap-2.5">
                        <div class="flex items-start justify-between gap-2">
                          <a href="/v/${encodeURIComponent(l.id)}" target="_blank" rel="noopener noreferrer" class="flex items-center gap-3 min-w-0 flex-1">
                            ${
                              l.foto_url
                                ? `<img src="${escapeHtml(l.foto_url)}" alt="${escapeHtml(l.rubro)}" class="w-14 h-14 rounded-xl object-cover shrink-0" />`
                                : `<div class="w-14 h-14 rounded-xl bg-emerald-50 flex items-center justify-center text-2xl shrink-0">🌾</div>`
                            }
                            <div class="min-w-0">
                              <span class="text-[10px] font-mono font-bold text-emerald-800">LOTE · ${l.superficie_ha} ha</span>
                              <p class="text-sm font-bold text-[#143022] truncate">${escapeHtml(l.rubro)}${l.variedad ? ` (${escapeHtml(l.variedad)})` : ''}</p>
                              <p class="text-[11px] text-[#556159] truncate">${escapeHtml(l.codigo_lote)} · ${escapeHtml(l.estado_lote)}</p>
                              ${renderPublicPriceTagHtml(l)}
                            </div>
                          </a>
                          <button
                            type="button"
                            data-market-fav-lote="${escapeHtml(l.id)}"
                            class="shrink-0 text-sm font-bold px-2 py-1 rounded-lg border cursor-pointer ${
                              saved ? 'bg-amber-100 text-amber-800 border-amber-400' : 'bg-white text-stone-500 border-stone-200 hover:bg-amber-50'
                            }"
                          >${saved ? '★' : '☆'}</button>
                        </div>
                        ${
                          l.seller_owner_id
                            ? `<button
                                type="button"
                                data-market-add-cart-tipo="LOTE"
                                data-market-add-cart-id="${escapeHtml(l.id)}"
                                class="w-full py-1.5 px-3 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer"
                              >🛒 Agregar al Carrito</button>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
    `;

    const applyFilters = (): void => {
      marketSearchRubro = bodyEl.querySelector<HTMLInputElement>('#market-filter-rubro')?.value ?? '';
      marketSearchUbicacion = bodyEl.querySelector<HTMLInputElement>('#market-filter-ubicacion')?.value ?? '';
      marketFilterEstado = bodyEl.querySelector<HTMLSelectElement>('#market-filter-estado')?.value ?? 'ALL';
      void renderVitrinaView(container);
    };
    bodyEl.querySelector('#btn-market-apply-filters')?.addEventListener('click', applyFilters);
    bodyEl.querySelector('#market-filter-estado')?.addEventListener('change', applyFilters);

    bodyEl.querySelectorAll<HTMLButtonElement>('[data-inspect-slug]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.dataset.inspectSlug;
        if (!s) return;
        inspectingSlug = s;
        void renderVitrinaView(container);
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>('[data-market-fav-emp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slug = btn.dataset.marketFavEmp;
        const emp = allEmpresas.find((e) => e.empresa_slug === slug);
        if (!emp) return;
        const r = toggleBuyerFavorite({
          key: `empresa::${emp.empresa_slug}`,
          kind: 'EMPRESA',
          title: emp.finca,
          subtitle: emp.descripcion_empresa || emp.rol_unidad || 'Finca Verificada',
          ubicacion: emp.ubicacion,
          telefono: emp.telefono,
          correoContacto: emp.correo_contacto,
          empresaSlug: emp.empresa_slug,
          fotoUrl: emp.logo_empresa_url,
        });
        pushToast(r.saved ? 'Guardado en Mis Favoritos.' : 'Removido de favoritos.', 'info');
        void renderVitrinaView(container);
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>('[data-market-fav-animal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.marketFavAnimal;
        const a = allAnimales.find((x) => x.id === id);
        if (!a) return;
        const r = toggleBuyerFavorite({
          key: `animal::${a.id}`,
          kind: 'ANIMAL',
          title: a.nombre || a.identificador_visual,
          subtitle: `${a.especie} · ${a.raza} · ${a.proposito}`,
          passportId: a.id,
          fotoUrl: a.foto_url,
        });
        pushToast(r.saved ? 'Ejemplar guardado en Mis Favoritos.' : 'Removido de favoritos.', 'info');
        void renderVitrinaView(container);
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>('[data-market-fav-lote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.marketFavLote;
        const l = allLotes.find((x) => x.id === id);
        if (!l) return;
        const r = toggleBuyerFavorite({
          key: `lote::${l.id}`,
          kind: 'LOTE',
          title: `${l.rubro}${l.variedad ? ` (${l.variedad})` : ''}`,
          subtitle: `Lote ${l.codigo_lote} · ${l.superficie_ha} ha`,
          passportId: l.id,
          fotoUrl: l.foto_url,
        });
        pushToast(r.saved ? 'Lote guardado en Mis Favoritos.' : 'Removido de favoritos.', 'info');
        void renderVitrinaView(container);
      });
    });

    bodyEl.querySelectorAll<HTMLButtonElement>('[data-market-add-cart-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tipo = btn.dataset.marketAddCartTipo as 'ANIMAL' | 'LOTE';
        const id = btn.dataset.marketAddCartId || '';
        if (tipo === 'ANIMAL') {
          const a = allAnimales.find((x) => x.id === id);
          if (!a || !a.seller_owner_id) return;
          addToCart({
            id: a.id,
            tipo: 'ANIMAL',
            title: a.nombre || a.identificador_visual,
            subtitle: `${a.especie} · ${a.raza}`,
            foto_url: a.foto_url,
            price_usd: a.show_price_public === 1 ? (a.price_usd ?? null) : null,
            price_unit: a.show_price_public === 1 ? (a.price_unit ?? null) : null,
            show_price_public: a.show_price_public === 1 ? 1 : 0,
            seller_owner_id: a.seller_owner_id,
            seller_finca: a.seller_finca || 'Finca Verificada',
            seller_phone: a.seller_phone || null,
            seller_slug: a.seller_slug || null,
          });
        } else {
          const l = allLotes.find((x) => x.id === id);
          if (!l || !l.seller_owner_id) return;
          addToCart({
            id: l.id,
            tipo: 'LOTE',
            title: `${l.rubro}${l.variedad ? ` (${l.variedad})` : ''}`,
            subtitle: `Lote ${l.codigo_lote} · ${l.superficie_ha} ha`,
            foto_url: l.foto_url,
            price_usd: l.show_price_public === 1 ? (l.price_usd ?? null) : null,
            price_unit: l.show_price_public === 1 ? (l.price_unit ?? null) : null,
            show_price_public: l.show_price_public === 1 ? 1 : 0,
            seller_owner_id: l.seller_owner_id,
            seller_finca: l.seller_finca || 'Finca Verificada',
            seller_phone: l.seller_phone || null,
            seller_slug: l.seller_slug || null,
          });
        }
      });
    });
  } catch (err) {
    bodyEl.innerHTML = `<p class="text-xs text-red-700 font-semibold">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
  }
}
