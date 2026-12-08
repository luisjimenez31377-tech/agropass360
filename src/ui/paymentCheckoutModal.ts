import { generateUUIDv7 } from '../db/localDb';
import { compressImageToWebP } from '../media/imageProcessor';
import {
  calculateSubscriptionPricing,
  getCycleLabel,
  getPlanLabel,
} from './plansSection';
import {
  appState,
  buildAuthHeaders,
  escapeHtml,
  formatBs,
  pushToast,
  type BillingCycle,
} from './state';

export interface PaymentMethodRecord {
  id: string;
  type: 'BANK_TRANSFER' | 'BINANCE_USDT';
  label: string;
  bank_name: string | null;
  account_holder: string | null;
  id_document: string | null;
  account_number_or_phone: string | null;
  binance_id_or_email: string | null;
  wallet_address: string | null;
  network: string | null;
  instructions: string | null;
  is_active: number;
  updated_at: string;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen del comprobante.'));
    reader.readAsDataURL(blob);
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

export async function openPaymentCheckoutModal(params: {
  planTier: 'FINCA_PRO' | 'HACIENDA_ULTRA' | 'AGROINDUSTRIA_B2B';
  billingCycle: BillingCycle;
  promoMonthsUsed: number;
  onSubmitted: () => void;
}): Promise<void> {
  const session = appState.currentSession;
  if (!session) {
    pushToast('Inicia sesión para completar tu suscripción.', 'warning');
    return;
  }

  document.querySelectorAll('[data-agropass-modal="checkout"]').forEach((el) => el.remove());

  const pricing = calculateSubscriptionPricing(
    params.planTier,
    params.billingCycle,
    params.promoMonthsUsed,
  );
  const bsAmount = formatBs(pricing.finalAmountUsd, appState.bcvRate);

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'checkout');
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
    <div class="relative z-10 w-full max-w-xl glass-card !bg-white/98 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
      <div class="h-1.5 w-full bg-gradient-to-r from-[#143022] via-[#2D6A4F] to-[#d4af37]"></div>
      <div class="p-5 sm:p-6 text-center space-y-3">
        <p class="text-sm font-bold text-[#143022]">Cargando pasarelas de pago disponibles…</p>
        <p class="text-xs text-[#556159]">Consultando cuentas bancarias y Binance USDT en Turso</p>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  let methods: PaymentMethodRecord[] = [];
  try {
    const res = await fetch('/api/pagos?action=methods', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      payment_methods?: PaymentMethodRecord[];
    };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || 'No se pudieron cargar los métodos de pago.');
    }
    methods = payload.payment_methods ?? [];
  } catch (err) {
    overlay.innerHTML = `
      <div class="relative z-10 w-full max-w-md glass-card !bg-white/98 rounded-3xl shadow-2xl p-6 text-center space-y-4">
        <p class="text-base font-bold text-red-800">Error cargando pasarelas</p>
        <p class="text-xs text-[#556159]">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
        <button type="button" id="checkout-err-close" class="agro-btn-secondary w-full text-xs">Cerrar</button>
      </div>
    `;
    overlay.querySelector('#checkout-err-close')?.addEventListener('click', closeModal);
    return;
  }

  let selectedMethodId = methods[0]?.id ?? '';
  let receiptFile: File | null = null;
  let submitting = false;

  const renderModal = (): void => {
    const selectedMethod = methods.find((m) => m.id === selectedMethodId) ?? methods[0] ?? null;

    const copyRow = (label: string, value: string | null): string => {
      if (!value) return '';
      return `
        <div class="flex items-center justify-between gap-2 py-1.5 border-b border-stone-200/70 last:border-b-0">
          <div class="min-w-0">
            <span class="block text-[10px] font-semibold uppercase text-[#556159]">${escapeHtml(label)}</span>
            <span class="block text-xs font-mono font-bold text-[#143022] break-all">${escapeHtml(value)}</span>
          </div>
          <button
            type="button"
            data-copy-text="${escapeHtml(value)}"
            class="shrink-0 px-2.5 py-1 rounded-lg bg-[#E9F2EC] hover:bg-[#1b4332] hover:text-white text-[#1b4332] text-[11px] font-bold transition cursor-pointer"
          >
            📋 Copiar
          </button>
        </div>
      `;
    };

    overlay.innerHTML = `
      <div class="relative z-10 w-full max-w-xl glass-card !bg-white/98 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
        <div class="h-1.5 w-full bg-gradient-to-r from-[#143022] via-[#2D6A4F] to-[#d4af37]"></div>
        <div class="p-5 sm:p-6 space-y-4 max-h-[88dvh] overflow-y-auto">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <span class="inline-flex items-center gap-1 text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-[#d4af37]/25 text-[#7F4F24]">
                💳 Checkout de Suscripción
              </span>
              <h3 class="mt-1.5 text-lg font-bold text-[#143022]">
                ${escapeHtml(getPlanLabel(params.planTier))}
              </h3>
              <p class="text-xs text-[#556159]">
                Ciclo: <strong>${escapeHtml(getCycleLabel(params.billingCycle))}</strong> · ${escapeHtml(pricing.promoDetail)}
              </p>
            </div>
            <button type="button" id="checkout-close" aria-label="Cerrar" class="inline-flex items-center justify-center shrink-0 w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">
              ✕
            </button>
          </div>

          <!-- Resumen de Monto Exacto a Transferir -->
          <div class="p-4 rounded-2xl bg-[#1b4332] text-white flex flex-wrap items-center justify-between gap-3">
            <div>
              <p class="text-[11px] text-emerald-100/85 uppercase font-semibold">Monto Exacto a Transferir</p>
              <div class="flex items-baseline gap-2 mt-0.5">
                ${
                  pricing.discountAppliedUsd > 0
                    ? `<span class="text-sm font-mono line-through text-emerald-200/70">$${pricing.baseAmountUsd}</span>`
                    : ''
                }
                <span class="text-2xl font-mono font-extrabold text-[#f0d878]">$${pricing.finalAmountUsd} USD</span>
              </div>
              <p class="text-xs font-mono text-emerald-100 mt-0.5">Equivalente BCV: <strong>${escapeHtml(bsAmount)}</strong></p>
            </div>
            ${
              pricing.discountAppliedUsd > 0
                ? `<span class="px-3 py-1 rounded-full bg-[#d4af37] text-[#143022] text-xs font-extrabold">🎉 Ahorro $${pricing.discountAppliedUsd} USD</span>`
                : ''
            }
          </div>

          ${
            methods.length === 0
              ? `
            <div class="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
              ⚠️ Aún no hay métodos de pago activos configurados por el administrador. Contacta a soporte.
            </div>
          `
              : `
            <!-- Selector de Pasarela -->
            <div class="space-y-2">
              <label class="block text-xs font-bold uppercase tracking-wide text-[#143022]">
                1. Selecciona tu Método de Pago
              </label>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                ${methods
                  .map(
                    (m) => `
                      <button
                        type="button"
                        data-pick-method="${escapeHtml(m.id)}"
                        class="text-left p-3 rounded-2xl border-2 transition cursor-pointer ${
                          m.id === selectedMethod?.id
                            ? 'bg-[#E9F2EC] border-[#1b4332] shadow-xs'
                            : 'bg-white border-stone-200 hover:border-[#1b4332]/40'
                        }"
                      >
                        <span class="text-sm font-bold text-[#143022] block">
                          ${m.type === 'BINANCE_USDT' ? '🟡' : '🏦'} ${escapeHtml(m.label)}
                        </span>
                        <span class="text-[11px] text-[#556159]">
                          ${m.type === 'BINANCE_USDT' ? (m.network || 'Binance Pay / USDT') : (m.bank_name || 'Transferencia / Pago Móvil')}
                        </span>
                      </button>
                    `,
                  )
                  .join('')}
              </div>
            </div>

            ${
              selectedMethod
                ? `
              <!-- Datos de Cuenta / Wallet con Copiado en Un Toque -->
              <div class="p-4 rounded-2xl bg-[#FCFBF8] border border-[#DCE4DA] space-y-2">
                <p class="text-xs font-bold text-[#143022]">
                  2. Transfiere usando estos datos (${selectedMethod.type === 'BINANCE_USDT' ? 'Binance USDT' : 'Cuenta Bancaria'})
                </p>
                <div class="bg-white rounded-xl p-3 border border-stone-200/80">
                  ${
                    selectedMethod.type === 'BANK_TRANSFER'
                      ? `
                        ${copyRow('Banco', selectedMethod.bank_name)}
                        ${copyRow('Titular', selectedMethod.account_holder)}
                        ${copyRow('RIF / Cédula', selectedMethod.id_document)}
                        ${copyRow('Cuenta / Teléfono Pago Móvil', selectedMethod.account_number_or_phone)}
                        ${copyRow('Monto en Bolívares (BCV)', bsAmount)}
                      `
                      : `
                        ${copyRow('Binance Pay ID / Correo', selectedMethod.binance_id_or_email)}
                        ${copyRow('Dirección Wallet USDT', selectedMethod.wallet_address)}
                        ${copyRow('Red', selectedMethod.network)}
                        ${copyRow('Monto Exacto USDT', `${pricing.finalAmountUsd} USDT`)}
                      `
                  }
                </div>
                ${
                  selectedMethod.instructions
                    ? `<p class="text-[11px] text-[#556159] bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-900/10">
                        ℹ️ ${escapeHtml(selectedMethod.instructions)}
                      </p>`
                    : ''
                }
              </div>

              <!-- Formulario de Reporte de Pago -->
              <form id="checkout-report-form" class="space-y-3">
                <div>
                  <label class="block text-xs font-bold text-[#143022] mb-1">
                    3. Número de Referencia Bancaria o ID de Transacción Binance (TXID) *
                  </label>
                  <input
                    name="reference_code"
                    type="text"
                    required
                    class="agro-input font-mono text-sm"
                    placeholder="${selectedMethod.type === 'BINANCE_USDT' ? 'Ej. Order ID Binance o Hash TXID' : 'Ej. 0048291045'}"
                  />
                </div>

                <div class="p-3.5 rounded-2xl bg-white border border-stone-200 space-y-2">
                  <label class="block text-xs font-bold text-[#143022]">
                    4. Comprobante / Captura de Pago (Imagen)
                  </label>
                  <input id="checkout-receipt-input" type="file" accept="image/*" class="block w-full text-xs text-[#556159] file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-[#E9F2EC] file:text-[#1b4332] hover:file:bg-[#d8ebdf] cursor-pointer" />
                  <p id="checkout-receipt-status" class="text-[11px] text-[#556159]">
                    ${receiptFile ? `✔ Archivo listo: ${escapeHtml(receiptFile.name)}` : 'Sube la captura del pago móvil, transferencia o recibo Binance.'}
                  </p>
                </div>

                <div class="flex flex-col sm:flex-row justify-end gap-2 pt-1">
                  <button type="button" id="checkout-cancel" class="agro-btn-secondary w-full sm:w-auto text-xs">
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    id="checkout-submit-btn"
                    ${submitting ? 'disabled' : ''}
                    class="agro-btn-primary w-full sm:w-auto text-xs"
                  >
                    <span>${submitting ? 'Enviando comprobante…' : '✔ Reportar Pago para Validación'}</span>
                  </button>
                </div>
              </form>
            `
                : ''
            }
          `
          }
        </div>
      </div>
    `;

    overlay.querySelector('#checkout-close')?.addEventListener('click', closeModal);
    overlay.querySelector('#checkout-cancel')?.addEventListener('click', closeModal);

    overlay.querySelectorAll<HTMLButtonElement>('[data-pick-method]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.pickMethod;
        if (!id) return;
        selectedMethodId = id;
        renderModal();
      });
    });

    overlay.querySelectorAll<HTMLButtonElement>('[data-copy-text]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const text = btn.dataset.copyText ?? '';
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          pushToast('Dato copiado al portapapeles.', 'success');
        } catch {
          pushToast(text, 'info');
        }
      });
    });

    const fileInput = overlay.querySelector<HTMLInputElement>('#checkout-receipt-input');
    fileInput?.addEventListener('change', () => {
      const f = fileInput.files?.[0] ?? null;
      receiptFile = f;
      const st = overlay.querySelector<HTMLElement>('#checkout-receipt-status');
      if (st && f) {
        st.textContent = `✔ Comprobante seleccionado: ${f.name}`;
      }
    });

    overlay.querySelector<HTMLFormElement>('#checkout-report-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!selectedMethod || submitting) return;
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const refCode = String(fd.get('reference_code') || '').trim();
      if (!refCode) {
        pushToast('Ingresa el número de referencia o TXID.', 'warning');
        return;
      }

      submitting = true;
      const btn = overlay.querySelector<HTMLButtonElement>('#checkout-submit-btn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Subiendo comprobante y registrando…';
      }

      try {
        let receiptUrl: string | undefined;
        if (receiptFile) {
          const compressed = await compressImageToWebP(receiptFile);
          // Intentar subir a Cloudflare R2 primero; si R2 no está activo en dev, usar base64 ligero WebP
          try {
            const b64 = await blobToBase64(compressed.blob);
            const upRes = await fetch('/api/upload-media', {
              method: 'POST',
              headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                evidencia_id: generateUUIDv7(),
                unidad_id: session.unidadId || appState.activeUnidadId || 'unidad-pagos',
                entidad_tipo: 'PAGO_SUSCRIPCION',
                entidad_id: `pago-${Date.now().toString(36)}`,
                foto_sha256: compressed.foto_sha256,
                content_type: 'image/webp',
                data_base64: b64,
              }),
            });
            const upPayload = (await upRes.json()) as { ok?: boolean; url_r2?: string };
            if (upRes.ok && upPayload.ok && upPayload.url_r2) {
              receiptUrl = upPayload.url_r2;
            }
          } catch {
            // fallback to lightweight base64 data URL
          }
          if (!receiptUrl) {
            receiptUrl = await blobToDataUrl(compressed.blob);
          }
        }

        const res = await fetch('/api/pagos', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'submit_payment',
            email: session.email,
            usuario_id: session.credentialId,
            plan_tier: params.planTier,
            billing_cycle: params.billingCycle,
            payment_method_id: selectedMethod.id,
            reference_code: refCode,
            receipt_url: receiptUrl,
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'No se pudo reportar el pago.');
        }

        closeModal();
        pushToast(
          '✔ Pago reportado correctamente. Tu solicitud quedó en estado "Pago en revisión".',
          'success',
        );
        params.onSubmitted();
      } catch (err) {
        submitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = '✔ Reportar Pago para Validación';
        }
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });
  };

  renderModal();
}
