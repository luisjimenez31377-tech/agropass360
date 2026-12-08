import QRCode from 'qrcode';
import {
  appState,
  buildAuthHeaders,
  buildPublicUrl,
  escapeHtml,
  pushToast,
  shortHash,
} from './state';

interface CustodyAnimal {
  id: string;
  especie: string;
  identificador_visual: string;
  nombre: string | null;
  ultimo_hash: string;
  foto_url?: string | null;
}

interface CustodyLote {
  id: string;
  codigo_lote: string;
  rubro: string;
  variedad: string | null;
  superficie_ha: number;
  ultimo_hash: string;
  foto_url?: string | null;
}

interface TransferredPassportItem {
  orderId: string;
  orderCode: string;
  buyerName: string;
  transferredAt: string;
  trackingStep: string;
  itemTitle: string;
  itemSubtitle: string;
  itemTipo: 'ANIMAL' | 'LOTE';
}

export async function mountP2pCustodySection(hostEl: HTMLElement): Promise<void> {
  const session = appState.currentSession;
  if (!session?.credentialId || !hostEl.isConnected) return;

  let activeTab: 'recibidos' | 'transferidos' = 'recibidos';
  let recibidosAnimales: CustodyAnimal[] = [];
  let recibidosLotes: CustodyLote[] = [];
  let transferidos: TransferredPassportItem[] = [];
  let loading = true;

  const hasProPlan =
    session.planTier === 'FINCA_PRO' ||
    session.planTier === 'HACIENDA_ULTRA' ||
    session.planTier === 'AGROINDUSTRIA_B2B';

  const paint = () => {
    if (!hostEl.isConnected) return;
    const totalRecibidos = recibidosAnimales.length + recibidosLotes.length;
    const totalTransferidos = transferidos.length;

    hostEl.innerHTML = `
      <section class="glass-card p-4 sm:p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm sm:text-base font-bold text-[#1B4332]">🔄 Trazabilidad de Traspasos P2P</h3>
            <p class="text-xs text-[#5C645E]">Historial inmutable de pasaportes adquiridos en custodia y titularidades transferidas.</p>
          </div>
          <div class="inline-flex rounded-full bg-[#F1F5F2] p-1 border border-stone-200/80 gap-1">
            <button
              type="button"
              data-p2p-tab="recibidos"
              class="px-3 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                activeTab === 'recibidos'
                  ? 'bg-white text-[#143022] shadow-sm'
                  : 'text-[#5C645E] hover:text-[#143022]'
              }"
            >
              Recibidos (En mi Custodia) · ${totalRecibidos}
            </button>
            <button
              type="button"
              data-p2p-tab="transferidos"
              class="px-3 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
                activeTab === 'transferidos'
                  ? 'bg-white text-[#143022] shadow-sm'
                  : 'text-[#5C645E] hover:text-[#143022]'
              }"
            >
              Transferidos (Entregados) · ${totalTransferidos}
            </button>
          </div>
        </div>

        ${
          loading
            ? `<p class="text-xs text-[#5C645E] py-4 text-center">Cargando trazabilidad de traspasos P2P...</p>`
            : activeTab === 'recibidos'
              ? totalRecibidos === 0
                ? `<p class="text-xs text-[#5C645E] py-5 text-center rounded-2xl bg-white/60 border border-dashed border-stone-300">
                    No tienes pasaportes recibidos en custodia todavía.
                  </p>`
                : `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    ${recibidosAnimales
                      .map((a) => {
                        const title = a.nombre || a.identificador_visual;
                        return `
                          <div class="p-3.5 rounded-2xl bg-white/85 border border-stone-200 space-y-2">
                            <div class="flex items-start gap-3">
                              ${
                                a.foto_url
                                  ? `<img src="${escapeHtml(a.foto_url)}" alt="${escapeHtml(title)}" class="w-11 h-11 rounded-xl object-cover border border-stone-200 shrink-0" />`
                                  : `<div class="w-11 h-11 rounded-xl bg-[#F9EBE4] flex items-center justify-center text-lg shrink-0">🐄</div>`
                              }
                              <div class="min-w-0 flex-1">
                                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">EN MI CUSTODIA</span>
                                <p class="font-bold text-sm text-[#143022] truncate mt-0.5">${escapeHtml(title)}</p>
                                <p class="text-[11px] font-mono text-[#5C645E] truncate">${escapeHtml(a.especie)} · ID ${escapeHtml(a.identificador_visual)} · ${escapeHtml(shortHash(a.ultimo_hash, 6))}</p>
                              </div>
                            </div>
                            <div class="flex flex-wrap items-center gap-2">
                              <a href="/v/${encodeURIComponent(a.id)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold">
                                🔍 Ver Ficha
                              </a>
                              <button type="button" data-p2p-qr-id="${escapeHtml(a.id)}" data-p2p-qr-title="${escapeHtml(title)}" class="px-3 py-1.5 rounded-xl bg-white border border-stone-300 text-xs font-bold text-[#143022] cursor-pointer">
                                📱 QR / Comprobante
                              </button>
                              <button type="button" data-p2p-lock-info="${hasProPlan ? 'pro' : 'free'}" class="px-2.5 py-1.5 rounded-xl bg-stone-100 border border-stone-200 text-[11px] font-semibold text-stone-500 cursor-not-allowed">
                                🔒 ${hasProPlan ? 'Custodia (Solo lectura)' : 'Editar / Vitrina (Plan Pro)'}
                              </button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                    ${recibidosLotes
                      .map((l) => {
                        const title = `${l.rubro}${l.variedad ? ` (${l.variedad})` : ''}`;
                        return `
                          <div class="p-3.5 rounded-2xl bg-white/85 border border-stone-200 space-y-2">
                            <div class="flex items-start gap-3">
                              ${
                                l.foto_url
                                  ? `<img src="${escapeHtml(l.foto_url)}" alt="${escapeHtml(title)}" class="w-11 h-11 rounded-xl object-cover border border-stone-200 shrink-0" />`
                                  : `<div class="w-11 h-11 rounded-xl bg-emerald-50 flex items-center justify-center text-lg shrink-0">🌾</div>`
                              }
                              <div class="min-w-0 flex-1">
                                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">EN MI CUSTODIA</span>
                                <p class="font-bold text-sm text-[#143022] truncate mt-0.5">${escapeHtml(title)}</p>
                                <p class="text-[11px] font-mono text-[#5C645E] truncate">Lote ${escapeHtml(l.codigo_lote)} · ${l.superficie_ha} ha · ${escapeHtml(shortHash(l.ultimo_hash, 6))}</p>
                              </div>
                            </div>
                            <div class="flex flex-wrap items-center gap-2">
                              <a href="/v/${encodeURIComponent(l.id)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold">
                                🔍 Ver Ficha
                              </a>
                              <button type="button" data-p2p-qr-id="${escapeHtml(l.id)}" data-p2p-qr-title="${escapeHtml(title)}" class="px-3 py-1.5 rounded-xl bg-white border border-stone-300 text-xs font-bold text-[#143022] cursor-pointer">
                                📱 QR / Comprobante
                              </button>
                              <button type="button" data-p2p-lock-info="${hasProPlan ? 'pro' : 'free'}" class="px-2.5 py-1.5 rounded-xl bg-stone-100 border border-stone-200 text-[11px] font-semibold text-stone-500 cursor-not-allowed">
                                🔒 ${hasProPlan ? 'Custodia (Solo lectura)' : 'Editar / Vitrina (Plan Pro)'}
                              </button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
              : totalTransferidos === 0
                ? `<p class="text-xs text-[#5C645E] py-5 text-center rounded-2xl bg-white/60 border border-dashed border-stone-300">
                    Aún no has transferido pasaportes a otros usuarios.
                  </p>`
                : `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    ${transferidos
                      .map(
                        (tr) => `
                          <div class="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 space-y-1.5">
                            <div class="flex items-center justify-between gap-2">
                              <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-200 text-stone-800">
                                ${escapeHtml(tr.orderCode)} · TRANSFERIDO
                              </span>
                              <span class="text-[10px] font-mono text-[#5C645E]">
                                ${new Date(tr.transferredAt).toLocaleDateString('es-VE')}
                              </span>
                            </div>
                            <p class="font-bold text-sm text-[#143022] truncate">
                              ${tr.itemTipo === 'LOTE' ? '🌾' : '🐄'} ${escapeHtml(tr.itemTitle)}
                            </p>
                            ${tr.itemSubtitle ? `<p class="text-[11px] text-[#5C645E] truncate">${escapeHtml(tr.itemSubtitle)}</p>` : ''}
                            <p class="text-xs text-[#1B4332]">
                              Transferido a: <strong>${escapeHtml(tr.buyerName)}</strong>
                            </p>
                            <div class="pt-1">
                              <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-200/80 text-[10px] font-semibold text-stone-600">
                                🔒 Titularidad cedida (Edición, descarga y vitrina bloqueadas)
                              </span>
                            </div>
                          </div>
                        `,
                      )
                      .join('')}
                  </div>`
        }
      </section>
    `;

    hostEl.querySelectorAll<HTMLButtonElement>('[data-p2p-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.p2pTab === 'transferidos' ? 'transferidos' : 'recibidos';
        paint();
      });
    });

    hostEl.querySelectorAll<HTMLButtonElement>('[data-p2p-lock-info]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pushToast(
          btn.dataset.p2pLockInfo === 'pro'
            ? 'Pasaporte en custodia P2P: trazabilidad original protegida en solo lectura.'
            : 'Requiere un Plan Pro activo para editar o publicar en vitrina.',
          'info',
          3500,
        );
      });
    });

    hostEl.querySelectorAll<HTMLButtonElement>('[data-p2p-qr-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.p2pQrId || '';
        const title = btn.dataset.p2pQrTitle || 'Comprobante Custodia';
        if (!id) return;
        const url = buildPublicUrl(`/v/${encodeURIComponent(id)}`);
        const qrDataUrl = await QRCode.toDataURL(url, { errorCorrectionLevel: 'H', width: 320, margin: 2 });
        const modal = document.createElement('div');
        modal.className = 'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/65 backdrop-blur-sm';
        modal.innerHTML = `
          <div class="w-full max-w-sm rounded-3xl bg-white border border-stone-200 shadow-2xl p-5 space-y-4 text-center">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] font-bold uppercase px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900">Custodia Verificada</span>
              <button type="button" data-close-p2p-qr class="w-8 h-8 rounded-full bg-stone-100 text-sm font-bold cursor-pointer">✕</button>
            </div>
            <h3 class="font-bold text-base text-[#143022] truncate">${escapeHtml(title)}</h3>
            <img src="${qrDataUrl}" alt="QR Custodia" class="w-52 h-52 mx-auto rounded-xl border border-stone-200 p-1" />
            <a href="${qrDataUrl}" download="custodia-${escapeHtml(id.slice(0, 8))}.png" class="agro-btn-primary w-full text-xs">
              ⬇️ Descargar QR / Comprobante (.png)
            </a>
          </div>
        `;
        modal.addEventListener('click', (e) => {
          if (e.target === modal || (e.target as HTMLElement).closest('[data-close-p2p-qr]')) {
            modal.remove();
          }
        });
        document.body.appendChild(modal);
      });
    });
  };

  paint();

  try {
    const [custodyRes, sellerOrdersRes] = await Promise.all([
      fetch('/api/ordenes?custody=1', { headers: buildAuthHeaders(session) }),
      fetch('/api/ordenes?scope=seller', { headers: buildAuthHeaders(session) }),
    ]);

    if (custodyRes.ok) {
      const cData = (await custodyRes.json()) as {
        ok?: boolean;
        animales?: CustodyAnimal[];
        lotes?: CustodyLote[];
      };
      if (cData?.ok) {
        recibidosAnimales = Array.isArray(cData.animales) ? cData.animales : [];
        recibidosLotes = Array.isArray(cData.lotes) ? cData.lotes : [];
      }
    }

    if (sellerOrdersRes.ok) {
      const sData = (await sellerOrdersRes.json()) as {
        ok?: boolean;
        orders?: Array<{
          id: string;
          order_code: string;
          buyer_name: string;
          tracking_step: string;
          updated_at: string;
          items_json: string;
        }>;
      };
      if (sData?.ok && Array.isArray(sData.orders)) {
        const list: TransferredPassportItem[] = [];
        for (const ord of sData.orders) {
          if (ord.tracking_step !== 'PASAPORTES_LIBERADOS' && ord.tracking_step !== 'ENTREGADA') {
            continue;
          }
          let items: Array<{ tipo?: string; title?: string; subtitle?: string }> = [];
          try {
            const parsed = JSON.parse(ord.items_json || '[]');
            if (Array.isArray(parsed)) items = parsed;
          } catch {
            items = [];
          }
          for (const it of items) {
            list.push({
              orderId: ord.id,
              orderCode: ord.order_code,
              buyerName: ord.buyer_name,
              transferredAt: ord.updated_at,
              trackingStep: ord.tracking_step,
              itemTitle: it.title || 'Pasaporte Transferido',
              itemSubtitle: it.subtitle || '',
              itemTipo: String(it.tipo || 'ANIMAL').toUpperCase() === 'LOTE' ? 'LOTE' : 'ANIMAL',
            });
          }
        }
        transferidos = list;
      }
    }
  } catch {
    // offline fallback
  } finally {
    loading = false;
    paint();
  }
}
