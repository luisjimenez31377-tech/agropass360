export interface InstitutionalLogo {
  src: string;
  alt: string;
  title: string;
  sizeClass: string;
}

const INSTITUTIONAL_LOGOS: InstitutionalLogo[] = [
  {
    src: '/img/logo-uptpc.png',
    alt: 'Universidad Politécnica Territorial de Puerto Cabello (UPTPC)',
    title: 'UPTPC',
    sizeClass: 'h-12 sm:h-16 w-auto max-w-full object-contain',
  },
  {
    src: '/img/logo-cyt-uptpc.png',
    alt: 'Ciencia y Tecnología UPTPC',
    title: 'Ciencia y Tecnología UPTPC',
    sizeClass: 'h-12 sm:h-16 w-auto max-w-full object-contain',
  },
  {
    src: '/img/logo-mincyt.png',
    alt: 'Ministerio del Poder Popular para Ciencia y Tecnología',
    title: 'MinCyT',
    sizeClass: 'w-full max-w-[148px] sm:w-56 md:w-64 sm:max-w-none h-auto object-contain',
  },
  {
    src: '/img/logo-mppeu.png',
    alt: 'Ministerio del Poder Popular para la Educación Universitaria',
    title: 'MPPEU',
    sizeClass: 'w-full max-w-[148px] sm:w-56 md:w-64 sm:max-w-none h-auto object-contain',
  },
];

/**
 * Footer institucional unificado en identidad "Agro-Terracota & Bosque".
 * Apilado limpio 2x2 en pantallas pequeñas (360px+) y fila equilibrada en escritorio.
 */
export function renderInstitutionalFooter(variant: 'auth' | 'app' | 'split' = 'app'): string {
  if (variant === 'split') {
    return `
      <div class="rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 px-3.5 py-3 space-y-2.5" aria-label="Respaldo Institucional">
        <div class="grid grid-cols-2 items-center justify-items-center gap-3">
          ${INSTITUTIONAL_LOGOS.map(
            (logo, idx) => `
              <div class="flex items-center justify-center w-full min-w-0">
                <img
                  src="${logo.src}"
                  alt="${logo.alt}"
                  title="${logo.title}"
                  loading="lazy"
                  class="${idx < 2 ? 'h-10 w-auto' : 'max-h-9 max-w-[132px] w-auto'} object-contain select-none"
                />
              </div>
            `,
          ).join('')}
        </div>
        <p class="pt-2 border-t border-white/15 text-center text-xs text-emerald-50/90 font-medium leading-snug">
          UPTPC · Evento Innova Agrotech
        </p>
      </div>
    `;
  }

  const wrapperClass =
    variant === 'auth'
      ? 'w-full max-w-4xl mx-auto mt-8 pb-4'
      : 'w-full max-w-7xl mx-auto px-4 sm:px-6 pt-3 pb-24 lg:pb-6';

  return `
    <footer class="${wrapperClass}" aria-label="Respaldo Institucional">
      <div class="rounded-2xl bg-[#1B4332] border border-[#2D6A4F]/60 shadow-md overflow-hidden">
        <div class="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-items-center justify-center gap-5 sm:gap-10 px-4 py-5 sm:px-6 sm:py-6">
          ${INSTITUTIONAL_LOGOS.map(
            (logo) => `
              <div class="flex items-center justify-center w-full sm:w-auto min-w-0">
                <img
                  src="${logo.src}"
                  alt="${logo.alt}"
                  title="${logo.title}"
                  loading="lazy"
                  class="${logo.sizeClass} select-none transition-transform duration-150 hover:scale-105"
                />
              </div>
            `,
          ).join('')}
        </div>
        <div class="mx-4 sm:mx-6 pb-4 pt-3 border-t border-white/15 text-center">
          <p class="text-[11px] sm:text-sm text-[#E9F2EC]/90 font-medium leading-relaxed tracking-wide">
            Desarrollado en la Universidad Politécnica Territorial de Puerto Cabello (UPTPC) · Evento Innova Agrotech
          </p>
        </div>
      </div>
    </footer>
  `;
}
