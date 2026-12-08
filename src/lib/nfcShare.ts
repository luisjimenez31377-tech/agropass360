import QRCode from 'qrcode';
import { getWebNfcDiagnostics, mapWebNfcError } from '../nfc/hybridReaderWriter';
import {
  appState,
  buildAuthHeaders,
  escapeHtml,
  getActiveSession,
  pushToast,
} from '../ui/state';

// ============================================================================
// Sistema NFC Universal (Web NFC · NDEFReader) + Transferencia Directa / QR
// ============================================================================

const NFC_OPERATION_TIMEOUT_MS = 15_000;

interface NdefRecordReadLike {
  recordType?: string;
  data?: DataView | ArrayBuffer | string;
}

interface NdefReadingEventLike {
  serialNumber?: string;
  message?: {
    records?: NdefRecordReadLike[];
  };
}

interface NdefReaderUniversalLike {
  write: (
    message: { records: Array<{ recordType: string; data: string }> },
    options?: { overwrite?: boolean; signal?: AbortSignal },
  ) => Promise<void>;
  scan: (options?: { signal?: AbortSignal }) => Promise<void>;
  addEventListener: (
    event: 'reading' | 'readingerror',
    listener: (ev: NdefReadingEventLike) => void,
  ) => void;
  removeEventListener?: (
    event: 'reading' | 'readingerror',
    listener: (ev: NdefReadingEventLike) => void,
  ) => void;
}

export type NfcStatusTone = 'info' | 'success' | 'warning';

export interface NfcStatusCallback {
  (message: string, tone?: NfcStatusTone): void;
}

export interface NfcSendResult {
  ok: boolean;
  mode: 'NFC' | 'FALLBACK' | 'CANCELLED';
  reason?: string;
}

export interface ShareGuideModalParams {
  passportId?: string;
  passportTipo?: 'ANIMAL' | 'LOTE' | 'EMPRESA';
  title: string;
  subtitle?: string;
  publicUrl: string;
  qrDataUrl?: string;
}

let activeNfcController: AbortController | null = null;
let activeNfcCleanup: (() => void) | null = null;

export function checkWebNfcReady() {
  return getWebNfcDiagnostics();
}

export function isWebNfcAvailable(): boolean {
  return getWebNfcDiagnostics().supported;
}

export function cancelActiveNfcOperation(): void {
  if (activeNfcController) {
    try {
      activeNfcController.abort();
    } catch {
      // ignore abort errors
    }
    activeNfcController = null;
  }
  if (activeNfcCleanup) {
    try {
      activeNfcCleanup();
    } catch {
      // ignore cleanup errors
    }
    activeNfcCleanup = null;
  }
}

function getNdefCtor(): (new () => NdefReaderUniversalLike) | null {
  if (!isWebNfcAvailable()) return null;
  return (window as unknown as { NDEFReader: new () => NdefReaderUniversalLike }).NDEFReader;
}

export function normalizePublicNfcUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return typeof window !== 'undefined' ? window.location.origin : 'https://agropass360.vercel.app';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const base =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'https://agropass360.vercel.app';
  return trimmed.startsWith('/') ? `${base}${trimmed}` : `${base}/${trimmed}`;
}

export function inferPassportMetaFromUrl(
  publicUrl: string,
  explicitId?: string,
  explicitTipo?: 'ANIMAL' | 'LOTE' | 'EMPRESA',
): { passportId: string; passportTipo: 'ANIMAL' | 'LOTE' | 'EMPRESA' } {
  if (explicitId && explicitTipo) {
    return { passportId: explicitId, passportTipo: explicitTipo };
  }
  try {
    const parsed = new URL(normalizePublicNfcUrl(publicUrl));
    const pMatch = parsed.pathname.match(/^\/(?:v|pasaporte)\/([^/?#]+)/i);
    if (pMatch?.[1]) {
      const id = decodeURIComponent(pMatch[1]);
      return {
        passportId: explicitId || id,
        passportTipo: explicitTipo || (id.startsWith('lot') ? 'LOTE' : 'ANIMAL'),
      };
    }
    const eMatch = parsed.pathname.match(/^\/empresa\/([^/?#]+)/i);
    if (eMatch?.[1]) {
      return {
        passportId: explicitId || decodeURIComponent(eMatch[1]),
        passportTipo: explicitTipo || 'EMPRESA',
      };
    }
  } catch {
    // ignore URL parse failure
  }
  return {
    passportId: explicitId || publicUrl,
    passportTipo: explicitTipo || 'ANIMAL',
  };
}

/**
 * Modal unificado de Modo 2:
 * 1) Código QR de alta densidad listo para escanear desde "Auditar"
 * 2) Envío directo de la guía al correo de otro usuario registrado en Turso
 * 3) Compartir nativo / Copiar enlace
 */
export async function openSharePassportGuideModal(params: ShareGuideModalParams): Promise<void> {
  document
    .querySelectorAll('[data-agropass-modal="share-guide"]')
    .forEach((el) => el.remove());

  const cleanUrl = normalizePublicNfcUrl(params.publicUrl);
  const { passportId, passportTipo } = inferPassportMetaFromUrl(
    cleanUrl,
    params.passportId,
    params.passportTipo,
  );
  const session = appState.currentSession || getActiveSession();
  const hasNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  let qrDataUrl = params.qrDataUrl || '';
  if (!qrDataUrl) {
    try {
      qrDataUrl = await QRCode.toDataURL(cleanUrl, {
        errorCorrectionLevel: 'H',
        width: 320,
        margin: 2,
        color: { dark: '#000000', light: '#FFFFFF' },
      });
    } catch {
      qrDataUrl = '';
    }
  }

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'share-guide');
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
    <div class="relative z-10 w-full max-w-lg glass-card !bg-white/98 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
      <div class="h-1.5 w-full bg-gradient-to-r from-[#0f3d24] via-[#2D6A4F] to-[#D4AF37]"></div>
      <div class="p-5 sm:p-6 space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
              Enviar Guía / Compartir QR
            </span>
            <h3 class="mt-2 text-base sm:text-lg font-bold text-[#143022] truncate">${escapeHtml(params.title)}</h3>
            ${params.subtitle ? `<p class="text-xs text-[#556159] truncate">${escapeHtml(params.subtitle)}</p>` : ''}
          </div>
          <button type="button" id="guide-modal-close" aria-label="Cerrar" class="inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">
            ✕
          </button>
        </div>

        <!-- Opción A: Envío directo a usuario registrado en Turso -->
        <form id="guide-direct-send-form" class="p-4 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/25 space-y-2.5">
          <div>
            <h4 class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">
              1. Enviar directamente a otro usuario registrado
            </h4>
            <p class="text-[11px] text-[#556159]">
              La guía aparecerá en su bandeja de <strong>Auditar</strong> y <strong>Órdenes</strong> sin necesidad de chip NFC físico.
            </p>
          </div>
          ${
            session?.credentialId
              ? `<div class="space-y-2">
                  <input
                    type="email"
                    name="recipient_email"
                    required
                    placeholder="Correo del usuario destino (ej. comprador@agro.com)"
                    class="agro-input text-xs"
                  />
                  <input
                    type="text"
                    name="note"
                    maxlength="240"
                    placeholder="Nota opcional (ej. Lote disponible para inspección)"
                    class="agro-input text-xs"
                  />
                  <button type="submit" id="btn-guide-send-user" class="agro-btn-primary w-full text-xs">
                    <span>📨 Enviar Guía al Usuario Registrado</span>
                  </button>
                  <p id="guide-direct-send-status" class="text-[11px] hidden"></p>
                </div>`
              : `<p class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  Inicia sesión en AgroPass 360 para enviar guías directo a la bandeja de otros usuarios.
                </p>`
          }
        </form>

        <!-- Opción B: QR de Alta Densidad para escanear desde otro dispositivo -->
        <div class="p-4 rounded-2xl bg-white border border-stone-200 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-xs font-bold uppercase tracking-wide text-[#143022]">
              2. Código QR de Alta Densidad (Cámara / Auditar)
            </h4>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-stone-100 text-stone-700">EC Nivel H</span>
          </div>
          ${
            qrDataUrl
              ? `<div class="flex flex-col items-center">
                  <img src="${qrDataUrl}" alt="QR Pasaporte ${escapeHtml(params.title)}" class="w-48 h-48 rounded-xl border border-stone-200 p-1 bg-white" />
                </div>`
              : ''
          }
          <p class="text-[11px] font-mono text-[#143022] bg-[#F6F4EE] p-2.5 rounded-xl border border-[#E2DDD2] break-all">${escapeHtml(cleanUrl)}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            ${
              hasNativeShare
                ? `<button type="button" id="guide-modal-native-share" class="agro-btn-primary w-full text-xs">
                    <span>📤 WhatsApp / Sistema</span>
                  </button>`
                : ''
            }
            <button type="button" id="guide-modal-copy" class="agro-btn-secondary ${hasNativeShare ? '' : 'sm:col-span-2'} w-full text-xs">
              <span>📋 Copiar Enlace</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('#guide-modal-close')?.addEventListener('click', closeModal);

  overlay.querySelector('#guide-modal-native-share')?.addEventListener('click', async () => {
    try {
      await navigator.share({
        title: `AgroPass 360 — ${params.title}`,
        text: `${params.title} · Pasaporte Digital Certificado`,
        url: cleanUrl,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      pushToast('No se pudo abrir compartir. Usa Copiar Enlace.', 'warning');
    }
  });

  overlay.querySelector('#guide-modal-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(cleanUrl);
      pushToast('Enlace del pasaporte copiado al portapapeles.', 'success');
    } catch {
      pushToast('Copia manualmente el enlace mostrado en pantalla.', 'info');
    }
  });

  const form = overlay.querySelector<HTMLFormElement>('#guide-direct-send-form');
  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!session?.credentialId) return;
    const fd = new FormData(form);
    const recipientEmail = String(fd.get('recipient_email') || '').trim();
    const note = String(fd.get('note') || '').trim();
    const btn = overlay.querySelector<HTMLButtonElement>('#btn-guide-send-user');
    const statusEl = overlay.querySelector<HTMLElement>('#guide-direct-send-status');

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Enviando guía a usuario...';
    }
    if (statusEl) {
      statusEl.className = 'text-[11px] text-[#556159]';
      statusEl.textContent = 'Validando usuario registrado en Turso...';
      statusEl.classList.remove('hidden');
    }

    try {
      const resp = await fetch('/api/ordenes', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'send_passport_guide',
          recipient_email: recipientEmail,
          passport_id: passportId,
          passport_tipo: passportTipo,
          passport_title: params.title,
          passport_subtitle: params.subtitle || null,
          public_url: cleanUrl,
          note: note || null,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      const okText = `✅ Guía enviada correctamente a ${data.guide.recipient_name} (${data.guide.recipient_email}).`;
      if (statusEl) {
        statusEl.className = 'text-[11px] font-semibold text-emerald-800';
        statusEl.textContent = okText;
      }
      pushToast(okText, 'success', 4000);
      form.reset();
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'No se pudo enviar la guía.';
      if (statusEl) {
        statusEl.className = 'text-[11px] font-semibold text-rose-700';
        statusEl.textContent = `⚠️ ${errText}`;
      }
      pushToast(errText, 'error', 4000);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>📨 Enviar Guía al Usuario Registrado</span>';
      }
    }
  });
}

/**
 * Modal de respaldo instantáneo cuando Web NFC no está disponible o falla.
 */
export function showNfcFallbackSheet(
  urlPublica: string,
  titulo: string,
  motivo: string,
): void {
  void openSharePassportGuideModal({
    title: titulo,
    subtitle: motivo,
    publicUrl: urlPublica,
  });
}

function createLiveNfcModal(params: {
  mode: 'WRITE' | 'READ';
  title: string;
  publicUrl?: string;
  onCancel: () => void;
  onRetry?: () => void;
}) {
  document
    .querySelectorAll('[data-agropass-modal="nfc-live-progress"]')
    .forEach((el) => el.remove());

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'nfc-live-progress');
  overlay.className =
    'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/70 backdrop-blur-sm overflow-y-auto overlay-enter';

  const isWrite = params.mode === 'WRITE';
  overlay.innerHTML = `
    <div class="relative z-10 w-full max-w-md glass-card !bg-white/98 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
      <div class="h-1.5 w-full bg-gradient-to-r from-[#1B4332] via-[#2D6A4F] to-[#D4AF37]"></div>
      <div class="p-5 sm:p-6 space-y-4 text-center">
        <div class="flex items-center justify-between gap-2 text-left">
          <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
            ${isWrite ? 'Modo 1 · Grabar Chip NFC' : 'Modo 1 · Leer Chip NFC'}
          </span>
          <button type="button" id="nfc-live-close" class="w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">✕</button>
        </div>

        <h3 class="text-base font-bold text-[#143022] truncate">${escapeHtml(params.title)}</h3>

        <div id="nfc-live-icon-wrap" class="mx-auto w-20 h-20 rounded-full bg-emerald-100 border-2 border-[#1B4332]/30 flex items-center justify-center text-3xl animate-pulse">
          📡
        </div>

        <div id="nfc-live-status-box" class="p-3.5 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/25 space-y-1.5">
          <p id="nfc-live-message" class="text-xs sm:text-sm font-bold text-[#143022]">
            ${
              isWrite
                ? 'Acerque la etiqueta / crotal NFC a la parte trasera del teléfono... Esperando escritura'
                : 'Acerque la etiqueta / crotal NFC a la parte trasera del teléfono... Esperando lectura'
            }
          </p>
          <p id="nfc-live-timer" class="text-[11px] font-mono text-[#2D6A4F]">Tiempo restante: 15 s</p>
        </div>

        <p class="text-[11px] text-[#556159] leading-relaxed">
          Nota técnica: Web NFC funciona únicamente con <strong>etiquetas/crotales físicos (NTAG213/215/216)</strong>. No transfiere directo entre dos teléfonos.
        </p>

        <div class="flex flex-col sm:flex-row gap-2">
          <button type="button" id="nfc-live-cancel" class="agro-btn-secondary w-full text-xs">
            <span>Cancelar</span>
          </button>
          ${
            params.publicUrl
              ? `<button type="button" id="nfc-live-alt-share" class="agro-btn-primary w-full text-xs">
                  <span>📲 Enviar a Usuario / QR</span>
                </button>`
              : ''
          }
        </div>
        <button type="button" id="nfc-live-retry" class="hidden agro-btn-leather w-full text-xs">
          <span>↻ Reintentar NFC</span>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const msgEl = overlay.querySelector<HTMLElement>('#nfc-live-message');
  const timerEl = overlay.querySelector<HTMLElement>('#nfc-live-timer');
  const iconEl = overlay.querySelector<HTMLElement>('#nfc-live-icon-wrap');
  const boxEl = overlay.querySelector<HTMLElement>('#nfc-live-status-box');
  const cancelBtn = overlay.querySelector<HTMLButtonElement>('#nfc-live-cancel');
  const retryBtn = overlay.querySelector<HTMLButtonElement>('#nfc-live-retry');

  const close = () => {
    overlay.remove();
  };

  overlay.querySelector('#nfc-live-close')?.addEventListener('click', () => {
    params.onCancel();
    close();
  });
  cancelBtn?.addEventListener('click', () => {
    params.onCancel();
    close();
  });
  overlay.querySelector('#nfc-live-alt-share')?.addEventListener('click', () => {
    params.onCancel();
    close();
    if (params.publicUrl) {
      void openSharePassportGuideModal({
        title: params.title,
        publicUrl: params.publicUrl,
      });
    }
  });
  retryBtn?.addEventListener('click', () => {
    close();
    params.onRetry?.();
  });

  return {
    updateCountdown: (secondsLeft: number) => {
      if (timerEl) timerEl.textContent = `Tiempo restante: ${Math.max(0, secondsLeft)} s`;
    },
    setSuccess: (text: string) => {
      if (iconEl) {
        iconEl.classList.remove('animate-pulse');
        iconEl.textContent = '✅';
        iconEl.className =
          'mx-auto w-20 h-20 rounded-full bg-emerald-100 border-2 border-emerald-500 flex items-center justify-center text-3xl';
      }
      if (boxEl) {
        boxEl.className = 'p-3.5 rounded-2xl bg-emerald-50 border border-emerald-300 space-y-1.5';
      }
      if (msgEl) {
        msgEl.className = 'text-xs sm:text-sm font-bold text-emerald-900';
        msgEl.textContent = text;
      }
      if (timerEl) timerEl.textContent = 'Operación completada';
      if (cancelBtn) cancelBtn.textContent = 'Cerrar';
    },
    setError: (text: string) => {
      if (iconEl) {
        iconEl.classList.remove('animate-pulse');
        iconEl.textContent = '⚠️';
        iconEl.className =
          'mx-auto w-20 h-20 rounded-full bg-amber-100 border-2 border-amber-400 flex items-center justify-center text-3xl';
      }
      if (boxEl) {
        boxEl.className = 'p-3.5 rounded-2xl bg-amber-50 border border-amber-300 space-y-1.5';
      }
      if (msgEl) {
        msgEl.className = 'text-xs sm:text-sm font-bold text-amber-950';
        msgEl.textContent = text;
      }
      if (timerEl) timerEl.textContent = 'Sin respuesta del chip NFC';
      if (cancelBtn) cancelBtn.textContent = 'Cerrar';
      if (params.onRetry && retryBtn) {
        retryBtn.classList.remove('hidden');
      }
    },
    close,
  };
}

/**
 * Modo 1 (Escritura): Graba un registro NDEF limpio de tipo `url` en una etiqueta/crotal NFC físico
 * con verificación de contexto seguro, UI de espera animada, Cancelar y timeout de 15 s.
 */
export async function enviarPorNfc(
  urlPublica: string,
  titulo: string,
  onStatus?: NfcStatusCallback,
): Promise<NfcSendResult> {
  const cleanUrl = normalizePublicNfcUrl(urlPublica);
  const diag = checkWebNfcReady();
  const NdefCtor = getNdefCtor();

  if (!diag.supported || !NdefCtor) {
    const msg =
      diag.reason ||
      'Este navegador o dispositivo no soporta Web NFC. Usa "Enviar Guía a Usuario / Compartir QR".';
    onStatus?.(msg, 'warning');
    pushToast(msg, 'warning', 4500);
    await openSharePassportGuideModal({
      title: titulo,
      subtitle: msg,
      publicUrl: cleanUrl,
    });
    return { ok: false, mode: 'FALLBACK', reason: msg };
  }

  cancelActiveNfcOperation();
  const controller = new AbortController();
  activeNfcController = controller;

  let timedOut = false;
  let cancelledByUser = false;
  let remainingSec = Math.round(NFC_OPERATION_TIMEOUT_MS / 1000);

  const modal = createLiveNfcModal({
    mode: 'WRITE',
    title: titulo,
    publicUrl: cleanUrl,
    onCancel: () => {
      cancelledByUser = true;
      controller.abort();
    },
    onRetry: () => {
      void enviarPorNfc(cleanUrl, titulo, onStatus);
    },
  });

  const intervalId = setInterval(() => {
    remainingSec -= 1;
    modal.updateCountdown(remainingSec);
  }, 1000);

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, NFC_OPERATION_TIMEOUT_MS);

  activeNfcCleanup = () => {
    clearInterval(intervalId);
    clearTimeout(timeoutId);
  };

  const waitingMsg =
    'Acerque la etiqueta / crotal NFC a la parte trasera del teléfono... Esperando lectura/escritura';
  onStatus?.(waitingMsg, 'info');

  try {
    const ndef = new NdefCtor();
    await ndef.write(
      {
        records: [{ recordType: 'url', data: cleanUrl }],
      },
      {
        overwrite: true,
        signal: controller.signal,
      },
    );

    clearInterval(intervalId);
    clearTimeout(timeoutId);
    if (activeNfcController === controller) {
      activeNfcController = null;
      activeNfcCleanup = null;
    }

    const okMsg = 'Guía grabada correctamente en chip NFC';
    modal.setSuccess(okMsg);
    onStatus?.(`✔ ${okMsg}`, 'success');
    pushToast(`✔ ${okMsg}`, 'success', 3500);
    return { ok: true, mode: 'NFC' };
  } catch (err) {
    clearInterval(intervalId);
    clearTimeout(timeoutId);
    if (activeNfcController === controller) {
      activeNfcController = null;
      activeNfcCleanup = null;
    }

    if (cancelledByUser || (err instanceof Error && err.name === 'AbortError' && !timedOut)) {
      const cancelMsg = 'Grabación NFC cancelada.';
      onStatus?.(cancelMsg, 'warning');
      return { ok: false, mode: 'CANCELLED', reason: cancelMsg };
    }

    const mapped = mapWebNfcError(err, timedOut);
    const reason = mapped.message;
    modal.setError(reason);
    onStatus?.(reason, 'warning');
    pushToast(reason, 'warning', 4500);
    return { ok: false, mode: 'FALLBACK', reason };
  }
}

function normalizeDetectedAgroPassUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (/^\/(?:v|pasaporte|empresa)\/[a-zA-Z0-9._~%-]+/i.test(trimmed)) {
    return `${window.location.origin}${trimmed}`;
  }

  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch?.[0]) {
    try {
      const parsed = new URL(urlMatch[0]);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch {
      return null;
    }
  }

  const relMatch = trimmed.match(/\/(?:v|pasaporte|empresa)\/[a-zA-Z0-9._~%-]+/i);
  if (relMatch?.[0]) {
    return `${window.location.origin}${relMatch[0]}`;
  }

  return null;
}

function extractUrlFromReadingEvent(ev: NdefReadingEventLike): string | null {
  const records = ev.message?.records ?? [];
  const decoder = new TextDecoder();

  for (const rec of records) {
    let raw = '';
    if (typeof rec.data === 'string') {
      raw = rec.data;
    } else if (rec.data instanceof DataView) {
      raw = decoder.decode(rec.data);
    } else if (rec.data instanceof ArrayBuffer) {
      raw = decoder.decode(new Uint8Array(rec.data));
    }

    const detected = normalizeDetectedAgroPassUrl(raw);
    if (detected) {
      return detected;
    }
  }

  return null;
}

/**
 * Modo 1 (Lectura): Activa el lector Web NFC (`ndef.scan()`) con timeout de 15 s,
 * UI animada con Cancelar y captura explícita de errores para abrir la URL detectada.
 */
export async function recibirPorNfc(
  onStatus?: NfcStatusCallback,
): Promise<{ stop: () => void } | null> {
  const diag = checkWebNfcReady();
  const NdefCtor = getNdefCtor();

  if (!diag.supported || !NdefCtor) {
    const msg =
      diag.reason ||
      'La lectura directa de chips NFC requiere Chrome en Android con NFC encendido. Usa el escáner QR en Auditar.';
    onStatus?.(msg, 'warning');
    pushToast(msg, 'warning', 4500);
    return null;
  }

  cancelActiveNfcOperation();
  const controller = new AbortController();
  activeNfcController = controller;

  let timedOut = false;
  let cancelledByUser = false;
  let handled = false;
  let remainingSec = Math.round(NFC_OPERATION_TIMEOUT_MS / 1000);

  const modal = createLiveNfcModal({
    mode: 'READ',
    title: 'Leer Chip / Crotal NFC AgroPass',
    onCancel: () => {
      cancelledByUser = true;
      controller.abort();
    },
    onRetry: () => {
      void recibirPorNfc(onStatus);
    },
  });

  const intervalId = setInterval(() => {
    remainingSec -= 1;
    modal.updateCountdown(remainingSec);
  }, 1000);

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, NFC_OPERATION_TIMEOUT_MS);

  activeNfcCleanup = () => {
    clearInterval(intervalId);
    clearTimeout(timeoutId);
  };

  const scanningMsg =
    'Acerque la etiqueta / crotal NFC a la parte trasera del teléfono... Esperando lectura';
  onStatus?.(scanningMsg, 'info');

  try {
    const ndef = new NdefCtor();

    const onReading = (ev: NdefReadingEventLike): void => {
      if (handled) return;
      const detectedUrl = extractUrlFromReadingEvent(ev);
      clearInterval(intervalId);
      clearTimeout(timeoutId);
      if (detectedUrl) {
        handled = true;
        controller.abort();
        if (activeNfcController === controller) {
          activeNfcController = null;
          activeNfcCleanup = null;
        }
        const okMsg = `Etiqueta NFC leída correctamente. Abriendo ${detectedUrl}…`;
        modal.setSuccess(okMsg);
        onStatus?.(`✔ ${okMsg}`, 'success');
        pushToast('Etiqueta NFC leída correctamente. Abriendo…', 'success');
        window.location.assign(detectedUrl);
      } else {
        const warnMsg =
          'Se detectó un chip NFC, pero no contiene un enlace válido (/v/... o /pasaporte/...) de AgroPass 360.';
        modal.setError(warnMsg);
        onStatus?.(warnMsg, 'warning');
        pushToast(warnMsg, 'warning');
      }
    };

    const onReadingError = (): void => {
      clearInterval(intervalId);
      clearTimeout(timeoutId);
      const errMsg =
        'No se pudo leer la etiqueta NFC. Acércala firmemente a la parte trasera del teléfono.';
      modal.setError(errMsg);
      onStatus?.(errMsg, 'warning');
      pushToast(errMsg, 'warning');
    };

    ndef.addEventListener('reading', onReading);
    ndef.addEventListener('readingerror', onReadingError);

    controller.signal.addEventListener(
      'abort',
      () => {
        clearInterval(intervalId);
        clearTimeout(timeoutId);
        ndef.removeEventListener?.('reading', onReading);
        ndef.removeEventListener?.('readingerror', onReadingError);
        if (timedOut && !handled) {
          const timeoutMsg = mapWebNfcError(null, true).message;
          modal.setError(timeoutMsg);
          onStatus?.(timeoutMsg, 'warning');
          pushToast(timeoutMsg, 'warning', 4500);
        }
      },
      { once: true },
    );

    await ndef.scan({ signal: controller.signal });

    return {
      stop: () => {
        cancelledByUser = true;
        controller.abort();
        if (activeNfcController === controller) {
          activeNfcController = null;
          activeNfcCleanup = null;
        }
      },
    };
  } catch (err) {
    clearInterval(intervalId);
    clearTimeout(timeoutId);
    if (activeNfcController === controller) {
      activeNfcController = null;
      activeNfcCleanup = null;
    }
    if (cancelledByUser || (err instanceof Error && err.name === 'AbortError' && !timedOut)) {
      return null;
    }

    const reason = mapWebNfcError(err, timedOut).message;
    modal.setError(reason);
    onStatus?.(reason, 'warning');
    pushToast(reason, 'warning', 4500);
    return null;
  }
}
