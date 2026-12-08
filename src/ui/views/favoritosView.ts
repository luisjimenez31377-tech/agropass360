import {
  appState,
  escapeHtml,
  loadBuyerFavorites,
  notifyState,
  pushToast,
  toggleBuyerFavorite,
  type BuyerFavoriteItem,
} from '../state';

function normalizeWhatsAppUrl(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '#';
  const normalized = digits.startsWith('0') ? `58${digits.slice(1)}` : digits;
  return `https://wa.me/${normalized}`;
}

export async function renderFavoritosView(container: HTMLElement): Promise<void> {
  const favorites = loadBuyerFavorites();
  const fincasFavs = favorites.filter((f) => f.kind === 'EMPRESA');
  const lotesFavs = favorites.filter((f) => f.kind !== 'EMPRESA');

  const renderCard = (item: BuyerFavoriteItem): string => {
    const waHref = item.telefono ? normalizeWhatsAppUrl(item.telefono) : null;
    const telHref = item.telefono ? `tel:${item.telefono.replace(/\s+/g, '')}` : null;
    const mailHref = item.correoContacto ? `mailto:${item.correoContacto}` : null;
    const detailHref =
      item.kind === 'EMPRESA' && item.empresaSlug
        ? `/empresa/${encodeURIComponent(item.empresaSlug)}`
        : item.passportId
          ? `/v/${encodeURIComponent(item.passportId)}`
          : null;

    return `
      <article class="p-4 rounded-2xl bg-white border border-stone-200/85 shadow-xs flex flex-col justify-between gap-3">
        <div class="flex items-start gap-3 min-w-0">
          ${
            item.fotoUrl && /^https?:\/\//i.test(item.fotoUrl)
              ? `<img src="${escapeHtml(item.fotoUrl)}" alt="${escapeHtml(item.title)}" class="w-14 h-14 rounded-xl object-cover border border-[#d4af37]/60 shrink-0" />`
              : `<div class="w-14 h-14 rounded-xl bg-[#E9F2EC] text-2xl flex items-center justify-center shrink-0">
                  ${item.kind === 'EMPRESA' ? '🏡' : item.kind === 'ANIMAL' ? '🐄' : '🌾'}
                </div>`
          }
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full ${
                item.kind === 'EMPRESA'
                  ? 'bg-[#E9F2EC] text-[#1B4332]'
                  : item.kind === 'ANIMAL'
                    ? 'bg-[#F9EBE4] text-[#9C4F32]'
                    : 'bg-emerald-500/15 text-emerald-900'
              }">${escapeHtml(item.kind === 'EMPRESA' ? 'Finca / Empresa' : item.kind === 'ANIMAL' ? 'Ejemplar Pecuario' : 'Lote Agrícola')}</span>
              <button
                type="button"
                data-remove-fav="${escapeHtml(item.key)}"
                title="Quitar de favoritos"
                class="text-xs font-bold text-amber-600 hover:text-red-700 cursor-pointer"
              >
                ★ Quitar
              </button>
            </div>
            <h4 class="mt-1 text-sm font-bold text-[#143022] truncate">${escapeHtml(item.title)}</h4>
            <p class="text-xs text-[#556159] truncate">${escapeHtml(item.subtitle)}</p>
            ${
              item.ubicacion
                ? `<p class="text-[11px] text-[#556159] truncate">📍 ${escapeHtml(item.ubicacion)}</p>`
                : ''
            }
          </div>
        </div>

        <div class="flex flex-wrap gap-2 pt-2 border-t border-stone-200/70">
          ${
            waHref
              ? `<a href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" class="flex-1 min-w-[100px] text-center px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition">💬 WhatsApp</a>`
              : ''
          }
          ${
            telHref
              ? `<a href="${escapeHtml(telHref)}" class="px-3 py-2 rounded-xl bg-[#143022] hover:bg-[#1B4332] text-white text-xs font-bold transition">📞 Llamar</a>`
              : ''
          }
          ${
            mailHref
              ? `<a href="${escapeHtml(mailHref)}" class="px-3 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-[#143022] text-xs font-bold transition">✉️ Correo</a>`
              : ''
          }
          ${
            detailHref
              ? `<a href="${escapeHtml(detailHref)}" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-emerald-50 text-[#1B4332] text-xs font-bold transition">🔍 Ver Ficha</a>`
              : ''
          }
        </div>
      </article>
    `;
  };

  container.innerHTML = `
    <div class="space-y-5">
      <section class="agro-card p-5 sm:p-6 bg-gradient-to-br from-white via-[#FCFBF8] to-[#F4EFE6]">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <span class="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#7F4F24] bg-[#d4af37]/20 px-3 py-1 rounded-full">
              <span>⭐</span>
              <span>Mis Favoritos y Contactos Directos</span>
            </span>
            <h2 class="mt-2 text-2xl font-bold text-[#1B4332] tracking-tight">
              Fincas y Lotes Guardados
            </h2>
            <p class="text-xs text-[#5C645E]">
              Accede al instante a tus fincas y lotes de interés y abre contacto directo con el productor sin intermediarios.
            </p>
          </div>
          <button type="button" id="btn-favs-go-vitrina" class="agro-btn-primary text-xs self-start sm:self-center">
            <span>🏪 Explorar Vitrina Pública</span>
          </button>
        </div>
      </section>

      ${
        favorites.length === 0
          ? `
        <section class="agro-card p-8 text-center space-y-3">
          <p class="text-3xl">⭐</p>
          <h3 class="text-base font-bold text-[#143022]">Aún no has guardado favoritos</h3>
          <p class="text-xs text-[#556159] max-w-md mx-auto">
            Pulsa el botón <strong>☆ Guardar</strong> en cualquier finca, ejemplar pecuario o lote agrícola de la <strong>Vitrina Pública</strong> para guardarlo aquí y contactar directo al productor.
          </p>
          <button type="button" id="btn-favs-empty-go" class="agro-btn-primary text-xs">
            Ir a la Vitrina Pública →
          </button>
        </section>
      `
          : `
        ${
          fincasFavs.length > 0
            ? `
          <section class="agro-card p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-base font-bold text-[#143022]">🏡 Fincas y Agroindustrias Guardadas</h3>
              <span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#E9F2EC] text-[#1B4332]">${fincasFavs.length}</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              ${fincasFavs.map(renderCard).join('')}
            </div>
          </section>
        `
            : ''
        }

        ${
          lotesFavs.length > 0
            ? `
          <section class="agro-card p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-base font-bold text-[#143022]">🐄 Ejemplares y Lotes Guardados</h3>
              <span class="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-900">${lotesFavs.length}</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              ${lotesFavs.map(renderCard).join('')}
            </div>
          </section>
        `
            : ''
        }
      `
      }
    </div>
  `;

  const goVitrina = (): void => {
    appState.activeTab = 'vitrina';
    notifyState();
  };
  container.querySelector('#btn-favs-go-vitrina')?.addEventListener('click', goVitrina);
  container.querySelector('#btn-favs-empty-go')?.addEventListener('click', goVitrina);

  container.querySelectorAll<HTMLButtonElement>('[data-remove-fav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.removeFav;
      if (!key) return;
      toggleBuyerFavorite({ key, kind: 'EMPRESA', title: '', subtitle: '' });
      pushToast('Eliminado de tus favoritos.', 'info');
      void renderFavoritosView(container);
    });
  });
}
