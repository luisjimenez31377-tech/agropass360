import {
  checkWebNfcReady,
  enviarPorNfc,
  isWebNfcAvailable,
  openSharePassportGuideModal,
  recibirPorNfc,
} from '../lib/nfcShare';
import { pushToast } from './state';

export { openSharePassportGuideModal };

export function hasNativeWebNfc(): boolean {
  return isWebNfcAvailable();
}

export function getNativeWebNfcDiagnostics() {
  return checkWebNfcReady();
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
    }
  }

  try {
    await navigator.clipboard.writeText(params.url);
    pushToast('Enlace del pasaporte copiado para enviar por WhatsApp o mensaje.', 'success');
  } catch {
    pushToast('Copia manualmente el enlace mostrado en pantalla para compartirlo.', 'info');
  }
}

export async function writeUrlToNfcTag(
  url: string,
  onStatus?: (msg: string) => void,
  title = 'Pasaporte AgroPass 360',
): Promise<boolean> {
  const res = await enviarPorNfc(url, title, (msg) => {
    onStatus?.(msg);
  });
  return res.ok;
}

export async function scanNfcTagAndOpen(
  onStatus?: (msg: string) => void,
): Promise<void> {
  await recibirPorNfc((msg) => {
    onStatus?.(msg);
  });
}
