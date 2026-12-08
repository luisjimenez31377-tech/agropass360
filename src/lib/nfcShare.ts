import { escapeHtml, pushToast } from '../ui/state';

// ============================================================================
// Sistema NFC Universal (Web NFC · NDEFReader) — AgroPass 360
// Permite enviar y recibir URLs públicas de pasaportes (/v/:id) y vitrinas
// (/empresa/:slug) sin exigir etiquetas previamente vinculadas en BD.
// ============================================================================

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
}

let activeNfcController: AbortController | null = null;

export function isWebNfcAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    'NDEFReader' in window &&
    typeof (window as unknown as { NDEFReader?: unknown }).NDEFReader === 'function'
  );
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
}

function getNdefCtor(): (new () => NdefReaderUniversalLike) | null {
  if (!isWebNfcAvailable()) return null;
  return (window as unknown as { NDEFReader: new () => NdefReaderUniversalLike }).NDEFReader;
}

/**
 * Modal limpio de respaldo cuando el navegador/dispositivo no soporta escritura Web NFC.
 * Ofrece Compartir (navigator.share) y Copiar Enlace al instante.
 */
export function showNfcFallbackSheet(
  urlPublica: string,
  titulo: string,
  motivo: string,
): void {
  document
    .querySelectorAll('[data-agropass-modal="nfc-fallback"]')
    .forEach((el) => el.remove());

  const hasNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'nfc-fallback');
  overlay.className =
    'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/60 backdrop-blur-sm overflow-y-auto overlay-enter';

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
            <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-900">
              Respaldo Instantáneo NFC
            </span>
            <h3 class="mt-2 text-base sm:text-lg font-bold text-[#143022] truncate">${escapeHtml(titulo)}</h3>
          </div>
          <button type="button" id="nfc-fb-close" aria-label="Cerrar" class="inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">
            ✕
          </button>
        </div>

        <p class="text-xs text-[#556159] leading-relaxed">${escapeHtml(motivo)}</p>

        <div class="p-3 rounded-2xl bg-[#F5F7F2] border border-[#DCE4DA]">
          <span class="block text-[10px] font-semibold uppercase tracking-wide text-[#556159] mb-1">Enlace listo para transferir</span>
          <p class="text-xs font-mono font-bold text-[#143022] break-all">${escapeHtml(urlPublica)}</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          ${
            hasNativeShare
              ? `<button type="button" id="nfc-fb-share" class="agro-btn-primary w-full text-xs">
                  <span>📤 Compartir ahora</span>
                </button>`
              : ''
          }
          <button type="button" id="nfc-fb-copy" class="${hasNativeShare ? 'agro-btn-secondary' : 'agro-btn-primary sm:col-span-2'} w-full text-xs">
            <span>📋 Copiar Enlace</span>
          </button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  overlay.querySelector('#nfc-fb-close')?.addEventListener('click', closeModal);

  overlay.querySelector('#nfc-fb-share')?.addEventListener('click', async () => {
    try {
      await navigator.share({
        title: `AgroPass 360 — ${titulo}`,
        text: `${titulo} · Pasaporte Digital Certificado`,
        url: urlPublica,
      });
      closeModal();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      pushToast('No se pudo abrir el menú compartir. Usa Copiar Enlace.', 'warning');
    }
  });

  overlay.querySelector('#nfc-fb-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(urlPublica);
      pushToast('Enlace copiado al portapapeles.', 'success');
      closeModal();
    } catch {
      pushToast('Selecciona y copia el enlace manualmente.', 'info');
    }
  });
}

/**
 * Escribe un registro NDEF tipo `url` en cualquier etiqueta NFC o receptor compatible
 * sin requerir vinculación previa en base de datos.
 */
export async function enviarPorNfc(
  urlPublica: string,
  titulo: string,
  onStatus?: NfcStatusCallback,
): Promise<NfcSendResult> {
  const NdefCtor = getNdefCtor();
  if (!NdefCtor) {
    const msg =
      'Este navegador o equipo no soporta escritura Web NFC (requiere Chrome en Android con NFC encendido). Puedes compartir o copiar el enlace al instante.';
    onStatus?.(msg, 'warning');
    showNfcFallbackSheet(urlPublica, titulo, msg);
    return { ok: false, mode: 'FALLBACK' };
  }

  cancelActiveNfcOperation();
  const controller = new AbortController();
  activeNfcController = controller;

  const waitingMsg = '📡 Acerca la etiqueta NFC o teléfono receptor a la parte trasera del dispositivo…';
  onStatus?.(waitingMsg, 'info');
  pushToast(waitingMsg, 'info');

  try {
    const ndef = new NdefCtor();
    await ndef.write(
      {
        records: [{ recordType: 'url', data: urlPublica }],
      },
      {
        overwrite: true,
        signal: controller.signal,
      },
    );

    if (activeNfcController === controller) {
      activeNfcController = null;
    }

    const okMsg = `✔ "${titulo}" enviado correctamente por NFC.`;
    onStatus?.(okMsg, 'success');
    pushToast(okMsg, 'success');
    return { ok: true, mode: 'NFC' };
  } catch (err) {
    if (activeNfcController === controller) {
      activeNfcController = null;
    }

    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, mode: 'CANCELLED' };
    }

    const reason =
      err instanceof Error && err.name === 'NotAllowedError'
        ? 'Permiso NFC denegado o cancelado. Activa NFC en tu Android o usa Compartir / Copiar Enlace.'
        : 'No se pudo completar la escritura NFC (mantén la etiqueta pegada 2 segundos). Mientras tanto puedes compartir o copiar el enlace.';

    onStatus?.(reason, 'warning');
    pushToast(reason, 'warning');
    showNfcFallbackSheet(urlPublica, titulo, reason);
    return { ok: false, mode: 'FALLBACK' };
  }
}

function normalizeDetectedAgroPassUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Ruta relativa directa (/v/... o /empresa/...)
  if (trimmed.startsWith('/v/') || trimmed.startsWith('/empresa/')) {
    return `${window.location.origin}${trimmed}`;
  }

  // 2. Buscar URL absoluta completa dentro del texto/registro
  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch?.[0]) {
    const candidate = urlMatch[0];
    try {
      const parsed = new URL(candidate);
      if (
        parsed.hostname.includes('agropass360.vercel.app') ||
        parsed.pathname.startsWith('/v/') ||
        parsed.pathname.startsWith('/empresa/') ||
        parsed.origin === window.location.origin
      ) {
        return parsed.href;
      }
      // Permitir abrir cualquier URL HTTPS válida escrita en la etiqueta NFC
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch {
      return null;
    }
  }

  // 3. Ruta embebida dentro de un texto libre (ej. "AgroPass /v/abc123")
  const relMatch = trimmed.match(/\/(?:v|empresa)\/[a-zA-Z0-9._~%-]+/);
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
 * Activa el lector Web NFC (`ndef.scan()`) y abre automáticamente cualquier
 * pasaporte (`/v/...`) o vitrina (`/empresa/...`) acercada, sin exigir pre-registro.
 */
export async function recibirPorNfc(
  onStatus?: NfcStatusCallback,
): Promise<{ stop: () => void } | null> {
  const NdefCtor = getNdefCtor();
  if (!NdefCtor) {
    const msg =
      'La recepción directa por NFC requiere Chrome en Android con el chip NFC encendido. En este dispositivo puedes escanear el Código QR con la cámara.';
    onStatus?.(msg, 'warning');
    pushToast(msg, 'info');
    return null;
  }

  cancelActiveNfcOperation();
  const controller = new AbortController();
  activeNfcController = controller;

  const scanningMsg =
    '📥 Lector NFC activo. Acerca la etiqueta o teléfono con el pasaporte / vitrina AgroPass 360…';
  onStatus?.(scanningMsg, 'info');
  pushToast(scanningMsg, 'info');

  try {
    const ndef = new NdefCtor();
    let handled = false;

    const onReading = (ev: NdefReadingEventLike): void => {
      if (handled) return;
      const detectedUrl = extractUrlFromReadingEvent(ev);
      if (detectedUrl) {
        handled = true;
        controller.abort();
        if (activeNfcController === controller) {
          activeNfcController = null;
        }
        const okMsg = `✔ Enlace NFC recibido. Abriendo ${detectedUrl}…`;
        onStatus?.(okMsg, 'success');
        pushToast('Pasaporte / vitrina recibido por NFC. Abriendo…', 'success');
        window.location.assign(detectedUrl);
      } else {
        const warnMsg =
          'Se detectó una etiqueta NFC, pero no contiene una URL de pasaporte (/v/...) ni vitrina (/empresa/...).';
        onStatus?.(warnMsg, 'warning');
        pushToast(warnMsg, 'warning');
      }
    };

    const onReadingError = (): void => {
      const errMsg =
        'No se pudo leer la etiqueta NFC. Acércala firmemente a la parte trasera del teléfono.';
      onStatus?.(errMsg, 'warning');
      pushToast(errMsg, 'warning');
    };

    ndef.addEventListener('reading', onReading);
    ndef.addEventListener('readingerror', onReadingError);

    controller.signal.addEventListener(
      'abort',
      () => {
        ndef.removeEventListener?.('reading', onReading);
        ndef.removeEventListener?.('readingerror', onReadingError);
      },
      { once: true },
    );

    await ndef.scan({ signal: controller.signal });

    return {
      stop: () => {
        controller.abort();
        if (activeNfcController === controller) {
          activeNfcController = null;
        }
      },
    };
  } catch (err) {
    if (activeNfcController === controller) {
      activeNfcController = null;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      return null;
    }

    const friendly =
      err instanceof Error && err.name === 'NotAllowedError'
        ? 'Permiso NFC denegado. Habilita el NFC en ajustes de Android e inténtalo nuevamente.'
        : 'No se pudo activar el lector NFC. Verifica que el chip NFC esté encendido.';
    onStatus?.(friendly, 'warning');
    pushToast(friendly, 'warning');
    return null;
  }
}
