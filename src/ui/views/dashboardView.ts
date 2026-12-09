import QRCode from 'qrcode';
import {
  generateUUIDv7,
  type AnimalRecord,
  type EventoTrazabilidadRecord,
  type LoteCultivoRecord,
  type UnidadProduccionRecord,
} from '../../db/localDb';
import { compressImageToWebP } from '../../media/imageProcessor';
import { enviarPorNfc, openSharePassportGuideModal, recibirPorNfc } from '../../lib/nfcShare';
import { isWebNfcSupported } from '../../nfc/hybridReaderWriter';
import {
  hasNativeWebNfc,
  sharePassportDirect,
} from '../shareNfcHelper';
import { openDossierPdfModal } from '../dossierPdfHelper';
import { mountP2pCustodySection } from '../p2pCustodySection';
import { openPaymentCheckoutModal } from '../paymentCheckoutModal';
import { renderUltraUpgradeCardHtml } from '../plansSection';
import { setSelectedOrderId } from './ordenesView';
import {
  appState,
  buildAuthHeaders,
  buildPublicUrl,
  escapeHtml,
  formatBs,
  formatUsd,
  isEffectivelyOnline,
  isHaciendaUltraSession,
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
          <button type="button" id="qr-modal-share-guide" class="agro-btn-primary w-full sm:col-span-2 text-xs">
            <span>👥 Enviar Guía a Usuario Registrado / QR</span>
          </button>
          <button type="button" id="qr-modal-share" class="agro-btn-secondary w-full text-xs">
            <span>📤 WhatsApp / Sistema</span>
          </button>
          <a
            href="${qrDataUrl}"
            download="agropass360-${escapeHtml(params.id.slice(0, 8))}.png"
            class="agro-btn-secondary w-full text-xs"
          >
            <span>⬇️ Descargar QR (PNG)</span>
          </a>
          <button type="button" id="qr-modal-copy" class="agro-btn-secondary w-full sm:col-span-2 text-xs">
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
          ${
            hasWebNfc
              ? 'Escanea este QR desde otro teléfono, envíalo directo a un usuario registrado o grábalo en un chip NFC físico.'
              : 'Web NFC no detectado en este navegador. Usa Enviar Guía a Usuario Registrado o el QR de alta densidad.'
          }
        </p>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('#qr-modal-close')?.addEventListener('click', closeModal);

  overlay.querySelector('#qr-modal-share-guide')?.addEventListener('click', () => {
    void openSharePassportGuideModal({
      passportId: params.id,
      title: params.title,
      subtitle: params.subtitle,
      publicUrl,
      qrDataUrl,
    });
  });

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
    void enviarPorNfc(publicUrl, params.title, setStatus);
  });

  overlay.querySelector('#qr-modal-nfc-scan')?.addEventListener('click', () => {
    void recibirPorNfc(setStatus);
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

type AnimalWithVisibility = AnimalRecord & { publico_vitrina?: number };
type LoteWithVisibility = LoteCultivoRecord & { publico_vitrina?: number };

function renderCardPriceBadgeHtml(record: {
  price_usd?: number | null;
  price_unit?: string | null;
  show_price_public?: number;
}): string {
  const hasPrice = typeof record.price_usd === 'number' && Number.isFinite(record.price_usd) && record.price_usd > 0;
  const isPublic = Number(record.show_price_public ?? 0) === 1;
  if (!hasPrice) {
    return `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-600">Precio a convenir</span>`;
  }
  if (isPublic) {
    return `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">👁️ ${escapeHtml(formatUsd(Number(record.price_usd)))}${record.price_unit ? ` ${escapeHtml(record.price_unit)}` : ''} · Público</span>`;
  }
  return `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">🔒 ${escapeHtml(formatUsd(Number(record.price_usd)))} · Oculto (A convenir)</span>`;
}

function openEditRecordModal(params: {
  tipo: 'ANIMAL' | 'LOTE';
  animal?: AnimalWithVisibility;
  lote?: LoteWithVisibility;
  onSaved: () => void;
}): void {
  document.querySelectorAll('[data-agropass-modal="edit-record"]').forEach((el) => el.remove());

  const session = appState.currentSession;
  const isAnimal = params.tipo === 'ANIMAL' && Boolean(params.animal);
  const a = params.animal;
  const l = params.lote;
  const recordId = isAnimal ? a!.id : l!.id;
  const currentPublico = isAnimal
    ? Number(a!.publico_vitrina ?? 1) === 1
    : Number(l!.publico_vitrina ?? 1) === 1;
  const currentPriceUsd = isAnimal ? a!.price_usd ?? null : l!.price_usd ?? null;
  const currentPriceUnit = isAnimal ? a!.price_unit ?? 'por ejemplar' : l!.price_unit ?? 'por kg';
  const currentShowPricePublic = isAnimal
    ? Number(a!.show_price_public ?? 0) === 1
    : Number(l!.show_price_public ?? 0) === 1;
  const priceUnits = isAnimal
    ? ['por ejemplar', 'por kg', 'por lote', 'por litro', 'por docena']
    : ['por kg', 'por saco', 'por tonelada', 'por lote', 'por caja'];

  let stagedPhotoFile: File | null = null;

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'edit-record');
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
    <div class="relative z-10 w-full max-w-lg glass-card !bg-white/96 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
      <div class="h-1.5 w-full bg-gradient-to-r from-[#0f3d24] via-[#2D6A4F] to-[#B85D3B]"></div>
      <div class="p-5 sm:p-6 space-y-4 max-h-[88dvh] overflow-y-auto">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
              Editar ${isAnimal ? 'Ejemplar / Lote Pecuario' : 'Lote Agrícola'}
            </span>
            <h3 class="mt-2 text-lg font-bold text-[#143022] truncate">
              ${escapeHtml(isAnimal ? (a!.nombre || a!.identificador_visual) : l!.rubro)}
            </h3>
            <p class="text-[11px] text-[#556159]">El código QR y enlace público conservarán el mismo identificador.</p>
          </div>
          <button type="button" id="edit-modal-close" aria-label="Cerrar" class="inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">
            ✕
          </button>
        </div>

        <form id="edit-record-form" class="space-y-3.5">
          ${
            isAnimal
              ? `
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Nombre / Referencia</label>
                <input name="nombre" type="text" value="${escapeHtml(a!.nombre ?? '')}" class="agro-input" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Identificador Visual *</label>
                <input name="identificador_visual" type="text" required value="${escapeHtml(a!.identificador_visual)}" class="agro-input font-mono" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Raza / Línea Genética *</label>
                <input name="raza" type="text" required value="${escapeHtml(a!.raza)}" class="agro-input" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Peso Actual (kg)</label>
                <input name="peso_actual_kg" type="number" step="0.1" min="0" value="${a!.peso_actual_kg ?? ''}" class="agro-input font-mono" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Estado Sanitario / Operativo</label>
                <select name="estado_sanitario" class="agro-input">
                  <option value="APTO" ${a!.estado_sanitario === 'APTO' ? 'selected' : ''}>Activo / APTO</option>
                  <option value="EN_RETIRO" ${a!.estado_sanitario === 'EN_RETIRO' ? 'selected' : ''}>En Reposo / Retiro Sanitario</option>
                  <option value="CUARENTENA" ${a!.estado_sanitario === 'CUARENTENA' ? 'selected' : ''}>Inactivo / Cuarentena</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Días de Retiro</label>
                <input name="dias_retiro" type="number" min="0" value="0" class="agro-input font-mono" />
              </div>
            </div>
          `
              : `
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Código de Lote *</label>
                <input name="codigo_lote" type="text" required value="${escapeHtml(l!.codigo_lote)}" class="agro-input font-mono" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Rubro Agrícola *</label>
                <input name="rubro" type="text" required value="${escapeHtml(l!.rubro)}" class="agro-input" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Variedad / Híbrido</label>
                <input name="variedad" type="text" value="${escapeHtml(l!.variedad ?? '')}" class="agro-input" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Superficie (ha) *</label>
                <input name="superficie_ha" type="number" step="0.1" min="0.1" required value="${l!.superficie_ha}" class="agro-input font-mono" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Estado del Lote</label>
                <select name="estado_lote" class="agro-input">
                  <option value="ACTIVO" ${l!.estado_lote === 'ACTIVO' ? 'selected' : ''}>Activo</option>
                  <option value="COSECHADO" ${l!.estado_lote === 'COSECHADO' ? 'selected' : ''}>Cosechado / En Reposo</option>
                  <option value="DESPACHADO" ${l!.estado_lote === 'DESPACHADO' ? 'selected' : ''}>Despachado / Inactivo</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#556159] mb-1">Fecha Estimada Cosecha</label>
                <input name="fecha_cosecha_estimada" type="date" value="${escapeHtml(l!.fecha_cosecha_estimada ?? '')}" class="agro-input font-mono" />
              </div>
            </div>
          `
          }

          <!-- Visibilidad en Vitrina Pública -->
          <label class="flex items-center gap-2 p-3 rounded-xl bg-white/75 border border-stone-200/80 text-xs font-semibold text-[#143022] cursor-pointer">
            <input type="checkbox" name="publico_vitrina" ${currentPublico ? 'checked' : ''} class="rounded border-stone-300 text-emerald-700" />
            <span>Mostrar este registro en mi vitrina pública de empresa</span>
          </label>

          <!-- Precio y Visibilidad Comercial -->
          <div class="p-3.5 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/25 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">Precio y Visibilidad Comercial</span>
              <span class="text-[11px] font-mono text-[#2D6A4F]">BCV: Bs. ${appState.bcvRate.toFixed(2)}/USD</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label class="block text-[11px] font-semibold text-[#5C645E] mb-1">Precio Referencial ($ USD)</label>
                <input type="number" step="0.01" min="0" name="price_usd" id="edit-price-usd" value="${currentPriceUsd && currentPriceUsd > 0 ? currentPriceUsd : ''}" placeholder="Opcional (ej. 320.00)" class="agro-input font-mono text-xs" />
                <p id="edit-price-bs-preview" class="text-[11px] font-mono text-[#2D6A4F] mt-1">${currentPriceUsd && currentPriceUsd > 0 ? formatBs(currentPriceUsd, appState.bcvRate) : 'Sin precio definido'}</p>
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-[#5C645E] mb-1">Unidad</label>
                <select name="price_unit" class="agro-input text-xs">
                  ${priceUnits.map((u) => `<option value="${u}" ${currentPriceUnit === u ? 'selected' : ''}>${u}</option>`).join('')}
                </select>
              </div>
            </div>
            <label class="flex items-start gap-2 p-2.5 rounded-xl bg-white border border-stone-200 cursor-pointer">
              <input type="checkbox" name="show_price_public" id="edit-show-price-public" ${currentShowPricePublic ? 'checked' : ''} class="mt-0.5 rounded border-stone-300 text-emerald-700" />
              <span class="text-[11px] text-[#143022]">
                <strong class="block">Mostrar precio públicamente (Vitrina, Código QR y Escaneo NFC)</strong>
                <span id="edit-show-price-hint" class="text-[#5C645E]">${
                  currentShowPricePublic
                    ? 'Activado: los compradores ven el precio y pueden agregarlo al carrito.'
                    : 'Desactivado: los compradores verán «Precio a convenir con la finca».'
                }</span>
              </span>
            </label>
          </div>

          <!-- Nueva Vacuna / Tratamiento / Insumo Opcional -->
          <div class="p-3.5 rounded-2xl bg-[#F5F7F2] border border-[#DCE4DA] space-y-2.5">
            <p class="text-xs font-bold text-[#143022]">+ Registrar Nueva ${isAnimal ? 'Vacuna / Tratamiento' : 'Aplicación / Insumo'} (opcional)</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select name="ev_categoria" class="agro-input text-xs">
                <option value="VACUNA">VACUNA</option>
                <option value="DESPARASITACION">DESPARASITACIÓN</option>
                <option value="INSUMO" ${!isAnimal ? 'selected' : ''}>INSUMO / FERTILIZACIÓN</option>
                <option value="COSECHA">COSECHA</option>
                <option value="MOVILIZACION">MOVILIZACIÓN</option>
              </select>
              <input name="ev_producto" type="text" class="agro-input text-xs" placeholder="Producto / Vacuna" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input name="ev_dosis" type="text" class="agro-input text-xs" placeholder="Dosis (ej. 2 ml)" />
              <input name="ev_descripcion" type="text" class="agro-input text-xs" placeholder="Observación clínica / productiva" />
            </div>
          </div>

          <!-- Actualizar Fotografía en R2 (Galería / Cámara) -->
          <div class="p-3.5 rounded-2xl bg-white/75 border border-stone-200/80 space-y-2">
            <p class="text-xs font-bold text-[#143022]">Actualizar Fotografía en Cloudflare R2 (opcional)</p>
            <input id="edit-photo-gallery" data-edit-photo type="file" accept="image/*" class="hidden" />
            <input id="edit-photo-camera" data-edit-photo type="file" accept="image/*" capture="environment" class="hidden" />
            <div class="grid grid-cols-2 gap-2">
              <button type="button" id="btn-edit-photo-gallery" class="agro-btn-secondary text-xs">🖼️ Galería</button>
              <button type="button" id="btn-edit-photo-camera" class="agro-btn-primary text-xs">📸 Cámara</button>
            </div>
            <p id="edit-photo-status" class="text-[11px] text-[#556159]">Sin nueva foto seleccionada.</p>
          </div>

          <div class="flex flex-col sm:flex-row justify-end gap-2 pt-2">
            <button type="button" id="edit-modal-cancel" class="agro-btn-secondary w-full sm:w-auto text-xs">Cancelar</button>
            <button type="submit" id="edit-modal-submit" class="agro-btn-primary w-full sm:w-auto text-xs">💾 Guardar Cambios en Turso</button>
          </div>
        </form>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('#edit-modal-close')?.addEventListener('click', closeModal);
  overlay.querySelector('#edit-modal-cancel')?.addEventListener('click', closeModal);

  const gInput = overlay.querySelector<HTMLInputElement>('#edit-photo-gallery');
  const cInput = overlay.querySelector<HTMLInputElement>('#edit-photo-camera');
  overlay.querySelector('#btn-edit-photo-gallery')?.addEventListener('click', (e) => {
    e.preventDefault();
    gInput?.click();
  });
  overlay.querySelector('#btn-edit-photo-camera')?.addEventListener('click', (e) => {
    e.preventDefault();
    cInput?.click();
  });
  overlay.querySelectorAll<HTMLInputElement>('[data-edit-photo]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const f = inp.files?.[0];
      if (!f) return;
      stagedPhotoFile = f;
      const st = overlay.querySelector<HTMLElement>('#edit-photo-status');
      if (st) st.textContent = `✔ Foto lista para subir a R2: ${f.name}`;
    });
  });

  const editPriceInput = overlay.querySelector<HTMLInputElement>('#edit-price-usd');
  const editPriceBsPreview = overlay.querySelector<HTMLElement>('#edit-price-bs-preview');
  const editShowPriceInput = overlay.querySelector<HTMLInputElement>('#edit-show-price-public');
  const editShowPriceHint = overlay.querySelector<HTMLElement>('#edit-show-price-hint');

  editPriceInput?.addEventListener('input', () => {
    const val = Number.parseFloat(editPriceInput.value || '');
    if (editPriceBsPreview) {
      editPriceBsPreview.textContent =
        Number.isFinite(val) && val > 0 ? formatBs(val, appState.bcvRate) : 'Sin precio definido';
    }
  });
  editShowPriceInput?.addEventListener('change', () => {
    if (!editShowPriceHint || !editShowPriceInput) return;
    editShowPriceHint.textContent = editShowPriceInput.checked
      ? 'Activado: los compradores ven el precio y pueden agregarlo al carrito.'
      : 'Desactivado: los compradores verán «Precio a convenir con la finca».';
  });

  overlay.querySelector<HTMLFormElement>('#edit-record-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formEl = e.currentTarget as HTMLFormElement;
    const submitBtn = overlay.querySelector<HTMLButtonElement>('#edit-modal-submit');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando en Turso…';
    }

    try {
      const fd = new FormData(formEl);
      const publicoVitrina = Boolean(
        formEl.querySelector<HTMLInputElement>('input[name="publico_vitrina"]')?.checked,
      );
      const rawPriceUsd = String(fd.get('price_usd') || '').trim();
      const parsedPriceUsd = rawPriceUsd ? Number.parseFloat(rawPriceUsd) : NaN;
      const priceUsd =
        Number.isFinite(parsedPriceUsd) && parsedPriceUsd > 0 ? Number(parsedPriceUsd.toFixed(2)) : null;
      const priceUnit = priceUsd ? String(fd.get('price_unit') || '').trim() || null : null;
      const showPricePublic = formEl.querySelector<HTMLInputElement>('#edit-show-price-public')?.checked
        ? 1
        : 0;
      const evDesc = String(fd.get('ev_descripcion') || '').trim();
      const evProd = String(fd.get('ev_producto') || '').trim();
      const evDosis = String(fd.get('ev_dosis') || '').trim();
      const evCat = String(fd.get('ev_categoria') || 'VACUNA').trim();

      const updates: Record<string, unknown> = isAnimal
        ? {
            nombre: String(fd.get('nombre') || '').trim() || null,
            identificador_visual: String(fd.get('identificador_visual') || '').trim(),
            raza: String(fd.get('raza') || '').trim(),
            peso_actual_kg: String(fd.get('peso_actual_kg') || '').trim()
              ? Number.parseFloat(String(fd.get('peso_actual_kg')))
              : null,
            estado_sanitario: String(fd.get('estado_sanitario') || 'APTO'),
            dias_retiro: Math.max(0, Number.parseInt(String(fd.get('dias_retiro') || '0'), 10) || 0),
            publico_vitrina: publicoVitrina ? 1 : 0,
            price_usd: priceUsd,
            price_unit: priceUnit,
            show_price_public: showPricePublic,
          }
        : {
            codigo_lote: String(fd.get('codigo_lote') || '').trim(),
            rubro: String(fd.get('rubro') || '').trim(),
            variedad: String(fd.get('variedad') || '').trim() || null,
            superficie_ha: Number.parseFloat(String(fd.get('superficie_ha') || '1')) || 1,
            estado_lote: String(fd.get('estado_lote') || 'ACTIVO'),
            fecha_cosecha_estimada: String(fd.get('fecha_cosecha_estimada') || '').trim() || null,
            publico_vitrina: publicoVitrina ? 1 : 0,
            price_usd: priceUsd,
            price_unit: priceUnit,
            show_price_public: showPricePublic,
          };

      const res = await fetch('/api/pasaporte', {
        method: 'PUT',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          tipo: params.tipo,
          id: recordId,
          actor_email: session?.email ?? '',
          actor_user_id: session?.credentialId ?? '',
          actor_rol: session?.rol ?? 'PRODUCTOR',
          updates,
          nuevo_evento:
            evDesc || evProd
              ? {
                  categoria_evento: evCat,
                  descripcion: evDesc,
                  producto_aplicado: evProd || null,
                  dosis: evDosis || null,
                  dias_retiro: isAnimal
                    ? Math.max(0, Number.parseInt(String(fd.get('dias_retiro') || '0'), 10) || 0)
                    : 0,
                }
              : null,
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; unidad_id?: string; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'No se pudo actualizar el registro en Turso.');
      }

      if (stagedPhotoFile) {
        const compressed = await compressImageToWebP(stagedPhotoFile);
        const dataBase64 = await blobToBase64(compressed.blob);
        const upRes = await fetch('/api/upload-media', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            evidencia_id: generateUUIDv7(),
            unidad_id: payload.unidad_id || (isAnimal ? a!.unidad_id : l!.unidad_id),
            entidad_tipo: params.tipo,
            entidad_id: recordId,
            foto_sha256: compressed.foto_sha256,
            content_type: 'image/webp',
            data_base64: dataBase64,
          }),
        });
        const upPayload = (await upRes.json()) as { ok?: boolean; error?: string };
        if (!upRes.ok || !upPayload.ok) {
          throw new Error(upPayload.error || 'Datos guardados, pero falló la subida de foto a R2.');
        }
      }

      closeModal();
      pushToast('Registro actualizado en Turso. Su QR público refleja los cambios al instante.', 'success');
      params.onSaved();
    } catch (err) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '💾 Guardar Cambios en Turso';
      }
      pushToast(err instanceof Error ? err.message : 'Error actualizando registro.', 'error');
    }
  });
}

function extractApiErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) return obj.error;
  if (obj.error && typeof obj.error === 'object') {
    const nested = obj.error as Record<string, unknown>;
    if (typeof nested.message === 'string' && nested.message.trim()) return nested.message;
    try {
      return JSON.stringify(obj.error);
    } catch {
      return fallback;
    }
  }
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
  try {
    return JSON.stringify(payload);
  } catch {
    return fallback;
  }
}

export async function renderDashboardView(container: HTMLElement): Promise<void> {
  const nfcSupported = isWebNfcSupported();
  const online = isEffectivelyOnline();
  const session = appState.currentSession;

  let unidades: UnidadProduccionRecord[] = [];
  let lotes: LoteCultivoRecord[] = [];
  let animales: AnimalRecord[] = [];
  let eventos: EventoTrazabilidadRecord[] = [];
  let evidenciasCount = 0;
  let serverError = '';

  if (session) {
    try {
      const res = await fetch('/api/pasaporte?list=1', {
        method: 'GET',
        cache: 'no-store',
        headers: buildAuthHeaders(session, { Accept: 'application/json' }),
      });
      const rawText = await res.text();
      let payload: {
        ok?: boolean;
        error?: unknown;
        message?: unknown;
        unidades?: UnidadProduccionRecord[];
        animales?: AnimalRecord[];
        lotes?: LoteCultivoRecord[];
        eventos?: EventoTrazabilidadRecord[];
        evidenciasCount?: number;
      } = {};
      try {
        payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
      } catch {
        throw new Error(rawText.slice(0, 180) || `Respuesta inválida del servidor (${res.status}).`);
      }
      if (!res.ok || !payload.ok) {
        throw new Error(
          extractApiErrorMessage(payload, `Error del servidor (${res.status}) al consultar Turso.`),
        );
      }
      unidades = payload.unidades ?? [];
      animales = payload.animales ?? [];
      lotes = payload.lotes ?? [];
      eventos = payload.eventos ?? [];
      evidenciasCount = payload.evidenciasCount ?? 0;
    } catch (err) {
      serverError =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null
            ? JSON.stringify(err)
            : String(err || 'No se pudo conectar con la base de datos Turso.');
    }
  }

  // Cabecera exclusiva del perfil autenticado (nunca muestra fincas de otra cuenta)
  const activeUnit: UnidadProduccionRecord | null = session?.finca
    ? {
        id: session.unidadId || unidades[0]?.id || appState.activeUnidadId,
        nombre: session.finca,
        municipio: session.ubicacion || unidades[0]?.municipio || 'Venezuela',
        codigo_estado: unidades[0]?.codigo_estado || 'VE',
        vocacion: unidades[0]?.vocacion || 'MIXTA',
        propietario_nombre: session.nombre,
        created_at: unidades[0]?.created_at || '',
        updated_at: unidades[0]?.updated_at || '',
      }
    : (unidades[0] ?? null);

  const sortedEventos = [...eventos]
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
    .slice(0, 6);

  const syncedCount = eventos.length;
  const pendingCount = 0;
  const enRetiroCount = animales.filter((a) => a.estado_sanitario === 'EN_RETIRO').length;
  const totalTrazabilidad = animales.length + lotes.length;
  const speciesMap = new Map(SPECIES_CATALOG.map((s) => [s.code, s]));
  const hasUltra = isHaciendaUltraSession(session);
  const isCaporalRole = session?.teamRole === 'CAPORAL' && session?.rol !== 'SUPER_ADMIN';

  interface FarmAlertItem {
    severity: 'WARNING' | 'INFO';
    kind: string;
    title: string;
    detail: string;
  }
  const farmAlerts: FarmAlertItem[] = [];
  const nowMs = Date.now();
  for (const a of animales) {
    if (a.estado_sanitario === 'EN_RETIRO') {
      farmAlerts.push({
        severity: 'WARNING',
        kind: 'Retiro Sanitario',
        title: `${a.nombre || a.identificador_visual} (${a.especie})`,
        detail: a.fecha_fin_retiro
          ? `Período de retiro activo hasta ${a.fecha_fin_retiro}. No movilizar para faena/ordeño.`
          : 'En retiro sanitario activo. Verificar fecha de liberación.',
      });
    }
    const animalEvents = eventos.filter((ev) => ev.entidad_id === a.id);
    const hasVacuna = animalEvents.some((ev) => ev.categoria_evento === 'VACUNA');
    if (!hasVacuna) {
      farmAlerts.push({
        severity: 'INFO',
        kind: 'Ciclo Vacunación',
        title: `${a.nombre || a.identificador_visual} (${a.especie})`,
        detail: 'Sin vacuna encadenada registrada. Programa esquema preventivo (Aftosa / Clostridial).',
      });
    }
    if (a.proposito === 'CRIA' || a.sexo === 'H') {
      farmAlerts.push({
        severity: 'INFO',
        kind: 'Control Reproductivo',
        title: `${a.nombre || a.identificador_visual} (${a.raza})`,
        detail: `Ciclo reproductivo / seguimiento de gestación (${a.proposito}).`,
      });
    }
  }
  for (const l of lotes) {
    if (l.fecha_cosecha_estimada) {
      const harvestMs = Date.parse(l.fecha_cosecha_estimada);
      if (Number.isFinite(harvestMs)) {
        const diffDays = Math.ceil((harvestMs - nowMs) / (1000 * 60 * 60 * 24));
        if (diffDays <= 20) {
          farmAlerts.push({
            severity: diffDays <= 5 ? 'WARNING' : 'INFO',
            kind: 'Cosecha / Ciclo Agrícola',
            title: `${l.rubro} (${l.codigo_lote})`,
            detail:
              diffDays < 0
                ? `Fecha estimada de cosecha superada (${l.fecha_cosecha_estimada}). Actualiza estado a COSECHADO.`
                : `Cosecha estimada en ${diffDays} día(s) (${l.fecha_cosecha_estimada}).`,
          });
        }
      }
    }
  }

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
      <div id="dashboard-seller-order-alert" class="hidden"></div>
      ${
        session && session.rol !== 'SUPER_ADMIN' && session.kybStatus !== 'APROBADO'
          ? `<div class="rounded-2xl p-4 bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p class="font-bold">🔒 Verificación Legal KYB pendiente (${escapeHtml(session.kybStatus ?? 'NO_ENVIADO')})</p>
                <p class="mt-0.5 text-[11px]">La emisión de nuevos pasaportes y publicación en vitrina están bloqueadas hasta completar tu KYB en Perfil y recibir aprobación de <span class="font-mono">SUPER_ADMIN</span>.</p>
              </div>
              <button type="button" data-nav-tab="perfil" class="agro-btn-primary text-xs shrink-0">Completar KYB en Perfil</button>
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
              ${escapeHtml(activeUnit?.nombre ?? `Bienvenido(a), ${session?.nombre || 'Productor'}`)}
            </h2>
            <p class="mt-1 text-xs sm:text-sm text-[#556159] leading-relaxed">
              ${
                activeUnit
                  ? `${escapeHtml(activeUnit.municipio)}, <span class="font-mono font-semibold text-[#B85D3B]">${escapeHtml(activeUnit.codigo_estado)}</span> · Vocación ${escapeHtml(activeUnit.vocacion)} · ${escapeHtml(activeUnit.propietario_nombre)}`
                  : 'Tu cuenta es nueva y aún no tiene finca ni pasaportes registrados. Configura tu perfil o emite tu primer pasaporte digital.'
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
            <button
              type="button"
              id="btn-dashboard-consolidated-dossier"
              class="agro-btn-secondary w-full sm:w-auto active:scale-[0.98] transition-all duration-200 text-xs"
            >
              <span>📄 Dossier PDF Hacienda</span>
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

      <!-- Alertas Sanitarias y Reproductivas (Exclusivo Hacienda Ultra IA) -->
      ${
        hasUltra
          ? `
        <section class="glass-card p-4 sm:p-5 space-y-3 border-l-4 border-l-[#D4AF37]">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold uppercase tracking-wide px-2.5 py-0.5 rounded-full bg-[#D4AF37]/20 text-[#7F4F24] border border-[#D4AF37]/50">
                Hacienda Ultra IA
              </span>
              <h3 class="text-sm sm:text-base font-bold text-[#1B4332]">Alertas Sanitarias y Reproductivas</h3>
            </div>
            <span class="text-xs font-mono font-semibold text-[#1B4332] bg-[#E9F2EC] px-2.5 py-0.5 rounded-full">
              ${farmAlerts.length} ${farmAlerts.length === 1 ? 'alerta' : 'alertas'}
            </span>
          </div>
          ${
            farmAlerts.length === 0
              ? `<p class="text-xs text-[#556159] py-3 px-4 rounded-2xl bg-white/70 border border-slate-200">
                  ✔ Todo el rebaño y los lotes están al día en vacunación, retiro sanitario y ciclos productivos.
                </p>`
              : `<div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  ${farmAlerts
                    .slice(0, 6)
                    .map(
                      (al) => `
                        <div class="p-3 rounded-2xl border ${
                          al.severity === 'WARNING'
                            ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                            : 'bg-white/85 border-slate-200 text-slate-800'
                        } space-y-1">
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                              al.severity === 'WARNING'
                                ? 'bg-amber-200 text-amber-950'
                                : 'bg-[#1B4332]/10 text-[#1B4332]'
                            }">${escapeHtml(al.kind)}</span>
                            <span class="text-xs font-bold truncate">${escapeHtml(al.title)}</span>
                          </div>
                          <p class="text-[11px] leading-snug opacity-90">${escapeHtml(al.detail)}</p>
                        </div>
                      `,
                    )
                    .join('')}
                </div>`
          }
        </section>
      `
          : `
        <section>
          ${renderUltraUpgradeCardHtml({
            featureTitle: 'Alertas Sanitarias / Reproductivas y Dossier PDF Exportable',
            featureDescription:
              'Recibe recordatorios automáticos por ciclo de vacunación, períodos de retiro, cosecha y exporta dossiers PDF con tu logo y sello criptográfico.',
            compact: true,
          })}
        </section>
      `
      }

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
                      const animalPublicUrl = buildPublicUrl(`/v/${encodeURIComponent(animal.id)}`);
                      const nfcKey = `animal-${animal.id}`;
                      return `
                        <div class="p-3 rounded-2xl bg-white/65 border border-white/75 space-y-2.5">
                          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center flex-wrap gap-1.5">
                                <span class="text-base leading-none">${sp?.icon ?? '🐾'}</span>
                                <span class="font-semibold text-sm text-[#1F2421] truncate max-w-full">${escapeHtml(displayTitle)}</span>
                                <span class="font-mono text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(animal.especie)}</span>
                                ${renderCardPriceBadgeHtml(animal)}
                              </div>
                              <p class="mt-1 text-[11px] text-[#556159] font-mono break-words">
                                ID: ${escapeHtml(animal.identificador_visual)} · ${escapeHtml(animal.modalidad_registro)} · seq #${animal.seq_actual}
                              </p>
                            </div>
                            <div class="flex items-center flex-wrap gap-1.5 shrink-0">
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
                                <span>📱 Ver QR</span>
                              </button>
                              <button
                                type="button"
                                data-nfc-toggle="${escapeHtml(nfcKey)}"
                                aria-expanded="false"
                                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#7F4F24]/12 hover:bg-[#7F4F24] hover:text-white border border-[#7F4F24]/30 text-[#7F4F24] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                              >
                                <span>📡 Enviar o recibir por NFC</span>
                              </button>
                              <button
                                type="button"
                                data-dossier-tipo="ANIMAL"
                                data-dossier-id="${escapeHtml(animal.id)}"
                                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-[#F1F5F2] border border-[#D4AF37]/60 text-[#7F4F24] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                              >
                                <span>📄 Dossier PDF</span>
                              </button>
                              ${
                                typeof animal.price_usd === 'number' && animal.price_usd > 0
                                  ? `<button
                                      type="button"
                                      data-toggle-price-tipo="ANIMAL"
                                      data-toggle-price-id="${escapeHtml(animal.id)}"
                                      data-toggle-price-next="${Number(animal.show_price_public ?? 0) === 1 ? '0' : '1'}"
                                      class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-emerald-50 border border-[#2D6A4F]/30 text-[#1B4332] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                                    >
                                      <span>${Number(animal.show_price_public ?? 0) === 1 ? '🔒 Ocultar Precio' : '👁️ Mostrar Precio'}</span>
                                    </button>`
                                  : ''
                              }
                              <button
                                type="button"
                                data-edit-tipo="ANIMAL"
                                data-edit-id="${escapeHtml(animal.id)}"
                                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-emerald-50 border border-[#143022]/20 text-[#143022] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                              >
                                <span>✏️ Editar</span>
                              </button>
                              ${
                                isCaporalRole
                                  ? ''
                                  : `<button
                                      type="button"
                                      data-delete-tipo="ANIMAL"
                                      data-delete-id="${escapeHtml(animal.id)}"
                                      data-delete-label="${escapeHtml(displayTitle)}"
                                      class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-red-50 border border-red-200 text-red-700 text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                                    >
                                      <span>🗑️ Eliminar</span>
                                    </button>`
                              }
                            </div>
                          </div>
                          <div data-nfc-panel="${escapeHtml(nfcKey)}" class="hidden pt-2.5 border-t border-[#143022]/10 space-y-2">
                            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <button
                                type="button"
                                data-nfc-send-url="${escapeHtml(animalPublicUrl)}"
                                data-nfc-send-title="${escapeHtml(displayTitle)}"
                                data-nfc-panel-key="${escapeHtml(nfcKey)}"
                                class="agro-btn-leather w-full text-xs py-2"
                              >
                                <span>📡 Grabar Chip NFC</span>
                              </button>
                              <button
                                type="button"
                                data-nfc-receive="1"
                                data-nfc-panel-key="${escapeHtml(nfcKey)}"
                                class="agro-btn-amber w-full text-xs py-2"
                              >
                                <span>📥 Leer Chip NFC</span>
                              </button>
                              <button
                                type="button"
                                data-share-guide-id="${escapeHtml(animal.id)}"
                                data-share-guide-tipo="ANIMAL"
                                data-share-guide-title="${escapeHtml(displayTitle)}"
                                data-share-guide-sub="${escapeHtml(displaySub)}"
                                data-share-guide-url="${escapeHtml(animalPublicUrl)}"
                                class="agro-btn-primary w-full text-xs py-2"
                              >
                                <span>👥 Enviar a Usuario / QR</span>
                              </button>
                            </div>
                            <p data-nfc-status="${escapeHtml(nfcKey)}" class="text-[11px] text-[#556159]">
                              Graba en chip NFC físico (NTAG213/215) o usa «Enviar a Usuario / QR» para transferir sin tag físico.
                            </p>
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
                      const lotePublicUrl = buildPublicUrl(`/v/${encodeURIComponent(lote.id)}`);
                      const nfcKey = `lote-${lote.id}`;
                      return `
                        <div class="p-3 rounded-2xl bg-white/65 border border-white/75 space-y-2.5">
                          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center flex-wrap gap-1.5 min-w-0">
                                <span class="shrink-0">🌾</span>
                                <span class="font-semibold text-sm text-[#1F2421] truncate">${escapeHtml(displayTitle)}</span>
                                ${renderCardPriceBadgeHtml(lote)}
                              </div>
                              <p class="mt-1 text-[11px] text-[#556159] font-mono break-words">
                                ${escapeHtml(lote.codigo_lote)} · ${lote.superficie_ha} ha · hash ${escapeHtml(shortHash(lote.ultimo_hash, 6))}
                              </p>
                            </div>
                            <div class="flex items-center flex-wrap gap-1.5 shrink-0">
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
                                <span>📱 Ver QR</span>
                              </button>
                              <button
                                type="button"
                                data-nfc-toggle="${escapeHtml(nfcKey)}"
                                aria-expanded="false"
                                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#7F4F24]/12 hover:bg-[#7F4F24] hover:text-white border border-[#7F4F24]/30 text-[#7F4F24] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                              >
                                <span>📡 Enviar o recibir por NFC</span>
                              </button>
                              <button
                                type="button"
                                data-dossier-tipo="LOTE"
                                data-dossier-id="${escapeHtml(lote.id)}"
                                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-[#F1F5F2] border border-[#D4AF37]/60 text-[#7F4F24] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                              >
                                <span>📄 Dossier PDF</span>
                              </button>
                              ${
                                typeof lote.price_usd === 'number' && lote.price_usd > 0
                                  ? `<button
                                      type="button"
                                      data-toggle-price-tipo="LOTE"
                                      data-toggle-price-id="${escapeHtml(lote.id)}"
                                      data-toggle-price-next="${Number(lote.show_price_public ?? 0) === 1 ? '0' : '1'}"
                                      class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-emerald-50 border border-[#2D6A4F]/30 text-[#1B4332] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                                    >
                                      <span>${Number(lote.show_price_public ?? 0) === 1 ? '🔒 Ocultar Precio' : '👁️ Mostrar Precio'}</span>
                                    </button>`
                                  : ''
                              }
                              <button
                                type="button"
                                data-edit-tipo="LOTE"
                                data-edit-id="${escapeHtml(lote.id)}"
                                class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-emerald-50 border border-[#143022]/20 text-[#143022] text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                              >
                                <span>✏️ Editar</span>
                              </button>
                              ${
                                isCaporalRole
                                  ? ''
                                  : `<button
                                      type="button"
                                      data-delete-tipo="LOTE"
                                      data-delete-id="${escapeHtml(lote.id)}"
                                      data-delete-label="${escapeHtml(displayTitle)}"
                                      class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-red-50 border border-red-200 text-red-700 text-[11px] font-semibold transition-all duration-200 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                                    >
                                      <span>🗑️ Eliminar</span>
                                    </button>`
                              }
                            </div>
                          </div>
                          <div data-nfc-panel="${escapeHtml(nfcKey)}" class="hidden pt-2.5 border-t border-[#143022]/10 space-y-2">
                            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <button
                                type="button"
                                data-nfc-send-url="${escapeHtml(lotePublicUrl)}"
                                data-nfc-send-title="${escapeHtml(displayTitle)}"
                                data-nfc-panel-key="${escapeHtml(nfcKey)}"
                                class="agro-btn-leather w-full text-xs py-2"
                              >
                                <span>📡 Grabar Chip NFC</span>
                              </button>
                              <button
                                type="button"
                                data-nfc-receive="1"
                                data-nfc-panel-key="${escapeHtml(nfcKey)}"
                                class="agro-btn-amber w-full text-xs py-2"
                              >
                                <span>📥 Leer Chip NFC</span>
                              </button>
                              <button
                                type="button"
                                data-share-guide-id="${escapeHtml(lote.id)}"
                                data-share-guide-tipo="LOTE"
                                data-share-guide-title="${escapeHtml(displayTitle)}"
                                data-share-guide-sub="${escapeHtml(displaySub)}"
                                data-share-guide-url="${escapeHtml(lotePublicUrl)}"
                                class="agro-btn-primary w-full text-xs py-2"
                              >
                                <span>👥 Enviar a Usuario / QR</span>
                              </button>
                            </div>
                            <p data-nfc-status="${escapeHtml(nfcKey)}" class="text-[11px] text-[#556159]">
                              Graba en chip NFC físico (NTAG213/215) o usa «Enviar a Usuario / QR» para transferir sin tag físico.
                            </p>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      </section>

      <!-- Trazabilidad de Traspasos P2P (Recibidos en Custodia / Transferidos) -->
      <div id="dashboard-p2p-custody-host"></div>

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

  // Botón desplegable "📡 Enviar o recibir por NFC" en tarjetas de animales y lotes
  container.querySelectorAll<HTMLButtonElement>('[data-nfc-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const key = btn.dataset.nfcToggle ?? '';
      if (!key) return;
      const panel = container.querySelector<HTMLElement>(`[data-nfc-panel="${CSS.escape(key)}"]`);
      if (!panel) return;
      const isOpening = panel.classList.contains('hidden');
      // Cierra otros paneles NFC abiertos para mantener la vista limpia
      container.querySelectorAll<HTMLElement>('[data-nfc-panel]').forEach((p) => {
        if (p !== panel) p.classList.add('hidden');
      });
      container.querySelectorAll<HTMLButtonElement>('[data-nfc-toggle]').forEach((b) => {
        if (b !== btn) b.setAttribute('aria-expanded', 'false');
      });
      panel.classList.toggle('hidden', !isOpening);
      btn.setAttribute('aria-expanded', isOpening ? 'true' : 'false');
    });
  });

  const setCardNfcStatus = (key: string, msg: string, tone: 'info' | 'success' | 'warning' = 'info'): void => {
    const el = container.querySelector<HTMLElement>(`[data-nfc-status="${CSS.escape(key)}"]`);
    if (!el) return;
    el.textContent = msg;
    el.className = `text-[11px] font-medium ${
      tone === 'success'
        ? 'text-emerald-800'
        : tone === 'warning'
          ? 'text-amber-800'
          : 'text-[#556159]'
    }`;
  };

  container.querySelectorAll<HTMLButtonElement>('[data-nfc-send-url]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const url = btn.dataset.nfcSendUrl ?? '';
      const title = btn.dataset.nfcSendTitle ?? 'Pasaporte AgroPass 360';
      const key = btn.dataset.nfcPanelKey ?? '';
      if (!url) return;
      void enviarPorNfc(url, title, (msg, tone) => setCardNfcStatus(key, msg, tone));
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-nfc-receive]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const key = btn.dataset.nfcPanelKey ?? '';
      void recibirPorNfc((msg, tone) => setCardNfcStatus(key, msg, tone));
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-share-guide-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const id = btn.dataset.shareGuideId ?? '';
      const tipo = (btn.dataset.shareGuideTipo as 'ANIMAL' | 'LOTE') || 'ANIMAL';
      const title = btn.dataset.shareGuideTitle ?? 'Pasaporte AgroPass 360';
      const subtitle = btn.dataset.shareGuideSub ?? '';
      const publicUrl = btn.dataset.shareGuideUrl ?? '';
      if (!publicUrl) return;
      void openSharePassportGuideModal({
        passportId: id,
        passportTipo: tipo,
        title,
        subtitle,
        publicUrl,
      });
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-upgrade-ultra]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void openPaymentCheckoutModal({
        planTier: 'HACIENDA_ULTRA',
        billingCycle: 'MONTHLY',
        promoMonthsUsed: session?.promoMonthsUsed ?? 0,
        onSubmitted: () => void renderDashboardView(container),
      });
    });
  });

  container.querySelector('#btn-dashboard-consolidated-dossier')?.addEventListener('click', () => {
    if (!hasUltra) {
      pushToast('El Dossier PDF exportable está disponible en Hacienda Ultra IA.', 'info');
      void openPaymentCheckoutModal({
        planTier: 'HACIENDA_ULTRA',
        billingCycle: 'MONTHLY',
        promoMonthsUsed: session?.promoMonthsUsed ?? 0,
        onSubmitted: () => void renderDashboardView(container),
      });
      return;
    }
    void openDossierPdfModal({
      mode: 'consolidated',
      animales,
      lotes,
      eventos,
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-dossier-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!hasUltra) {
        pushToast('El Dossier PDF con logo y sello criptográfico está disponible en Hacienda Ultra IA.', 'info');
        void openPaymentCheckoutModal({
          planTier: 'HACIENDA_ULTRA',
          billingCycle: 'MONTHLY',
          promoMonthsUsed: session?.promoMonthsUsed ?? 0,
          onSubmitted: () => void renderDashboardView(container),
        });
        return;
      }
      const id = btn.dataset.dossierId ?? '';
      const tipo = btn.dataset.dossierTipo as 'ANIMAL' | 'LOTE';
      if (tipo === 'ANIMAL') {
        const animal = animales.find((x) => x.id === id);
        if (!animal) return;
        void openDossierPdfModal({ mode: 'single', tipo: 'ANIMAL', animal, eventos });
      } else {
        const lote = lotes.find((x) => x.id === id);
        if (!lote) return;
        void openDossierPdfModal({ mode: 'single', tipo: 'LOTE', lote, eventos });
      }
    });
  });

  const custodyHost = container.querySelector<HTMLElement>('#dashboard-p2p-custody-host');
  if (custodyHost) {
    void mountP2pCustodySection(custodyHost);
  }

  // Alerta de solicitudes de compra nuevas (`SOLICITADA`) para el productor
  if (session?.credentialId) {
    void (async () => {
      try {
        const ordRes = await fetch('/api/ordenes?scope=seller', {
          headers: buildAuthHeaders(session),
        });
        if (!ordRes.ok) return;
        const ordData = (await ordRes.json()) as {
          ok?: boolean;
          orders?: Array<{ id: string; order_code?: string; buyer_name?: string; tracking_step?: string }>;
        };
        if (!ordData?.ok || !Array.isArray(ordData.orders)) return;
        const pending = ordData.orders.filter((o) => o.tracking_step === 'SOLICITADA');
        const alertEl = container.querySelector<HTMLElement>('#dashboard-seller-order-alert');
        if (!alertEl || pending.length === 0 || !container.isConnected) return;
        const firstOrder = pending[0];
        alertEl.className =
          'rounded-2xl p-4 bg-gradient-to-r from-[#1B4332] to-[#2D6A4F] text-white shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3';
        alertEl.innerHTML = `
          <div class="flex items-center gap-3 min-w-0">
            <span class="w-10 h-10 rounded-xl bg-[#D4AF37] text-[#143022] flex items-center justify-center text-lg font-bold shrink-0">🛒</span>
            <div class="min-w-0">
              <p class="text-xs sm:text-sm font-bold leading-snug">
                Tienes ${pending.length} solicitud(es) de compra nueva(s) de un posible consumidor
              </p>
              <p class="text-[11px] text-emerald-100/85 truncate">
                ${firstOrder.order_code ? `${escapeHtml(firstOrder.order_code)} · ` : ''}${escapeHtml(firstOrder.buyer_name || 'Comprador AgroPass')} espera tu respuesta para coordinar acuerdo.
              </p>
            </div>
          </div>
          <button type="button" id="btn-dashboard-open-pending-order" class="px-4 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#B89428] text-[#143022] text-xs font-extrabold shrink-0 cursor-pointer transition">
            Ver solicitud →
          </button>
        `;
        alertEl.querySelector('#btn-dashboard-open-pending-order')?.addEventListener('click', () => {
          setSelectedOrderId(pending.length === 1 ? firstOrder.id : firstOrder.id);
          appState.activeTab = 'ordenes';
          notifyState();
        });
      } catch {
        // Silencioso si no hay red
      }
    })();
  }

  container.querySelectorAll<HTMLButtonElement>('[data-toggle-price-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.togglePriceId ?? '';
      const tipo = btn.dataset.togglePriceTipo as 'ANIMAL' | 'LOTE';
      const nextShow = btn.dataset.togglePriceNext === '1' ? 1 : 0;
      if (!id || !tipo) return;
      btn.disabled = true;
      try {
        const res = await fetch('/api/pasaporte', {
          method: 'PUT',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            tipo,
            id,
            actor_email: session?.email ?? '',
            actor_user_id: session?.credentialId ?? '',
            actor_rol: session?.rol ?? 'PRODUCTOR',
            updates: { show_price_public: nextShow },
          }),
        });
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        pushToast(
          nextShow === 1 ? 'Precio visible al público en QR, NFC y Vitrina.' : 'Precio ocultado (se mostrará A convenir).',
          'success'
        );
        void renderDashboardView(container);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'No se pudo cambiar la visibilidad del precio.', 'error');
        btn.disabled = false;
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.editId ?? '';
      const tipo = btn.dataset.editTipo as 'ANIMAL' | 'LOTE';
      if (!id || !tipo) return;
      if (tipo === 'ANIMAL') {
        const found = animales.find((item) => item.id === id) as AnimalWithVisibility | undefined;
        if (!found) return;
        openEditRecordModal({
          tipo: 'ANIMAL',
          animal: found,
          onSaved: () => void renderDashboardView(container),
        });
      } else {
        const found = lotes.find((item) => item.id === id) as LoteWithVisibility | undefined;
        if (!found) return;
        openEditRecordModal({
          tipo: 'LOTE',
          lote: found,
          onSaved: () => void renderDashboardView(container),
        });
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteId ?? '';
      const tipo = btn.dataset.deleteTipo as 'ANIMAL' | 'LOTE';
      if (!id || !tipo) return;

      const confirmed = window.confirm(
        '¿Eliminar definitivamente este registro y su pasaporte público?',
      );
      if (!confirmed) return;

      btn.disabled = true;
      try {
        const res = await fetch('/api/pasaporte', {
          method: 'DELETE',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            tipo,
            id,
            actor_email: session?.email ?? '',
            actor_user_id: session?.credentialId ?? '',
            actor_rol: session?.rol ?? 'PRODUCTOR',
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'No se pudo eliminar el registro en Turso.');
        }
        pushToast('Registro y pasaporte público eliminados definitivamente de Turso.', 'success');
        void renderDashboardView(container);
      } catch (err) {
        btn.disabled = false;
        pushToast(err instanceof Error ? err.message : 'Error eliminando registro.', 'error');
      }
    });
  });
}
