import QRCode from 'qrcode';
import {
  appState,
  buildAuthHeaders,
  buildPublicUrl,
  escapeHtml,
  formatBs,
  formatUsd,
  isCompradorSession,
  notifyState,
  pushToast,
  shortHash,
} from '../state';
import { registerOrderCreatedHandler } from '../cartAndOrders';

export type OrderTrackingStep =
  | 'SOLICITADA'
  | 'ACORDADA'
  | 'PAGO_REPORTADO'
  | 'EN_CAMINO'
  | 'PASAPORTES_LIBERADOS'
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
  payment_proof_url?: string | null;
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
  attachment_url?: string | null;
  created_at: string;
}

async function compressPaymentProofImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'));
      img.onload = () => {
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar la captura de pago.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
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

interface CustodyAnimalRecord {
  id: string;
  especie: string;
  identificador_visual: string;
  nombre: string | null;
  raza: string;
  proposito: string;
  estado_sanitario: string;
  ultimo_hash: string;
  seq_actual: number;
  token_publico?: string | null;
  custody_order_id?: string | null;
  foto_url?: string | null;
}

interface CustodyLoteRecord {
  id: string;
  codigo_lote: string;
  rubro: string;
  variedad: string | null;
  superficie_ha: number;
  estado_lote: string;
  ultimo_hash: string;
  seq_actual: number;
  token_publico?: string | null;
  custody_order_id?: string | null;
  foto_url?: string | null;
}

let cachedOrders: CommercialOrderRecord[] = [];
let cachedReceivedGuides: ReceivedSharedGuide[] = [];
let cachedCustodyAnimales: CustodyAnimalRecord[] = [];
let cachedCustodyLotes: CustodyLoteRecord[] = [];
let cachedDetailOrder: CommercialOrderRecord | null = null;
let cachedMessages: OrderMessageRecord[] = [];
let cachedViewerRole: 'COMPRADOR' | 'VENDEDOR' | null = null;
let lastLoadedSessionKey = '';
let isFetching = false;

function seenOrdersKey(userId: string): string {
  return `agropass360.orders_seen.v1::${userId}`;
}

function loadSeenOrdersMap(userId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(seenOrdersKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function markOrderAsSeen(orderId: string, updatedAt: string): void {
  const userId = appState.currentSession?.credentialId;
  if (!userId || !orderId) return;
  try {
    const map = loadSeenOrdersMap(userId);
    map[orderId] = updatedAt || new Date().toISOString();
    localStorage.setItem(seenOrdersKey(userId), JSON.stringify(map));
    window.dispatchEvent(new CustomEvent('agropass:orders-badge-updated'));
  } catch {
    // ignore storage errors
  }
}

function getOrderCardBadgeCount(ord: CommercialOrderRecord, userId: string): number {
  const role: 'COMPRADOR' | 'VENDEDOR' =
    ord.viewer_role || (userId === ord.buyer_id ? 'COMPRADOR' : 'VENDEDOR');
  let count = 0;

  // 1. Estados pendientes de acción
  if (role === 'VENDEDOR' && (ord.tracking_step === 'SOLICITADA' || ord.tracking_step === 'PAGO_REPORTADO')) {
    count += 1;
  } else if (role === 'COMPRADOR' && ord.tracking_step === 'PASAPORTES_LIBERADOS') {
    count += 1;
  }

  // 2. Actividad o mensajes recientes no vistos localmente
  const seenMap = loadSeenOrdersMap(userId);
  const seenIso = seenMap[ord.id];
  const isClosed = ord.tracking_step === 'ENTREGADA' || ord.tracking_step === 'CANCELADA';
  if (!isClosed && (!seenIso || Date.parse(ord.updated_at) > Date.parse(seenIso))) {
    count += 1;
  }

  return count > 0 ? (count > 1 ? 2 : 1) : 0;
}

export function getOrdersPendingNotificationCount(): number {
  const userId = appState.currentSession?.credentialId;
  if (!userId) return 0;
  let total = 0;
  for (const ord of cachedOrders) {
    if (getOrderCardBadgeCount(ord, userId) > 0) {
      total += 1;
    }
  }
  return total;
}

export async function refreshOrdersNotificationBadge(): Promise<number> {
  const session = appState.currentSession;
  if (!session?.credentialId) return 0;
  try {
    const scope = isCompradorSession() ? 'buyer' : 'all';
    const resp = await fetch(`/api/ordenes?scope=${scope}`, {
      headers: buildAuthHeaders(session),
    });
    if (!resp.ok) return getOrdersPendingNotificationCount();
    const data = await resp.json();
    if (data?.ok && Array.isArray(data.orders)) {
      cachedOrders = data.orders;
      window.dispatchEvent(new CustomEvent('agropass:orders-badge-updated'));
    }
  } catch {
    // ignore offline/network errors
  }
  return getOrdersPendingNotificationCount();
}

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
    case 'PAGO_REPORTADO':
      return { label: 'Pago Reportado', cls: 'bg-purple-100 text-purple-800 border-purple-200' };
    case 'EN_CAMINO':
      return {
        label: deliveryMethod === 'RETIRO_EN_FINCA' ? 'Listo para Retiro' : 'En Tránsito',
        cls: 'bg-indigo-100 text-indigo-800 border-indigo-200',
      };
    case 'PASAPORTES_LIBERADOS':
      return {
        label: 'Pasaportes Liberados',
        cls: 'bg-teal-100 text-teal-900 border-teal-300',
      };
    case 'ENTREGADA':
      return { label: 'Entregada', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
    case 'CANCELADA':
      return { label: 'Cancelada', cls: 'bg-rose-100 text-rose-800 border-rose-200' };
  }
}

function renderCasheaStepper(step: OrderTrackingStep, _deliveryMethod: string): string {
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
    { key: 'PAGO_REPORTADO', title: 'Pago Reportado', subtitle: 'Comprobante adjunto' },
    { key: 'PASAPORTES_LIBERADOS', title: 'Liberados', subtitle: 'Custodia transferida' },
    { key: 'ENTREGADA', title: 'Entregada', subtitle: 'Recepción final' },
  ];

  const normalizedStep: OrderTrackingStep =
    step === 'ACORDADA' ? 'SOLICITADA' : step === 'EN_CAMINO' ? 'PAGO_REPORTADO' : step;
  const activeIndex = steps.findIndex((s) => s.key === normalizedStep);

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
    const [resp, guidesResp, custodyResp] = await Promise.all([
      fetch(`/api/ordenes?scope=${scope}`, {
        headers: buildAuthHeaders(session),
      }),
      fetch('/api/ordenes?guides=1', {
        headers: buildAuthHeaders(session),
      }),
      fetch('/api/ordenes?custody=1', {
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
    if (custodyResp.ok) {
      const cData = await custodyResp.json();
      cachedCustodyAnimales = Array.isArray(cData?.animales) ? cData.animales : [];
      cachedCustodyLotes = Array.isArray(cData?.lotes) ? cData.lotes : [];
    }
    lastLoadedSessionKey = `${session.credentialId}:${scope}`;
    window.dispatchEvent(new CustomEvent('agropass:orders-badge-updated'));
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
    markOrderAsSeen(String(data.order.id), String(data.order.updated_at || ''));
    const idx = cachedOrders.findIndex((o) => o.id === data.order.id);
    if (idx >= 0) {
      cachedOrders[idx] = { ...cachedOrders[idx], ...data.order };
      window.dispatchEvent(new CustomEvent('agropass:orders-badge-updated'));
    }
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
          ? `<div class="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="text-xs text-[#143022]">
                  <strong>Transferencia de Titularidad P2P (Estilo Binance):</strong>
                  <span class="text-[#5C645E] ml-1">1) Comprador adjunta captura y reporta pago → 2) Productor libera pasaportes → 3) Comprador confirma recepción final.</span>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  ${
                    viewerRole === 'VENDEDOR' &&
                    (order.tracking_step === 'PAGO_REPORTADO' || order.tracking_step === 'ACORDADA')
                      ? `<button type="button" id="btn-seller-release-passports" class="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-sm cursor-pointer">🔓 Confirmar Pago y Liberar Pasaporte(s)</button>`
                      : ''
                  }
                  ${
                    viewerRole === 'COMPRADOR' && order.tracking_step === 'PASAPORTES_LIBERADOS'
                      ? `<button type="button" id="btn-buyer-confirm-received" class="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-sm cursor-pointer">🎉 Confirmar Recepción Final</button>`
                      : ''
                  }
                  ${
                    order.tracking_step === 'SOLICITADA' || order.tracking_step === 'ACORDADA'
                      ? `<button type="button" data-step-action="CANCELADA" class="px-3 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer">Cancelar</button>`
                      : ''
                  }
                </div>
              </div>

              ${
                viewerRole === 'COMPRADOR' &&
                (order.tracking_step === 'SOLICITADA' || order.tracking_step === 'ACORDADA')
                  ? `<form id="form-buyer-mark-paid" class="p-3.5 rounded-2xl bg-white border border-amber-300 space-y-2.5">
                      <label class="block text-xs font-bold text-[#143022]">
                        Adjunta la captura / comprobante de pago (obligatorio) *
                      </label>
                      <div class="flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <input
                          type="file"
                          id="input-payment-proof"
                          accept="image/*"
                          required
                          class="text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F4F8F5] file:text-[#1B4332] file:font-semibold flex-1"
                        />
                        <button type="submit" id="btn-buyer-mark-paid" class="px-4 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#B89428] text-[#143022] text-xs font-extrabold shadow-sm cursor-pointer shrink-0">
                          💳 Ya Realicé el Pago
                        </button>
                      </div>
                      <img id="preview-payment-proof" alt="Vista previa comprobante" class="hidden max-h-40 rounded-xl border border-stone-200" />
                    </form>`
                  : ''
              }

              ${
                order.payment_proof_url
                  ? `<div class="p-3 rounded-xl bg-white/90 border border-emerald-200 flex items-center gap-3">
                      <a href="${escapeHtml(order.payment_proof_url)}" target="_blank" rel="noopener noreferrer" class="shrink-0">
                        <img src="${escapeHtml(order.payment_proof_url)}" alt="Comprobante de pago" class="w-16 h-16 rounded-xl object-cover border border-stone-200" />
                      </a>
                      <div class="text-xs text-[#143022]">
                        <p class="font-bold">📎 Comprobante de pago reportado</p>
                        <p class="text-[11px] text-[#5C645E]">Verifica la captura antes de liberar la custodia de los pasaportes.</p>
                      </div>
                    </div>`
                  : ''
              }

              ${
                viewerRole === 'VENDEDOR' &&
                (order.tracking_step === 'ACORDADA' || order.tracking_step === 'PAGO_REPORTADO')
                  ? `<p class="text-[11px] font-medium text-emerald-950 bg-white/80 rounded-xl px-3 py-2 border border-emerald-200">
                      ⚠️ Al pulsar <strong>Confirmar Pago y Liberar Pasaporte(s)</strong>, la titularidad/custodia P2P pasará al comprador y los ejemplares o lotes saldrán automáticamente de la vitrina pública.
                    </p>`
                  : ''
              }
            </div>`
          : `<div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs font-semibold text-emerald-900">
              ${
                order.tracking_step === 'CANCELADA'
                  ? '⛔ Esta orden fue cancelada. El historial permanece disponible en solo lectura.'
                  : '✅ Acuerdo finalizado y pasaportes transferidos. La custodia fue confirmada por el comprador.'
              }
            </div>`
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

          <!-- Resumen de Precio Fijo y Logística -->
          <div class="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-3">
            <h3 class="font-display font-bold text-[#143022] text-base">Precio Fijo del Pedido y Entrega</h3>
            <div class="p-3.5 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/20 flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-semibold text-[#5C645E]">Total Fijo Calculado (según pasaportes):</span>
              <div class="text-right">
                <span class="font-display font-bold text-lg text-[#143022]">
                  ${totalAgreed > 0 ? formatUsd(totalAgreed) : 'Sin monto definido'}
                </span>
                ${totalAgreed > 0 ? `<span class="block text-[11px] font-mono text-[#2D6A4F]">${formatBs(totalAgreed, appState.bcvRate)}</span>` : ''}
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div class="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <span class="block text-[10px] font-semibold uppercase text-[#5C645E]">Modalidad de Entrega</span>
                <span class="font-bold text-[#143022]">
                  ${order.delivery_method === 'RETIRO_EN_FINCA' ? 'Retiro en Finca / Agroindustria' : 'Envío / Flete Coordinado'}
                </span>
              </div>
              <div class="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <span class="block text-[10px] font-semibold uppercase text-[#5C645E]">Dirección / Referencia</span>
                <span class="font-bold text-[#143022] break-words">
                  ${escapeHtml(order.delivery_address || 'Por coordinar por chat')}
                </span>
              </div>
            </div>
          </div>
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
                            ${
                              msg.attachment_url
                                ? `<a href="${escapeHtml(msg.attachment_url)}" target="_blank" rel="noopener noreferrer" class="block mt-2">
                                    <img src="${escapeHtml(msg.attachment_url)}" alt="Comprobante adjunto" class="max-h-44 rounded-xl border border-white/25" />
                                  </a>`
                                : ''
                            }
                          </div>
                          <span class="text-[10px] text-[#5C645E] mt-1 px-1">${new Date(msg.created_at).toLocaleString('es-VE')}</span>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>

          ${
            isTerminal
              ? `<div class="p-3.5 bg-stone-100 border-t border-stone-200 text-center text-xs font-semibold text-[#5C645E]">
                  🔒 Acuerdo finalizado y pasaportes transferidos. Chat cerrado.
                </div>`
              : `<form id="form-send-order-message" class="p-3 bg-white border-t border-stone-200 flex items-center gap-2">
                  <input type="text" name="message" required placeholder="Escribe un mensaje a la otra parte..." class="agro-input text-xs py-2 flex-1" />
                  <button type="submit" class="px-4 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#B89428] text-[#143022] text-xs font-bold shrink-0 cursor-pointer">
                    Enviar
                  </button>
                </form>`
          }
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

  let stagedPaymentProofDataUrl = '';
  const proofInput = container.querySelector<HTMLInputElement>('#input-payment-proof');
  const proofPreview = container.querySelector<HTMLImageElement>('#preview-payment-proof');
  proofInput?.addEventListener('change', async () => {
    const file = proofInput.files?.[0];
    if (!file) {
      stagedPaymentProofDataUrl = '';
      proofPreview?.classList.add('hidden');
      return;
    }
    try {
      stagedPaymentProofDataUrl = await compressPaymentProofImage(file);
      if (proofPreview) {
        proofPreview.src = stagedPaymentProofDataUrl;
        proofPreview.classList.remove('hidden');
      }
    } catch (err) {
      stagedPaymentProofDataUrl = '';
      pushToast(err instanceof Error ? err.message : 'Imagen inválida.', 'error');
    }
  });

  container.querySelector<HTMLFormElement>('#form-buyer-mark-paid')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const file = proofInput?.files?.[0];
    if (!stagedPaymentProofDataUrl && file) {
      try {
        stagedPaymentProofDataUrl = await compressPaymentProofImage(file);
      } catch {
        stagedPaymentProofDataUrl = '';
      }
    }
    if (!stagedPaymentProofDataUrl) {
      pushToast('Debes adjuntar una imagen/captura del comprobante de pago.', 'warning');
      return;
    }

    const btn = container.querySelector<HTMLButtonElement>('#btn-buyer-mark-paid');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Enviando captura...';
    }
    try {
      const resp = await fetch('/api/ordenes', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'buyer_mark_paid',
          order_id: order.id,
          payment_proof_url: stagedPaymentProofDataUrl,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
      pushToast('Pago y comprobante enviados al productor.', 'success', 3500);
      await fetchOrderDetail(order.id, container);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'No se pudo reportar el pago.', 'error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '💳 Ya Realicé el Pago';
      }
    }
  });

  container.querySelector('#btn-buyer-confirm-received')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = 'Confirmando recepción...';
    try {
      const resp = await fetch('/api/ordenes', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'buyer_confirm_received',
          order_id: order.id,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
      lastLoadedSessionKey = '';
      pushToast('🎉 Recepción final confirmada. Orden cerrada.', 'success', 4000);
      await fetchOrderDetail(order.id, container);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'No se pudo confirmar la recepción.', 'error');
      btn.disabled = false;
      btn.textContent = '🎉 Confirmar Recepción Final';
    }
  });

  container.querySelector('#btn-seller-release-passports')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const confirmed = window.confirm(
      `¿Confirmas haber recibido el pago de ${order.buyer_name}?\n\nAl liberar, los pasaportes de esta orden pasarán a custodia del comprador y serán retirados de la vitrina pública.`,
    );
    if (!confirmed) return;
    btn.disabled = true;
    btn.textContent = 'Liberando custodia P2P...';
    try {
      const resp = await fetch('/api/ordenes', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'seller_release_passports',
          order_id: order.id,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
      lastLoadedSessionKey = '';
      pushToast(
        `🔓 Custodia liberada (${data.transferred_count ?? 0} pasaporte(s) transferidos y retirados de vitrina).`,
        'success',
        4500,
      );
      await fetchOrderDetail(order.id, container);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'No se pudo liberar la custodia.', 'error');
      btn.disabled = false;
      btn.textContent = '🔓 Confirmar Pago y Liberar Pasaporte(s)';
    }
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
  const hasProPlan =
    session.planTier === 'FINCA_PRO' ||
    session.planTier === 'HACIENDA_ULTRA' ||
    session.planTier === 'AGROINDUSTRIA_B2B';
  const totalCustodyCount = cachedCustodyAnimales.length + cachedCustodyLotes.length;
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
                    const cardAlertCount = getOrderCardBadgeCount(ord, session.credentialId);
                    return `
                      <article class="relative rounded-3xl bg-white border ${cardAlertCount > 0 ? 'border-[#D4AF37] ring-1 ring-[#D4AF37]/30' : 'border-stone-200'} p-5 shadow-sm hover:border-[#1B4332]/40 transition flex flex-col justify-between gap-4">
                        <div class="space-y-2">
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-mono font-bold text-xs text-[#1B4332] bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                              ${escapeHtml(ord.order_code)}
                            </span>
                            <div class="flex items-center gap-1.5">
                              ${
                                cardAlertCount > 0
                                  ? `<span class="min-w-[20px] h-[20px] px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow-xs" title="Actividad o acción pendiente">${cardAlertCount}</span>`
                                  : ''
                              }
                              <span class="px-2.5 py-1 rounded-full text-[11px] font-bold border ${badge.cls}">
                                ${escapeHtml(badge.label)}
                              </span>
                            </div>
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

      <!-- Bóveda: Mis Pasaportes Adquiridos (Custodia P2P) -->
      <section class="rounded-3xl bg-white border border-stone-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="font-display font-bold text-base sm:text-lg text-[#143022]">
              🔐 Bóveda: Mis Pasaportes Adquiridos (Custodia)
            </h2>
            <p class="text-xs text-[#5C645E]">
              Ejemplares y lotes cuya titularidad te fue liberada por el productor. Visualiza su ficha y descarga su QR.
            </p>
          </div>
          <span class="px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 border border-emerald-200 text-[#1B4332]">
            ${totalCustodyCount} en custodia
          </span>
        </div>

        ${
          totalCustodyCount === 0
            ? `<p class="text-xs text-[#5C645E] py-4 text-center rounded-2xl bg-[#FAFCFA] border border-dashed border-stone-200">
                Aún no tienes pasaportes adquiridos en custodia. Cuando un productor confirme tu pago y libere la orden, aparecerán aquí.
              </p>`
            : `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                ${cachedCustodyAnimales
                  .map((a) => {
                    const title = a.nombre || a.identificador_visual;
                    const publicHref = `/v/${encodeURIComponent(a.id)}`;
                    return `
                      <div class="p-4 rounded-2xl bg-[#FAFCFA] border border-stone-200 space-y-2.5">
                        <div class="flex items-start gap-3">
                          ${
                            a.foto_url
                              ? `<img src="${escapeHtml(a.foto_url)}" alt="${escapeHtml(title)}" class="w-12 h-12 rounded-xl object-cover border border-stone-200 shrink-0" />`
                              : `<div class="w-12 h-12 rounded-xl bg-[#F9EBE4] flex items-center justify-center text-xl shrink-0">🐄</div>`
                          }
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center flex-wrap gap-1.5">
                              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">ADQUIRIDO · CUSTODIA</span>
                              <span class="text-[10px] font-mono text-[#9C4F32]">${escapeHtml(a.especie)}</span>
                            </div>
                            <p class="font-bold text-sm text-[#143022] truncate mt-0.5">${escapeHtml(title)}</p>
                            <p class="text-[11px] font-mono text-[#5C645E] truncate">ID: ${escapeHtml(a.identificador_visual)} · hash ${escapeHtml(shortHash(a.ultimo_hash, 6))}</p>
                          </div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2 pt-1">
                          <a href="${escapeHtml(publicHref)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold">
                            🔍 Ver Ficha
                          </a>
                          <button type="button" data-custody-qr-id="${escapeHtml(a.id)}" data-custody-qr-title="${escapeHtml(title)}" class="px-3 py-1.5 rounded-xl bg-white border border-stone-300 text-xs font-bold text-[#143022] hover:bg-stone-50 cursor-pointer">
                            📱 Código QR / Descargar
                          </button>
                          <button type="button" data-custody-locked="${hasProPlan ? 'pro' : 'free'}" class="px-2.5 py-1.5 rounded-xl bg-stone-100 border border-stone-200 text-[11px] font-semibold text-stone-500 cursor-not-allowed">
                            🔒 ${hasProPlan ? 'Custodia (Solo lectura)' : 'Editar / Vitrina (Plan Pro)'}
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
                ${cachedCustodyLotes
                  .map((l) => {
                    const title = `${l.rubro}${l.variedad ? ` (${l.variedad})` : ''}`;
                    const publicHref = `/v/${encodeURIComponent(l.id)}`;
                    return `
                      <div class="p-4 rounded-2xl bg-[#FAFCFA] border border-stone-200 space-y-2.5">
                        <div class="flex items-start gap-3">
                          ${
                            l.foto_url
                              ? `<img src="${escapeHtml(l.foto_url)}" alt="${escapeHtml(title)}" class="w-12 h-12 rounded-xl object-cover border border-stone-200 shrink-0" />`
                              : `<div class="w-12 h-12 rounded-xl bg-emerald-50 flex items-center justify-center text-xl shrink-0">🌾</div>`
                          }
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center flex-wrap gap-1.5">
                              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">ADQUIRIDO · CUSTODIA</span>
                              <span class="text-[10px] font-mono text-emerald-800">${l.superficie_ha} ha</span>
                            </div>
                            <p class="font-bold text-sm text-[#143022] truncate mt-0.5">${escapeHtml(title)}</p>
                            <p class="text-[11px] font-mono text-[#5C645E] truncate">Lote ${escapeHtml(l.codigo_lote)} · hash ${escapeHtml(shortHash(l.ultimo_hash, 6))}</p>
                          </div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2 pt-1">
                          <a href="${escapeHtml(publicHref)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold">
                            🔍 Ver Ficha
                          </a>
                          <button type="button" data-custody-qr-id="${escapeHtml(l.id)}" data-custody-qr-title="${escapeHtml(title)}" class="px-3 py-1.5 rounded-xl bg-white border border-stone-300 text-xs font-bold text-[#143022] hover:bg-stone-50 cursor-pointer">
                            📱 Código QR / Descargar
                          </button>
                          <button type="button" data-custody-locked="${hasProPlan ? 'pro' : 'free'}" class="px-2.5 py-1.5 rounded-xl bg-stone-100 border border-stone-200 text-[11px] font-semibold text-stone-500 cursor-not-allowed">
                            🔒 ${hasProPlan ? 'Custodia (Solo lectura)' : 'Editar / Vitrina (Plan Pro)'}
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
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

  container.querySelectorAll<HTMLButtonElement>('[data-custody-qr-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.custodyQrId || '';
      const title = btn.dataset.custodyQrTitle || 'Pasaporte en Custodia';
      if (!id) return;
      const publicUrl = buildPublicUrl(`/v/${encodeURIComponent(id)}`);
      const qrDataUrl = await QRCode.toDataURL(publicUrl, {
        errorCorrectionLevel: 'H',
        width: 320,
        margin: 2,
      });
      const modal = document.createElement('div');
      modal.className =
        'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/65 backdrop-blur-sm';
      modal.innerHTML = `
        <div class="w-full max-w-sm rounded-3xl bg-white border border-stone-200 shadow-2xl p-5 space-y-4 text-center">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold uppercase px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900">Custodia Verificada</span>
            <button type="button" data-close-custody-qr class="w-8 h-8 rounded-full bg-stone-100 text-sm font-bold cursor-pointer">✕</button>
          </div>
          <h3 class="font-bold text-base text-[#143022] truncate">${escapeHtml(title)}</h3>
          <img src="${qrDataUrl}" alt="QR Custodia" class="w-52 h-52 mx-auto rounded-xl border border-stone-200 p-1" />
          <a href="${qrDataUrl}" download="custodia-${escapeHtml(id.slice(0, 8))}.png" class="agro-btn-primary w-full text-xs">
            ⬇️ Descargar QR (.png)
          </a>
        </div>
      `;
      modal.addEventListener('click', (e) => {
        if (e.target === modal || (e.target as HTMLElement).closest('[data-close-custody-qr]')) {
          modal.remove();
        }
      });
      document.body.appendChild(modal);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-custody-locked]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.custodyLocked;
      pushToast(
        mode === 'pro'
          ? 'Los pasaportes recibidos en custodia P2P conservan su trazabilidad original en modo solo lectura.'
          : 'Activa un Plan Pro o Empresa para habilitar edición y publicación comercial en vitrina.',
        'info',
        3800,
      );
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
