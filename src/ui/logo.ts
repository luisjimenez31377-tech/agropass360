export const OFFICIAL_LOGO_PATH = '/logo-agropass360.jpeg';
export const OFFICIAL_EMBLEM_PATH = '/pwa-192x192.png';

/**
 * Renderiza el logo oficial completo de AgroPass 360 (maíz y ganado) para la pantalla de acceso.
 */
export function renderAgroPassLogo(options?: {
  sizeClass?: string;
  roundedClass?: string;
}): string {
  const sizeClass = options?.sizeClass ?? 'w-24 h-24';
  const roundedClass = options?.roundedClass ?? 'rounded-2xl';
  return `
    <span class="relative inline-flex items-center justify-center shrink-0 ${sizeClass} ${roundedClass} overflow-hidden bg-[#F6F4EE]">
      <img
        src="${OFFICIAL_LOGO_PATH}"
        alt="Logo AgroPass 360"
        class="w-full h-full object-cover"
      />
    </span>
  `;
}

/**
 * Renderiza el emblema circular recortado (maíz, ganado y ondas NFC sin texto pequeño)
 * para la barra lateral y cabecera móvil con máxima nitidez.
 */
export function renderAgroPassEmblem(options?: {
  sizeClass?: string;
  roundedClass?: string;
}): string {
  const sizeClass = options?.sizeClass ?? 'w-14 h-14';
  const roundedClass = options?.roundedClass ?? 'rounded-2xl';
  return `
    <span class="relative inline-flex items-center justify-center shrink-0 ${sizeClass} ${roundedClass} overflow-hidden bg-[#F6F4EE] p-1 shadow-sm border border-white/20">
      <img
        src="${OFFICIAL_EMBLEM_PATH}"
        alt="Emblema AgroPass 360"
        class="w-full h-full object-contain rounded-xl"
      />
    </span>
  `;
}
