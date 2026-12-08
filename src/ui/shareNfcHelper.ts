import { pushToast } from './state';

interface NdefRecordLike {
  recordType?: string;
  data?: DataView | ArrayBuffer | string;
}

interface NdefReadingEventLike {
  message?: {
    records?: NdefRecordLike[];
  };
}

interface NdefReaderLike {
  write: (message: { records: Array<{ recordType: string; data: string }> }) => Promise<void>;
  scan: () => Promise<void>;
  addEventListener: (
    event: 'reading' | 'readingerror',
    listener: (ev: NdefReadingEventLike) => void,
  ) => void;
}

export function hasNativeWebNfc(): boolean {
  return typeof window !== 'undefined' && 'NDEFReader' in window;
}

export async function sharePassportDirect(params: {
  title: string;
  text: string;
  url: string;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: params.title,
        text: params.text,
        url: params.url,
      });
      return;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      // Fallback al portapapeles si share falla
    }
  }

  try {
    await navigator.clipboard.writeText(params.url);
    pushToast('Enlace del pasaporte copiado para enviar por WhatsApp, Nearby Share o mensaje.', 'success');
  } catch {
    pushToast('Copia manualmente el enlace mostrado en pantalla para compartirlo.', 'info');
  }
}

export async function writeUrlToNfcTag(
  url: string,
  onStatus?: (msg: string) => void,
): Promise<boolean> {
  if (!hasNativeWebNfc()) {
    const msg =
      'Este navegador o teléfono no soporta Web NFC (requiere Chrome en Android con chip NFC activo). Usa "Enviar / Pasar Pasaporte" o el Código QR.';
    onStatus?.(msg);
    pushToast(msg, 'info');
    return false;
  }

  const promptMsg =
    'Acerca ahora una etiqueta, tarjeta o arete NFC a la parte trasera del teléfono para grabar este pasaporte…';
  onStatus?.(promptMsg);
  pushToast(promptMsg, 'info');

  try {
    const NdefCtor = (window as unknown as { NDEFReader: new () => NdefReaderLike }).NDEFReader;
    const ndef = new NdefCtor();
    await ndef.write({
      records: [{ recordType: 'url', data: url }],
    });
    const okMsg = '✔ Pasaporte grabado correctamente en la etiqueta / arete NFC.';
    onStatus?.(okMsg);
    pushToast(okMsg, 'success');
    return true;
  } catch (err) {
    const friendly =
      err instanceof Error && err.name === 'NotAllowedError'
        ? 'Permiso de NFC cancelado. Activa el NFC en tu teléfono e inténtalo de nuevo.'
        : 'No se pudo completar la grabación NFC. Mantén la etiqueta pegada 2 segundos detrás del teléfono e intenta de nuevo.';
    onStatus?.(friendly);
    pushToast(friendly, 'warning');
    return false;
  }
}

function extractUrlFromNdefMessage(ev: NdefReadingEventLike): string | null {
  const records = ev.message?.records ?? [];
  const decoder = new TextDecoder();
  for (const rec of records) {
    let text = '';
    if (typeof rec.data === 'string') {
      text = rec.data.trim();
    } else if (rec.data instanceof DataView) {
      text = decoder.decode(rec.data).trim();
    } else if (rec.data instanceof ArrayBuffer) {
      text = decoder.decode(new Uint8Array(rec.data)).trim();
    }
    if (/^https?:\/\//i.test(text) || text.startsWith('/v/') || text.startsWith('/empresa/')) {
      return text;
    }
  }
  return null;
}

export async function scanNfcTagAndOpen(
  onStatus?: (msg: string) => void,
): Promise<void> {
  if (!hasNativeWebNfc()) {
    const msg =
      'La lectura directa de etiquetas NFC requiere Chrome en Android con NFC activo. En otros equipos puedes escanear el Código QR con la cámara.';
    onStatus?.(msg);
    pushToast(msg, 'info');
    return;
  }

  const promptMsg =
    'Acerca ahora cualquier etiqueta, tarjeta o arete NFC a la parte trasera del teléfono para leer y abrir su pasaporte…';
  onStatus?.(promptMsg);
  pushToast(promptMsg, 'info');

  try {
    const NdefCtor = (window as unknown as { NDEFReader: new () => NdefReaderLike }).NDEFReader;
    const ndef = new NdefCtor();
    await ndef.scan();

    ndef.addEventListener('reading', (ev) => {
      const detectedUrl = extractUrlFromNdefMessage(ev);
      if (detectedUrl) {
        onStatus?.(`✔ Pasaporte detectado. Abriendo ${detectedUrl}…`);
        pushToast('Etiqueta NFC leída correctamente. Abriendo pasaporte…', 'success');
        window.location.href = detectedUrl;
      } else {
        const msg = 'Se detectó una etiqueta NFC, pero no contiene un enlace válido de AgroPass 360.';
        onStatus?.(msg);
        pushToast(msg, 'warning');
      }
    });

    ndef.addEventListener('readingerror', () => {
      const msg = 'No se pudo leer la etiqueta NFC. Acércala firmemente a la parte trasera del teléfono.';
      onStatus?.(msg);
      pushToast(msg, 'warning');
    });
  } catch (err) {
    const friendly =
      err instanceof Error && err.name === 'NotAllowedError'
        ? 'Permiso de lectura NFC cancelado. Activa el NFC en tu dispositivo e inténtalo de nuevo.'
        : 'No se pudo iniciar el lector NFC. Verifica que el NFC esté encendido en los ajustes del teléfono.';
    onStatus?.(friendly);
    pushToast(friendly, 'warning');
  }
}
