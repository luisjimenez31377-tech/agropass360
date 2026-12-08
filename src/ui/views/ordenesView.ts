import {
  appState,
  buildAuthHeaders,
  escapeHtml,
  formatBs,
  formatUsd,
  isCompradorSession,
  notifyState,
  pushToast,
} from '../state';
import { registerOrderCreatedHandler } from '../cartAndOrders';

export type OrderTrackingStep =
  | 'SOLICITADA'
  | 'ACORDADA'
  | 'EN_CAMINO'
  | 'ENTREGADA'
  | 'CANCELADA';

export interface OrderItemPayload {
  tipo: 'ANIMAL' | 'LOTE';
  id: string;
  quantity: number;
  title: string;
  subtitle?: string | null;
  foto_url?: string | null;
  unit_price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
}

export interface CommercialOrderRecord {
  id: string;
  order_code: string;
  buyer_id: string;
  buyer_name: string;
  buyer_phone: string | null;
  seller_owner_id: string;
  seller_finca: string | null;
  seller_phone: string | null;
  seller_slug: string | null;
  items_json: string;
  items?: OrderItemPayload[];
  agreed_amount_usd: number;
  shipping_cost_usd: number;
  delivery_method: 'RETIRO_EN_FINCA' | 'ENVIO_COORDINADO';
  delivery_address: string | null;
  tracking_step: OrderTrackingStep;
  created_at: string;
  updated_at: string;
  viewer_role?: 'COMPRADOR' | 'VENDEDOR';
}

export interface OrderMessageRecord {
  id: string;
  order_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  message: string;
  created_at: string;
}

let activeSelectedOrderId: string | null = (() => {
  try {
    const pending = sessionStorage.getItem('agropass360.pending_order_id');
    if (pending) {
      sessionStorage.removeItem('agropass360.pending_order_id');
      appState.activeTab = 'ordenes';
      return pending;
    }
  } catch {
    // ignore storage errors
  }
  return null;
})();
interface ReceivedSharedGuide {
  id: string;
  passport_id: string;
  passport_tipo: string;
  passport_title: string;
  passport_subtitle: string | null;
  public_url: string;
  sender_name: string;
  sender_email: string;
  note: string | null;
  status: string;
  created_at: string;
}

let cachedOrders: CommercialOrderRecord[] = [];
let cachedReceivedGuides: ReceivedSharedGuide[] = [];
let cachedDetailOrder: CommercialOrderRecord | null = null;
let cachedMessages: OrderMessageRecord[] = [];
let cachedViewerRole: 'COMPRADOR' | 'VENDEDOR' | null = null;
let lastLoadedSessionKey = '';
let isFetching = false;

export function setSelectedOrderId(orderId: string | null): void {
  activeSelectedOrderId = orderId;
  cachedDetailOrder = null;
  cachedMessages = [];
  cachedViewerRole = null;
}

registerOrderCreatedHandler((orderId) => {
  setSelectedOrderId(orderId);
  lastLoadedSessionKey = '';
});

function parseOrderItems(order: CommercialOrderRecord): OrderItemPayload[] {
  if (Array.isArray(order.items)) return order.items;
  try {
    const parsed = JSON.parse(order.items_json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getTrackingBadge(step: OrderTrackingStep, deliveryMethod: string): {
  label: string;
  cls: string;
} {
  switch (step) {
    case 'SOLICITADA':
      return { label: 'Solicitada', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
    case 'ACORDADA':
      return { label: 'Acordada', cls: 'bg-blue-100 text-blue-800 border-blue-200' };
    case 'EN_CAMINO':
      return {
        label: deliveryMethod === 'RETIRO_EN_FINCA' ? 'Listo para Retiro' : 'En Tránsito',
        cls: 'bg-indigo-100 text-indigo-800 border-indigo-200',
      };
    case 'ENTREGADA':
      return { label: 'Entregada', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
    case 'CANCELADA':
      return { label: 'Cancelada', cls: 'bg-rose-100 text-rose-800 border-rose-200' };
  }
}

function renderCasheaStepper(step: OrderTrackingStep, deliveryMethod: string): string {
  if (step === 'CANCELADA') {
    return `
      <div class="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center gap-3">
        <span class="text-xl">⛔</span>
        <div>
          <p class="text-sm font-bold text-rose-900">Orden Cancelada</p>
          <p class="text-xs text-rose-700">Este acuerdo fue cancelado y no requiere más acciones.</p>
        </div>
      </div>
    `;
  }

  const steps: Array<{ key: OrderTrackingStep; title: string; subtitle: string }> = [
    { key: 'SOLICITADA', title: 'Solicitada', subtitle: 'Pedido enviado' },
    { key: 'ACORDADA', title: 'Acordada', subtitle: 'Monto y entrega listos' },
    {
      key: 'EN_CAMINO',
      title: deliveryMethod === 'RETIRO_EN_FINCA' ? 'Listo para Retiro' : 'En Tránsito',
      subtitle: deliveryMethod === 'RETIRO_EN_FINCA' ? 'Esperando en finca' : 'Flete despachado',
    },
    { key: 'ENTREGADA', title: 'Entregada', subtitle: 'Acuerdo completado' },
  ];

  const activeIndex = steps.findIndex((s) => s.key === step);

  return `
    <div class="rounded-2xl bg-white border border-stone-200/90 p-4 sm:p-5 shadow-sm">
      <div class="flex items-center justify-between mb-4">
        <span class="text-xs font-bold uppercase tracking-wider text-[#2D6A4F]">Rastreo Visual del Acuerdo</span>
        <span class="text-xs font-semibold text-[#5C645E]">Paso ${Math.max(1, activeIndex + 1)} de 4</span>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 relative">
        ${steps
          .map((item, idx) => {
            const done = idx <= activeIndex;
            const isCurrent = idx === activeIndex;
            return `
              <div class="flex flex-col items-start sm:items-center text-left sm:text-center gap-1.5 p-2.5 rounded-xl border ${
                isCurrent
                  ? 'border-[#1B4332] bg-emerald-50/70'
                  : done
                    ? 'border-emerald-200 bg-emerald-50/30'
                    : 'border-stone-200 bg-stone-50/60 opacity-75'
              }">
                <div class="flex items-center gap-2">
                  <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                    done
                      ? 'bg-[#1B4332] text-white shadow-sm'
                      : 'bg-stone-200 text-stone-600'
                  }">
                    ${done ? '✓' : idx + 1}
                  </span>
                  <span class="text-xs font-bold text-[#143022]">${escapeHtml(item.title)}</span>
                </div>
                <span class="text-[11px] text-[#5C645E]">${escapeHtml(item.subtitle)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function buildWhatsAppUrl(order: CommercialOrderRecord, viewerRole: 'COMPRADOR' | 'VENDEDOR'): string | null {
  const targetPhone = viewerRole === 'COMPRADOR' ? order.seller_phone : order.buyer_phone;
  if (!targetPhone) return null;
  let digits = targetPhone.replace(/[^0-9]/g, '');
  if (digits.startsWith('0') && digits.length === 11) {
    digits = `58${digits.slice(1)}`;
  }
  if (digits.length < 8) return null;

  const items = parseOrderItems(order);
  const summaryLines = items.slice(0, 4).map((i) => `• ${i.quantity}x ${i.title}`).join('\n');
  const totalUsd = Number(order.agreed_amount_usd || 0) + Number(order.shipping_cost_usd || 0);
  const amountLine =
    totalUsd > 0
      ? `Monto acordado: ${formatUsd(totalUsd)} (${formatBs(totalUsd, appState.bcvRate)})`
      : 'Monto: Por convenir';

  const text = `Hola, te escribo desde AgroPass 360 respecto a la orden *${order.order_code}*.\n${summaryLines}\n${amountLine}\nModalidad: ${
    order.delivery_method === 'RETIRO_EN_FINCA' ? 'Retiro en finca' : 'Envío coordinado'
  }.`;

  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

async function fetchOrdersList(container: HTMLElement): Promise<void> {
  const session = appState.currentSession;
  if (!session?.credentialId || isFetching) return;
  isFetching = true;
  try {
    const scope = isCompradorSession() ? 'buyer' : 'all';
    const [resp, guidesResp] = await Promise.all([
      fetch(`/api/ordenes?scope=${scope}`, {
        headers: buildAuthHeaders(session),
      }),
      fetch('/api/ordenes?guides=1', {
        headers: buildAuthHeaders(session),
      }),
    ]);
    const data = await resp.json();
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    cachedOrders = Array.isArray(data.orders) ? data.orders : [];
    if (guidesResp.ok) {
      const gData = await guidesResp.json();
      cachedReceivedGuides = Array.isArray(gData?.received) ? gData.received : [];
    }
    lastLoadedSessionKey = `${session.credentialId}:${scope}`;
  } catch (err) {
    pushToast(err instanceof Error ? err.message : 'Error cargando órdenes.', 'error');
  } finally {
    isFetching = false;
    if (container.isConnected && appState.activeTab === 'ordenes') {
      paintOrdenesView(container);
    }
  }
}

async function fetchOrderDetail(orderId: string, container: HTMLElement): Promise<void> {
  const session = appState.currentSession;
  if (!session?.credentialId || isFetching) return;
  isFetching = true;
  try {
    const resp = await fetch(`/api/ordenes?id=${encodeURIComponent(orderId)}`, {
      headers: buildAuthHeaders(session),
    });
    const data = await resp.json();
    if (!resp.ok || !data?.ok || !data?.order) {
      throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    cachedDetailOrder = data.order;
    cachedMessages = Array.isArray(data.messages) ? data.messages : [];
    cachedViewerRole = data.viewer_role || data.order.viewer_role || 'COMPRADOR';
  } catch (err) {
    pushToast(err instanceof Error ? err.message : 'No se pudo cargar el detalle de la orden.', 'error');
    activeSelectedOrderId = null;
  } finally {
    isFetching = false;
    if (container.isConnected && appState.activeTab === 'ordenes') {
      paintOrdenesView(container);
    }
  }
}

function paintDetailView(container: HTMLElement, order: CommercialOrderRecord): void {
  const session = appState.currentSession;
  const viewerRole: 'COMPRADOR' | 'VENDEDOR' =
    cachedViewerRole ||
    order.viewer_role ||
    (session?.credentialId === order.buyer_id ? 'COMPRADOR' : 'VENDEDOR');

  const items = parseOrderItems(order);
  const isSolicitada = order.tracking_step === 'SOLICITADA';
  const isTerminal = order.tracking_step === 'ENTREGADA' || order.tracking_step === 'CANCELADA';
  const totalAgreed = Number(order.agreed_amount_usd || 0) + Number(order.shipping_cost_usd || 0);
  const waUrl = buildWhatsAppUrl(order, viewerRole);
  const badge = getTrackingBadge(order.tracking_step, order.delivery_method);

  container.innerHTML = `
    <div class="max-w-5xl mx-auto space-y-5 pb-8">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <button type="button" id="btn-back-orders" class="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-[#143022] hover:bg-stone-50 transition cursor-pointer">
          ← Volver a Órdenes
        </button>
        <div class="flex items-center gap-2">
          <button type="button" id="btn-refresh-order-detail" class="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-xs font-semibold text-[#1B4332] hover:bg-emerald-50 transition cursor-pointer">
            ↻ Actualizar
          </button>
          ${
            waUrl
              ? `<a href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1EB956] text-white text-xs font-bold shadow-sm transition">
                  💬 Contactar ${viewerRole === 'COMPRADOR' ? 'Finca' : 'Comprador'} por WhatsApp
                </a>`
              : ''
          }
        </div>
      </div>

      <div class="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-mono font-bold text-sm text-[#1B4332] bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
              ${escapeHtml(order.order_code)}
            </span>
            <span class="px-2.5 py-1 rounded-full text-xs font-bold border ${badge.cls}">
              ${escapeHtml(badge.label)}
            </span>
            <span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-stone-100 text-stone-700">
              Tu rol: ${viewerRole === 'COMPRADOR' ? 'Comprador' : 'Finca / Vendedor'}
            </span>
          </div>
          <h2 class="font-display font-bold text-lg sm:text-xl text-[#143022] mt-2">
            ${
              viewerRole === 'COMPRADOR'
                ? `Acuerdo con ${escapeHtml(order.seller_finca || 'Finca Productora')}`
                : `Solicitud de ${escapeHtml(order.buyer_name)}`
            }
          </h2>
          <p class="text-xs text-[#5C645E] mt-0.5">
            ${viewerRole === 'VENDEDOR' && order.buyer_phone ? `Tel. comprador: ${escapeHtml(order.buyer_phone)} · ` : ''}
            ${viewerRole === 'COMPRADOR' && order.seller_phone ? `Tel. finca: ${escapeHtml(order.seller_phone)} · ` : ''}
            Actualizada: ${new Date(order.updated_at).toLocaleString('es-VE')}
          </p>
        </div>

        <div class="text-left sm:text-right">
          <span class="text-[11px] font-semibold uppercase tracking-wide text-[#5C645E]">Total Acordado (Prod. + Envío)</span>
          <p class="font-display font-bold text-2xl text-[#143022]">
            ${totalAgreed > 0 ? formatUsd(totalAgreed) : 'Por convenir'}
          </p>
          ${totalAgreed > 0 ? `<p class="text-xs font-mono text-[#2D6A4F]">${formatBs(totalAgreed, appState.bcvRate)}</p>` : ''}
        </div>
      </div>

      ${renderCasheaStepper(order.tracking_step, order.delivery_method)}

      ${
        !isTerminal
          ? `<div class="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div class="text-xs text-[#143022]">
                <strong>Acciones de Estado del Acuerdo:</strong>
                <span class="text-[#5C645E] ml-1">Sin pasarelas ni comisiones; actualicen el progreso conforme coordinen entrega y pago directo.</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                ${
                  viewerRole === 'VENDEDOR' && order.tracking_step === 'SOLICITADA'
                    ? `<button type="button" data-step-action="ACORDADA" class="px-3.5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold cursor-pointer">✓ Confirmar Acuerdo</button>`
                    : ''
                }
                ${
                  viewerRole === 'VENDEDOR' && (order.tracking_step === 'SOLICITADA' || order.tracking_step === 'ACORDADA')
                    ? `<button type="button" data-step-action="EN_CAMINO" class="px-3.5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold cursor-pointer">${order.delivery_method === 'RETIRO_EN_FINCA' ? '📦 Marcar Listo para Retiro' : '🚚 Marcar En Tránsito'}</button>`
                    : ''
                }
                ${
                  order.tracking_step === 'EN_CAMINO' || (viewerRole === 'VENDEDOR' && order.tracking_step === 'ACORDADA')
                    ? `<button type="button" data-step-action="ENTREGADA" class="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer">🎉 Marcar Entregada</button>`
                    : ''
                }
                ${
                  order.tracking_step === 'SOLICITADA' || order.tracking_step === 'ACORDADA'
                    ? `<button type="button" data-step-action="CANCELADA" class="px-3 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer">Cancelar</button>`
                    : ''
                }
              </div>
            </div>`
          : ''
      }

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-7 space-y-5">
          <!-- Productos del Acuerdo -->
          <div class="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="font-display font-bold text-[#143022] text-base">Ejemplares / Lotes Solicitados</h3>
              ${
                isSolicitada
                  ? `<span class="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">Cantidades editables</span>`
                  : `<span class="text-[11px] text-[#5C645E]">Cantidades cerradas</span>`
              }
            </div>
            <div class="divide-y divide-stone-100">
              ${items
                .map((it, idx) => {
                  const hasPublicPrice =
                    it.show_price_public === 1 &&
                    typeof it.unit_price_usd === 'number' &&
                    it.unit_price_usd > 0;
                  return `
                    <div class="py-3 flex items-start justify-between gap-3">
                      <div class="flex items-start gap-3 min-w-0 flex-1">
                        ${
                          it.foto_url
                            ? `<img src="${escapeHtml(it.foto_url)}" alt="${escapeHtml(it.title)}" class="w-12 h-12 rounded-xl object-cover border border-stone-200 shrink-0" />`
                            : `<div class="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-lg shrink-0">${it.tipo === 'ANIMAL' ? '🐄' : '🌱'}</div>`
                        }
                        <div class="flex flex-col min-w-0 flex-1 gap-0.5">
                          <p class="font-bold text-sm text-[#143022] truncate">${escapeHtml(it.title)}</p>
                          ${it.subtitle ? `<p class="text-xs text-[#5C645E] truncate">${escapeHtml(it.subtitle)}</p>` : ''}
                          <p class="text-xs font-semibold ${hasPublicPrice ? 'text-[#1B4332]' : 'text-amber-800'}">
                            ${
                              hasPublicPrice
                                ? `Ref: ${formatUsd(Number(it.unit_price_usd))}${it.price_unit ? ` ${escapeHtml(it.price_unit)}` : ''}`
                                : 'Precio a convenir'
                            }
                          </p>
                        </div>
                      </div>
                      <div class="w-20 shrink-0 flex flex-col items-end gap-1">
                        ${
                          isSolicitada
                            ? `<label class="text-[10px] font-semibold uppercase tracking-wide text-[#5C645E]">Cant.</label>
                               <input type="number" min="1" value="${it.quantity}" data-edit-item-qty="${idx}" class="w-full agro-input text-xs text-center py-1.5 font-bold" />`
                            : `<span class="px-2.5 py-1 rounded-lg bg-stone-100 text-xs font-bold text-[#143022]">x${it.quantity}</span>`
                        }
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>

          <!-- Formulario de Monto y Entrega -->
          <form id="form-update-order-agreement" class="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-4">
            <h3 class="font-display font-bold text-[#143022] text-base">Acuerdo de Monto y Logística</h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Monto Acordado ($ USD)</label>
                <input type="number" step="0.01" min="0" name="agreed_amount_usd" id="input-agreed-usd" value="${Number(order.agreed_amount_usd || 0)}" ${isTerminal ? 'disabled' : ''} class="agro-input font-mono text-sm" />
                <p id="preview-agreed-bs" class="text-[11px] text-[#2D6A4F] font-mono mt-1">${formatBs(Number(order.agreed_amount_usd || 0), appState.bcvRate)}</p>
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Costo de Envío / Flete ($ USD)</label>
                <input type="number" step="0.01" min="0" name="shipping_cost_usd" id="input-shipping-usd" value="${Number(order.shipping_cost_usd || 0)}" ${isTerminal ? 'disabled' : ''} class="agro-input font-mono text-sm" />
                <p id="preview-shipping-bs" class="text-[11px] text-[#5C645E] font-mono mt-1">${formatBs(Number(order.shipping_cost_usd || 0), appState.bcvRate)}</p>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Modalidad de Entrega</label>
                <select name="delivery_method" ${isTerminal ? 'disabled' : ''} class="agro-input text-xs">
                  <option value="RETIRO_EN_FINCA" ${order.delivery_method === 'RETIRO_EN_FINCA' ? 'selected' : ''}>Retiro en Finca / Agroindustria</option>
                  <option value="ENVIO_COORDINADO" ${order.delivery_method === 'ENVIO_COORDINADO' ? 'selected' : ''}>Envío / Flete Coordinado</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Dirección o Punto de Entrega</label>
                <input type="text" name="delivery_address" value="${escapeHtml(order.delivery_address || '')}" ${isTerminal ? 'disabled' : ''} placeholder="Ciudad, sector o finca" class="agro-input text-xs" />
              </div>
            </div>

            ${
              !isTerminal
                ? `<div class="flex justify-end">
                    <button type="submit" class="px-5 py-2.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold shadow-sm transition cursor-pointer">
                      Guardar Cambios del Acuerdo
                    </button>
                  </div>`
                : ''
            }
          </form>
        </div>

        <!-- Canal de Comunicación Interno -->
        <div class="lg:col-span-5 flex flex-col rounded-3xl bg-white border border-stone-200 shadow-sm overflow-hidden max-h-[640px]">
          <div class="px-5 py-3.5 bg-[#F3F7F4] border-b border-stone-200 flex items-center justify-between">
            <div>
              <h3 class="font-display font-bold text-[#143022] text-sm">Canal de Comunicación Interno</h3>
              <p class="text-[11px] text-[#5C645E]">Mensajes e historial del acuerdo</p>
            </div>
            <span class="text-xs font-mono text-[#2D6A4F]">${cachedMessages.length} msg</span>
          </div>

          <div id="order-messages-feed" class="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFCFA]">
            ${
              cachedMessages.length === 0
                ? `<p class="text-xs text-[#5C645E] text-center py-8">Sin mensajes aún. Escribe para coordinar detalles de entrega o precio.</p>`
                : cachedMessages
                    .map((msg) => {
                      const isMine = msg.sender_id === session?.credentialId;
                      const isSystem = msg.sender_role === 'SISTEMA';
                      if (isSystem) {
                        return `
                          <div class="text-center">
                            <span class="inline-block px-3 py-1 rounded-full bg-stone-100 border border-stone-200 text-[11px] text-[#5C645E]">
                              ${escapeHtml(msg.message)}
                            </span>
                          </div>
                        `;
                      }
                      return `
                        <div class="flex flex-col ${isMine ? 'items-end' : 'items-start'}">
                          <div class="max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs ${
                            isMine
                              ? 'bg-[#1B4332] text-white rounded-br-sm'
                              : 'bg-white border border-stone-200 text-[#143022] rounded-bl-sm'
                          }">
                            <div class="flex items-center gap-2 mb-1 opacity-80 text-[10px]">
                              <span class="font-bold">${escapeHtml(msg.sender_name)}</span>
                              <span>· ${escapeHtml(msg.sender_role)}</span>
                            </div>
                            <p class="whitespace-pre-wrap leading-relaxed">${escapeHtml(msg.message)}</p>
                          </div>
                          <span class="text-[10px] text-[#5C645E] mt-1 px-1">${new Date(msg.created_at).toLocaleString('es-VE')}</span>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>

          <form id="form-send-order-message" class="p-3 bg-white border-t border-stone-200 flex items-center gap-2">
            <input type="text" name="message" required placeholder="Escribe un mensaje a la otra parte..." class="agro-input text-xs py-2 flex-1" />
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#B89428] text-[#143022] text-xs font-bold shrink-0 cursor-pointer">
              Enviar
            </button>
          </form>
        </div>
      </div>
    </div>
  `;

  const feed = container.querySelector('#order-messages-feed');
  if (feed) feed.scrollTop = feed.scrollHeight;

  container.querySelector('#btn-back-orders')?.addEventListener('click', () => {
    setSelectedOrderId(null);
    paintOrdenesView(container);
    void fetchOrdersList(container);
  });

  container.querySelector('#btn-refresh-order-detail')?.addEventListener('click', () => {
    void fetchOrderDetail(order.id, container);
  });

  const agreedInput = container.querySelector<HTMLInputElement>('#input-agreed-usd');
  const shippingInput = container.querySelector<HTMLInputElement>('#input-shipping-usd');
  const agreedPreview = container.querySelector('#preview-agreed-bs');
  const shippingPreview = container.querySelector('#preview-shipping-bs');

  agreedInput?.addEventListener('input', () => {
    const val = Math.max(0, Number.parseFloat(agreedInput.value || '0') || 0);
    if (agreedPreview) agreedPreview.textContent = formatBs(val, appState.bcvRate);
  });
  shippingInput?.addEventListener('input', () => {
    const val = Math.max(0, Number.parseFloat(shippingInput.value || '0') || 0);
    if (shippingPreview) shippingPreview.textContent = formatBs(val, appState.bcvRate);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-step-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextStep = btn.dataset.stepAction as OrderTrackingStep;
      btn.disabled = true;
      try {
        const resp = await fetch('/api/ordenes', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'update_order',
            order_id: order.id,
            tracking_step: nextStep,
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
        pushToast(`Estado actualizado a ${nextStep}.`, 'success');
        await fetchOrderDetail(order.id, container);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Error actualizando estado.', 'error');
        btn.disabled = false;
      }
    });
  });

  container
    .querySelector<HTMLFormElement>('#form-update-order-agreement')
    ?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget as HTMLFormElement;
      const fd = new FormData(form);

      const updatedItems = items.map((it, idx) => {
        const qtyEl = container.querySelector<HTMLInputElement>(`[data-edit-item-qty="${idx}"]`);
        const nextQty = qtyEl ? Math.max(1, Number.parseInt(qtyEl.value || '1', 10) || 1) : it.quantity;
        return { ...it, quantity: nextQty };
      });

      try {
        const resp = await fetch('/api/ordenes', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'update_order',
            order_id: order.id,
            agreed_amount_usd: Number.parseFloat(String(fd.get('agreed_amount_usd') || '0')) || 0,
            shipping_cost_usd: Number.parseFloat(String(fd.get('shipping_cost_usd') || '0')) || 0,
            delivery_method: String(fd.get('delivery_method') || order.delivery_method),
            delivery_address: String(fd.get('delivery_address') || '').trim() || null,
            ...(isSolicitada ? { items: updatedItems } : {}),
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
        pushToast('Acuerdo actualizado correctamente.', 'success');
        await fetchOrderDetail(order.id, container);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Error guardando acuerdo.', 'error');
      }
    });

  container
    .querySelector<HTMLFormElement>('#form-send-order-message')
    ?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget as HTMLFormElement;
      const fd = new FormData(form);
      const message = String(fd.get('message') || '').trim();
      if (!message) return;

      const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (btn) btn.disabled = true;

      try {
        const resp = await fetch('/api/ordenes', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'send_message',
            order_id: order.id,
            message,
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
        form.reset();
        await fetchOrderDetail(order.id, container);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.', 'error');
        if (btn) btn.disabled = false;
      }
    });
}

function paintOrdenesView(container: HTMLElement): void {
  const session = appState.currentSession;
  if (!session) {
    container.innerHTML = `<div class="p-8 text-center text-sm text-[#5C645E]">Inicia sesión para ver tus órdenes comerciales.</div>`;
    return;
  }

  if (activeSelectedOrderId) {
    if (cachedDetailOrder && cachedDetailOrder.id === activeSelectedOrderId) {
      paintDetailView(container, cachedDetailOrder);
    } else {
      container.innerHTML = `
        <div class="max-w-3xl mx-auto p-10 text-center space-y-3">
          <div class="inline-block w-8 h-8 border-2 border-[#1B4332] border-t-transparent rounded-full animate-spin"></div>
          <p class="text-sm font-semibold text-[#143022]">Cargando orden y mensajes...</p>
        </div>
      `;
    }
    return;
  }

  const isBuyer = isCompradorSession();
  container.innerHTML = `
    <div class="max-w-5xl mx-auto space-y-5 pb-8">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="font-display font-bold text-2xl text-[#143022]">
            ${isBuyer ? 'Mis Compras y Acuerdos Comerciales' : 'Órdenes Comerciales y Acuerdos'}
          </h1>
          <p class="text-xs sm:text-sm text-[#5C645E]">
            Coordina montos finales, flete o retiro en finca directamente con tu contraparte sin comisiones ni pasarelas.
          </p>
        </div>
        <button type="button" id="btn-refresh-orders-list" class="px-4 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-[#1B4332] hover:bg-emerald-50 transition cursor-pointer">
          ↻ Actualizar Órdenes
        </button>
      </div>

      ${
        cachedReceivedGuides.length > 0
          ? `<section class="rounded-3xl bg-[#F4F8F5] border border-[#2D6A4F]/25 p-4 sm:p-5 space-y-3">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <h2 class="font-display font-bold text-sm sm:text-base text-[#143022]">📥 Guías de Pasaportes Recibidas Directamente</h2>
                  <p class="text-[11px] text-[#5C645E]">Compartidas contigo por otros usuarios registrados en AgroPass 360.</p>
                </div>
                <span class="px-2.5 py-0.5 rounded-full bg-white border border-emerald-200 text-[11px] font-bold text-[#1B4332]">${cachedReceivedGuides.length}</span>
              </div>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                ${cachedReceivedGuides
                  .slice(0, 6)
                  .map(
                    (g) => `
                  <div class="p-3.5 rounded-2xl bg-white border ${g.status === 'UNREAD' ? 'border-[#1B4332]/40' : 'border-stone-200'} flex flex-col justify-between gap-2">
                    <div>
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${g.status === 'UNREAD' ? 'bg-[#1B4332] text-white' : 'bg-stone-100 text-stone-600'}">
                          ${g.status === 'UNREAD' ? 'Nueva Guía' : 'Vista'}
                        </span>
                        <span class="text-[10px] text-[#5C645E]">${new Date(g.created_at).toLocaleDateString('es-VE')}</span>
                      </div>
                      <p class="font-bold text-sm text-[#143022] mt-1 truncate">${escapeHtml(g.passport_title)}</p>
                      <p class="text-[11px] text-[#5C645E] truncate">De: ${escapeHtml(g.sender_name)} (${escapeHtml(g.sender_email)})</p>
                      ${g.note ? `<p class="text-[11px] italic text-[#5C645E] mt-1 truncate">“${escapeHtml(g.note)}”</p>` : ''}
                    </div>
                    <div class="flex items-center gap-2 pt-1">
                      <a href="${escapeHtml(g.public_url)}" class="px-3 py-1.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold">
                        🔍 Abrir Guía
                      </a>
                    </div>
                  </div>
                `,
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      ${
        isFetching && cachedOrders.length === 0
          ? `<div class="p-12 text-center text-sm text-[#5C645E]">Cargando órdenes...</div>`
          : cachedOrders.length === 0
            ? `<div class="rounded-3xl bg-white border border-stone-200 p-10 text-center space-y-3 shadow-sm">
                <div class="text-4xl">🤝</div>
                <h2 class="font-display font-bold text-lg text-[#143022]">Aún no tienes órdenes registradas</h2>
                <p class="text-sm text-[#5C645E] max-w-md mx-auto">
                  ${
                    isBuyer
                      ? 'Agrega ejemplares o lotes desde la Vitrina Comercial Pública para iniciar un acuerdo con la finca productora.'
                      : 'Cuando un comprador solicite ejemplares o lotes de tu vitrina, aparecerán aquí para coordinar precio y entrega.'
                  }
                </p>
                <button type="button" id="btn-go-vitrina-orders" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-sm font-semibold transition cursor-pointer">
                  Ir a la Vitrina Pública
                </button>
              </div>`
            : `<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                ${cachedOrders
                  .map((ord) => {
                    const role: 'COMPRADOR' | 'VENDEDOR' =
                      ord.viewer_role || (session.credentialId === ord.buyer_id ? 'COMPRADOR' : 'VENDEDOR');
                    const badge = getTrackingBadge(ord.tracking_step, ord.delivery_method);
                    const items = parseOrderItems(ord);
                    const totalUsd = Number(ord.agreed_amount_usd || 0) + Number(ord.shipping_cost_usd || 0);
                    return `
                      <article class="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm hover:border-[#1B4332]/40 transition flex flex-col justify-between gap-4">
                        <div class="space-y-2">
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-mono font-bold text-xs text-[#1B4332] bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                              ${escapeHtml(ord.order_code)}
                            </span>
                            <span class="px-2.5 py-1 rounded-full text-[11px] font-bold border ${badge.cls}">
                              ${escapeHtml(badge.label)}
                            </span>
                          </div>
                          <h3 class="font-display font-bold text-base text-[#143022]">
                            ${
                              role === 'COMPRADOR'
                                ? escapeHtml(ord.seller_finca || 'Finca Productora')
                                : `Comprador: ${escapeHtml(ord.buyer_name)}`
                            }
                          </h3>
                          <p class="text-xs text-[#5C645E]">
                            ${items.length} ítem(s) · ${ord.delivery_method === 'RETIRO_EN_FINCA' ? 'Retiro en Finca' : 'Envío Coordinado'}
                          </p>
                        </div>

                        <div class="pt-3 border-t border-stone-100 flex items-center justify-between gap-2">
                          <div>
                            <span class="block text-[10px] font-semibold uppercase text-[#5C645E]">Acordado</span>
                            <span class="font-bold text-sm text-[#143022]">
                              ${totalUsd > 0 ? formatUsd(totalUsd) : 'Por convenir'}
                            </span>
                            ${totalUsd > 0 ? `<span class="block text-[11px] font-mono text-[#2D6A4F]">${formatBs(totalUsd, appState.bcvRate)}</span>` : ''}
                          </div>
                          <button type="button" data-open-order="${escapeHtml(ord.id)}" class="px-4 py-2 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer">
                            Ver Rastreo y Chat →
                          </button>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>`
      }
    </div>
  `;

  container.querySelector('#btn-refresh-orders-list')?.addEventListener('click', () => {
    void fetchOrdersList(container);
  });

  container.querySelector('#btn-go-vitrina-orders')?.addEventListener('click', () => {
    appState.activeTab = 'vitrina';
    notifyState();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-open-order]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const orderId = btn.dataset.openOrder;
      if (!orderId) return;
      setSelectedOrderId(orderId);
      paintOrdenesView(container);
      void fetchOrderDetail(orderId, container);
    });
  });
}

export function renderOrdenesView(container: HTMLElement): void {
  paintOrdenesView(container);
  const session = appState.currentSession;
  const scope = isCompradorSession() ? 'buyer' : 'all';
  const expectedKey = `${session?.credentialId || ''}:${scope}`;

  if (activeSelectedOrderId) {
    if (!cachedDetailOrder || cachedDetailOrder.id !== activeSelectedOrderId) {
      void fetchOrderDetail(activeSelectedOrderId, container);
    }
    return;
  }

  if (session?.credentialId && lastLoadedSessionKey !== expectedKey) {
    void fetchOrdersList(container);
  }
}
