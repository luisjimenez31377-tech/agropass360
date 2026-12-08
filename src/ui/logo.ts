export const OFFICIAL_LOGO_PATH = '/img/agropass-logo.webp';
export const OFFICIAL_LOGO_FALLBACK_PATH = '/img/agropass-logo.png';
export const OFFICIAL_EMBLEM_PATH = '/img/agropass-logo.webp';

/**
 * Renderiza el logotipo oficial de AgroPass 360 (escudo verde bosque, acentos dorados y ondas NFC)
 * para la pantalla de acceso.
 */
export function renderAgroPassLogo(options?: {
  sizeClass?: string;
  roundedClass?: string;
}): string {
  const sizeClass = options?.sizeClass ?? 'w-24 h-24';
  const roundedClass = options?.roundedClass ?? 'rounded-2xl';
  return `
    <span class="relative inline-flex items-center justify-center shrink-0 ${sizeClass} ${roundedClass} overflow-hidden bg-white">
      <picture class="w-full h-full flex items-center justify-center">
        <source srcset="${OFFICIAL_LOGO_PATH}" type="image/webp" />
        <img
          src="${OFFICIAL_LOGO_FALLBACK_PATH}"
          alt="Logo AgroPass 360"
          class="w-full h-full object-contain"
        />
      </picture>
    </span>
  `;
}

/**
 * Renderiza el emblema oficial de AgroPass 360 para la cabecera y pantallas de carga.
 */
export function renderAgroPassEmblem(options?: {
  sizeClass?: string;
  roundedClass?: string;
}): string {
  const sizeClass = options?.sizeClass ?? 'w-14 h-14';
  const roundedClass = options?.roundedClass ?? 'rounded-2xl';
  return `
    <span class="relative inline-flex items-center justify-center shrink-0 ${sizeClass} ${roundedClass} overflow-hidden bg-white p-0.5 shadow-sm border border-[#0f3d24]/15">
      <picture class="w-full h-full flex items-center justify-center">
        <source srcset="${OFFICIAL_EMBLEM_PATH}" type="image/webp" />
        <img
          src="${OFFICIAL_LOGO_FALLBACK_PATH}"
          alt="Emblema AgroPass 360"
          class="w-full h-full object-contain rounded-xl"
        />
      </picture>
    </span>
  `;
}
