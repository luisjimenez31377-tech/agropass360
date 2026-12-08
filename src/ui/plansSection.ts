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
      badge: 'Productivo',
      highlighted: false,
      subtitle: 'Para fincas comerciales y criadores que venden directo sin intermediarios.',
      features: [
        'Hasta 50 pasaportes digitales activos',
        'Validación documental prioritaria (< 12 h)',
        'Vinculación con chips / crotales NFC',
        'Insignia "Finca Verificada Pro" en vitrina',
        'Analítica productiva y hasta 3 usuarios',
      ],
      ctaLabel: 'Obtener Finca Pro',
    },
    {
      tier: 'HACIENDA_ULTRA',
      entityType: 'FINCA',
      name: 'Plan Hacienda Ultra IA',
      priceUsd: 45,
      badge: 'Recomendado',
      highlighted: true,
      subtitle: 'IA agropecuaria, carga masiva CSV, alertas sanitarias, equipo multi-rol y Dossier PDF.',
      features: [
        'Pasaportes digitales ilimitados con firma híbrida post-cuántica',
        'Copiloto IA Agropecuario: OCR + IA de guías sanitarias/vacunas y redactor de fichas comerciales',
        'Alertas sanitarias y reproductivas por ciclo de vacunación/cosecha',
        'Carga masiva de lotes por CSV / Excel con emisión simultánea de pasaportes',
        'Hasta 10 usuarios con permisos por rol (Propietario, Veterinario, Caporal) y Dossier PDF exportable + Top Vitrina',
      ],
      ctaLabel: 'Obtener Hacienda Ultra IA',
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
  if (planTier === 'HACIENDA_ULTRA') return 'Plan Hacienda Ultra IA ($45/mes)';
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
  planTier: 'FINCA_PRO' | 'HACIENDA_ULTRA' | 'AGROINDUSTRIA_B2B',
  billingCycle: BillingCycle,
  promoMonthsUsed = 0,
): SubscriptionPricingResult {
  const baseMonthly =
    planTier === 'AGROINDUSTRIA_B2B' ? 80 : planTier === 'HACIENDA_ULTRA' ? 45 : 20;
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
      <div class="max-w-2xl mx-auto rounded-3xl px-6 py-5 bg-white border border-slate-200 text-center space-y-1.5 shadow-xs">
        <p class="text-sm font-semibold text-[#1B4332]">Acceso 100 % Gratuito para Compradores y Consultores</p>
        <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
          Sin planes, sin suscripciones ni cobros. Explora la vitrina pública verificada, audita pasaportes QR/NFC en tiempo real y contacta directo a los productores.
        </p>
      </div>
    `;
  }

  const rate = params.bcvRate ?? appState.bcvRate;
  const cycle: BillingCycle = params.billingCycle ?? 'MONTHLY';
  const promoUsed = params.promoMonthsUsed ?? 0;
  const hasPromoAvailable = promoUsed < 3;
  const plans = CONDITIONAL_PLANS[params.entityType];
  const compact = params.mode === 'onboarding';
  const gridClass =
    plans.length >= 3
      ? compact
        ? 'max-w-xl mx-auto grid grid-cols-1 gap-4'
        : 'max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-6 items-stretch'
      : plans.length === 2
        ? 'max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6 items-stretch'
        : 'max-w-md mx-auto grid grid-cols-1';
  const pending = params.pendingPayment ?? null;

  const headline =
    params.entityType === 'AGROINDUSTRIA'
      ? 'Elige el plan ideal para tu agroindustria'
      : 'Elige el plan ideal para tu producción';

  const activePlanText = escapeHtml(getPlanLabel(params.selectedPlan));
  const expirationHint =
    params.subscriptionExpiresAt && params.selectedPlan !== 'SEMILLA'
      ? ` · Vigente hasta <span class="font-mono font-medium text-[#1B4332]">${escapeHtml(params.subscriptionExpiresAt.slice(0, 10))}</span>`
      : '';

  const cycleBtn = (id: BillingCycle, title: string): string => {
    const active = cycle === id;
    return `
      <button
        type="button"
        data-billing-cycle="${id}"
        class="px-4 sm:px-5 py-1.5 rounded-full text-xs sm:text-sm transition-all duration-150 cursor-pointer whitespace-nowrap ${
          active
            ? 'bg-white text-[#1B4332] font-semibold shadow-sm'
            : 'text-slate-600 hover:text-[#1B4332] font-medium'
        }"
      >
        ${title}
      </button>
    `;
  };

  return `
    <div class="${compact ? 'space-y-5 py-1' : 'space-y-7 py-2'}">
      <!-- Encabezado centrado estilo Google Gemini / Google One -->
      <div class="max-w-2xl mx-auto text-center space-y-2">
        <h3 class="${compact ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-3xl'} font-semibold tracking-tight text-slate-900">
          ${headline}
        </h3>
        <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
          ${params.mode === 'perfil' ? 'Plan activo:' : 'Plan seleccionado:'}
          <span class="font-semibold text-[#1B4332]">${activePlanText}</span>${expirationHint}
          <span class="hidden sm:inline text-slate-300 mx-1.5">·</span>
          <span class="block sm:inline text-slate-500">Los compradores consultan la vitrina 100 % gratis.</span>
        </p>

        <!-- Selector de ciclo tipo píldora segmentada -->
        <div class="pt-3 flex flex-col sm:flex-row items-center justify-center gap-2.5">
          <div
            role="tablist"
            aria-label="Ciclo de facturación"
            class="inline-flex items-center p-1 rounded-full bg-[#F1F5F2] border border-slate-200/80"
          >
            ${cycleBtn('MONTHLY', 'Mensual')}
            ${cycleBtn('QUARTERLY', 'Trimestral')}
            ${cycleBtn('ANNUAL', 'Anual')}
          </div>
          ${
            hasPromoAvailable
              ? `<span class="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#D4AF37]/15 text-[#7F4F24] border border-[#D4AF37]/40">
                  Ahorra 25 % (3 meses)
                </span>`
              : `<span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-semibold bg-[#1B4332]/10 text-[#1B4332]">
                  Anual · 20 % menos
                </span>`
          }
        </div>
      </div>

      ${
        pending
          ? `
        <div class="max-w-3xl mx-auto rounded-2xl px-4 py-3 bg-amber-50/90 border border-amber-200 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="font-semibold">Pago en revisión (${escapeHtml(pending.plan_tier)} · ${escapeHtml(getCycleLabel(pending.billing_cycle as BillingCycle))})</span>
            <span class="text-amber-800 ml-1.5">Ref: <span class="font-mono font-semibold">${escapeHtml(pending.reference_code)}</span></span>
          </div>
          <span class="font-mono font-semibold text-[#9C4F32]">$${Number(pending.final_amount_usd).toFixed(2)} USD</span>
        </div>
      `
          : ''
      }

      <!-- Tarjetas minimalistas estilo Google One / Gemini -->
      <div class="${gridClass}">
        ${plans
          .map((plan) => {
            const isSelected = params.selectedPlan === plan.tier;
            const isPaid =
              plan.tier === 'FINCA_PRO' ||
              plan.tier === 'HACIENDA_ULTRA' ||
              plan.tier === 'AGROINDUSTRIA_B2B';
            const pricing = isPaid
              ? calculateSubscriptionPricing(
                  plan.tier as 'FINCA_PRO' | 'HACIENDA_ULTRA' | 'AGROINDUSTRIA_B2B',
                  cycle,
                  promoUsed,
                )
              : null;

            const displayUsd = pricing ? pricing.finalAmountUsd : 0;
            const baseUsd = pricing ? pricing.baseAmountUsd : 0;
            const savingsUsd = pricing ? pricing.discountAppliedUsd : 0;
            const rawSuffix = pricing ? pricing.periodSuffix : '/mes';
            const periodLabel = rawSuffix.replace('/', '/ ');
            const bsEquiv = displayUsd > 0 ? formatBs(displayUsd, rate) : 'Bs. 0,00';

            const isFeatured = Boolean(plan.highlighted);
            const cardClasses = isFeatured
              ? 'relative overflow-hidden bg-white rounded-3xl ring-2 ring-[#1B4332] border border-[#D4AF37]/80 shadow-[0_14px_38px_-14px_rgba(27,67,50,0.24)]'
              : isSelected
                ? 'bg-white rounded-3xl border-2 border-[#1B4332]/50 shadow-sm'
                : 'bg-white rounded-3xl border border-slate-200 shadow-xs';

            const featuredLabel =
              plan.tier === 'HACIENDA_ULTRA'
                ? 'Obtener Hacienda Ultra IA'
                : plan.tier === 'FINCA_PRO'
                  ? 'Obtener Finca Pro'
                  : 'Obtener Agroindustria B2B';

            const ctaHtml =
              params.mode === 'perfil' && isPaid
                ? `
                  <button
                    type="button"
                    data-subscribe-plan="${plan.tier}"
                    class="w-full py-2.5 px-5 rounded-full text-sm font-semibold transition-all duration-150 active:scale-[0.99] cursor-pointer ${
                      isFeatured
                        ? 'bg-[#1B4332] hover:bg-[#143022] text-white shadow-xs'
                        : 'border border-slate-300 bg-white hover:bg-slate-50 text-[#1B4332]'
                    }"
                  >
                    ${isSelected ? 'Renovar / Extender Suscripción' : featuredLabel}
                  </button>
                `
                : !isPaid && params.mode === 'perfil' && isSelected
                  ? `
                    <button
                      type="button"
                      disabled
                      class="w-full py-2.5 px-5 rounded-full text-sm font-semibold border border-slate-200 bg-slate-50 text-slate-400 cursor-default"
                    >
                      Plan actual
                    </button>
                  `
                  : `
                    <button
                      type="button"
                      data-select-plan="${plan.tier}"
                      class="w-full py-2.5 px-5 rounded-full text-sm font-semibold transition-all duration-150 active:scale-[0.99] cursor-pointer ${
                        isFeatured
                          ? 'bg-[#1B4332] hover:bg-[#143022] text-white shadow-xs'
                          : isSelected
                            ? 'border border-[#1B4332]/40 bg-[#F1F5F2] text-[#1B4332]'
                            : 'border border-slate-300 bg-white hover:bg-slate-50 text-[#1B4332]'
                      }"
                    >
                      ${
                        isSelected
                          ? params.mode === 'perfil'
                            ? 'Plan actual'
                            : '✓ Plan seleccionado'
                          : isFeatured
                            ? featuredLabel
                            : escapeHtml(plan.ctaLabel)
                      }
                    </button>
                  `;

            return `
              <div class="${cardClasses} ${compact ? 'p-5 sm:p-6' : 'p-6 sm:p-8'} flex flex-col justify-between gap-6">
                ${
                  isFeatured
                    ? '<div aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#1B4332]/[0.06] via-[#D4AF37]/[0.04] to-transparent"></div>'
                    : ''
                }

                <div class="relative space-y-5">
                  <!-- Cabecera de tarjeta: píldora + título -->
                  <div class="space-y-2.5">
                    <div class="min-h-[26px] flex items-center justify-between gap-2">
                      ${
                        isFeatured
                          ? `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#1B4332]/10 text-[#1B4332] border border-[#D4AF37]/45">
                              <span class="w-1.5 h-1.5 rounded-full bg-[#D4AF37]"></span>
                              ${hasPromoAvailable ? 'Recomendado · 25 % OFF primeros 3 meses' : 'Recomendado'}
                            </span>`
                          : `<span class="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-medium ${
                              isSelected
                                ? 'bg-[#1B4332]/10 text-[#1B4332]'
                                : isPaid
                                  ? 'bg-[#F1F5F2] text-[#1B4332] border border-[#1B4332]/15'
                                  : 'bg-slate-100 text-slate-600'
                            }">
                              ${
                                isSelected
                                  ? 'Plan actual'
                                  : isPaid
                                    ? hasPromoAvailable
                                      ? '25 % OFF · primeros 3 meses'
                                      : escapeHtml(plan.badge || 'Productivo')
                                    : 'Gratuito'
                              }
                            </span>`
                      }
                    </div>

                    <h4 class="text-xl font-semibold text-slate-900 tracking-tight">
                      ${escapeHtml(plan.name)}
                    </h4>

                    <!-- Bloque de precio limpio -->
                    <div class="pt-1 space-y-1">
                      <div class="flex items-baseline gap-2.5 flex-wrap">
                        <span class="text-4xl font-semibold tracking-tight text-slate-900">$${displayUsd}</span>
                        <span class="text-sm text-slate-500 font-normal">${periodLabel}</span>
                        ${
                          savingsUsd > 0
                            ? `<span class="text-base text-slate-400 line-through font-normal">$${baseUsd}</span>`
                            : ''
                        }
                      </div>
                      <p class="text-xs font-mono text-slate-500">
                        ${escapeHtml(bsEquiv)} <span class="text-slate-400">· BCV</span>
                      </p>
                      ${
                        pricing && savingsUsd > 0
                          ? `<p class="text-xs font-medium text-[#1B4332] pt-0.5">
                              ${escapeHtml(pricing.promoDetail)} · Ahorras $${savingsUsd} USD
                            </p>`
                          : pricing
                            ? `<p class="text-xs text-slate-500 pt-0.5">${escapeHtml(pricing.promoDetail)}</p>`
                            : ''
                      }
                    </div>

                    <p class="text-sm text-slate-600 leading-relaxed pt-1">
                      ${escapeHtml(plan.subtitle)}
                    </p>
                  </div>

                  <!-- Botón CTA estilo píldora -->
                  <div class="space-y-2">
                    ${ctaHtml}
                    ${
                      plan.entityType === 'AGROINDUSTRIA'
                        ? `<a
                            href="mailto:agropass360@gmail.com?subject=Cotizaci%C3%B3n%20Corporativa%20AgroPass%20360%20B2B"
                            class="block w-full text-center py-2.5 px-4 rounded-full text-xs font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50 transition"
                          >
                            Contacto Comercial Corporativo
                          </a>`
                        : ''
                    }
                  </div>

                  <!-- Lista de beneficios -->
                  <div class="pt-5 border-t border-slate-100">
                    <ul class="${isFeatured ? 'space-y-3' : 'space-y-2.5'} text-sm text-slate-700">
                      ${plan.features
                        .map(
                          (feat) => `
                            <li class="flex items-start gap-2.5">
                              <span class="mt-0.5 shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full text-xs font-bold ${
                                isFeatured
                                  ? 'bg-[#D4AF37]/15 text-[#9C6B16]'
                                  : 'bg-[#1B4332]/10 text-[#1B4332]'
                              }">✓</span>
                              <span class="leading-snug">${escapeHtml(feat)}</span>
                            </li>
                          `,
                        )
                        .join('')}
                    </ul>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <!-- Pie discreto -->
      <p class="text-xs text-slate-500 text-center max-w-xl mx-auto">
        Métodos disponibles: Transferencia / Pago Móvil Bancario o USDT vía Binance (BEP20 / TRC20).
      </p>
    </div>
  `;
}

export function renderUltraUpgradeCardHtml(params: {
  featureTitle: string;
  featureDescription: string;
  compact?: boolean;
}): string {
  const bcvEquiv = formatBs(33.75, appState.bcvRate);
  return `
    <div class="rounded-2xl ${params.compact ? 'p-3.5' : 'p-4 sm:p-5'} bg-white border border-[#D4AF37]/60 ring-1 ring-[#1B4332]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
      <div class="min-w-0 space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-[#D4AF37]/20 text-[#7F4F24] border border-[#D4AF37]/45">
            Disponible en Hacienda Ultra IA
          </span>
          <span class="text-[11px] font-mono text-slate-500">$33.75 / mes (3m promo · ${escapeHtml(bcvEquiv)})</span>
        </div>
        <p class="text-xs sm:text-sm font-semibold text-slate-900">${escapeHtml(params.featureTitle)}</p>
        <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(params.featureDescription)}</p>
      </div>
      <button
        type="button"
        data-upgrade-ultra="1"
        class="shrink-0 px-4 py-2 rounded-full bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap"
      >
        Mejorar a Hacienda Ultra IA
      </button>
    </div>
  `;
}
