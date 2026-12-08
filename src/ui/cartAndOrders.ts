import {
  appState,
  buildAuthHeaders,
  escapeHtml,
  formatBs,
  formatUsd,
  getActiveSession,
  notifyState,
  pushToast,
} from './state';

export interface CartItem {
  id: string;
  tipo: 'ANIMAL' | 'LOTE';
  quantity: number;
  title: string;
  subtitle?: string;
  foto_url?: string | null;
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public: number;
  seller_owner_id: string;
  seller_finca: string;
  seller_phone?: string | null;
  seller_slug?: string | null;
}

const CART_STORAGE_KEY = 'agropass360.commercial_cart.v1';

type OrderCreatedCallback = (orderId: string) => void;
let orderCreatedHandler: OrderCreatedCallback | null = null;

export function registerOrderCreatedHandler(cb: OrderCreatedCallback): void {
  orderCreatedHandler = cb;
}

export function loadShoppingCart(): CartItem[] {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CartItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          (item.tipo === 'ANIMAL' || item.tipo === 'LOTE') &&
          typeof item.seller_owner_id === 'string' &&
          item.seller_owner_id.trim().length > 0
      )
      .map((item) => {
        const isPublic = Number(item.show_price_public) === 1;
        const parsedPrice =
          isPublic && typeof item.price_usd === 'number' && Number.isFinite(item.price_usd) && item.price_usd > 0
            ? item.price_usd
            : null;
        return {
          ...item,
          quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
          show_price_public: parsedPrice ? 1 : 0,
          price_usd: parsedPrice,
          price_unit: parsedPrice ? item.price_unit || null : null,
        };
      });
  } catch {
    return [];
  }
}

export function saveShoppingCart(items: CartItem[]): void {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent('agropass:cart-updated', { detail: { count: getCartItemCount(items) } }));
  notifyState();
}

export function getCartItemCount(items?: CartItem[]): number {
  const list = items || loadShoppingCart();
  return list.reduce((sum, item) => sum + Math.max(1, Math.round(Number(item.quantity) || 1)), 0);
}

export function addToCart(
  input: Omit<CartItem, 'quantity'> & { quantity?: number }
): CartItem[] {
  const current = loadShoppingCart();
  const isPublic = Number(input.show_price_public) === 1;
  const safePrice =
    isPublic && typeof input.price_usd === 'number' && Number.isFinite(input.price_usd) && input.price_usd > 0
      ? Number(input.price_usd.toFixed(2))
      : null;

  const qtyToAdd = Math.max(1, Math.round(Number(input.quantity) || 1));
  const idx = current.findIndex((x) => x.tipo === input.tipo && x.id === input.id);

  if (idx >= 0) {
    current[idx] = {
      ...current[idx],
      ...input,
      quantity: current[idx].quantity + qtyToAdd,
      show_price_public: safePrice ? 1 : 0,
      price_usd: safePrice,
      price_unit: safePrice ? input.price_unit || null : null,
    };
  } else {
    current.push({
      ...input,
      quantity: qtyToAdd,
      show_price_public: safePrice ? 1 : 0,
      price_usd: safePrice,
      price_unit: safePrice ? input.price_unit || null : null,
    });
  }

  saveShoppingCart(current);
  pushToast(`"${input.title}" agregado al carrito (${input.seller_finca}).`, 'success', 2600);
  return current;
}

export function updateCartItemQty(tipo: 'ANIMAL' | 'LOTE', id: string, quantity: number): CartItem[] {
  const current = loadShoppingCart();
  const nextQty = Math.max(1, Math.round(Number(quantity) || 1));
  const updated = current.map((item) =>
    item.tipo === tipo && item.id === id ? { ...item, quantity: nextQty } : item
  );
  saveShoppingCart(updated);
  return updated;
}

export function removeFromCart(tipo: 'ANIMAL' | 'LOTE', id: string): CartItem[] {
  const updated = loadShoppingCart().filter((item) => !(item.tipo === tipo && item.id === id));
  saveShoppingCart(updated);
  return updated;
}

export function clearSellerFromCart(sellerOwnerId: string): CartItem[] {
  const updated = loadShoppingCart().filter((item) => item.seller_owner_id !== sellerOwnerId);
  saveShoppingCart(updated);
  return updated;
}

interface SellerGroup {
  seller_owner_id: string;
  seller_finca: string;
  seller_phone: string | null;
  seller_slug: string | null;
  items: CartItem[];
  publicSubtotalUsd: number;
  hasNegotiableItems: boolean;
}

function groupCartBySeller(items: CartItem[]): SellerGroup[] {
  const map = new Map<string, SellerGroup>();
  for (const item of items) {
    const existing = map.get(item.seller_owner_id);
    const hasPublicPrice = item.show_price_public === 1 && typeof item.price_usd === 'number' && item.price_usd > 0;
    const lineUsd = hasPublicPrice ? Number(item.price_usd) * item.quantity : 0;

    if (!existing) {
      map.set(item.seller_owner_id, {
        seller_owner_id: item.seller_owner_id,
        seller_finca: item.seller_finca || 'Finca Productora',
        seller_phone: item.seller_phone || null,
        seller_slug: item.seller_slug || null,
        items: [item],
        publicSubtotalUsd: lineUsd,
        hasNegotiableItems: !hasPublicPrice,
      });
    } else {
      existing.items.push(item);
      existing.publicSubtotalUsd += lineUsd;
      if (!hasPublicPrice) existing.hasNegotiableItems = true;
    }
  }
  return Array.from(map.values());
}

export function openShoppingCartModal(): void {
  const existing = document.getElementById('agropass-cart-modal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'agropass-cart-modal';
  overlay.className =
    'fixed inset-0 z-[80] flex items-center justify-center bg-[#0C1D14]/65 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto';

  const closeModal = () => {
    overlay.remove();
  };

  const renderContent = () => {
    const cart = loadShoppingCart();
    const groups = groupCartBySeller(cart);
    const activeSession = appState.currentSession || getActiveSession();
    const isAuthenticated = Boolean(activeSession?.credentialId);
    const defaultPhone = activeSession?.telefono || '';

    overlay.innerHTML = `
      <div class="w-full max-w-3xl my-auto rounded-3xl bg-[#F8FAF7] border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
        <div class="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-[#143022] to-[#1B4332] text-white shrink-0">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center text-lg">
              🛒
            </div>
            <div>
              <h2 class="font-display font-bold text-base sm:text-lg leading-tight">Carrito Comercial AgroPass</h2>
              <p class="text-xs text-emerald-100/80">
                ${cart.length === 0 ? 'Sin productos seleccionados' : `${getCartItemCount(cart)} unidad(es) en ${groups.length} finca(s) / empresa(s)`}
              </p>
            </div>
          </div>
          <button type="button" data-cart-close class="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer" aria-label="Cerrar carrito">
            ✕
          </button>
        </div>

        <div class="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          ${
            !isAuthenticated && cart.length > 0
              ? `<div class="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                  <span>Inicia sesión como <strong>Comprador</strong> o <strong>Productor</strong> para enviar solicitudes de acuerdo y rastrear tus órdenes. Tu carrito queda guardado.</span>
                  <a href="/" class="px-3 py-1.5 rounded-lg bg-[#1B4332] text-white font-bold shrink-0">Entrar / Registrarse</a>
                </div>`
              : ''
          }
          ${
            cart.length === 0
              ? `<div class="py-12 text-center space-y-3">
                  <div class="text-4xl">🌾</div>
                  <h3 class="font-display font-bold text-[#143022] text-lg">Tu carrito comercial está vacío</h3>
                  <p class="text-sm text-[#5C645E] max-w-md mx-auto">
                    Explora la Vitrina Pública o escanea un pasaporte QR/NFC para agregar ejemplares y lotes verificados sin comisiones ni intermediarios.
                  </p>
                  <button type="button" data-cart-browse class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-sm font-semibold transition cursor-pointer">
                    Explorar Vitrina Pública
                  </button>
                </div>`
              : groups
                  .map(
                    (group) => `
                  <section class="rounded-2xl bg-white border border-stone-200/90 shadow-sm overflow-hidden" data-seller-group="${escapeHtml(group.seller_owner_id)}">
                    <div class="px-4 py-3 bg-[#F3F7F4] border-b border-stone-200/80 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span class="text-[11px] font-bold uppercase tracking-wider text-[#2D6A4F]">Oferente Verificado</span>
                        <h3 class="font-display font-bold text-[#143022] text-base">${escapeHtml(group.seller_finca)}</h3>
                      </div>
                      <button type="button" data-clear-seller="${escapeHtml(group.seller_owner_id)}" class="text-xs font-semibold text-rose-700 hover:underline cursor-pointer">
                        Vaciar grupo
                      </button>
                    </div>

                    <div class="divide-y divide-stone-100">
                      ${group.items
                        .map((item) => {
                          const hasPublic =
                            item.show_price_public === 1 &&
                            typeof item.price_usd === 'number' &&
                            item.price_usd > 0;
                          const lineUsd = hasPublic ? Number(item.price_usd) * item.quantity : 0;
                          return `
                            <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div class="flex items-center gap-3 min-w-0">
                                ${
                                  item.foto_url
                                    ? `<img src="${escapeHtml(item.foto_url)}" alt="${escapeHtml(item.title)}" class="w-14 h-14 rounded-xl object-cover border border-stone-200 shrink-0" />`
                                    : `<div class="w-14 h-14 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-xl shrink-0">${item.tipo === 'ANIMAL' ? '🐄' : '🌱'}</div>`
                                }
                                <div class="min-w-0">
                                  <div class="flex items-center gap-1.5">
                                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${item.tipo === 'ANIMAL' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}">
                                      ${item.tipo === 'ANIMAL' ? 'PECUARIO' : 'AGRÍCOLA'}
                                    </span>
                                  </div>
                                  <p class="font-bold text-sm text-[#143022] truncate">${escapeHtml(item.title)}</p>
                                  ${item.subtitle ? `<p class="text-xs text-[#5C645E] truncate">${escapeHtml(item.subtitle)}</p>` : ''}
                                  ${
                                    hasPublic
                                      ? `<p class="text-xs font-semibold text-[#1B4332] mt-0.5">
                                          ${formatUsd(Number(item.price_usd))}${item.price_unit ? ` ${escapeHtml(item.price_unit)}` : ''}
                                          <span class="text-[#5C645E] font-normal">· ${formatBs(lineUsd, appState.bcvRate)}</span>
                                        </p>`
                                      : `<p class="text-xs font-semibold text-amber-800 mt-0.5">Precio a convenir con la finca</p>`
                                  }
                                </div>
                              </div>

                              <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                                <div class="inline-flex items-center rounded-xl border border-stone-300 bg-stone-50 overflow-hidden">
                                  <button type="button" data-qty-minus data-tipo="${item.tipo}" data-id="${escapeHtml(item.id)}" class="px-2.5 py-1.5 text-sm font-bold text-[#143022] hover:bg-stone-200 cursor-pointer">−</button>
                                  <input type="number" min="1" value="${item.quantity}" data-qty-input data-tipo="${item.tipo}" data-id="${escapeHtml(item.id)}" class="w-12 text-center text-xs font-bold bg-white py-1.5 border-x border-stone-200 focus:outline-none" />
                                  <button type="button" data-qty-plus data-tipo="${item.tipo}" data-id="${escapeHtml(item.id)}" class="px-2.5 py-1.5 text-sm font-bold text-[#143022] hover:bg-stone-200 cursor-pointer">+</button>
                                </div>
                                <button type="button" data-remove-item data-tipo="${item.tipo}" data-id="${escapeHtml(item.id)}" class="p-2 rounded-xl text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer" title="Quitar del carrito">
                                  🗑️
                                </button>
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>

                    <form class="p-4 bg-[#FAFCFA] border-t border-stone-200/80 space-y-3" data-create-order-form="${escapeHtml(group.seller_owner_id)}">
                      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span class="font-semibold text-[#5C645E]">Resumen Referencial del Grupo:</span>
                        <span class="font-bold text-[#143022] text-sm">
                          ${
                            group.publicSubtotalUsd > 0
                              ? `${formatUsd(group.publicSubtotalUsd)} (${formatBs(group.publicSubtotalUsd, appState.bcvRate)})${group.hasNegotiableItems ? ' + ítems a convenir' : ''}`
                              : 'Monto total a convenir directamente'
                          }
                        </span>
                      </div>

                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label class="block text-[11px] font-semibold text-[#5C645E] mb-1">Modalidad de Entrega</label>
                          <select name="delivery_method" class="agro-input text-xs py-2">
                            <option value="RETIRO_EN_FINCA">Retiro en Finca / Agroindustria</option>
                            <option value="ENVIO_COORDINADO">Envío / Flete Coordinado</option>
                          </select>
                        </div>
                        <div>
                          <label class="block text-[11px] font-semibold text-[#5C645E] mb-1">Teléfono / WhatsApp de Contacto</label>
                          <input type="text" name="buyer_phone" value="${escapeHtml(defaultPhone)}" placeholder="+58 412-0000000" class="agro-input text-xs py-2" />
                        </div>
                      </div>

                      <div>
                        <label class="block text-[11px] font-semibold text-[#5C645E] mb-1">Dirección de Entrega / Referencia (opcional para retiro)</label>
                        <input type="text" name="delivery_address" placeholder="Ej. Sector Las Palmas, Barinas o punto de encuentro" class="agro-input text-xs py-2" />
                      </div>

                      <div>
                        <label class="block text-[11px] font-semibold text-[#5C645E] mb-1">Mensaje inicial para ${escapeHtml(group.seller_finca)} (opcional)</label>
                        <input type="text" name="initial_message" placeholder="Ej. Hola, me interesa coordinar disponibilidad y precio de estos registros" class="agro-input text-xs py-2" />
                      </div>

                      <div class="flex items-center justify-end pt-1">
                        <button type="submit" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs sm:text-sm font-bold shadow-sm transition cursor-pointer flex items-center justify-center gap-2">
                          <span>🤝 Iniciar Acuerdo con Finca / Empresa</span>
                        </button>
                      </div>
                    </form>
                  </section>
                `
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    overlay.querySelector('[data-cart-close]')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) closeModal();
    });

    overlay.querySelector('[data-cart-browse]')?.addEventListener('click', () => {
      closeModal();
      appState.activeTab = 'vitrina';
      notifyState();
    });

    overlay.querySelectorAll<HTMLButtonElement>('[data-clear-seller]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sellerId = btn.dataset.clearSeller;
        if (!sellerId) return;
        clearSellerFromCart(sellerId);
        renderContent();
      });
    });

    overlay.querySelectorAll<HTMLButtonElement>('[data-qty-minus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tipo = btn.dataset.tipo as 'ANIMAL' | 'LOTE';
        const id = btn.dataset.id || '';
        const item = loadShoppingCart().find((x) => x.tipo === tipo && x.id === id);
        if (!item) return;
        updateCartItemQty(tipo, id, Math.max(1, item.quantity - 1));
        renderContent();
      });
    });

    overlay.querySelectorAll<HTMLButtonElement>('[data-qty-plus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tipo = btn.dataset.tipo as 'ANIMAL' | 'LOTE';
        const id = btn.dataset.id || '';
        const item = loadShoppingCart().find((x) => x.tipo === tipo && x.id === id);
        if (!item) return;
        updateCartItemQty(tipo, id, item.quantity + 1);
        renderContent();
      });
    });

    overlay.querySelectorAll<HTMLInputElement>('[data-qty-input]').forEach((input) => {
      input.addEventListener('change', () => {
        const tipo = input.dataset.tipo as 'ANIMAL' | 'LOTE';
        const id = input.dataset.id || '';
        const qty = Math.max(1, Number.parseInt(input.value || '1', 10) || 1);
        updateCartItemQty(tipo, id, qty);
        renderContent();
      });
    });

    overlay.querySelectorAll<HTMLButtonElement>('[data-remove-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tipo = btn.dataset.tipo as 'ANIMAL' | 'LOTE';
        const id = btn.dataset.id || '';
        removeFromCart(tipo, id);
        renderContent();
      });
    });

    overlay.querySelectorAll<HTMLFormElement>('[data-create-order-form]').forEach((form) => {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const sellerOwnerId = form.dataset.createOrderForm || '';
        const session = appState.currentSession || getActiveSession();
        if (!session?.credentialId) {
          pushToast('Inicia sesión primero para enviar la solicitud de acuerdo.', 'warning', 4000);
          return;
        }

        const currentCart = loadShoppingCart();
        const sellerItems = currentCart.filter((x) => x.seller_owner_id === sellerOwnerId);
        if (sellerItems.length === 0) {
          pushToast('No hay ítems en este grupo.', 'warning');
          return;
        }

        const fd = new FormData(form);
        const deliveryMethod = String(fd.get('delivery_method') || 'RETIRO_EN_FINCA');
        const buyerPhone = String(fd.get('buyer_phone') || '').trim();
        const deliveryAddress = String(fd.get('delivery_address') || '').trim();
        const initialMessage = String(fd.get('initial_message') || '').trim();

        const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Creando solicitud de acuerdo...';
        }

        try {
          const resp = await fetch('/api/ordenes', {
            method: 'POST',
            headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              action: 'create_order',
              seller_owner_id: sellerOwnerId,
              buyer_phone: buyerPhone || null,
              delivery_method: deliveryMethod,
              delivery_address: deliveryAddress || null,
              initial_message: initialMessage || null,
              items: sellerItems.map((it) => ({
                tipo: it.tipo,
                id: it.id,
                quantity: it.quantity,
                title: it.title,
                subtitle: it.subtitle || null,
                foto_url: it.foto_url || null,
              })),
            }),
          });

          const data = await resp.json();
          if (!resp.ok || !data?.ok || !data?.order?.id) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
          }

          clearSellerFromCart(sellerOwnerId);
          closeModal();
          pushToast(`Orden ${data.order.order_code} creada correctamente.`, 'success', 3500);

          if (orderCreatedHandler) {
            orderCreatedHandler(data.order.id);
          }
          appState.activeTab = 'ordenes';
          notifyState();
          if (
            window.location.pathname.startsWith('/v/') ||
            window.location.pathname.startsWith('/empresa/')
          ) {
            try {
              sessionStorage.setItem('agropass360.pending_order_id', String(data.order.id));
            } catch {
              // ignore storage errors
            }
            window.location.assign('/');
          }
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : 'No se pudo iniciar el acuerdo.',
            'error',
            4500
          );
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = '🤝 Iniciar Acuerdo con Finca / Empresa';
          }
        }
      });
    });
  };

  renderContent();
  document.body.appendChild(overlay);
}
