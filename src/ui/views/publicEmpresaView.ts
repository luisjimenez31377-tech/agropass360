import { addToCart, getCartItemCount, openShoppingCartModal } from '../cartAndOrders';
import { renderInstitutionalFooter } from '../institutionalFooter';
import { renderAgroPassEmblem } from '../logo';
import { mountReadOnlyMiniMap } from '../mapPicker';
import { appState, escapeHtml, formatBs, formatUsd, getActiveSession } from '../state';

interface PublicEmpresaData {
  seller_owner_id?: string | null;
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
}

interface PublicAnimalItem {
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
}

interface PublicLoteItem {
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
}

function renderCardPublicPriceHtml(item: {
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
    return `<p class="text-[11px] font-semibold text-amber-800 pt-1">💬 Precio a convenir con la finca</p>`;
  }
  const usd = Number(item.price_usd);
  return `
    <p class="text-xs font-extrabold text-[#1B4332] pt-1">
      ${escapeHtml(formatUsd(usd))}${item.price_unit ? ` <span class="font-medium text-[#5C645E]">${escapeHtml(item.price_unit)}</span>` : ''}
      <span class="block text-[10px] font-mono font-normal text-[#2D6A4F]">${escapeHtml(formatBs(usd, appState.bcvRate))}</span>
    </p>
  `;
}

function normalizeWhatsAppUrl(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '#';
  const normalized = digits.startsWith('0') ? `58${digits.slice(1)}` : digits;
  return `https://wa.me/${normalized}`;
}

function normalizeWebsiteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '#';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export async function mountPublicEmpresaView(
  root: HTMLElement,
  slug: string,
): Promise<void> {
  root.innerHTML = `
    <div class="min-h-screen w-full flex items-center justify-center p-6">
      <div class="glass-card rounded-3xl p-6 max-w-sm w-full text-center space-y-3 view-enter">
        <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
        <h1 class="text-lg font-bold text-[#143022]">Cargando Vitrina AgroPass 360…</h1>
        <p class="text-xs text-[#556159]">Consultando catálogo certificado en la nube</p>
      </div>
    </div>
  `;

  try {
    const res = await fetch(`/api/empresa/${encodeURIComponent(slug)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      empresa?: PublicEmpresaData;
      animales?: PublicAnimalItem[];
      lotes?: PublicLoteItem[];
    };

    if (!res.ok || !payload.ok || !payload.empresa) {
      throw new Error(payload.error || 'No se encontró la vitrina solicitada.');
    }

    const { empresa } = payload;
    const animales = payload.animales ?? [];
    const lotes = payload.lotes ?? [];

    const whatsappHref = empresa.telefono ? normalizeWhatsAppUrl(empresa.telefono) : null;
    const telHref = empresa.telefono ? `tel:${empresa.telefono.replace(/\s+/g, '')}` : null;
    const mailHref = empresa.correo_contacto ? `mailto:${empresa.correo_contacto}` : null;
    const webHref = empresa.sitio_web ? normalizeWebsiteUrl(empresa.sitio_web) : null;
    const hasPublicMapCoords =
      Number(empresa.ubicacion_publica ?? 0) === 1 &&
      typeof empresa.latitud === 'number' &&
      Number.isFinite(empresa.latitud) &&
      typeof empresa.longitud === 'number' &&
      Number.isFinite(empresa.longitud);
    const hasActiveUser = Boolean(getActiveSession());

    const initials = empresa.finca
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'AP';

    root.innerHTML = `
      <div class="min-h-screen w-full overflow-x-hidden flex flex-col text-[#1F2421]">
        <!-- Barra Superior Pública -->
        <header class="sticky top-0 z-30 bg-white/80 backdrop-blur-lg border-b border-white/60 shadow-xs">
          <div class="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
            <a href="/" class="flex items-center gap-2.5 min-w-0">
              ${renderAgroPassEmblem({ sizeClass: 'w-9 h-9', roundedClass: 'rounded-xl' })}
              <div class="min-w-0">
                <span class="block text-sm font-bold text-[#143022] leading-tight truncate">AgroPass 360</span>
                <span class="block text-[10px] font-semibold text-emerald-700 leading-tight">Vitrina Certificada</span>
              </div>
            </a>
            <div class="flex items-center gap-2 shrink-0">
              <button
                type="button"
                id="btn-public-emp-cart"
                class="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-white hover:bg-emerald-50 border border-[#1B4332]/25 text-[#1B4332] text-xs font-bold transition cursor-pointer"
              >
                <span>🛒</span>
                <span class="hidden sm:inline">Carrito</span>
                <span id="public-emp-cart-badge" class="${getCartItemCount() > 0 ? '' : 'hidden'} min-w-[18px] h-[18px] px-1 rounded-full bg-[#D4AF37] text-[#143022] text-[10px] font-extrabold inline-flex items-center justify-center">${getCartItemCount()}</span>
              </button>
              <a
                href="/"
                class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#143022] hover:bg-[#1B4332] text-white text-xs font-semibold transition-all duration-200 active:scale-[0.98] whitespace-nowrap"
              >
                <span>${hasActiveUser ? '← Volver al Panel' : 'Acceder al Panel'}</span>
              </a>
            </div>
          </div>
        </header>

        <main class="flex-1 max-w-5xl w-full mx-auto px-4 py-6 space-y-6 view-enter">
          <!-- Tarjeta Comercial de Empresa (Encabezado Centrado con Avatar Circular) -->
          <section class="glass-card rounded-3xl overflow-hidden">
            <div class="h-2 w-full bg-gradient-to-r from-[#0f3d24] via-[#2D6A4F] to-[#d4af37]"></div>
            <div class="p-5 sm:p-7 space-y-5">
              <div class="flex flex-col items-center text-center space-y-3">
                ${
                  empresa.logo_empresa_url && /^https?:\/\//i.test(empresa.logo_empresa_url)
                    ? `<div class="relative shrink-0" style="width: 88px; height: 88px;">
                        <img
                          src="${escapeHtml(empresa.logo_empresa_url)}"
                          alt="Logo de ${escapeHtml(empresa.finca)}"
                          style="width: 88px; height: 88px; border-radius: 50%; object-fit: cover; border: 3px solid #d4af37; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);"
                          class="bg-white"
                          onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
                        />
                        <div
                          style="display: none; width: 88px; height: 88px; border-radius: 50%; border: 3px solid #d4af37; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);"
                          class="bg-gradient-to-br from-[#0f3d24] to-[#2D6A4F] text-white items-center justify-center text-2xl font-bold tracking-wide select-none"
                          aria-label="Emblema de ${escapeHtml(empresa.finca)}"
                        >
                          ${escapeHtml(initials)}
                        </div>
                      </div>`
                    : `<div
                        style="width: 88px; height: 88px; border-radius: 50%; border: 3px solid #d4af37; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);"
                        class="bg-gradient-to-br from-[#0f3d24] to-[#2D6A4F] text-white flex items-center justify-center text-2xl font-bold tracking-wide shrink-0 select-none"
                        aria-label="Emblema de ${escapeHtml(empresa.finca)}"
                      >
                        ${escapeHtml(initials)}
                      </div>`
                }

                <div class="space-y-1.5 max-w-2xl">
                  <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-900 text-[11px] font-semibold">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    <span>Verificado por AgroPass 360</span>
                  </div>
                  <h1 class="text-2xl sm:text-3xl font-bold text-[#143022] tracking-tight break-words">
                    ${escapeHtml(empresa.finca)}
                  </h1>
                  <p class="text-sm sm:text-base font-semibold text-[#1B4332]">
                    📍 ${escapeHtml(empresa.ubicacion || 'Venezuela')}
                  </p>
                  ${
                    empresa.propietario_nombre
                      ? `<p class="text-xs text-[#556159]">${escapeHtml(empresa.propietario_nombre)} · ${escapeHtml(empresa.rol_unidad)}</p>`
                      : ''
                  }
                  ${
                    empresa.descripcion_empresa
                      ? `<p class="text-xs sm:text-sm text-[#3C4B42] pt-1 leading-relaxed">${escapeHtml(empresa.descripcion_empresa)}</p>`
                      : ''
                  }
                </div>
              </div>

              <!-- Botones Directos de Contacto Comercial y Mapa -->
              <div class="grid grid-cols-2 sm:flex sm:flex-wrap sm:justify-center gap-2.5 pt-1">
                ${
                  whatsappHref
                    ? `<a href="${escapeHtml(whatsappHref)}" target="_blank" rel="noopener noreferrer" class="min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-all duration-200 active:scale-[0.98]">
                        <span>💬</span><span>WhatsApp</span>
                      </a>`
                    : ''
                }
                ${
                  telHref
                    ? `<a href="${escapeHtml(telHref)}" class="min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#143022] hover:bg-[#1B4332] text-white text-xs font-bold shadow-sm transition-all duration-200 active:scale-[0.98]">
                        <span>📞</span><span>Llamar</span>
                      </a>`
                    : ''
                }
                ${
                  mailHref
                    ? `<a href="${escapeHtml(mailHref)}" class="min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/85 hover:bg-white border border-[#143022]/15 text-[#143022] text-xs font-bold transition-all duration-200 active:scale-[0.98]">
                        <span>✉️</span><span>Correo</span>
                      </a>`
                    : ''
                }
                ${
                  webHref
                    ? `<a href="${escapeHtml(webHref)}" target="_blank" rel="noopener noreferrer" class="min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#F9EBE4] hover:bg-[#F3DDD1] border border-[#B85D3B]/30 text-[#9C4F32] text-xs font-bold transition-all duration-200 active:scale-[0.98]">
                        <span>🌐</span><span>Sitio Web</span>
                      </a>`
                    : ''
                }
              </div>

              ${
                hasPublicMapCoords
                  ? `
                <div class="pt-3 border-t border-[#143022]/10 space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="text-xs font-bold text-[#143022]">🗺️ Ubicación Georreferenciada (OpenStreetMap)</span>
                    <span class="text-[11px] font-mono text-[#556159]">${(empresa.latitud as number).toFixed(5)}, ${(empresa.longitud as number).toFixed(5)}</span>
                  </div>
                  <div id="public-empresa-minimap" class="w-full h-56 sm:h-64 rounded-2xl overflow-hidden border border-[#143022]/15 z-0"></div>
                </div>
              `
                  : ''
              }
            </div>
          </section>

          <!-- Catálogo Público Pecuario -->
          <section class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-base sm:text-lg font-bold text-[#143022]">Catálogo Pecuario Certificado</h2>
              <span class="text-xs font-mono font-semibold px-2.5 py-1 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${animales.length} activos</span>
            </div>
            ${
              animales.length === 0
                ? `<p class="text-xs sm:text-sm text-[#556159] py-6 text-center rounded-2xl bg-white/60 border border-dashed border-[#143022]/15">
                    Esta unidad aún no ha publicado ejemplares pecuarios en su vitrina pública.
                  </p>`
                : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    ${animales
                      .map(
                        (a) => `
                          <article class="rounded-2xl bg-white/75 border border-white/80 overflow-hidden shadow-xs flex flex-col">
                            ${
                              a.foto_url
                                ? `<div class="p-2 bg-[#0f3d24]/[0.06]">
                                    <img src="${escapeHtml(a.foto_url)}" alt="${escapeHtml(a.nombre || a.identificador_visual)}" class="w-full max-h-[260px] object-contain rounded-2xl bg-[#0f3d24]/[0.06] mx-auto" loading="lazy" />
                                  </div>`
                                : `<div class="w-full h-28 bg-gradient-to-br from-[#0f3d24]/10 via-[#2D6A4F]/10 to-[#B85D3B]/10 flex items-center justify-center text-3xl">🐄</div>`
                            }
                            <div class="p-3.5 space-y-1.5 flex-1">
                              <div class="flex items-center justify-between gap-2">
                                <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(a.especie)}</span>
                                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${a.estado_sanitario === 'APTO' ? 'bg-emerald-500/15 text-emerald-900' : 'bg-amber-500/18 text-amber-900'}">${escapeHtml(a.estado_sanitario)}</span>
                              </div>
                              <h3 class="text-sm font-bold text-[#143022] truncate">${escapeHtml(a.nombre || a.identificador_visual)}</h3>
                              <p class="text-xs text-[#556159]">Raza: <strong class="text-[#1F2421]">${escapeHtml(a.raza)}</strong> · ${escapeHtml(a.proposito)}</p>
                              ${a.peso_actual_kg ? `<p class="text-[11px] font-mono text-[#556159]">Peso ref.: ${a.peso_actual_kg} kg</p>` : ''}
                              ${renderCardPublicPriceHtml(a)}
                            </div>
                            <div class="px-3.5 pb-3.5 space-y-2">
                              ${
                                empresa.seller_owner_id
                                  ? `<button
                                      type="button"
                                      data-public-add-cart-tipo="ANIMAL"
                                      data-public-add-cart-id="${escapeHtml(a.id)}"
                                      class="w-full py-2 px-3 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer"
                                    >🛒 Agregar al Carrito</button>`
                                  : ''
                              }
                              <a href="/v/${encodeURIComponent(a.id)}" class="block text-center text-[11px] font-bold text-[#1B4332] hover:underline">🔍 Ver Pasaporte Certificado</a>
                            </div>
                          </article>
                        `,
                      )
                      .join('')}
                  </div>`
            }
          </section>

          <!-- Catálogo Público Agrícola -->
          <section class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-base sm:text-lg font-bold text-[#143022]">Lotes Agrícolas y Cosechas</h2>
              <span class="text-xs font-mono font-semibold px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">${lotes.length} lotes</span>
            </div>
            ${
              lotes.length === 0
                ? `<p class="text-xs sm:text-sm text-[#556159] py-6 text-center rounded-2xl bg-white/60 border border-dashed border-[#143022]/15">
                    Esta unidad aún no ha publicado lotes agrícolas en su vitrina pública.
                  </p>`
                : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    ${lotes
                      .map(
                        (l) => `
                          <article class="rounded-2xl bg-white/75 border border-white/80 overflow-hidden shadow-xs flex flex-col">
                            ${
                              l.foto_url
                                ? `<div class="p-2 bg-[#0f3d24]/[0.06]">
                                    <img src="${escapeHtml(l.foto_url)}" alt="${escapeHtml(l.rubro)}" class="w-full max-h-[260px] object-contain rounded-2xl bg-[#0f3d24]/[0.06] mx-auto" loading="lazy" />
                                  </div>`
                                : `<div class="w-full h-28 bg-gradient-to-br from-emerald-500/12 via-[#143022]/10 to-amber-500/10 flex items-center justify-center text-3xl">🌾</div>`
                            }
                            <div class="p-3.5 space-y-1.5 flex-1">
                              <div class="flex items-center justify-between gap-2">
                                <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-900">${escapeHtml(l.estado_lote)}</span>
                                <span class="text-[11px] font-mono text-[#556159]">${l.superficie_ha} ha</span>
                              </div>
                              <h3 class="text-sm font-bold text-[#143022] truncate">${escapeHtml(l.rubro)}${l.variedad ? ` (${escapeHtml(l.variedad)})` : ''}</h3>
                              <p class="text-[11px] font-mono text-[#556159]">Lote ${escapeHtml(l.codigo_lote)} · Siembra ${escapeHtml(l.fecha_siembra)}</p>
                              ${renderCardPublicPriceHtml(l)}
                            </div>
                            <div class="px-3.5 pb-3.5 space-y-2">
                              ${
                                empresa.seller_owner_id
                                  ? `<button
                                      type="button"
                                      data-public-add-cart-tipo="LOTE"
                                      data-public-add-cart-id="${escapeHtml(l.id)}"
                                      class="w-full py-2 px-3 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer"
                                    >🛒 Agregar al Carrito</button>`
                                  : ''
                              }
                              <a href="/v/${encodeURIComponent(l.id)}" class="block text-center text-[11px] font-bold text-[#1B4332] hover:underline">🔍 Ver Pasaporte Certificado</a>
                            </div>
                          </article>
                        `,
                      )
                      .join('')}
                  </div>`
            }
          </section>
        </main>

        <div class="max-w-5xl w-full mx-auto px-4 pb-8">
          ${renderInstitutionalFooter('app')}
        </div>
      </div>
    `;

    const updateEmpCartBadge = () => {
      const badge = root.querySelector<HTMLElement>('#public-emp-cart-badge');
      if (!badge) return;
      const cnt = getCartItemCount();
      badge.textContent = String(cnt);
      badge.classList.toggle('hidden', cnt <= 0);
    };

    window.addEventListener('agropass:cart-updated', updateEmpCartBadge);
    root.querySelector('#btn-public-emp-cart')?.addEventListener('click', () => {
      openShoppingCartModal();
    });

    root.querySelectorAll<HTMLButtonElement>('[data-public-add-cart-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tipo = btn.dataset.publicAddCartTipo as 'ANIMAL' | 'LOTE';
        const id = btn.dataset.publicAddCartId || '';
        if (!empresa.seller_owner_id) return;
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
            seller_owner_id: empresa.seller_owner_id,
            seller_finca: empresa.finca,
            seller_phone: empresa.telefono,
            seller_slug: empresa.empresa_slug,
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
            seller_owner_id: empresa.seller_owner_id,
            seller_finca: empresa.finca,
            seller_phone: empresa.telefono,
            seller_slug: empresa.empresa_slug,
          });
        }
        updateEmpCartBadge();
      });
    });

    if (hasPublicMapCoords) {
      const miniMapEl = root.querySelector<HTMLElement>('#public-empresa-minimap');
      if (miniMapEl) {
        mountReadOnlyMiniMap({
          container: miniMapEl,
          lat: empresa.latitud as number,
          lng: empresa.longitud as number,
          popupTitle: escapeHtml(empresa.finca),
          popupSubtitle: escapeHtml(empresa.ubicacion || 'Venezuela'),
        });
      }
    }
  } catch (err) {
    root.innerHTML = `
      <div class="min-h-screen w-full flex items-center justify-center p-6">
        <div class="glass-card rounded-3xl p-6 max-w-md w-full text-center space-y-4 view-enter">
          <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
          <h1 class="text-xl font-bold text-[#143022]">Vitrina no disponible</h1>
          <p class="text-xs sm:text-sm text-[#556159]">${escapeHtml(err instanceof Error ? err.message : 'No se pudo cargar la vitrina solicitada.')}</p>
          <a href="/" class="agro-btn-primary w-full">Ir a AgroPass 360</a>
        </div>
      </div>
    `;
  }
}
