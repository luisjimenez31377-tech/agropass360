import {
  appState,
  escapeHtml,
  formatBs,
  type EntityType,
  type PlanTier,
} from './state';

// ============================================================================
// Componente Reutilizable: Planes y Suscripciones Condicionales por Entidad
//   - FINCA         -> Plan Semilla ($0/mes) + Plan Finca Pro ($20/mes Destacado)
//   - AGROINDUSTRIA -> Plan Agroindustria / B2B ($80/mes) + Contacto Corporativo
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
      subtitle: 'Ideal para comenzar a certificar tu finca sin costo mensual.',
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
      ctaLabel: 'Seleccionar Finca Pro ($20/mes)',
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
      ctaLabel: 'Activar Plan Agroindustria ($80/mes)',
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

export function getDefaultPlanForEntity(entityType: EntityType): PlanTier {
  if (entityType === 'COMPRADOR') return 'GRATIS_COMPRADOR';
  return entityType === 'AGROINDUSTRIA' ? 'AGROINDUSTRIA_B2B' : 'SEMILLA';
}

export function renderConditionalPlansHtml(params: {
  entityType: EntityType;
  selectedPlan: PlanTier;
  mode: 'onboarding' | 'perfil';
  bcvRate?: number;
}): string {
  if (params.entityType === 'COMPRADOR') {
    return `
      <div class="rounded-2xl px-4 py-3 bg-emerald-50/95 border border-emerald-200/90 text-xs text-emerald-950 leading-relaxed">
        <strong>🛒 Acceso 100 % Gratuito para Compradores y Consultores:</strong> Sin planes, sin suscripciones ni cobros. Podrás explorar la vitrina pública verificada, auditar pasaportes QR/NFC en tiempo real, guardar favoritos y contactar directo a los productores.
      </div>
    `;
  }
  const rate = params.bcvRate ?? appState.bcvRate;
  const plans = CONDITIONAL_PLANS[params.entityType];
  const gridCols = plans.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1';
  const compact = params.mode === 'onboarding';

  return `
    <div class="space-y-3">
      <!-- Aviso explícito: Compradores 100 % gratis -->
      <div class="rounded-2xl px-3.5 py-2.5 bg-emerald-50/90 border border-emerald-200/80 text-[11px] text-emerald-950 leading-relaxed">
        <strong>🛒 Compradores 100 % Gratis:</strong> Quienes solo consultan la vitrina pública o verifican pasaportes tienen acceso <strong>100 % gratuito sin suscripción ni registro</strong>. Los planes aplican únicamente a fincas y empresas que certifican producción.
      </div>

      <div class="grid ${gridCols} gap-3">
        ${plans
          .map((plan) => {
            const isSelected = params.selectedPlan === plan.tier;
            const bsEquiv = plan.priceUsd > 0 ? formatBs(plan.priceUsd, rate) : 'Bs. 0,00';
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
                      <p class="${compact ? 'text-lg' : 'text-2xl'} font-mono font-extrabold leading-none">
                        $${plan.priceUsd}<span class="text-[11px] font-normal ${mutedText}">/mes</span>
                      </p>
                      <p class="mt-0.5 text-[10px] font-mono ${mutedText}">${escapeHtml(bsEquiv)} BCV</p>
                    </div>
                  </div>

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
                  <button
                    type="button"
                    data-select-plan="${plan.tier}"
                    class="w-full py-2.5 px-3 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                      isSelected
                        ? 'bg-[#d4af37] text-[#143022] shadow-sm'
                        : 'bg-[#1b4332] hover:bg-[#143022] text-white'
                    }"
                  >
                    ${isSelected ? '✔ Plan Seleccionado (MVP Activo)' : escapeHtml(plan.ctaLabel)}
                  </button>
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
        Modo MVP / Activación Controlada: puedes elegir tu plan hoy sin cobro en línea; la pasarela de pago se habilitará en la fase comercial.
      </p>
    </div>
  `;
}
