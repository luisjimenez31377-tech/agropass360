import {
  GENESIS_HASH,
  issueLocalDelegationCertificate,
  registerWebAuthnDeviceCredential,
} from '../../crypto/offlineSecurity';
import {
  ESPECIES_PECUARIAS,
  generateUUIDv7,
  getConfigValue,
  getLocalDb,
  SEED_PLAN_SEMILLA_ID,
  SEED_SUPER_ADMIN_ID,
  setConfigValue,
  type AnimalRecord,
  type CredencialDispositivoRecord,
  type EspeciePecuaria,
  type EstadoLote,
  type EstadoSanitario,
  type LoteCultivoRecord,
  type PlanSuscripcionRecord,
  type RolDispositivo,
  type UnidadProduccionRecord,
  type VocacionUnidad,
} from '../../db/localDb';
import {
  appState,
  escapeHtml,
  ESTADOS_VENEZUELA,
  formatBs,
  formatUsd,
  pushToast,
  refreshBcvRate,
  refreshTelemetry,
} from '../state';

type AdminSubTab = 'monetizacion' | 'unidades' | 'animales' | 'cultivos' | 'usuarios' | 'accesos';

interface AccessLogRow {
  id: string;
  user_id: string | null;
  email: string;
  entity_type: string | null;
  ip_address: string;
  user_agent: string;
  event_type: string;
  created_at: string;
}

let activeAdminTab: AdminSubTab = 'monetizacion';
let accessLogsCache: AccessLogRow[] = [];
let accessLogsLoaded = false;
let accessLogsLoading = false;
let accessLogsError = '';
let accessFilterIp = '';
let accessFilterEmail = '';
let accessFilterEvent = 'ALL';

function summarizeUserAgent(ua: string): string {
  if (!ua || ua === 'unknown') return 'Desconocido';
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Otro OS';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /OPR\//i.test(ua)
      ? 'Opera'
      : /Chrome\//i.test(ua)
        ? 'Chrome'
        : /Firefox\//i.test(ua)
          ? 'Firefox'
          : /Safari\//i.test(ua)
            ? 'Safari'
            : 'Cliente HTTP';
  return `${browser} · ${os}`;
}

async function fetchAccessLogsFromTurso(): Promise<void> {
  const session = appState.currentSession;
  if (!session) return;
  accessLogsLoading = true;
  accessLogsError = '';
  try {
    const token = btoa(
      JSON.stringify({
        email: session.email,
        usuario_id: session.credentialId,
        username: session.nombre,
      }),
    );
    const params = new URLSearchParams({
      action: 'access_logs',
      email: session.email,
      usuario_id: session.credentialId,
      username: session.nombre,
    });
    const res = await fetch(`/api/admin-pqc?${params.toString()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'X-User-Email': session.email,
        'X-Actor-Email': session.email,
        'X-User-Id': session.credentialId,
        'X-User-Name': session.nombre,
        Authorization: `Bearer ${token}`,
      },
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      access_logs?: AccessLogRow[];
    };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || 'No se pudo cargar la bitácora de accesos.');
    }
    accessLogsCache = payload.access_logs ?? [];
    accessLogsLoaded = true;
  } catch (err) {
    accessLogsError = err instanceof Error ? err.message : String(err);
  } finally {
    accessLogsLoading = false;
  }
}

export async function renderAdminView(container: HTMLElement): Promise<void> {
  if (activeAdminTab === 'accesos' && !accessLogsLoaded && !accessLogsLoading) {
    await fetchAccessLogsFromTurso();
  }

  const db = await getLocalDb();
  const [unidades, animales, lotes, credenciales, planes, monetizacionRaw] = await Promise.all([
    db.getAll('unidades_produccion'),
    db.getAll('animales'),
    db.getAll('lotes_cultivo'),
    db.getAll('credenciales_dispositivo'),
    db.getAll('planes_suscripcion'),
    getConfigValue('monetizacion_activa'),
  ]);

  const monetizacionActiva = monetizacionRaw === '1';
  const sortedPlanes = [...planes].sort((a, b) => a.orden - b.orden);
  const paidPlanes = sortedPlanes.filter((p) => p.es_gratuito === 0);
  const canAddPaidPlan = paidPlanes.length < 3;
  const bcvRate = appState.bcvRate;

  const tabBtn = (id: AdminSubTab, label: string, count?: number): string => `
    <button
      type="button"
      data-admin-tab="${id}"
      class="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
        activeAdminTab === id
          ? 'bg-[#1B4332] text-white shadow-sm'
          : 'bg-[#F6F4EE] text-[#5C645E] border border-[#E2DDD2] hover:border-[#1B4332]'
      }"
    >
      <span>${label}</span>
      ${count !== undefined ? `<span class="font-mono text-[10px] px-1.5 py-0.5 rounded-full ${activeAdminTab === id ? 'bg-white/20 text-white' : 'bg-[#E2DDD2] text-[#1F2421]'}">${count}</span>` : ''}
    </button>
  `;

  container.innerHTML = `
    <div class="space-y-6">
      <section class="agro-card p-5 sm:p-6">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <span class="text-xs font-semibold uppercase tracking-wider text-[#D97706] bg-[#FEF3C7] px-3 py-1 rounded-full">
              Control Total · Rol SUPER_ADMIN
            </span>
            <h2 class="mt-2 text-2xl font-bold text-[#1B4332]">Administración Nacional y Monetización SaaS</h2>
            <p class="text-sm text-[#5C645E]">CRUD al 100 % sobre la plataforma, interruptor maestro de cobro y planes USD con conversión BCV.</p>
          </div>
        </div>

        <div class="mt-5 flex flex-wrap gap-2">
          ${tabBtn('monetizacion', '💳 Planes & BCV', sortedPlanes.length)}
          ${tabBtn('unidades', '🏡 Unidades', unidades.length)}
          ${tabBtn('animales', '🐄 Animales', animales.length)}
          ${tabBtn('cultivos', '🌾 Cultivos', lotes.length)}
          ${tabBtn('usuarios', '🔐 Usuarios / PKI', credenciales.length)}
          ${tabBtn('accesos', '🛡️ Bitácora de Accesos e IP', accessLogsLoaded ? accessLogsCache.length : undefined)}
        </div>
      </section>

      ${
        activeAdminTab === 'monetizacion'
          ? `
        <!-- Interruptor Maestro + Tasa BCV -->
        <section class="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div class="agro-card p-5 flex flex-col justify-between gap-4">
            <div class="flex items-start justify-between gap-4">
              <div>
                <p class="text-xs font-bold uppercase tracking-wide text-[#5C645E]">Interruptor Maestro de Cobro</p>
                <h3 class="mt-1 text-lg font-bold text-[#1B4332]">
                  ${monetizacionActiva ? 'Monetización SaaS ACTIVA' : 'Modo Gratuito / Evento (Cobro Desactivado)'}
                </h3>
                <p class="mt-1 text-xs text-[#5C645E]">
                  Clave en <span class="font-mono">configuracion_sistema.monetizacion_activa</span> = <span class="font-mono font-bold">${monetizacionActiva ? "'1'" : "'0'"}</span>.
                </p>
              </div>
              <button
                type="button"
                id="btn-toggle-monetizacion"
                class="relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition cursor-pointer ${
                  monetizacionActiva ? 'bg-[#1B4332]' : 'bg-[#D5CEC0]'
                }"
                aria-pressed="${monetizacionActiva}"
              >
                <span class="inline-block h-6 w-6 transform rounded-full bg-white shadow transition ${
                  monetizacionActiva ? 'translate-x-7' : 'translate-x-1'
                }"></span>
              </button>
            </div>
            <div class="rounded-xl p-3 text-xs ${
              monetizacionActiva
                ? 'bg-[#E9F2EC] text-[#1B4332] border border-[#B7E4C7]'
                : 'bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]'
            }">
              ${
                monetizacionActiva
                  ? 'Los planes mensuales pagos están activos y visibles para las unidades de producción.'
                  : 'Todos los productores operan sin restricciones de cobro durante el despliegue inicial / Innova Agrotech.'
              }
            </div>
          </div>

          <div class="agro-card p-5 flex flex-col justify-between gap-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <p class="text-xs font-bold uppercase tracking-wide text-[#5C645E]">Tasa Oficial BCV (Caché Offline)</p>
                <p class="mt-1 text-3xl font-bold font-mono text-[#D97706]">
                  Bs. ${bcvRate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                  <span class="text-xs font-normal text-[#5C645E]">/ USD</span>
                </p>
                <p class="mt-1 text-[11px] font-mono text-[#5C645E]">
                  Actualizada: ${escapeHtml(appState.bcvFecha.slice(0, 19).replace('T', ' '))}
                </p>
              </div>
              <button type="button" id="btn-refresh-bcv-admin" class="agro-btn-secondary text-xs">
                🔄 Consultar BCV
              </button>
            </div>
            <form id="form-manual-bcv" class="flex items-center gap-2">
              <input name="tasa_manual" type="number" step="0.01" min="0.01" value="${bcvRate}" class="agro-input font-mono text-xs" placeholder="Tasa manual offline" />
              <button type="submit" class="agro-btn-amber text-xs shrink-0">Guardar Tasa</button>
            </form>
          </div>
        </section>

        <!-- Tarjetas de Planes: Plan Semilla ($0) + hasta 3 planes USD -->
        <section class="agro-card p-5 sm:p-6 space-y-5">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 class="text-lg font-bold text-[#1B4332]">Planes de Suscripción (1 Semilla $0 + hasta 3 Mensuales USD)</h3>
              <p class="text-xs text-[#5C645E]">Conversión automática en tiempo real a Bolívares (<span class="font-mono">Bs.</span>) con la tasa BCV almacenada.</p>
            </div>
            <span class="font-mono text-xs px-3 py-1 rounded-full bg-[#F6F4EE] border border-[#E2DDD2] text-[#7F4F24]">
              Planes pagos: ${paidPlanes.length} / 3
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            ${sortedPlanes
              .map(
                (plan: PlanSuscripcionRecord) => `
                  <form data-plan-form="${escapeHtml(plan.id)}" class="p-4 rounded-2xl border flex flex-col justify-between gap-3 ${
                    plan.es_gratuito === 1
                      ? 'bg-[#E9F2EC]/60 border-[#2D6A4F]'
                      : 'bg-[#FCFBF8] border-[#E2DDD2]'
                  }">
                    <div class="space-y-2.5">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full ${
                          plan.es_gratuito === 1
                            ? 'bg-[#1B4332] text-white'
                            : 'bg-[#FEF3C7] text-[#B45309]'
                        }">
                          ${plan.es_gratuito === 1 ? 'Plan Semilla $0' : `Plan Mensual #${plan.orden}`}
                        </span>
                        ${
                          plan.id !== SEED_PLAN_SEMILLA_ID
                            ? `<button type="button" data-delete-plan="${escapeHtml(plan.id)}" class="text-xs text-red-700 hover:underline font-semibold cursor-pointer">Eliminar</button>`
                            : ''
                        }
                      </div>

                      <div>
                        <label class="block text-[11px] text-[#5C645E]">Nombre</label>
                        <input name="nombre" type="text" value="${escapeHtml(plan.nombre)}" required class="agro-input text-xs font-semibold" />
                      </div>
                      <div>
                        <label class="block text-[11px] text-[#5C645E]">Descripción</label>
                        <input name="descripcion" type="text" value="${escapeHtml(plan.descripcion ?? '')}" class="agro-input text-xs" />
                      </div>
                      <div class="grid grid-cols-2 gap-2">
                        <div>
                          <label class="block text-[11px] text-[#5C645E]">Precio USD / mes</label>
                          <input
                            name="precio_usd"
                            type="number"
                            step="0.5"
                            min="0"
                            value="${plan.es_gratuito === 1 ? 0 : plan.precio_usd}"
                            ${plan.es_gratuito === 1 ? 'readonly' : ''}
                            class="agro-input font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label class="block text-[11px] text-[#5C645E]">Máx. registros</label>
                          <input name="max_registros" type="number" min="1" value="${plan.max_registros ?? ''}" placeholder="∞" class="agro-input font-mono text-xs" />
                        </div>
                      </div>
                    </div>

                    <div class="pt-3 border-t border-[#E2DDD2] space-y-2.5">
                      <div class="flex items-baseline justify-between">
                        <span class="font-mono text-lg font-bold text-[#1B4332]">${formatUsd(plan.precio_usd)}</span>
                        <span class="font-mono text-xs font-bold text-[#D97706]">${formatBs(plan.precio_usd, bcvRate)}</span>
                      </div>
                      <button type="submit" class="agro-btn-primary w-full text-xs py-2">Guardar Cambios</button>
                    </div>
                  </form>
                `,
              )
              .join('')}
          </div>

          ${
            canAddPaidPlan
              ? `
            <form id="form-new-plan" class="pt-4 border-t border-[#E2DDD2] grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nuevo Plan Mensual</label>
                <input name="nombre" type="text" required class="agro-input text-xs" placeholder="Ej. Plan Hato Pro" />
              </div>
              <div class="sm:col-span-2">
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Descripción</label>
                <input name="descripcion" type="text" class="agro-input text-xs" placeholder="Trazabilidad multiespecie + sincronización nube" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Precio USD</label>
                <input name="precio_usd" type="number" step="0.5" min="1" required class="agro-input font-mono text-xs" placeholder="15" />
              </div>
              <button type="submit" class="agro-btn-amber text-xs">+ Agregar Plan</button>
            </form>
          `
              : `<p class="text-xs text-[#5C645E] italic">Límite alcanzado: 1 Plan Semilla ($0) + 3 planes mensuales configurables.</p>`
          }
        </section>
      `
          : activeAdminTab === 'unidades'
            ? `
        <section class="agro-card p-5 space-y-5">
          <h3 class="text-lg font-bold text-[#1B4332]">CRUD de Unidades de Producción</h3>
          <form id="form-new-unidad" class="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
            <div class="sm:col-span-2">
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre Finca / Hato *</label>
              <input name="nombre" type="text" required class="agro-input text-xs" placeholder="Hato El Samán" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Estado *</label>
              <select name="codigo_estado" class="agro-input text-xs font-mono">
                ${ESTADOS_VENEZUELA.map((e) => `<option value="${e.code}">${e.code} · ${e.name}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Municipio *</label>
              <input name="municipio" type="text" required class="agro-input text-xs" placeholder="Calabozo" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Vocación</label>
              <select name="vocacion" class="agro-input text-xs">
                <option value="MIXTA">MIXTA</option>
                <option value="PECUARIA">PECUARIA</option>
                <option value="AGRICOLA">AGRICOLA</option>
                <option value="EQUINA">EQUINA</option>
              </select>
            </div>
            <div class="sm:col-span-4">
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Propietario *</label>
              <input name="propietario_nombre" type="text" required class="agro-input text-xs" placeholder="Nombre del titular o razón social" />
            </div>
            <div class="sm:col-span-2">
              <button type="submit" class="agro-btn-primary w-full text-xs">+ Crear Unidad</button>
            </div>
          </form>

          <div class="space-y-2.5">
            ${unidades
              .map(
                (u: UnidadProduccionRecord) => `
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#FCFBF8] border border-[#E2DDD2] text-xs">
                    <div>
                      <p class="font-bold text-sm text-[#1B4332]">${escapeHtml(u.nombre)}</p>
                      <p class="text-[#5C645E] font-mono">${escapeHtml(u.codigo_estado)} · ${escapeHtml(u.municipio)} · ${escapeHtml(u.vocacion)} · ${escapeHtml(u.propietario_nombre)}</p>
                    </div>
                    <div class="flex items-center gap-2">
                      <button type="button" data-select-unit="${escapeHtml(u.id)}" class="agro-btn-secondary text-xs py-1.5 px-3">${u.id === appState.activeUnidadId ? '✔ Activa' : 'Usar activa'}</button>
                      <button type="button" data-rename-unit="${escapeHtml(u.id)}" class="agro-btn-secondary text-xs py-1.5 px-3">Editar</button>
                      <button type="button" data-delete-unit="${escapeHtml(u.id)}" class="text-red-700 font-bold px-2 py-1.5 hover:underline cursor-pointer">Eliminar</button>
                    </div>
                  </div>
                `,
              )
              .join('')}
          </div>
        </section>
      `
            : activeAdminTab === 'animales'
              ? `
        <section class="agro-card p-5 space-y-5">
          <h3 class="text-lg font-bold text-[#1B4332]">CRUD de Animales Multiespecie</h3>
          <form id="form-quick-animal" class="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Especie</label>
              <select name="especie" class="agro-input text-xs">
                ${ESPECIES_PECUARIAS.map((sp) => `<option value="${sp}">${sp}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">ID Visual *</label>
              <input name="identificador_visual" type="text" required class="agro-input font-mono text-xs" placeholder="VE-001" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre</label>
              <input name="nombre" type="text" class="agro-input text-xs" placeholder="Ej. Lucero" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Raza *</label>
              <input name="raza" type="text" required class="agro-input text-xs" placeholder="Brahman" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Estado Sanitario</label>
              <select name="estado_sanitario" class="agro-input text-xs">
                <option value="APTO">APTO</option>
                <option value="EN_RETIRO">EN_RETIRO</option>
                <option value="CUARENTENA">CUARENTENA</option>
              </select>
            </div>
            <button type="submit" class="agro-btn-leather text-xs">+ Crear Animal</button>
          </form>

          <div class="overflow-x-auto -mx-2 px-2">
            <table class="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr class="border-b border-[#E2DDD2] text-[#5C645E] uppercase">
                  <th class="py-2 pr-3">ID Visual / Nombre</th>
                  <th class="py-2 pr-3">Especie & Raza</th>
                  <th class="py-2 pr-3">Sanidad</th>
                  <th class="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#EFECE4]">
                ${animales
                  .map(
                    (a: AnimalRecord) => `
                      <tr>
                        <td class="py-2.5 pr-3 font-mono font-semibold text-[#1B4332]">${escapeHtml(a.identificador_visual)} <span class="font-sans text-[#5C645E]">${a.nombre ? `(${escapeHtml(a.nombre)})` : ''}</span></td>
                        <td class="py-2.5 pr-3">${escapeHtml(a.especie)} · ${escapeHtml(a.raza)}</td>
                        <td class="py-2.5 pr-3">
                          <select data-animal-status="${escapeHtml(a.id)}" class="agro-input py-1 px-2 text-xs w-auto">
                            <option value="APTO" ${a.estado_sanitario === 'APTO' ? 'selected' : ''}>APTO</option>
                            <option value="EN_RETIRO" ${a.estado_sanitario === 'EN_RETIRO' ? 'selected' : ''}>EN_RETIRO</option>
                            <option value="CUARENTENA" ${a.estado_sanitario === 'CUARENTENA' ? 'selected' : ''}>CUARENTENA</option>
                          </select>
                        </td>
                        <td class="py-2.5 text-right">
                          <button type="button" data-delete-animal="${escapeHtml(a.id)}" class="text-red-700 font-bold hover:underline cursor-pointer">Eliminar</button>
                        </td>
                      </tr>
                    `,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      `
              : activeAdminTab === 'cultivos'
                ? `
        <section class="agro-card p-5 space-y-5">
          <h3 class="text-lg font-bold text-[#1B4332]">CRUD de Lotes Agrícolas</h3>
          <form id="form-quick-lote" class="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Código Lote *</label>
              <input name="codigo_lote" type="text" required class="agro-input font-mono text-xs" placeholder="LOT-CAFE-01" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Rubro *</label>
              <input name="rubro" type="text" required class="agro-input text-xs" placeholder="Café Arábica" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Superficie (ha) *</label>
              <input name="superficie_ha" type="number" step="0.1" min="0.1" required class="agro-input font-mono text-xs" placeholder="5" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Estado</label>
              <select name="estado_lote" class="agro-input text-xs">
                <option value="ACTIVO">ACTIVO</option>
                <option value="COSECHADO">COSECHADO</option>
                <option value="DESPACHADO">DESPACHADO</option>
              </select>
            </div>
            <button type="submit" class="agro-btn-primary text-xs">+ Crear Lote</button>
          </form>

          <div class="overflow-x-auto -mx-2 px-2">
            <table class="w-full text-left text-xs whitespace-nowrap">
              <thead>
                <tr class="border-b border-[#E2DDD2] text-[#5C645E] uppercase">
                  <th class="py-2 pr-3">Código</th>
                  <th class="py-2 pr-3">Rubro & Superficie</th>
                  <th class="py-2 pr-3">Estado</th>
                  <th class="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#EFECE4]">
                ${lotes
                  .map(
                    (l: LoteCultivoRecord) => `
                      <tr>
                        <td class="py-2.5 pr-3 font-mono font-semibold text-[#1B4332]">${escapeHtml(l.codigo_lote)}</td>
                        <td class="py-2.5 pr-3">${escapeHtml(l.rubro)} · <span class="font-mono">${l.superficie_ha} ha</span></td>
                        <td class="py-2.5 pr-3">
                          <select data-lote-status="${escapeHtml(l.id)}" class="agro-input py-1 px-2 text-xs w-auto">
                            <option value="ACTIVO" ${l.estado_lote === 'ACTIVO' ? 'selected' : ''}>ACTIVO</option>
                            <option value="COSECHADO" ${l.estado_lote === 'COSECHADO' ? 'selected' : ''}>COSECHADO</option>
                            <option value="DESPACHADO" ${l.estado_lote === 'DESPACHADO' ? 'selected' : ''}>DESPACHADO</option>
                          </select>
                        </td>
                        <td class="py-2.5 text-right">
                          <button type="button" data-delete-lote="${escapeHtml(l.id)}" class="text-red-700 font-bold hover:underline cursor-pointer">Eliminar</button>
                        </td>
                      </tr>
                    `,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      `
                : activeAdminTab === 'usuarios'
                  ? `
        <section class="agro-card p-5 space-y-5">
          <h3 class="text-lg font-bold text-[#1B4332]">CRUD de Usuarios y Certificados Mini-PKI</h3>
          <form id="form-new-cred" class="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
            <div class="sm:col-span-2">
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre del Titular *</label>
              <input name="titular_nombre" type="text" required class="agro-input text-xs" placeholder="Dr. Luis Herrera" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Rol</label>
              <select name="rol" class="agro-input text-xs">
                <option value="PRODUCTOR">PRODUCTOR</option>
                <option value="VETERINARIO">VETERINARIO</option>
                <option value="INSPECTOR">INSPECTOR</option>
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Registro Colegio</label>
              <input name="registro_colegio" type="text" class="agro-input font-mono text-xs" placeholder="CMVV-4410" />
            </div>
            <button type="submit" class="agro-btn-primary text-xs">+ Emitir Certificado</button>
          </form>

          <div class="space-y-2.5">
            ${credenciales
              .map(
                (c: CredencialDispositivoRecord) => `
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#FCFBF8] border border-[#E2DDD2] text-xs">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="font-bold text-sm text-[#1F2421]">${escapeHtml(c.titular_nombre)}</span>
                        <span class="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#E9F2EC] text-[#1B4332]">${escapeHtml(c.rol)}</span>
                        ${c.revoked === 1 ? '<span class="font-mono text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-700">REVOCADO</span>' : ''}
                      </div>
                      <p class="mt-1 font-mono text-[11px] text-[#5C645E] break-all">
                        ID: ${escapeHtml(c.credential_id)} · Expira: ${escapeHtml(c.expires_at.slice(0, 10))}
                      </p>
                    </div>
                    <div class="flex items-center gap-2">
                      <button type="button" data-toggle-revoke="${escapeHtml(c.credential_id)}" class="agro-btn-secondary text-xs py-1.5 px-3">
                        ${c.revoked === 1 ? 'Reactivar' : 'Revocar'}
                      </button>
                      ${
                        c.credential_id !== SEED_SUPER_ADMIN_ID
                          ? `<button type="button" data-delete-cred="${escapeHtml(c.credential_id)}" class="text-red-700 font-bold px-2 py-1.5 hover:underline cursor-pointer">Eliminar</button>`
                          : ''
                      }
                    </div>
                  </div>
                `,
              )
              .join('')}
          </div>
        </section>
      `
                  : ''
      }
      ${
        activeAdminTab === 'accesos'
          ? (() => {
              const filteredLogs = accessLogsCache.filter((log) => {
                if (
                  accessFilterIp.trim() &&
                  !log.ip_address.toLowerCase().includes(accessFilterIp.trim().toLowerCase())
                ) {
                  return false;
                }
                if (
                  accessFilterEmail.trim() &&
                  !log.email.toLowerCase().includes(accessFilterEmail.trim().toLowerCase())
                ) {
                  return false;
                }
                if (accessFilterEvent !== 'ALL' && log.event_type !== accessFilterEvent) {
                  return false;
                }
                return true;
              });

              const eventBadge = (ev: string): string => {
                if (ev === 'LOGIN_SUCCESS') {
                  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-900 border border-emerald-500/30">✔ LOGIN_SUCCESS</span>`;
                }
                if (ev === 'REGISTER') {
                  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600/15 text-emerald-950 border border-emerald-600/30">★ REGISTER</span>`;
                }
                if (ev === 'LOGIN_FAILED') {
                  return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 border border-red-300">✖ LOGIN_FAILED</span>`;
                }
                return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">🔑 ${escapeHtml(ev)}</span>`;
              };

              return `
                <section class="agro-card p-5 sm:p-6 space-y-4">
                  <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h3 class="text-lg font-bold text-[#1B4332]">🛡️ Bitácora de Accesos e IP (Turso · access_logs)</h3>
                      <p class="text-xs text-[#5C645E]">
                        Auditoría exclusiva <span class="font-mono font-bold">SUPER_ADMIN</span> de inicios de sesión, registros y solicitudes OTP con IP real y dispositivo.
                      </p>
                    </div>
                    <button type="button" id="btn-refresh-access-logs" class="agro-btn-primary text-xs self-start sm:self-center">
                      <span>${accessLogsLoading ? 'Cargando…' : '🔄 Actualizar Bitácora'}</span>
                    </button>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-3.5 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
                    <input
                      type="text"
                      id="filter-access-ip"
                      value="${escapeHtml(accessFilterIp)}"
                      placeholder="Filtrar por IP (ej. 190.72...)"
                      class="agro-input text-xs font-mono"
                    />
                    <input
                      type="text"
                      id="filter-access-email"
                      value="${escapeHtml(accessFilterEmail)}"
                      placeholder="Filtrar por correo..."
                      class="agro-input text-xs"
                    />
                    <select id="filter-access-event" class="agro-input text-xs font-semibold">
                      <option value="ALL" ${accessFilterEvent === 'ALL' ? 'selected' : ''}>Todos los estados</option>
                      <option value="LOGIN_SUCCESS" ${accessFilterEvent === 'LOGIN_SUCCESS' ? 'selected' : ''}>✔ LOGIN_SUCCESS</option>
                      <option value="LOGIN_FAILED" ${accessFilterEvent === 'LOGIN_FAILED' ? 'selected' : ''}>✖ LOGIN_FAILED</option>
                      <option value="REGISTER" ${accessFilterEvent === 'REGISTER' ? 'selected' : ''}>★ REGISTER</option>
                      <option value="OTP_REQUEST" ${accessFilterEvent === 'OTP_REQUEST' ? 'selected' : ''}>🔑 OTP_REQUEST</option>
                    </select>
                    <button type="button" id="btn-apply-access-filters" class="agro-btn-secondary text-xs">
                      🔍 Aplicar Filtros (${filteredLogs.length})
                    </button>
                  </div>

                  ${
                    accessLogsError
                      ? `<div class="rounded-xl p-3 bg-red-50 border border-red-200 text-xs font-semibold text-red-800">⚠️ ${escapeHtml(accessLogsError)}</div>`
                      : filteredLogs.length === 0
                        ? `<p class="text-xs text-[#5C645E] py-6 text-center rounded-2xl bg-[#FCFBF8] border border-dashed border-[#D5CEC0]">
                            No hay registros en <span class="font-mono">access_logs</span> que coincidan con el filtro actual.
                          </p>`
                        : `
                          <div class="overflow-x-auto rounded-2xl border border-[#E2DDD2]">
                            <table class="w-full text-left text-xs">
                              <thead class="bg-[#1B4332] text-white text-[11px] uppercase tracking-wider">
                                <tr>
                                  <th class="px-3 py-2.5">Fecha / Hora</th>
                                  <th class="px-3 py-2.5">Dirección IP</th>
                                  <th class="px-3 py-2.5">Usuario / Correo</th>
                                  <th class="px-3 py-2.5">Perfil</th>
                                  <th class="px-3 py-2.5">Evento</th>
                                  <th class="px-3 py-2.5">Dispositivo / Navegador</th>
                                </tr>
                              </thead>
                              <tbody class="divide-y divide-[#E2DDD2] bg-white">
                                ${filteredLogs
                                  .map(
                                    (row) => `
                                      <tr class="hover:bg-[#F6F4EE]/70">
                                        <td class="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap text-[#5C645E]">
                                          ${escapeHtml(row.created_at.slice(0, 19).replace('T', ' '))}
                                        </td>
                                        <td class="px-3 py-2.5 font-mono font-bold text-[#143022] whitespace-nowrap">
                                          ${escapeHtml(row.ip_address)}
                                        </td>
                                        <td class="px-3 py-2.5 font-mono text-[#1F2421] break-all">
                                          ${escapeHtml(row.email)}
                                        </td>
                                        <td class="px-3 py-2.5 whitespace-nowrap">
                                          <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F6F4EE] border border-[#E2DDD2] text-[#1B4332]">
                                            ${escapeHtml(row.entity_type || 'N/A')}
                                          </span>
                                        </td>
                                        <td class="px-3 py-2.5 whitespace-nowrap">
                                          ${eventBadge(row.event_type)}
                                        </td>
                                        <td class="px-3 py-2.5 text-[11px] text-[#5C645E]" title="${escapeHtml(row.user_agent)}">
                                          ${escapeHtml(summarizeUserAgent(row.user_agent))}
                                        </td>
                                      </tr>
                                    `,
                                  )
                                  .join('')}
                              </tbody>
                            </table>
                          </div>
                        `
                  }
                </section>
              `;
            })()
          : ''
      }
    </div>
  `;

  // Sub-tabs
  container.querySelectorAll<HTMLButtonElement>('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeAdminTab = btn.dataset.adminTab as AdminSubTab;
      void renderAdminView(container);
    });
  });

  // Bitácora de Accesos e IP: recargar y filtrar
  container.querySelector('#btn-refresh-access-logs')?.addEventListener('click', async () => {
    await fetchAccessLogsFromTurso();
    void renderAdminView(container);
  });

  const applyAccessFilters = (): void => {
    accessFilterIp = container.querySelector<HTMLInputElement>('#filter-access-ip')?.value ?? '';
    accessFilterEmail = container.querySelector<HTMLInputElement>('#filter-access-email')?.value ?? '';
    accessFilterEvent = container.querySelector<HTMLSelectElement>('#filter-access-event')?.value ?? 'ALL';
    void renderAdminView(container);
  };

  container.querySelector('#btn-apply-access-filters')?.addEventListener('click', applyAccessFilters);
  container.querySelector('#filter-access-event')?.addEventListener('change', applyAccessFilters);

  // Interruptor monetizacion_activa
  container.querySelector('#btn-toggle-monetizacion')?.addEventListener('click', async () => {
    const nextVal = monetizacionActiva ? '0' : '1';
    await setConfigValue('monetizacion_activa', nextVal, SEED_SUPER_ADMIN_ID);
    await setConfigValue('cobro_activo', nextVal, SEED_SUPER_ADMIN_ID);
    pushToast(
      nextVal === '1'
        ? 'Cobro SaaS ACTIVADO en configuración global.'
        : 'Cobro SaaS DESACTIVADO (modo gratuito).',
      'success',
    );
    void renderAdminView(container);
  });

  // BCV refresh & manual override
  container.querySelector('#btn-refresh-bcv-admin')?.addEventListener('click', async () => {
    await refreshBcvRate();
    pushToast(`Tasa BCV actualizada: Bs. ${appState.bcvRate.toFixed(2)}`, 'info');
    void renderAdminView(container);
  });

  container.querySelector<HTMLFormElement>('#form-manual-bcv')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const val = Number.parseFloat(String(fd.get('tasa_manual') || '0'));
    if (!Number.isFinite(val) || val <= 0) {
      pushToast('Ingresa una tasa BCV válida mayor a 0.', 'warning');
      return;
    }
    await setConfigValue('tasa_bcv_usd', String(val), SEED_SUPER_ADMIN_ID);
    await setConfigValue('tasa_bcv_fecha', new Date().toISOString(), SEED_SUPER_ADMIN_ID);
    await refreshTelemetry();
    pushToast(`Tasa BCV guardada localmente: Bs. ${val.toFixed(2)}`, 'success');
    void renderAdminView(container);
  });

  // Guardar edición de planes
  container.querySelectorAll<HTMLFormElement>('[data-plan-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const planId = form.dataset.planForm;
      if (!planId) return;
      const existing = await db.get('planes_suscripcion', planId);
      if (!existing) return;

      const fd = new FormData(form);
      const nombre = String(fd.get('nombre') || existing.nombre).trim();
      const descripcion = String(fd.get('descripcion') || '').trim() || null;
      const precioUsd =
        existing.es_gratuito === 1
          ? 0
          : Math.max(0, Number.parseFloat(String(fd.get('precio_usd') || '0')) || 0);
      const maxRegRaw = String(fd.get('max_registros') || '').trim();
      const maxRegistros = maxRegRaw ? Number.parseInt(maxRegRaw, 10) : null;

      await db.put('planes_suscripcion', {
        ...existing,
        nombre,
        descripcion,
        precio_usd: precioUsd,
        max_registros: maxRegistros,
        updated_at: new Date().toISOString(),
      });
      pushToast(`Plan "${nombre}" actualizado.`, 'success');
      void renderAdminView(container);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-delete-plan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deletePlan;
      if (!id || id === SEED_PLAN_SEMILLA_ID) return;
      await db.delete('planes_suscripcion', id);
      pushToast('Plan mensual eliminado.', 'info');
      void renderAdminView(container);
    });
  });

  container.querySelector<HTMLFormElement>('#form-new-plan')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!canAddPaidPlan) return;
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const now = new Date().toISOString();
    const record: PlanSuscripcionRecord = {
      id: generateUUIDv7(),
      nombre: String(fd.get('nombre') || '').trim(),
      descripcion: String(fd.get('descripcion') || '').trim() || null,
      precio_usd: Math.max(1, Number.parseFloat(String(fd.get('precio_usd') || '10')) || 10),
      es_gratuito: 0,
      max_registros: null,
      activo: 1,
      orden: sortedPlanes.length + 1,
      created_at: now,
      updated_at: now,
    };
    await db.put('planes_suscripcion', record);
    pushToast(`Plan "${record.nombre}" creado (${formatUsd(record.precio_usd)}/mes).`, 'success');
    void renderAdminView(container);
  });

  // CRUD Unidades
  container.querySelector<HTMLFormElement>('#form-new-unidad')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const now = new Date().toISOString();
    const record: UnidadProduccionRecord = {
      id: generateUUIDv7(),
      nombre: String(fd.get('nombre') || '').trim(),
      codigo_estado: String(fd.get('codigo_estado') || 'VE-G'),
      municipio: String(fd.get('municipio') || '').trim(),
      vocacion: String(fd.get('vocacion') || 'MIXTA') as VocacionUnidad,
      propietario_nombre: String(fd.get('propietario_nombre') || '').trim(),
      created_at: now,
      updated_at: now,
    };
    await db.put('unidades_produccion', record);
    pushToast(`Unidad "${record.nombre}" creada.`, 'success');
    void renderAdminView(container);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-select-unit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.activeUnidadId = btn.dataset.selectUnit ?? appState.activeUnidadId;
      pushToast('Unidad productiva activa actualizada.', 'info');
      void renderAdminView(container);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-rename-unit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.renameUnit;
      if (!id) return;
      const existing = await db.get('unidades_produccion', id);
      if (!existing) return;
      const nuevoNombre = window.prompt('Nuevo nombre de la unidad de producción:', existing.nombre);
      if (!nuevoNombre || !nuevoNombre.trim()) return;
      await db.put('unidades_produccion', {
        ...existing,
        nombre: nuevoNombre.trim(),
        updated_at: new Date().toISOString(),
      });
      pushToast('Unidad actualizada.', 'success');
      void renderAdminView(container);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-delete-unit]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteUnit;
      if (!id) return;
      await db.delete('unidades_produccion', id);
      pushToast('Unidad eliminada.', 'info');
      void renderAdminView(container);
    });
  });

  // CRUD Animales
  container.querySelector<HTMLFormElement>('#form-quick-animal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const now = new Date().toISOString();
    const record: AnimalRecord = {
      id: generateUUIDv7(),
      unidad_id: appState.activeUnidadId,
      especie: String(fd.get('especie') || 'BOVINO') as EspeciePecuaria,
      modalidad_registro: 'INDIVIDUAL',
      identificador_visual: String(fd.get('identificador_visual') || '').trim(),
      nfc_uid: null,
      nombre: String(fd.get('nombre') || '').trim() || null,
      raza: String(fd.get('raza') || '').trim(),
      sexo: 'H',
      fecha_nacimiento: null,
      proposito: 'CRIA',
      peso_actual_kg: null,
      metadatos_especie: null,
      estado_sanitario: String(fd.get('estado_sanitario') || 'APTO') as EstadoSanitario,
      fecha_fin_retiro: null,
      ultimo_hash: GENESIS_HASH,
      seq_actual: 1,
      created_at: now,
      updated_at: now,
    };
    await db.put('animales', record);
    pushToast(`Animal ${record.identificador_visual} creado.`, 'success');
    void renderAdminView(container);
  });

  container.querySelectorAll<HTMLSelectElement>('[data-animal-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const id = sel.dataset.animalStatus;
      if (!id) return;
      const existing = await db.get('animales', id);
      if (!existing) return;
      existing.estado_sanitario = sel.value as EstadoSanitario;
      existing.updated_at = new Date().toISOString();
      await db.put('animales', existing);
      pushToast(`Estado sanitario actualizado a ${sel.value}.`, 'success');
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-delete-animal]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteAnimal;
      if (!id) return;
      await db.delete('animales', id);
      pushToast('Registro animal eliminado.', 'info');
      void renderAdminView(container);
    });
  });

  // CRUD Cultivos
  container.querySelector<HTMLFormElement>('#form-quick-lote')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const now = new Date().toISOString();
    const record: LoteCultivoRecord = {
      id: generateUUIDv7(),
      unidad_id: appState.activeUnidadId,
      codigo_lote: String(fd.get('codigo_lote') || '').trim(),
      nfc_uid: null,
      rubro: String(fd.get('rubro') || '').trim(),
      variedad: null,
      superficie_ha: Number.parseFloat(String(fd.get('superficie_ha') || '1')) || 1,
      fecha_siembra: now.slice(0, 10),
      fecha_cosecha_estimada: null,
      estado_lote: String(fd.get('estado_lote') || 'ACTIVO') as EstadoLote,
      ultimo_hash: GENESIS_HASH,
      seq_actual: 1,
      created_at: now,
      updated_at: now,
    };
    await db.put('lotes_cultivo', record);
    pushToast(`Lote ${record.codigo_lote} creado.`, 'success');
    void renderAdminView(container);
  });

  container.querySelectorAll<HTMLSelectElement>('[data-lote-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const id = sel.dataset.loteStatus;
      if (!id) return;
      const existing = await db.get('lotes_cultivo', id);
      if (!existing) return;
      existing.estado_lote = sel.value as EstadoLote;
      existing.updated_at = new Date().toISOString();
      await db.put('lotes_cultivo', existing);
      pushToast(`Estado de lote actualizado a ${sel.value}.`, 'success');
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-delete-lote]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteLote;
      if (!id) return;
      await db.delete('lotes_cultivo', id);
      pushToast('Lote agrícola eliminado.', 'info');
      void renderAdminView(container);
    });
  });

  // CRUD Usuarios / Credenciales Mini-PKI
  container.querySelector<HTMLFormElement>('#form-new-cred')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const titular = String(fd.get('titular_nombre') || '').trim();
    const rol = String(fd.get('rol') || 'PRODUCTOR') as RolDispositivo;
    const registroColegio = String(fd.get('registro_colegio') || '').trim() || null;

    try {
      const reg = await registerWebAuthnDeviceCredential({
        titularNombre: titular,
        preferSimulation: true,
      });
      await issueLocalDelegationCertificate({
        credentialId: reg.credentialId,
        unidadId: rol === 'SUPER_ADMIN' ? null : appState.activeUnidadId,
        rol,
        titularNombre: titular,
        codigoEstado: 'VE-G',
        registroColegio,
      });
      pushToast(`Certificado Mini-PKI emitido para ${titular} (${rol}).`, 'success');
      void renderAdminView(container);
    } catch (err) {
      pushToast(`Error emitiendo certificado: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  });

  container.querySelectorAll<HTMLButtonElement>('[data-toggle-revoke]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.toggleRevoke;
      if (!id) return;
      const existing = await db.get('credenciales_dispositivo', id);
      if (!existing) return;
      existing.revoked = existing.revoked === 1 ? 0 : 1;
      await db.put('credenciales_dispositivo', existing);
      pushToast(
        existing.revoked === 1 ? 'Credencial revocada.' : 'Credencial reactivada.',
        'info',
      );
      void renderAdminView(container);
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-delete-cred]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteCred;
      if (!id || id === SEED_SUPER_ADMIN_ID) return;
      await db.delete('credenciales_dispositivo', id);
      pushToast('Usuario / credencial eliminada.', 'info');
      void renderAdminView(container);
    });
  });
}
