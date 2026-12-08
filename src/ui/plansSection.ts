import {
  appState,
  escapeHtml,
  formatBs,
  type BillingCycle,
  type EntityType,
  type PlanTier,
} from './state';

// ============================================================================
// Componente Reutilizable: Planes y Suscripciones Condicionales por Entidad
//   - FINCA         -> Plan Semilla ($0/mes) + Plan Finca Pro ($20/mes Destacado)
//   - AGROINDUSTRIA -> Plan Agroindustria / B2B ($80/mes) + Contacto Corporativo
//   - Ciclos: MONTHLY | QUARTERLY (3m) | ANNUAL (12m) + 25 % Promo primeros 3 meses
// ============================================================================

export interface PlanDefinition {
  tier: PlanTier;
  entityType: EntityType;
  name: string;
  priceUsd: number;
  badge?: string;
  highlighted?: boolean;
  subtitle: string;
  features: string[];
  ctaLabel: string;
}

export interface SubscriptionPricingResult {
  baseAmountUsd: number;
  discountAppliedUsd: number;
  finalAmountUsd: number;
  cycleMonths: number;
  promoMonthsApplied: number;
  cycleLabel: string;
  periodSuffix: string;
  promoDetail: string;
}

export interface PendingPaymentBannerInfo {
  id: string;
  plan_tier: string;
  billing_cycle: string;
  final_amount_usd: number;
  reference_code: string;
  status: string;
  admin_notes?: string | null;
  created_at: string;
}

export const SECTOR_INDUSTRIAL_OPTIONS: string[] = [
  'Frigorífico / Industria Cárnica',
  'Planta Láctea / Quesería Industrial',
  'Procesadora de Cacao / Chocolatería',
  'Torrefactora / Industria Cafetalera',
  'Cereales / Molinería y Silos',
  'Central Azucarero',
  'Asociación Ganadera / Agrícola',
  'Exportadora / Comercializadora Mayorista',
  'Agroindustria Mixta / Otro',
];

export const CONDITIONAL_PLANS: Record<EntityType, PlanDefinition[]> = {
  FINCA: [
    {
      tier: 'SEMILLA',
      entityType: 'FINCA',
      name: 'Plan Semilla',
      priceUsd: 0,
      badge: 'Inicial Gratuito',
      highlighted: false,
      subtitle: 'Ideal para comenzar a certificar tu finca sin costo mensual ni pasarela.',
      features: [
        'Hasta 5 pasaportes digitales activos',
        'Validación documental estándar (48–72 h)',
        'Publicación básica en vitrina pública',
        'Firma híbrida post-cuántica + QR',
      ],
      ctaLabel: 'Elegir Plan Semilla ($0)',
    },
    {
      tier: 'FINCA_PRO',
      entityType: 'FINCA',
      name: 'Plan Finca Pro',
      priceUsd: 20,
      badge: '⭐ Destacado',
      highlighted: true,
      subtitle: 'Para fincas comerciales y criadores que venden directo sin intermediarios.',
      features: [
        'Hasta 50 pasaportes digitales activos',
        'Validación documental prioritaria (< 12 h)',
        'Vinculación con chips / crotales NFC',
        'Insignia "Finca Verificada Pro" en vitrina',
        'Analítica productiva y hasta 3 usuarios',
      ],
      ctaLabel: 'Suscribirme a Finca Pro',
    },
  ],
  AGROINDUSTRIA: [
    {
      tier: 'AGROINDUSTRIA_B2B',
      entityType: 'AGROINDUSTRIA',
      name: 'Plan Agroindustria / B2B',
      priceUsd: 80,
      badge: '⭐ Corporativo B2B',
      highlighted: true,
      subtitle: 'Trazabilidad integral de proveedores, auditoría multi-lote y API criptográfica.',
      features: [
        'Pasaportes digitales ilimitados',
        'Validación documental prioritaria',
        'Auditoría multi-lote y gestión multiusuario avanzada',
        'Reportes ejecutivos descargables',
        'Acceso API para trazabilidad de cadena de suministro',
      ],
      ctaLabel: 'Suscribirme a Agroindustria B2B',
    },
  ],
  COMPRADOR: [],
};

export function getEntityLabel(entityType: EntityType): string {
  if (entityType === 'COMPRADOR') return 'Comprador / Visitante';
  return entityType === 'AGROINDUSTRIA'
    ? 'Agroindustria / Empresa B2B'
    : 'Finca / Productor';
}

export function getPlanLabel(planTier: PlanTier): string {
  if (planTier === 'GRATIS_COMPRADOR') return 'Acceso 100 % Gratuito ($0)';
  if (planTier === 'FINCA_PRO') return 'Plan Finca Pro ($20/mes)';
  if (planTier === 'AGROINDUSTRIA_B2B') return 'Plan Agroindustria / B2B ($80/mes)';
  return 'Plan Semilla ($0/mes)';
}

export function getCycleLabel(cycle: BillingCycle): string {
  if (cycle === 'QUARTERLY') return 'Trimestral (3 meses)';
  if (cycle === 'ANNUAL') return 'Anual (12 meses)';
  return 'Mensual';
}

export function getDefaultPlanForEntity(entityType: EntityType): PlanTier {
  if (entityType === 'COMPRADOR') return 'GRATIS_COMPRADOR';
  return entityType === 'AGROINDUSTRIA' ? 'AGROINDUSTRIA_B2B' : 'SEMILLA';
}

export function calculateSubscriptionPricing(
  planTier: 'FINCA_PRO' | 'AGROINDUSTRIA_B2B',
  billingCycle: BillingCycle,
  promoMonthsUsed = 0,
): SubscriptionPricingResult {
  const baseMonthly = planTier === 'AGROINDUSTRIA_B2B' ? 80 : 20;
  const remainingPromo = Math.max(0, 3 - Math.max(0, Math.floor(promoMonthsUsed || 0)));

  if (billingCycle === 'MONTHLY') {
    const promoApplied = remainingPromo >= 1 ? 1 : 0;
    const base = baseMonthly;
    const finalAmt = promoApplied === 1 ? baseMonthly * 0.75 : baseMonthly;
    return {
      baseAmountUsd: Number(base.toFixed(2)),
      discountAppliedUsd: Number((base - finalAmt).toFixed(2)),
      finalAmountUsd: Number(finalAmt.toFixed(2)),
      cycleMonths: 1,
      promoMonthsApplied: promoApplied,
      cycleLabel: 'Mensual',
      periodSuffix: '/mes',
      promoDetail:
        promoApplied === 1
          ? `Primeros 3 meses con 25 % OFF ($${finalAmt}/mes)`
          : `Tarifa estándar mensual ($${baseMonthly}/mes)`,
    };
  }

  if (billingCycle === 'QUARTERLY') {
    const promoApplied = Math.min(3, remainingPromo);
    const regularMonths = 3 - promoApplied;
    const base = baseMonthly * 3;
    const finalAmt = promoApplied * (baseMonthly * 0.75) + regularMonths * baseMonthly;
    return {
      baseAmountUsd: Number(base.toFixed(2)),
      discountAppliedUsd: Number((base - finalAmt).toFixed(2)),
      finalAmountUsd: Number(finalAmt.toFixed(2)),
      cycleMonths: 3,
      promoMonthsApplied: promoApplied,
      cycleLabel: 'Trimestral (3 meses)',
      periodSuffix: '/trimestre',
      promoDetail:
        promoApplied === 3
          ? `$${baseMonthly * 0.75}/mes × 3 meses (25 % OFF)`
          : promoApplied > 0
            ? `${promoApplied} mes(es) promo -25 % + ${regularMonths} mes(es) regular`
            : `3 meses tarifa regular ($${baseMonthly}/mes)`,
    };
  }

  // ANNUAL (12 meses): 3 meses promo -25 % + 9 meses tarifa anual -20 %
  // Finca Pro: $45 + $144 = $189 | Agroindustria B2B: $180 + $576 = $756
  const promoApplied = Math.min(3, remainingPromo);
  const annualRemaining = 12 - promoApplied;
  const base = baseMonthly * 12;
  const finalAmt =
    promoApplied * (baseMonthly * 0.75) + annualRemaining * (baseMonthly * 0.8);
  return {
    baseAmountUsd: Number(base.toFixed(2)),
    discountAppliedUsd: Number((base - finalAmt).toFixed(2)),
    finalAmountUsd: Number(finalAmt.toFixed(2)),
    cycleMonths: 12,
    promoMonthsApplied: promoApplied,
    cycleLabel: 'Anual (12 meses)',
    periodSuffix: '/año',
    promoDetail:
      promoApplied > 0
        ? `${promoApplied} meses a $${baseMonthly * 0.75} + ${annualRemaining} meses tarifa anual`
        : `12 meses con tarifa anual (-20 %)`,
  };
}

export function renderConditionalPlansHtml(params: {
  entityType: EntityType;
  selectedPlan: PlanTier;
  mode: 'onboarding' | 'perfil';
  bcvRate?: number;
  billingCycle?: BillingCycle;
  promoMonthsUsed?: number;
  pendingPayment?: PendingPaymentBannerInfo | null;
  subscriptionExpiresAt?: string | null;
}): string {
  if (params.entityType === 'COMPRADOR') {
    return `
      <div class="rounded-2xl px-4 py-3 bg-emerald-50/95 border border-emerald-200/90 text-xs text-emerald-950 leading-relaxed">
        <strong>🛒 Acceso 100 % Gratuito para Compradores y Consultores:</strong> Sin planes, sin suscripciones ni cobros. Podrás explorar la vitrina pública verificada, auditar pasaportes QR/NFC en tiempo real, guardar favoritos y contactar directo a los productores.
      </div>
    `;
  }

  const rate = params.bcvRate ?? appState.bcvRate;
  const cycle: BillingCycle = params.billingCycle ?? 'MONTHLY';
  const promoUsed = params.promoMonthsUsed ?? 0;
  const hasPromoAvailable = promoUsed < 3;
  const plans = CONDITIONAL_PLANS[params.entityType];
  const gridCols = plans.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1';
  const compact = params.mode === 'onboarding';
  const pending = params.pendingPayment ?? null;

  const cycleBtn = (id: BillingCycle, title: string, hint: string): string => {
    const active = cycle === id;
    return `
      <button
        type="button"
        data-billing-cycle="${id}"
        class="px-3 py-2 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer flex flex-col items-center justify-center ${
          active
            ? 'bg-[#1b4332] text-white shadow-sm ring-2 ring-[#d4af37]'
            : 'bg-white text-[#3C4B42] border border-stone-200 hover:border-[#1b4332]/50'
        }"
      >
        <span>${title}</span>
        <span class="text-[10px] font-normal ${active ? 'text-[#f0d878]' : 'text-[#556159]'}">${hint}</span>
      </button>
    `;
  };

  return `
    <div class="space-y-3">
      <!-- Aviso explícito: Compradores 100 % gratis -->
      <div class="rounded-2xl px-3.5 py-2.5 bg-emerald-50/90 border border-emerald-200/80 text-[11px] text-emerald-950 leading-relaxed">
        <strong>🛒 Compradores 100 % Gratis:</strong> Quienes solo consultan la vitrina pública o verifican pasaportes tienen acceso <strong>100 % gratuito sin suscripción ni registro</strong>.
      </div>

      ${
        hasPromoAvailable
          ? `
        <div class="rounded-2xl px-3.5 py-2.5 bg-gradient-to-r from-[#1b4332] to-[#2D6A4F] text-white border border-[#d4af37]/70 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <span class="text-xs font-bold">
            🎉 Oferta de bienvenida: 25 % de descuento en tus primeros 3 meses
          </span>
          <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#d4af37] text-[#143022] font-bold">
            Te quedan ${3 - promoUsed} mes(es) promo
          </span>
        </div>
      `
          : ''
      }

      ${
        pending
          ? `
        <div class="rounded-2xl px-4 py-3 bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-bold">⏳ Pago en revisión (${escapeHtml(pending.plan_tier)} · ${escapeHtml(getCycleLabel(pending.billing_cycle as BillingCycle))})</span>
            <span class="font-mono font-bold text-[#9C4F32]">$${Number(pending.final_amount_usd).toFixed(2)} USD</span>
          </div>
          <p class="text-[11px] text-amber-900">
            Referencia reportada: <span class="font-mono font-bold">${escapeHtml(pending.reference_code)}</span>. Un administrador validará tu comprobante para activar automáticamente tu suscripción.
          </p>
        </div>
      `
          : ''
      }

      ${
        params.subscriptionExpiresAt && params.selectedPlan !== 'SEMILLA'
          ? `
        <div class="rounded-xl px-3.5 py-2 bg-[#E9F2EC] border border-[#B7E4C7] text-[11px] text-[#1B4332] font-semibold">
          ✔ Suscripción activa vigente hasta: <span class="font-mono font-bold">${escapeHtml(params.subscriptionExpiresAt.slice(0, 10))}</span>
        </div>
      `
          : ''
      }

      <!-- Selector de Ciclo de Facturación (Mensual / Trimestral / Anual) -->
      <div class="p-2.5 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2] space-y-1.5">
        <p class="text-[10px] font-bold uppercase tracking-wider text-[#556159] text-center">
          Elige tu ciclo de facturación (Planes Pro y B2B)
        </p>
        <div class="grid grid-cols-3 gap-2">
          ${cycleBtn('MONTHLY', 'Mensual', hasPromoAvailable ? '-25 % (3m)' : '1 mes')}
          ${cycleBtn('QUARTERLY', 'Trimestral', '3 meses')}
          ${cycleBtn('ANNUAL', 'Anual', '12 meses · Ahorro')}
        </div>
      </div>

      <div class="grid ${gridCols} gap-3">
        ${plans
          .map((plan) => {
            const isSelected = params.selectedPlan === plan.tier;
            const isPaid = plan.tier === 'FINCA_PRO' || plan.tier === 'AGROINDUSTRIA_B2B';
            const pricing = isPaid
              ? calculateSubscriptionPricing(
                  plan.tier as 'FINCA_PRO' | 'AGROINDUSTRIA_B2B',
                  cycle,
                  promoUsed,
                )
              : null;

            const displayUsd = pricing ? pricing.finalAmountUsd : 0;
            const baseUsd = pricing ? pricing.baseAmountUsd : 0;
            const savingsUsd = pricing ? pricing.discountAppliedUsd : 0;
            const periodSuffix = pricing ? pricing.periodSuffix : '/mes';
            const bsEquiv = displayUsd > 0 ? formatBs(displayUsd, rate) : 'Bs. 0,00';

            const cardStyle = isSelected
              ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-lg'
              : plan.highlighted
                ? 'bg-white/95 text-[#1F2421] border-2 border-[#d4af37]/75 shadow-sm'
                : 'bg-white/90 text-[#1F2421] border border-stone-200/90';
            const mutedText = isSelected ? 'text-emerald-100/85' : 'text-[#556159]';
            const featureText = isSelected ? 'text-emerald-50' : 'text-[#1F2421]';

            return `
              <div class="rounded-2xl ${compact ? 'p-3.5' : 'p-4 sm:p-5'} flex flex-col justify-between gap-3 transition-all duration-200 ${cardStyle}">
                <div class="space-y-2">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      ${
                        plan.badge
                          ? `<span class="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                              isSelected
                                ? 'bg-[#d4af37] text-[#143022]'
                                : plan.highlighted
                                  ? 'bg-[#d4af37]/20 text-[#7F4F24] border border-[#d4af37]/50'
                                  : 'bg-emerald-500/12 text-emerald-900'
                            }">${escapeHtml(plan.badge)}</span>`
                          : ''
                      }
                      <h4 class="mt-1.5 ${compact ? 'text-sm' : 'text-base'} font-bold leading-tight">${escapeHtml(plan.name)}</h4>
                    </div>
                    <div class="text-right shrink-0">
                      ${
                        savingsUsd > 0
                          ? `<p class="text-[11px] font-mono line-through ${isSelected ? 'text-emerald-200/70' : 'text-stone-400'}">$${baseUsd}</p>`
                          : ''
                      }
                      <p class="${compact ? 'text-lg' : 'text-2xl'} font-mono font-extrabold leading-none">
                        $${displayUsd}<span class="text-[11px] font-normal ${mutedText}">${periodSuffix}</span>
                      </p>
                      <p class="mt-0.5 text-[10px] font-mono ${mutedText}">${escapeHtml(bsEquiv)} BCV</p>
                      ${
                        savingsUsd > 0
                          ? `<p class="mt-0.5 text-[10px] font-bold ${isSelected ? 'text-[#f0d878]' : 'text-emerald-700'}">Ahorras $${savingsUsd} USD</p>`
                          : ''
                      }
                    </div>
                  </div>

                  ${
                    pricing
                      ? `<p class="text-[11px] font-semibold ${isSelected ? 'text-[#f0d878]' : 'text-[#1b4332]'}">${escapeHtml(pricing.promoDetail)}</p>`
                      : ''
                  }

                  <p class="text-[11px] leading-snug ${mutedText}">${escapeHtml(plan.subtitle)}</p>

                  <ul class="space-y-1.5 pt-1 text-[11px] ${featureText}">
                    ${plan.features
                      .map(
                        (feat) => `
                          <li class="flex items-start gap-1.5">
                            <span class="shrink-0 font-bold ${isSelected ? 'text-[#f0d878]' : 'text-emerald-700'}">✔</span>
                            <span>${escapeHtml(feat)}</span>
                          </li>
                        `,
                      )
                      .join('')}
                  </ul>
                </div>

                <div class="pt-1 space-y-2">
                  ${
                    params.mode === 'perfil' && isPaid
                      ? `
                        <button
                          type="button"
                          data-subscribe-plan="${plan.tier}"
                          class="w-full py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                            isSelected
                              ? 'bg-[#d4af37] text-[#143022] shadow-sm'
                              : 'bg-[#1b4332] hover:bg-[#143022] text-white'
                          }"
                        >
                          ${isSelected ? '🔄 Renovar / Extender Suscripción' : `💳 Suscribirme ($${displayUsd} USD)`}
                        </button>
                      `
                      : `
                        <button
                          type="button"
                          data-select-plan="${plan.tier}"
                          class="w-full py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                            isSelected
                              ? 'bg-[#d4af37] text-[#143022] shadow-sm'
                              : 'bg-[#1b4332] hover:bg-[#143022] text-white'
                          }"
                        >
                          ${isSelected ? '✔ Plan Seleccionado' : escapeHtml(plan.ctaLabel)}
                        </button>
                      `
                  }
                  ${
                    plan.entityType === 'AGROINDUSTRIA'
                      ? `<a
                          href="mailto:agropass360@gmail.com?subject=Cotizaci%C3%B3n%20Corporativa%20AgroPass%20360%20B2B"
                          class="block w-full text-center py-2 px-3 rounded-xl text-[11px] font-semibold border transition ${
                            isSelected
                              ? 'border-white/30 text-emerald-100 hover:bg-white/10'
                              : 'border-[#1b4332]/25 text-[#1b4332] hover:bg-emerald-50'
                          }"
                        >
                          🤝 Contacto Comercial Corporativo (Volumen / API a medida)
                        </a>`
                      : ''
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <p class="text-[10px] text-[#556159] text-center">
        Pagos verificados vía Transferencia / Pago Móvil Bancario o USDT (Binance Pay / Red BEP20-TRC20). Plan Semilla ($0) no requiere pago.
      </p>
    </div>
  `;
}
