import QRCode from 'qrcode';
import {
  enrollFingerprintOnline,
  verifyEnrolledFingerprint,
} from '../../crypto/offlineSecurity';
import {
  deleteBiometriaEnrolada,
  getBiometriasByEmail,
  getConfigValue,
  getLocalDb,
  setConfigValue,
} from '../../db/localDb';
import {
  enrollFaceIdMultiAngleOnline,
  verifyFaceIdOfflineOrOnline,
} from '../biometricModal';
import {
  captureCurrentGpsPosition,
  compressAndUploadEnterpriseLogo,
} from '../logoUploadHelper';
import {
  mountInteractiveMapPicker,
  reverseGeocodeSector,
} from '../mapPicker';
import { mountP2pCustodySection } from '../p2pCustodySection';
import { openPaymentCheckoutModal } from '../paymentCheckoutModal';
import {
  enviarPorNfc,
  isWebNfcAvailable,
  openSharePassportGuideModal,
  recibirPorNfc,
} from '../../lib/nfcShare';
import {
  sharePassportDirect,
} from '../shareNfcHelper';
import {
  getDefaultPlanForEntity,
  getEntityLabel,
  getPlanLabel,
  renderConditionalPlansHtml,
  renderUltraUpgradeCardHtml,
  SECTOR_INDUSTRIAL_OPTIONS,
  type PendingPaymentBannerInfo,
} from '../plansSection';
import {
  appState,
  buildAuthHeaders,
  buildPublicUrl,
  escapeHtml,
  hydrateSessionProfileFromTurso,
  isCompradorSession,
  isEffectivelyOnline,
  isHaciendaUltraSession,
  pushToast,
  shortHash,
  updateActiveSession,
  type BillingCycle,
  type EntityType,
  type PlanTier,
  type TeamRole,
} from '../state';

interface FarmTeamMemberItem {
  id: string;
  member_user_id: string;
  member_email: string;
  member_nombre: string;
  team_role: TeamRole;
  status: string;
  created_at: string;
}

const ACCOUNTS_STORAGE_KEY = 'agropass360_local_accounts_v1';
const MAX_KYB_FILE_BYTES = 2 * 1024 * 1024;

async function readKybDocumentAsDataUrl(file: File): Promise<string> {
  if (file.size > MAX_KYB_FILE_BYTES) {
    throw new Error(`El archivo "${file.name}" supera el límite de 2 MB.`);
  }
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImage = file.type.startsWith('image/');
  if (!isPdf && !isImage) {
    throw new Error(`Formato no válido para "${file.name}". Usa una imagen (JPG/PNG/WebP) o PDF.`);
  }
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo "${file.name}".`));
    reader.readAsDataURL(file);
  });
  if (isPdf || file.size <= 350 * 1024) {
    return rawDataUrl;
  }
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

let lastProfileFeedback = '';
let lastFpTestResult: { ok: boolean; text: string } | null = null;
let lastFaceTestResult: { ok: boolean; text: string } | null = null;
let selectedPerfilBillingCycle: BillingCycle = 'MONTHLY';
let cachedPendingPayment: PendingPaymentBannerInfo | null = null;
let cachedPromoMonthsUsed = 0;
let cachedTeamMembers: FarmTeamMemberItem[] = [];
let cachedCanManageTeam = false;

function syncLocalAccountName(email: string, nombre: string): void {
  try {
    const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Array<{ email: string; nombre: string }>;
    if (!Array.isArray(parsed)) return;
    const updated = parsed.map((acc) =>
      acc.email.toLowerCase() === email.toLowerCase() ? { ...acc, nombre } : acc,
    );
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage errors
  }
}

export async function renderPerfilView(
  container: HTMLElement,
  options?: { skipHydrate?: boolean },
): Promise<void> {
  let session = appState.currentSession;
  if (!session) {
    container.innerHTML = `
      <div class="agro-card p-6 text-center text-sm text-[#5C645E]">
        Inicia sesión para administrar tu perfil y seguridad biométrica.
      </div>
    `;
    return;
  }

  // Hidratar siempre desde Turso al entrar en Perfil para garantizar persistencia entre sesiones
  if (!options?.skipHydrate && isEffectivelyOnline()) {
    const hydrated = await hydrateSessionProfileFromTurso(session);
    if (hydrated) {
      session = hydrated;
    }
  }

  // Vista exclusiva y limpia para perfil COMPRADOR (oculta finca, tarjeta comercial QR/NFC y planes)
  if (isCompradorSession()) {
    const telActual = session.telefono ?? '';
    container.innerHTML = `
      <div class="space-y-6 max-w-2xl mx-auto">
        <section class="agro-card p-5 sm:p-6 bg-gradient-to-br from-white via-[#FCFBF8] to-[#F4EFE6] space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[#1b4332] text-white border border-[#d4af37]">
                <span>🛒</span>
                <span>Comprador / Visitante</span>
              </span>
              <span class="inline-flex items-center gap-1 text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-900 border border-emerald-500/30">
                ✔ Acceso 100 % Gratuito
              </span>
            </div>
            <button type="button" data-action="open-vitrina" class="agro-btn-primary text-xs">
              <span>🏪 Ir a la Vitrina Pública</span>
            </button>
          </div>
          <div>
            <h2 class="text-2xl font-bold text-[#1B4332]">${escapeHtml(session.nombre)}</h2>
            <p class="text-xs font-mono text-[#5C645E]">${escapeHtml(session.email)}</p>
          </div>
        </section>

        <section class="agro-card p-5 sm:p-6 space-y-4">
          <div>
            <h3 class="text-lg font-bold text-[#1B4332]">Mi Perfil de Comprador</h3>
            <p class="text-xs text-[#5C645E]">Edita tu nombre y teléfono de contacto para coordinar compras directas con productores verificados.</p>
          </div>

          ${
            lastProfileFeedback
              ? `<div class="rounded-xl px-4 py-3 text-xs font-semibold bg-[#E9F2EC] text-[#1B4332] border border-[#B7E4C7]">✔ ${escapeHtml(lastProfileFeedback)}</div>`
              : ''
          }

          <form id="form-perfil-comprador" class="space-y-4">
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Correo electrónico (solo lectura)</label>
              <input type="text" value="${escapeHtml(session.email)}" readonly class="agro-input font-mono bg-[#ECE7DC]/70 text-[#5C645E] cursor-not-allowed" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre completo *</label>
                <input name="nombre" type="text" required value="${escapeHtml(session.nombre)}" class="agro-input" placeholder="Tu nombre" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Teléfono / WhatsApp</label>
                <input name="telefono" type="tel" value="${escapeHtml(telActual)}" class="agro-input font-mono" placeholder="+58 412-555-0192" />
              </div>
            </div>
            <div class="flex justify-end">
              <button type="submit" class="agro-btn-primary w-full sm:w-auto text-xs">
                <span>💾 Guardar Perfil</span>
              </button>
            </div>
          </form>
        </section>

        <!-- Tarjeta de Activación de Cuenta Productiva (Planes y Validación Documental) -->
        <section class="agro-card p-5 sm:p-6 bg-gradient-to-br from-[#F4F8F5] via-white to-[#FCFBF8] border border-[#2D6A4F]/25 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="space-y-1">
              <span class="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-900">
                Modo Productivo · Trazabilidad Certificada
              </span>
              <h3 class="text-base sm:text-lg font-bold text-[#143022]">¿Tienes una Finca o Agroindustria?</h3>
              <p class="text-xs text-[#556159]">
                Activa tu perfil productivo para emitir pasaportes QR/NFC, publicar tu vitrina comercial y gestionar planes con validación documental.
              </p>
            </div>
            <button
              type="button"
              id="btn-comprador-activate-productive"
              class="agro-btn-primary shrink-0 text-xs w-full sm:w-auto"
            >
              <span>🚀 Certifica tu Producción / Activar Modo Finca o Empresa</span>
            </button>
          </div>
        </section>

        <div id="perfil-comprador-p2p-custody-host"></div>

        <section class="agro-card p-5 sm:p-6 space-y-4">
          <div>
            <h3 class="text-lg font-bold text-[#1B4332]">🔑 Cambiar Contraseña</h3>
            <p class="text-xs text-[#5C645E]">Actualiza tu contraseña de acceso en Turso (mínimo 8 caracteres).</p>
          </div>
          <form id="form-comprador-password" class="space-y-3.5">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nueva Contraseña *</label>
                <input name="new_password" type="password" required minlength="8" autocomplete="new-password" class="agro-input" placeholder="••••••••" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Confirmar Contraseña *</label>
                <input name="confirm_password" type="password" required minlength="8" autocomplete="new-password" class="agro-input" placeholder="••••••••" />
              </div>
            </div>
            <p id="comprador-password-status" class="text-xs hidden"></p>
            <div class="flex justify-end">
              <button type="submit" class="agro-btn-secondary w-full sm:w-auto text-xs">🔐 Guardar Contraseña</button>
            </div>
          </form>
        </section>
      </div>
    `;

    const compCustodyHost = container.querySelector<HTMLElement>('#perfil-comprador-p2p-custody-host');
    if (compCustodyHost) {
      void mountP2pCustodySection(compCustodyHost);
    }

    container.querySelector('#btn-comprador-activate-productive')?.addEventListener('click', () => {
      document.querySelectorAll('[data-agropass-modal="comprador-upgrade"]').forEach((el) => el.remove());

      const overlay = document.createElement('div');
      overlay.setAttribute('data-agropass-modal', 'comprador-upgrade');
      overlay.className =
        'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/65 backdrop-blur-sm overflow-y-auto overlay-enter';

      const closeModal = () => overlay.remove();

      overlay.innerHTML = `
        <div class="relative z-10 w-full max-w-lg glass-card !bg-white/98 rounded-3xl shadow-2xl overflow-hidden my-auto modal-enter">
          <div class="h-1.5 w-full bg-gradient-to-r from-[#1B4332] via-[#2D6A4F] to-[#D4AF37]"></div>
          <form id="form-comprador-upgrade" class="p-5 sm:p-6 space-y-4">
            <div class="flex items-start justify-between gap-3">
              <div>
                <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
                  Validación Documental y Planes
                </span>
                <h3 class="mt-2 text-lg font-bold text-[#143022]">Activar Modo Finca o Empresa</h3>
                <p class="text-xs text-[#556159]">Completa tus datos documentales y elige el plan inicial para tu unidad productiva.</p>
              </div>
              <button type="button" id="btn-close-upgrade-modal" class="w-8 h-8 rounded-full bg-stone-100 hover:bg-stone-200 text-sm font-bold text-[#1F2421] cursor-pointer">✕</button>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Tipo de Entidad *</label>
                <select name="entity_type" id="upgrade-entity-type" class="agro-input text-xs">
                  <option value="FINCA">🚜 Finca / Productor</option>
                  <option value="AGROINDUSTRIA">🏭 Agroindustria / B2B</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Plan Inicial *</label>
                <select name="plan_tier" id="upgrade-plan-tier" class="agro-input text-xs">
                  <option value="SEMILLA">Plan Semilla (\$0/mes · Hasta 5 pasaportes)</option>
                  <option value="FINCA_PRO">Plan Finca Pro (\$20/mes · \$15 primeros 3 meses)</option>
                  <option value="HACIENDA_ULTRA">Hacienda Ultra IA (\$45/mes · Ilimitado + IA)</option>
                  <option value="AGROINDUSTRIA_B2B">Agroindustria B2B (\$80/mes · Corporativo)</option>
                </select>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre de Finca / Empresa *</label>
                <input name="finca" type="text" required placeholder="Ej. Hato Las Palmas" class="agro-input text-xs" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Ubicación (Estado / Municipio) *</label>
                <input name="ubicacion" type="text" required placeholder="Ej. Barinas, Pedraza" class="agro-input text-xs" />
              </div>
            </div>

            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1" id="upgrade-doc-label">RIF Legal (Ej. J-12345678-9 o V-12345678-9) *</label>
              <input name="rif" type="text" required placeholder="Ej. J-40123456-7" class="agro-input font-mono text-xs uppercase" />
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Constancia RUNOPPA / Tenencia de Tierra (Imagen o PDF) *</label>
                <input name="kyb_runoppa_file" type="file" accept="image/*,.pdf,application/pdf" required class="agro-input text-[11px]" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Registro de Hierro y Señales / Reg. Mercantil (Imagen o PDF) *</label>
                <input name="kyb_hierro_file" type="file" accept="image/*,.pdf,application/pdf" required class="agro-input text-[11px]" />
              </div>
            </div>

            <div class="flex flex-wrap justify-end gap-2 pt-2">
              <button type="button" id="btn-cancel-upgrade-modal" class="agro-btn-secondary text-xs">Cancelar</button>
              <button type="submit" id="btn-submit-upgrade-modal" class="agro-btn-primary text-xs">Continuar con Activación</button>
            </div>
          </form>
        </div>
      `;

      document.body.appendChild(overlay);
      overlay.querySelector('#btn-close-upgrade-modal')?.addEventListener('click', closeModal);
      overlay.querySelector('#btn-cancel-upgrade-modal')?.addEventListener('click', closeModal);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
      });

      const entitySel = overlay.querySelector<HTMLSelectElement>('#upgrade-entity-type');
      const planSel = overlay.querySelector<HTMLSelectElement>('#upgrade-plan-tier');
      entitySel?.addEventListener('change', () => {
        if (!planSel) return;
        if (entitySel.value === 'AGROINDUSTRIA') {
          planSel.value = 'AGROINDUSTRIA_B2B';
        } else if (planSel.value === 'AGROINDUSTRIA_B2B') {
          planSel.value = 'SEMILLA';
        }
      });

      overlay.querySelector<HTMLFormElement>('#form-comprador-upgrade')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.currentTarget as HTMLFormElement);
        const nextEntity = (String(fd.get('entity_type') || 'FINCA') === 'AGROINDUSTRIA' ? 'AGROINDUSTRIA' : 'FINCA') as 'FINCA' | 'AGROINDUSTRIA';
        const nextPlan = String(fd.get('plan_tier') || 'SEMILLA');
        const finca = String(fd.get('finca') || '').trim();
        const ubicacion = String(fd.get('ubicacion') || '').trim();
        const rifVal = String(fd.get('rif') || '').trim().toUpperCase();
        const runoppaFile = fd.get('kyb_runoppa_file') as File | null;
        const hierroFile = fd.get('kyb_hierro_file') as File | null;
        if (!rifVal || !runoppaFile || runoppaFile.size === 0 || !hierroFile || hierroFile.size === 0) {
          pushToast('Debes ingresar el RIF y adjuntar ambos recaudos legales (RUNOPPA y Registro de Hierro).', 'warning');
          return;
        }
        const submitBtn = overlay.querySelector<HTMLButtonElement>('#btn-submit-upgrade-modal');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Subiendo recaudos y activando...';
        }

        try {
          const [kybRunoppaUrl, kybHierroUrl] = await Promise.all([
            readKybDocumentAsDataUrl(runoppaFile),
            readKybDocumentAsDataUrl(hierroFile),
          ]);
          const res = await fetch('/api/empresa', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-User-Email': session.email,
              'X-User-Id': session.credentialId,
            },
            body: JSON.stringify({
              email: session.email,
              usuario_id: session.credentialId,
              nombre: session.nombre,
              finca,
              ubicacion,
              entity_type: nextEntity,
              plan_tier: nextPlan === 'SEMILLA' ? 'SEMILLA' : (nextEntity === 'AGROINDUSTRIA' ? 'AGROINDUSTRIA_B2B' : 'SEMILLA'),
              rif: rifVal,
              kyb_rif: rifVal,
              kyb_runoppa_url: kybRunoppaUrl,
              kyb_hierro_url: kybHierroUrl,
            }),
          });
          const payload = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !payload.ok) {
            throw new Error(payload.error || 'No se pudo activar el perfil productivo.');
          }
          updateActiveSession({
            finca,
            ubicacion,
            entityType: nextEntity,
            planTier: nextPlan === 'SEMILLA' ? 'SEMILLA' : session.planTier,
            rol: 'PRODUCTOR',
            rif: rifVal,
            kybStatus: 'PENDIENTE',
            kybRif: rifVal,
            kybRunoppaUrl,
            kybHierroUrl,
            kybNotas: null,
          });
          closeModal();
          if (nextPlan === 'FINCA_PRO' || nextPlan === 'HACIENDA_ULTRA' || nextPlan === 'AGROINDUSTRIA_B2B') {
            void openPaymentCheckoutModal({
              planTier: nextPlan,
              billingCycle: 'MONTHLY',
              promoMonthsUsed: session.promoMonthsUsed ?? 0,
              onSubmitted: () => void renderPerfilView(container),
            });
          } else {
            pushToast('Perfil productivo activado con Plan Semilla.', 'success');
            void renderPerfilView(container);
          }
        } catch (err) {
          pushToast(err instanceof Error ? err.message : String(err), 'error');
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Continuar con Activación';
          }
        }
      });
    });

    container.querySelector<HTMLFormElement>('#form-perfil-comprador')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const nuevoNombre = String(fd.get('nombre') || '').trim();
      const nuevoTelefono = String(fd.get('telefono') || '').trim();
      if (!nuevoNombre) {
        pushToast('El nombre es obligatorio.', 'warning');
        return;
      }
      try {
        const res = await fetch('/api/empresa', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Email': session.email,
            'X-User-Id': session.credentialId,
          },
          body: JSON.stringify({
            email: session.email,
            usuario_id: session.credentialId,
            nombre: nuevoNombre,
            telefono: nuevoTelefono || undefined,
            entity_type: 'COMPRADOR',
            plan_tier: 'GRATIS_COMPRADOR',
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'No se pudo guardar el perfil en Turso.');
        }
        syncLocalAccountName(session.email, nuevoNombre);
        updateActiveSession({
          nombre: nuevoNombre,
          telefono: nuevoTelefono || undefined,
          entityType: 'COMPRADOR',
          planTier: 'GRATIS_COMPRADOR',
        });
        lastProfileFeedback = 'Perfil de comprador actualizado en Turso.';
        pushToast('Perfil actualizado correctamente.', 'success');
        void renderPerfilView(container, { skipHydrate: true });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });

    container.querySelector<HTMLFormElement>('#form-comprador-password')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formEl = e.currentTarget as HTMLFormElement;
      const fd = new FormData(formEl);
      const newPassword = String(fd.get('new_password') || '');
      const confirmPassword = String(fd.get('confirm_password') || '');
      const statusEl = container.querySelector<HTMLElement>('#comprador-password-status');
      if (newPassword.length < 8 || newPassword !== confirmPassword) {
        pushToast('Verifica que ambas contraseñas coincidan y tengan al menos 8 caracteres.', 'warning');
        return;
      }
      try {
        const res = await fetch('/api/auth/password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Email': session.email,
            'X-User-Id': session.credentialId,
          },
          body: JSON.stringify({
            action: 'set_password',
            email: session.email,
            usuario_id: session.credentialId,
            new_password: newPassword,
            confirm_password: confirmPassword,
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; error?: string; message?: string };
        if (!res.ok || !payload.ok) throw new Error(payload.error || 'Error guardando contraseña.');
        formEl.reset();
        if (statusEl) {
          statusEl.textContent = `✔ ${payload.message || 'Contraseña actualizada.'}`;
          statusEl.className = 'text-xs font-semibold text-emerald-800';
        }
        pushToast('Contraseña actualizada en Turso.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });
    return;
  }

  const db = await getLocalDb();
  const [unidad, enrolled, savedPhone] = await Promise.all([
    session.unidadId ? db.get('unidades_produccion', session.unidadId) : Promise.resolve(undefined),
    getBiometriasByEmail(session.email),
    getConfigValue(`perfil_telefono::${session.email.toLowerCase()}`),
  ]);

  const fpRecord = enrolled.find((r) => r.modality === 'FINGERPRINT') ?? null;
  const faceRecord = enrolled.find((r) => r.modality === 'FACE_ID') ?? null;
  const hasAnyBiometrics = Boolean(fpRecord || faceRecord);
  const onlineNow = isEffectivelyOnline();

  // Consultar estado de pagos reportados y meses promo usados en Turso + equipo
  cachedPromoMonthsUsed = session.promoMonthsUsed ?? cachedPromoMonthsUsed;
  const hasUltra = isHaciendaUltraSession(session);
  if (!options?.skipHydrate && onlineNow) {
    try {
      const [payRes, teamRes] = await Promise.all([
        fetch('/api/pagos?action=my_payments', {
          method: 'GET',
          cache: 'no-store',
          headers: buildAuthHeaders(session, { Accept: 'application/json' }),
        }),
        fetch('/api/equipo', {
          method: 'GET',
          cache: 'no-store',
          headers: buildAuthHeaders(session, { Accept: 'application/json' }),
        }),
      ]);
      const payData = (await payRes.json()) as {
        ok?: boolean;
        promo_months_used?: number;
        payments?: PendingPaymentBannerInfo[];
      };
      if (payRes.ok && payData.ok) {
        if (typeof payData.promo_months_used === 'number') {
          cachedPromoMonthsUsed = payData.promo_months_used;
        }
        cachedPendingPayment =
          (payData.payments ?? []).find((p) => p.status === 'PENDING') ?? null;
      }
      if (teamRes.ok) {
        const teamData = (await teamRes.json()) as {
          ok?: boolean;
          can_manage_team?: boolean;
          members?: FarmTeamMemberItem[];
        };
        if (teamData.ok) {
          cachedTeamMembers = teamData.members ?? [];
          cachedCanManageTeam = Boolean(teamData.can_manage_team);
        }
      }
    } catch {
      // ignore offline/dev error
    }
  }
  const telefonoActual = session.telefono ?? savedPhone ?? '';
  const fincaActual = session.finca ?? unidad?.nombre ?? '';
  const ubicacionActual = session.ubicacion ?? unidad?.municipio ?? '';
  const correoContactoActual = session.correoContacto ?? session.email;
  const sitioWebActual = session.sitioWeb ?? '';
  const descripcionActual = session.descripcionEmpresa ?? '';
  const logoEmpresaActual = session.logoEmpresaUrl ?? '';
  const latitudActual = session.latitud ?? null;
  const longitudActual = session.longitud ?? null;
  const ubicacionPublicaActual = Boolean(session.ubicacionPublica);
  const empresaSlugActual = session.empresaSlug ?? '';
  const entityTypeActual: EntityType =
    session.entityType === 'AGROINDUSTRIA' ? 'AGROINDUSTRIA' : 'FINCA';
  const planTierActual: PlanTier =
    session.planTier ?? getDefaultPlanForEntity(entityTypeActual);
  const codigoSanitarioActual = session.codigoSanitario ?? '';
  const rifActual = session.rif ?? '';
  const sectorIndustrialActual = session.sectorIndustrial ?? SECTOR_INDUSTRIAL_OPTIONS[0];
  const isAgroindustria = entityTypeActual === 'AGROINDUSTRIA';
  const empresaInitials =
    (fincaActual || session.nombre)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'AP';
  const publicVitrinaUrl = empresaSlugActual
    ? buildPublicUrl(`/empresa/${encodeURIComponent(empresaSlugActual)}`)
    : '';
  const vitrinaQrDataUrl = publicVitrinaUrl
    ? await QRCode.toDataURL(publicVitrinaUrl, {
        width: 240,
        margin: 1,
        color: { dark: '#0f3d24', light: '#FFFFFF' },
      })
    : '';
  const hasWebNfcApi = isWebNfcAvailable();

  const hasCameraApi =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  container.innerHTML = `
    <div class="space-y-6">
      <!-- Encabezado de Vista + Logo Circular Interactivo de la Empresa -->
      <section class="agro-card p-5 sm:p-6 bg-gradient-to-br from-white via-[#FCFBF8] to-[#F4EFE6] space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#1B4332] bg-[#E9F2EC] px-3 py-1 rounded-full">
                <span>🛡️</span>
                <span>Mi Perfil y Seguridad Biométrica</span>
              </span>
              <span class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[#1b4332] text-white border border-[#d4af37]">
                <span>${isAgroindustria ? '🏭' : '🚜'}</span>
                <span>${escapeHtml(getEntityLabel(entityTypeActual))}</span>
              </span>
              <span class="inline-flex items-center gap-1 text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-[#d4af37]/20 text-[#7F4F24] border border-[#d4af37]/50">
                💎 ${escapeHtml(getPlanLabel(planTierActual))}
              </span>
            </div>
            <h2 class="mt-2.5 text-2xl font-bold text-[#1B4332] tracking-tight">
              ${escapeHtml(fincaActual || session.nombre)}
            </h2>
            <p class="mt-0.5 text-xs sm:text-sm text-[#5C645E] break-all">
              <span class="font-mono">${escapeHtml(session.email)}</span> · Rol <span class="font-mono font-bold text-[#7F4F24]">${escapeHtml(session.rol)}</span>${rifActual ? ` · RIF <span class="font-mono font-bold text-[#1B4332]">${escapeHtml(rifActual)}</span>` : codigoSanitarioActual ? ` · Cód. Sanitario <span class="font-mono font-bold text-[#1B4332]">${escapeHtml(codigoSanitarioActual)}</span>` : ''}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 self-start sm:self-center">
            <button
              type="button"
              data-action="open-vitrina"
              class="agro-btn-primary text-xs px-3.5 py-2"
            >
              <span>🏪 Ver Vitrina Pública</span>
            </button>
            <span class="font-mono text-xs px-3 py-1.5 rounded-full border ${
              onlineNow
                ? 'bg-emerald-500/12 text-emerald-900 border-emerald-500/25'
                : 'bg-amber-500/15 text-amber-900 border-amber-500/35'
            }">
              ${onlineNow ? '● En Línea · Turso + R2' : '● Sin Conexión'}
            </span>
          </div>
        </div>

        <!-- Avatar Circular del Logo de la Empresa + Botones Visibles Galería / Cámara -->
        <div class="pt-4 border-t border-[#143022]/10 flex flex-col items-center text-center gap-3">
          <button
            type="button"
            id="btn-perfil-logo-avatar"
            title="Toca para subir o cambiar el logo de tu empresa"
            class="relative group rounded-full cursor-pointer transition-transform duration-200 active:scale-[0.97]"
          >
            <div id="perfil-logo-preview-wrap" class="relative" style="width: 88px; height: 88px;">
              ${
                logoEmpresaActual
                  ? `<img
                      src="${escapeHtml(logoEmpresaActual)}"
                      alt="Logo de ${escapeHtml(fincaActual || session.nombre)}"
                      style="width: 88px; height: 88px; border-radius: 50%; object-fit: cover; border: 3px solid #d4af37; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);"
                      class="bg-white"
                    />`
                  : `<div
                      style="width: 88px; height: 88px; border-radius: 50%; border: 3px solid #d4af37; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);"
                      class="bg-gradient-to-br from-[#0f3d24] to-[#2D6A4F] text-white flex items-center justify-center text-2xl font-bold tracking-wide select-none"
                    >
                      ${escapeHtml(empresaInitials)}
                    </div>`
              }
            </div>
            <span class="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#143022] text-white border-2 border-white flex items-center justify-center text-xs shadow-md">
              📷
            </span>
          </button>

          <input id="perfil-logo-gallery-input" data-perfil-logo-input type="file" accept="image/*" class="hidden" />
          <input id="perfil-logo-camera-input" data-perfil-logo-input type="file" accept="image/*" capture="environment" class="hidden" />

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-md">
            <button
              type="button"
              id="btn-perfil-logo-gallery"
              class="agro-btn-secondary w-full text-xs active:scale-[0.98] transition-all duration-200"
            >
              <span>🖼️ Subir Logo (Galería)</span>
            </button>
            <button
              type="button"
              id="btn-perfil-logo-camera"
              class="agro-btn-primary w-full text-xs active:scale-[0.98] transition-all duration-200"
            >
              <span>📸 Tomar Foto del Logo</span>
            </button>
          </div>

          <p id="perfil-logo-status" class="text-[11px] font-medium text-[#556159]">
            ${
              logoEmpresaActual
                ? '✔ Logo publicado en Cloudflare R2 y visible en tu vitrina pública.'
                : 'Toca el círculo o elige un botón para subir el logo de tu finca o empresa.'
            }
          </p>
        </div>
      </section>

      <!-- Bloque 0: Vitrina Pública y Tarjeta Comercial (QR / NFC / Link) -->
      <section class="glass-card p-5 sm:p-6 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <span class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-900 bg-emerald-500/12 px-2.5 py-0.5 rounded-full">
              Vitrina Pública de Empresa
            </span>
            <h3 class="mt-1.5 text-lg font-bold text-[#143022]">Tarjeta Comercial QR / NFC</h3>
            <p class="text-xs text-[#556159]">
              Comparte tu catálogo público y contacto directo sin que tus compradores necesiten iniciar sesión.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-action="open-vitrina"
              class="agro-btn-primary text-xs w-full sm:w-auto"
            >
              <span>🏪 ${publicVitrinaUrl ? 'Ver Vitrina Pública' : 'Ir al Mercado Público'}</span>
            </button>
            ${
              publicVitrinaUrl
                ? `<a href="${escapeHtml(publicVitrinaUrl)}" target="_blank" rel="noopener noreferrer" class="agro-btn-secondary text-xs w-full sm:w-auto">
                    <span>↗️ Enlace Externo</span>
                  </a>`
                : ''
            }
          </div>
        </div>

        ${
          publicVitrinaUrl
            ? `
          <div class="grid grid-cols-1 md:grid-cols-3 gap-5 items-center">
            <div class="flex flex-col items-center p-4 rounded-2xl bg-white/85 border border-[#143022]/12">
              <img src="${vitrinaQrDataUrl}" alt="Código QR de Vitrina Pública" class="w-44 h-44 rounded-xl border border-stone-200 bg-white p-1.5" />
              <a
                href="${vitrinaQrDataUrl}"
                download="vitrina-${escapeHtml(empresaSlugActual)}.png"
                class="mt-3 agro-btn-secondary w-full text-xs"
              >
                ⬇️ Descargar QR (.png)
              </a>
            </div>
            <div class="md:col-span-2 space-y-3 min-w-0">
              <div class="p-3.5 rounded-2xl bg-white/75 border border-stone-200/80 space-y-1">
                <p class="text-[11px] font-semibold uppercase tracking-wide text-[#556159]">Enlace Público de tu Vitrina</p>
                <p class="text-xs sm:text-sm font-mono font-bold text-[#143022] break-all">${escapeHtml(publicVitrinaUrl)}</p>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button type="button" id="btn-share-vitrina" class="agro-btn-primary w-full text-xs">
                  <span>📤 Enviar / Pasar Vitrina</span>
                </button>
                <button type="button" id="btn-copy-vitrina-link" class="agro-btn-secondary w-full text-xs">
                  <span>📋 Copiar Enlace</span>
                </button>
                <button
                  type="button"
                  id="btn-vitrina-nfc-toggle"
                  aria-expanded="false"
                  class="${hasWebNfcApi ? 'agro-btn-leather' : 'agro-btn-secondary'} w-full sm:col-span-2 text-xs"
                >
                  <span>📡 Enviar o recibir por NFC</span>
                </button>
              </div>
              <div
                id="vitrina-nfc-panel"
                class="hidden p-3.5 rounded-2xl bg-[#F5F7F2] border border-[#DCE4DA] space-y-2.5"
              >
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button type="button" id="btn-write-vitrina-nfc" class="agro-btn-leather w-full text-xs">
                    <span>📡 Grabar Chip NFC</span>
                  </button>
                  <button type="button" id="btn-scan-vitrina-nfc" class="agro-btn-amber w-full text-xs">
                    <span>📥 Leer Chip NFC</span>
                  </button>
                  <button type="button" id="btn-share-vitrina-guide" class="agro-btn-primary w-full text-xs">
                    <span>👥 Enviar a Usuario / QR</span>
                  </button>
                </div>
                <p id="vitrina-nfc-status" class="text-[11px] text-[#556159]">
                  ${
                    hasWebNfcApi
                      ? 'Graba tu vitrina en un chip NFC físico (NTAG213/215) o usa «Enviar a Usuario / QR» sin depender de chip.'
                      : 'Web NFC requiere Chrome en Android con HTTPS. Usa «Enviar a Usuario / QR» para compartir al instante.'
                  }
                </p>
              </div>
            </div>
          </div>
        `
            : `
          <div class="rounded-2xl p-4 bg-amber-50/90 border border-amber-300/70 text-amber-900 text-xs font-semibold">
            Completa el nombre de tu Finca, Ubicación y Teléfono abajo y pulsa <strong>Guardar Cambios</strong> para generar automáticamente tu enlace público, Código QR y soporte NFC.
          </div>
        `
        }
      </section>

      <!-- Bloque 0.4: Verificación Legal del Productor (KYB) -->
      ${
        session.rol !== 'SUPER_ADMIN'
          ? (() => {
              const kybStatus = (session.kybStatus ?? 'NO_ENVIADO').toUpperCase();
              const kybRifActual = session.kybRif ?? rifActual ?? '';
              const badgeCls =
                kybStatus === 'APROBADO'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  : kybStatus === 'PENDIENTE'
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : kybStatus === 'RECHAZADO'
                      ? 'bg-red-100 text-red-800 border-red-300'
                      : 'bg-stone-100 text-stone-700 border-stone-300';
              return `
                <section id="perfil-kyb-section" class="agro-card p-5 sm:p-6 space-y-4">
                  <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${badgeCls}">
                        Verificación Legal KYB · ${escapeHtml(kybStatus)}
                      </span>
                      <h3 class="mt-2 text-lg font-bold text-[#1B4332]">Recaudos Legales del Productor (KYB)</h3>
                      <p class="text-xs text-[#5C645E]">
                        Requerido para emitir nuevos pasaportes y publicar lotes/ejemplares en la vitrina pública.
                      </p>
                    </div>
                  </div>
                  ${
                    kybStatus === 'APROBADO'
                      ? `<div class="rounded-2xl p-4 bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold">
                          ✅ Tu unidad productiva cuenta con Verificación Legal KYB aprobada (RIF <span class="font-mono">${escapeHtml(kybRifActual || 'Registrado')}</span>). Tienes acceso completo para emitir pasaportes y publicar en vitrina.
                        </div>`
                      : `
                        ${
                          kybStatus === 'PENDIENTE'
                            ? `<div class="rounded-2xl p-3.5 bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
                                ⏳ Tus recaudos están en revisión por <span class="font-mono">SUPER_ADMIN</span>. Mientras se aprueba, la emisión de pasaportes y publicación en vitrina permanecen bloqueadas.
                              </div>`
                            : kybStatus === 'RECHAZADO'
                              ? `<div class="rounded-2xl p-3.5 bg-red-50 border border-red-200 text-xs text-red-900 font-semibold">
                                  ❌ Verificación rechazada${session.kybNotas ? `: ${escapeHtml(session.kybNotas)}` : '.'} Corrige y vuelve a enviar tus documentos.
                                </div>`
                              : `<div class="rounded-2xl p-3.5 bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
                                  🔒 Completa tu RIF y adjunta ambos recaudos legales para habilitar la emisión de pasaportes y publicación en vitrina.
                                </div>`
                        }
                        <form id="form-perfil-kyb" class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
                          <div>
                            <label class="block text-xs font-semibold text-[#5C645E] mb-1">RIF (Ej. J-12345678-9 o V-...) *</label>
                            <input name="kyb_rif" type="text" required value="${escapeHtml(kybRifActual)}" placeholder="J-40123456-7" class="agro-input font-mono text-xs uppercase" />
                          </div>
                          <div>
                            <label class="block text-xs font-semibold text-[#5C645E] mb-1">Constancia RUNOPPA / Tenencia (Img/PDF) *</label>
                            <input name="kyb_runoppa_file" type="file" accept="image/*,.pdf,application/pdf" required class="agro-input text-[11px]" />
                          </div>
                          <div>
                            <label class="block text-xs font-semibold text-[#5C645E] mb-1">Registro Hierro / Reg. Mercantil (Img/PDF) *</label>
                            <input name="kyb_hierro_file" type="file" accept="image/*,.pdf,application/pdf" required class="agro-input text-[11px]" />
                          </div>
                          <div class="sm:col-span-3 flex justify-end">
                            <button type="submit" id="btn-submit-perfil-kyb" class="agro-btn-primary text-xs">
                              <span>📤 Enviar Recaudos KYB a Revisión</span>
                            </button>
                          </div>
                        </form>
                      `
                  }
                </section>
              `;
            })()
          : ''
      }

      <!-- Bloque 0.5: Planes y Suscripciones Condicionales según Perfil de Entidad -->
      <section class="agro-card p-5 sm:p-6 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <span class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7F4F24] bg-[#d4af37]/20 px-2.5 py-0.5 rounded-full">
              💎 Planes y Suscripciones · ${escapeHtml(getEntityLabel(entityTypeActual))}
            </span>
            <h3 class="mt-1.5 text-lg font-bold text-[#1B4332]">
              ${isAgroindustria ? 'Suscripción Corporativa B2B' : 'Planes Exclusivos para Fincas y Productores'}
            </h3>
            <p class="text-xs text-[#5C645E]">
              Mostramos únicamente los planes diseñados para tu perfil <strong>${escapeHtml(entityTypeActual)}</strong>. Plan activo actual: <span class="font-mono font-bold text-[#1B4332]">${escapeHtml(getPlanLabel(planTierActual))}</span>.
            </p>
          </div>
        </div>

        ${renderConditionalPlansHtml({
          entityType: entityTypeActual,
          selectedPlan: planTierActual,
          mode: 'perfil',
          billingCycle: selectedPerfilBillingCycle,
          promoMonthsUsed: cachedPromoMonthsUsed,
          pendingPayment: cachedPendingPayment,
          subscriptionExpiresAt: session.subscriptionExpiresAt ?? null,
        })}
      </section>

      <!-- Bloque 1: Datos Editables del Usuario -->
      <section class="agro-card p-5 sm:p-6 space-y-4">
        <div>
          <h3 class="text-lg font-bold text-[#1B4332]">Datos del Titular y Unidad Productiva</h3>
          <p class="text-xs text-[#5C645E]">Sincronizado directamente con Turso para actualizar tu tarjeta comercial y vitrina pública.</p>
        </div>

        ${
          lastProfileFeedback
            ? `<div class="rounded-xl px-4 py-3 text-xs font-semibold bg-[#E9F2EC] text-[#1B4332] border border-[#B7E4C7]">
                ✔ ${escapeHtml(lastProfileFeedback)}
              </div>`
            : ''
        }

        <form id="form-perfil-usuario" class="space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Correo electrónico / Usuario (solo lectura)</label>
              <input
                type="text"
                value="${escapeHtml(session.email)}"
                readonly
                class="agro-input font-mono bg-[#ECE7DC]/70 text-[#5C645E] cursor-not-allowed"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nombre Completo *</label>
              <input
                name="nombre"
                type="text"
                required
                value="${escapeHtml(session.nombre)}"
                class="agro-input"
                placeholder="Ej. Ing. Carlos Mendoza"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">
                ${isAgroindustria ? 'Razón Social de la Empresa / Agroindustria *' : 'Unidad de Producción / Finca *'}
              </label>
              <input
                name="finca"
                type="text"
                required
                value="${escapeHtml(fincaActual)}"
                class="agro-input"
                placeholder="${isAgroindustria ? 'Ej. Agroindustrial Los Llanos C.A.' : 'Ej. Hacienda San Rafael'}"
              />
            </div>
            ${
              isAgroindustria
                ? `
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">RIF / ID Fiscal *</label>
                <input
                  name="rif"
                  type="text"
                  required
                  value="${escapeHtml(rifActual)}"
                  class="agro-input font-mono uppercase"
                  placeholder="Ej. J-30482910-4"
                />
              </div>
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Sector Industrial *</label>
                <select name="sector_industrial" required class="agro-input text-xs font-semibold">
                  ${SECTOR_INDUSTRIAL_OPTIONS.map(
                    (sec) =>
                      `<option value="${escapeHtml(sec)}" ${sectorIndustrialActual === sec ? 'selected' : ''}>${escapeHtml(sec)}</option>`,
                  ).join('')}
                </select>
              </div>
            `
                : `
              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Hierro / Código Sanitario INSAI (opcional)</label>
                <input
                  name="codigo_sanitario"
                  type="text"
                  value="${escapeHtml(codigoSanitarioActual)}"
                  class="agro-input font-mono"
                  placeholder="Ej. HSR-VE-CAR-2026"
                />
              </div>
            `
            }
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Ubicación (Estado y Municipio) *</label>
              <input
                name="ubicacion"
                type="text"
                required
                value="${escapeHtml(ubicacionActual)}"
                class="agro-input"
                placeholder="Ej. Carabobo, Valencia"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Teléfono / WhatsApp *</label>
              <input
                name="telefono"
                type="tel"
                required
                value="${escapeHtml(telefonoActual)}"
                class="agro-input font-mono"
                placeholder="Ej. +58 412-555-0192"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Correo de Contacto Público</label>
              <input
                name="correo_contacto"
                type="email"
                value="${escapeHtml(correoContactoActual)}"
                class="agro-input"
                placeholder="contacto@finca.ve"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Sitio Web / Red Social (opcional)</label>
              <input
                name="sitio_web"
                type="text"
                value="${escapeHtml(sitioWebActual)}"
                class="agro-input"
                placeholder="instagram.com/haciendasanrafael"
              />
            </div>
            <div>
              <div class="flex items-center justify-between gap-2 mb-1">
                <label class="block text-xs font-semibold text-[#5C645E]">Descripción Comercial (opcional)</label>
                <button
                  type="button"
                  id="btn-perfil-ia-descripcion"
                  class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border transition cursor-pointer ${
                    hasUltra
                      ? 'bg-[#F1F5F2] text-[#1B4332] border-[#D4AF37]/60 hover:bg-[#1B4332] hover:text-white'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }"
                >
                  ${hasUltra ? '✨ Redactar con IA' : '✨ IA (Hacienda Ultra)'}
                </button>
              </div>
              <input
                id="input-perfil-descripcion-empresa"
                name="descripcion_empresa"
                type="text"
                value="${escapeHtml(descripcionActual)}"
                class="agro-input"
                placeholder="Producción lechera, genética bovina y maíz certificado"
              />
            </div>
          </div>

          <!-- Selector de Mapa Interactivo Embebido (Leaflet + OpenStreetMap) -->
          <div class="p-4 rounded-2xl bg-white/85 border border-stone-200/90 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <label class="text-xs font-bold uppercase tracking-wide text-[#143022]">
                  🗺️ Ubicación Exacta en Mapa Embebido (OpenStreetMap)
                </label>
                <p class="text-[11px] text-[#556159]">
                  Toca o arrastra el pin en el mapa, o usa tu GPS actual para fijar la ubicación exacta de tu finca sin salir de la app.
                </p>
              </div>
              <button
                type="button"
                id="btn-perfil-gps"
                class="shrink-0 px-3.5 py-2 rounded-xl bg-[#1b4332] hover:bg-[#143022] text-white text-xs font-bold transition cursor-pointer active:scale-[0.98]"
              >
                📍 Usar mi GPS actual
              </button>
            </div>

            <div
              id="perfil-map-picker"
              class="w-full h-64 rounded-2xl overflow-hidden border border-[#143022]/15 bg-[#E9F2EC] z-0"
            ></div>

            <p id="perfil-gps-status" class="text-[11px] font-mono ${latitudActual !== null && longitudActual !== null ? 'text-emerald-800 font-semibold' : 'text-[#556159]'}">
              ${
                latitudActual !== null && longitudActual !== null
                  ? `✔ Coordenadas fijadas: Lat ${latitudActual.toFixed(6)}, Lng ${longitudActual.toFixed(6)}`
                  : 'Toca en el mapa o pulsa "Usar mi GPS actual" para fijar coordenadas exactas.'
              }
            </p>
            <label class="flex items-center gap-2 text-xs text-[#3C4B42] cursor-pointer">
              <input
                type="checkbox"
                id="input-ubicacion-publica"
                name="ubicacion_publica"
                ${ubicacionPublicaActual ? 'checked' : ''}
                class="rounded border-stone-300 text-emerald-700 focus:ring-emerald-700"
              />
              <span>Mostrar este mapa embebido de ubicación en mi vitrina pública y pasaportes</span>
            </label>
          </div>

          <div class="flex justify-end">
            <button type="submit" class="agro-btn-primary w-full sm:w-auto">
              <span>💾 Guardar Cambios y Sincronizar Vitrina</span>
            </button>
          </div>
        </form>
      </section>

      <!-- Bloque 1.25: Gestión de Equipo / Subcuentas de Hacienda (Hasta 10 Usuarios — Hacienda Ultra IA) -->
      <section class="agro-card p-5 sm:p-6 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <span class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#1B4332] bg-[#E9F2EC] px-2.5 py-0.5 rounded-full">
              Equipo y Roles de Hacienda
            </span>
            <h3 class="mt-1.5 text-lg font-bold text-[#1B4332]">👥 Subcuentas de Trabajo (${cachedTeamMembers.length} / 10)</h3>
            <p class="text-xs text-[#5C645E]">
              Asigna acceso controlado bajo el mismo inventario (<span class="font-mono">owner_id</span>) para <strong>Propietario</strong>, <strong>Veterinario</strong> y <strong>Caporal</strong>.
            </p>
          </div>
        </div>

        ${
          !hasUltra
            ? renderUltraUpgradeCardHtml({
                featureTitle: 'Gestión de Equipo Multi-Rol (Hasta 10 Usuarios)',
                featureDescription:
                  'Crea subcuentas para tu Veterinario y Caporal compartiendo el inventario y las alertas sanitarias de la finca.',
              })
            : `
          ${
            session.farmOwnerId
              ? `<div class="rounded-2xl px-4 py-3 bg-[#F1F5F2] border border-[#1B4332]/20 text-xs text-[#1B4332]">
                  ✔ Estás conectado como subcuenta con rol <strong class="font-mono">${escapeHtml(session.teamRole || 'COLABORADOR')}</strong> vinculado a tu hacienda.
                </div>`
              : ''
          }
          ${
            cachedCanManageTeam || !session.farmOwnerId
              ? `
            <form id="form-add-team-member" class="p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2] space-y-3">
              <p class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">+ Invitar / Crear Subcuenta de Hacienda</p>
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input name="member_nombre" type="text" required class="agro-input text-xs" placeholder="Nombre (ej. Dra. Ana Ruiz)" />
                <input name="member_email" type="email" required class="agro-input text-xs" placeholder="correo@finca.com" />
                <input name="member_password" type="password" required minlength="8" class="agro-input text-xs" placeholder="Clave inicial (min. 8)" />
                <select name="team_role" class="agro-input text-xs font-semibold">
                  <option value="VETERINARIO">VETERINARIO (Sanidad + IA + Dossier)</option>
                  <option value="CAPORAL">CAPORAL (Campo + Eventos)</option>
                  <option value="PROPIETARIO">PROPIETARIO (Acceso Total)</option>
                </select>
              </div>
              <div class="flex justify-end">
                <button type="submit" class="agro-btn-primary text-xs">➕ Agregar Colaborador (${cachedTeamMembers.length}/10)</button>
              </div>
            </form>
          `
              : ''
          }
          <div class="space-y-2">
            ${
              cachedTeamMembers.length === 0
                ? `<p class="text-xs text-[#5C645E] py-4 text-center rounded-2xl bg-[#FCFBF8] border border-dashed border-[#D5CEC0]">
                    Aún no has agregado colaboradores a tu hacienda.
                  </p>`
                : cachedTeamMembers
                    .map(
                      (m) => `
                        <div class="p-3.5 rounded-2xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                          <div class="min-w-0">
                            <p class="font-bold text-slate-900">${escapeHtml(m.member_nombre)}</p>
                            <p class="font-mono text-[11px] text-slate-500 break-all">${escapeHtml(m.member_email)}</p>
                          </div>
                          <div class="flex flex-wrap items-center gap-2 shrink-0">
                            <select data-team-role-select="${escapeHtml(m.id)}" class="agro-input text-xs py-1 px-2.5 w-auto font-semibold">
                              <option value="PROPIETARIO" ${m.team_role === 'PROPIETARIO' ? 'selected' : ''}>PROPIETARIO</option>
                              <option value="VETERINARIO" ${m.team_role === 'VETERINARIO' ? 'selected' : ''}>VETERINARIO</option>
                              <option value="CAPORAL" ${m.team_role === 'CAPORAL' ? 'selected' : ''}>CAPORAL</option>
                            </select>
                            <button type="button" data-remove-team-member="${escapeHtml(m.id)}" class="px-3 py-1.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold cursor-pointer">
                              Revocar
                            </button>
                          </div>
                        </div>
                      `,
                    )
                    .join('')
            }
          </div>
        `
        }
      </section>

      <!-- Bloque 1.5: Seguridad de Acceso y Contraseña (Turso scrypt) -->
      <section class="agro-card p-5 sm:p-6 space-y-4">
        <div>
          <span class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#1B4332] bg-[#E9F2EC] px-2.5 py-0.5 rounded-full">
            Acceso Alternativo con Clave
          </span>
          <h3 class="mt-1.5 text-lg font-bold text-[#1B4332]">🔑 Seguridad de Acceso y Contraseña</h3>
          <p class="text-xs text-[#5C645E]">
            Define o actualiza tu contraseña en Turso para iniciar sesión con tu correo y clave en cualquier navegador, además de Google OAuth.
          </p>
        </div>

        <form id="form-perfil-password" class="space-y-3.5">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Nueva Contraseña (mínimo 8 caracteres) *</label>
              <input
                name="new_password"
                type="password"
                required
                minlength="8"
                autocomplete="new-password"
                class="agro-input"
                placeholder="••••••••"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Confirmar Contraseña *</label>
              <input
                name="confirm_password"
                type="password"
                required
                minlength="8"
                autocomplete="new-password"
                class="agro-input"
                placeholder="••••••••"
              />
            </div>
          </div>

          <p id="perfil-password-status" class="text-xs text-[#556159] hidden"></p>

          <div class="flex justify-end">
            <button type="submit" id="btn-perfil-save-password" class="agro-btn-primary w-full sm:w-auto text-xs">
              <span>🔐 Guardar Contraseña</span>
            </button>
          </div>
        </form>
      </section>

      <!-- Bloque 2: Espacio Exclusivo de Verificación Biométrica -->
      <section class="space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 class="text-lg font-bold text-[#1B4332]">Verificación Biométrica del Dispositivo</h3>
            <p class="text-xs text-[#5C645E]">
              El enrolamiento inicial requiere red para registrar la firma pública; el desbloqueo y pruebas funcionan 100 % online y en Modo Avión.
            </p>
          </div>
        </div>

        ${
          !onlineNow
            ? `<div class="rounded-2xl p-4 bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] text-xs font-semibold">
                📡 Estás en Modo Offline / Avión. El registro inicial de nuevas credenciales biométricas requiere conexión a internet, pero puedes probar las credenciales ya configuradas.
              </div>`
            : ''
        }

        <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
          <!-- Tarjeta 1: Huella Dactilar (WebAuthn) -->
          <div class="agro-card p-5 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-11 h-11 rounded-2xl bg-[#F5ECE3] border border-[#D9C6B2] text-[#7F4F24] flex items-center justify-center shrink-0">
                    <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/>
                      <path d="M14 13.12c0 2.38 0 6.38-1 8.88"/>
                      <path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/>
                      <path d="M2 12a10 10 0 0 1 18-6"/>
                      <path d="M2 16h.01"/>
                      <path d="M21.8 16c.2-2 .131-5.354 0-6"/>
                      <path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/>
                      <path d="M8.65 22c.21-.66.45-1.32.57-2"/>
                      <path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>
                    </svg>
                  </div>
                  <div class="min-w-0">
                    <h4 class="text-base font-bold text-[#1B4332]">Huella Dactilar (WebAuthn)</h4>
                    <p class="text-xs text-[#5C645E]">Protegida en elemento seguro / clave no extraíble.</p>
                  </div>
                </div>
                <span class="shrink-0 font-mono text-[11px] font-bold px-2.5 py-1 rounded-full ${
                  fpRecord
                    ? 'bg-[#E9F2EC] text-[#1B4332] border border-[#B7E4C7]'
                    : 'bg-[#FEF3C7] text-[#B45309] border border-[#FCD34D]'
                }">
                  ${fpRecord ? 'Activa en este dispositivo' : 'Sin configurar'}
                </span>
              </div>

              ${
                fpRecord
                  ? `<div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] text-[11px] font-mono text-[#5C645E] space-y-1">
                      <p class="break-all">SHA-256: ${escapeHtml(shortHash(fpRecord.template_sha256, 10))}</p>
                      <p>Registrada: ${escapeHtml(fpRecord.enrolled_online_at.slice(0, 16).replace('T', ' '))}</p>
                    </div>`
                  : `<p class="text-xs text-[#5C645E] bg-[#FCFBF8] p-3 rounded-xl border border-dashed border-[#D5CEC0]">
                      Vincula tu huella dactilar para desbloquear AgroPass 360 desde el login incluso sin internet.
                    </p>`
              }

              ${
                lastFpTestResult
                  ? `<div class="rounded-xl px-3 py-2 text-xs font-semibold border ${
                      lastFpTestResult.ok
                        ? 'bg-[#E9F2EC] text-[#1B4332] border-[#B7E4C7]'
                        : 'bg-red-50 text-red-800 border-red-200'
                    }">${escapeHtml(lastFpTestResult.text)}</div>`
                  : ''
              }
            </div>

            <div class="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                id="btn-perfil-enroll-fp"
                ${!onlineNow ? 'disabled' : ''}
                class="agro-btn-leather w-full sm:flex-1 text-xs ${!onlineNow ? 'opacity-50 cursor-not-allowed' : ''}"
              >
                <span>Registrar / Actualizar Huella</span>
              </button>
              <button
                type="button"
                id="btn-perfil-test-fp"
                ${!fpRecord ? 'disabled' : ''}
                class="agro-btn-secondary w-full sm:w-auto text-xs ${!fpRecord ? 'opacity-50 cursor-not-allowed' : ''}"
              >
                <span>Probar Verificación</span>
              </button>
            </div>
          </div>

          <!-- Tarjeta 2: Face ID Multi-Ángulo (Cámara) -->
          <div class="agro-card p-5 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-11 h-11 rounded-2xl bg-[#FEF3C7] border border-[#FCD34D] text-[#B45309] flex items-center justify-center shrink-0">
                    <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M3 7V5a2 2 0 0 1 2-2h2"/>
                      <path d="M17 3h2a2 2 0 0 1 2 2v2"/>
                      <path d="M21 17v2a2 2 0 0 1-2 2h-2"/>
                      <path d="M7 21H5a2 2 0 0 1-2-2v-2"/>
                      <path d="M8 14s1.5 2 4 2 4-2 4-2"/>
                      <path d="M9 9h.01"/>
                      <path d="M15 9h.01"/>
                    </svg>
                  </div>
                  <div class="min-w-0">
                    <h4 class="text-base font-bold text-[#1B4332]">Face ID Multi-Ángulo (Cámara)</h4>
                    <p class="text-xs text-[#5C645E]">Análisis geométrico de 4 ángulos cifrado AES-GCM-256.</p>
                  </div>
                </div>
                <span class="shrink-0 font-mono text-[11px] font-bold px-2.5 py-1 rounded-full ${
                  faceRecord
                    ? 'bg-[#E9F2EC] text-[#1B4332] border border-[#B7E4C7]'
                    : 'bg-[#FEF3C7] text-[#B45309] border border-[#FCD34D]'
                }">
                  ${faceRecord ? 'Configurado' : 'Sin configurar'}
                </span>
              </div>

              ${
                !hasCameraApi
                  ? `<p class="text-xs text-red-800 bg-red-50 p-3 rounded-xl border border-red-200">
                      ⚠️ Cámara frontal no disponible en este navegador o contexto (requiere HTTPS o localhost).
                    </p>`
                  : faceRecord
                    ? `<div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] text-[11px] font-mono text-[#5C645E] space-y-1">
                        <p class="break-all">SHA-256: ${escapeHtml(shortHash(faceRecord.template_sha256, 10))}</p>
                        <p>Registrado: ${escapeHtml(faceRecord.enrolled_online_at.slice(0, 16).replace('T', ' '))}</p>
                      </div>`
                    : `<p class="text-xs text-[#5C645E] bg-[#FCFBF8] p-3 rounded-xl border border-dashed border-[#D5CEC0]">
                        Escanea tu rostro en 4 ángulos (frente, izquierda, derecha y centro) para acceso biométrico offline.
                      </p>`
              }

              ${
                lastFaceTestResult
                  ? `<div class="rounded-xl px-3 py-2 text-xs font-semibold border ${
                      lastFaceTestResult.ok
                        ? 'bg-[#E9F2EC] text-[#1B4332] border-[#B7E4C7]'
                        : 'bg-red-50 text-red-800 border-red-200'
                    }">${escapeHtml(lastFaceTestResult.text)}</div>`
                  : ''
              }
            </div>

            <div class="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                id="btn-perfil-enroll-face"
                ${!onlineNow || !hasCameraApi ? 'disabled' : ''}
                class="agro-btn-amber w-full sm:flex-1 text-xs ${!onlineNow || !hasCameraApi ? 'opacity-50 cursor-not-allowed' : ''}"
              >
                <span>Registrar / Actualizar Face ID</span>
              </button>
              <button
                type="button"
                id="btn-perfil-test-face"
                ${!faceRecord || !hasCameraApi ? 'disabled' : ''}
                class="agro-btn-secondary w-full sm:w-auto text-xs ${!faceRecord || !hasCameraApi ? 'opacity-50 cursor-not-allowed' : ''}"
              >
                <span>Probar Reconocimiento Facial</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Restablecer Credenciales Biométricas para Demostración -->
        <div class="agro-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-red-200 bg-red-50/40">
          <div>
            <p class="text-sm font-bold text-red-900">Restablecer Biometría Local</p>
            <p class="text-xs text-red-800/80">
              Elimina las credenciales de Huella y Face ID guardadas en este dispositivo para repetir el enrolamiento desde cero ante el jurado.
            </p>
          </div>
          <button
            type="button"
            id="btn-perfil-wipe-biometrics"
            ${!hasAnyBiometrics ? 'disabled' : ''}
            class="shrink-0 min-h-[44px] px-4 py-2.5 rounded-xl border border-red-300 bg-white hover:bg-red-100 text-red-700 text-xs font-bold transition cursor-pointer w-full sm:w-auto ${
              !hasAnyBiometrics ? 'opacity-50 cursor-not-allowed' : ''
            }"
          >
            🗑️ Eliminar Credenciales Biométricas de este Dispositivo
          </button>
        </div>
      </section>
    </div>
  `;

  // Enviar / Pasar Vitrina Pública (Web Share API + respaldo portapapeles)
  container.querySelector('#btn-share-vitrina')?.addEventListener('click', () => {
    if (!publicVitrinaUrl) return;
    void sharePassportDirect({
      title: `Vitrina AgroPass 360 — ${fincaActual || session.nombre}`,
      text: `Visita el catálogo certificado de ${fincaActual || session.nombre}`,
      url: publicVitrinaUrl,
    });
  });

  // Copiar Enlace de Vitrina Pública
  container.querySelector('#btn-copy-vitrina-link')?.addEventListener('click', async () => {
    if (!publicVitrinaUrl) return;
    try {
      await navigator.clipboard.writeText(publicVitrinaUrl);
      pushToast('Enlace de vitrina pública copiado al portapapeles.', 'success');
    } catch {
      pushToast('No se pudo copiar automáticamente; selecciona el enlace manualmente.', 'warning');
    }
  });

  const setVitrinaNfcStatus = (msg: string, tone: 'info' | 'success' | 'warning' = 'info'): void => {
    const statusEl = container.querySelector<HTMLElement>('#vitrina-nfc-status');
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.className = `text-[11px] font-medium ${
      tone === 'success'
        ? 'text-emerald-800'
        : tone === 'warning'
          ? 'text-amber-800'
          : 'text-[#556159]'
    }`;
  };

  // Botón desplegable "📡 Enviar o recibir por NFC" en Tarjeta Comercial de Empresa
  container.querySelector('#btn-vitrina-nfc-toggle')?.addEventListener('click', (e) => {
    e.preventDefault();
    const btn = e.currentTarget as HTMLButtonElement;
    const panel = container.querySelector<HTMLElement>('#vitrina-nfc-panel');
    if (!panel) return;
    const isOpening = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !isOpening);
    btn.setAttribute('aria-expanded', isOpening ? 'true' : 'false');
  });

  // Enviar URL de Vitrina Pública por NFC (universal sin llave pre-vinculada)
  container.querySelector('#btn-write-vitrina-nfc')?.addEventListener('click', () => {
    if (!publicVitrinaUrl) return;
    void enviarPorNfc(publicVitrinaUrl, fincaActual || session.nombre, setVitrinaNfcStatus);
  });

  // Recibir / Leer cualquier pasaporte o vitrina por NFC
  container.querySelector('#btn-scan-vitrina-nfc')?.addEventListener('click', () => {
    void recibirPorNfc(setVitrinaNfcStatus);
  });

  container.querySelector('#btn-share-vitrina-guide')?.addEventListener('click', () => {
    if (!publicVitrinaUrl) return;
    void openSharePassportGuideModal({
      passportId: empresaSlugActual || session.credentialId,
      passportTipo: 'EMPRESA',
      title: fincaActual || session.nombre,
      subtitle: 'Vitrina Comercial Verificada',
      publicUrl: publicVitrinaUrl,
      qrDataUrl: vitrinaQrDataUrl,
    });
  });

  let stagedLogoUrl = logoEmpresaActual;
  let stagedLat = latitudActual;
  let stagedLng = longitudActual;

  // Vincular botones y clic en el círculo del avatar con los inputs de galería y cámara
  const galleryInput = container.querySelector<HTMLInputElement>('#perfil-logo-gallery-input');
  const cameraInput = container.querySelector<HTMLInputElement>('#perfil-logo-camera-input');
  container.querySelector('#btn-perfil-logo-avatar')?.addEventListener('click', (e) => {
    e.preventDefault();
    galleryInput?.click();
  });
  container.querySelector('#btn-perfil-logo-gallery')?.addEventListener('click', (e) => {
    e.preventDefault();
    galleryInput?.click();
  });
  container.querySelector('#btn-perfil-logo-camera')?.addEventListener('click', (e) => {
    e.preventDefault();
    cameraInput?.click();
  });

  // Subida inmediata de logotipo de la empresa -> R2 -> vista previa circular -> Turso (POST /api/empresa)
  container.querySelectorAll<HTMLInputElement>('[data-perfil-logo-input]').forEach((input) => {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const statusEl = container.querySelector<HTMLElement>('#perfil-logo-status');
      const previewWrap = container.querySelector<HTMLElement>('#perfil-logo-preview-wrap');
      if (statusEl) statusEl.textContent = 'Subiendo logo a R2…';
      try {
        const uploaded = await compressAndUploadEnterpriseLogo({
          file,
          unidadId: session.unidadId || appState.activeUnidadId || 'unidad-empresa',
          entityKey: session.empresaSlug || session.email,
        });
        stagedLogoUrl = uploaded.urlR2;

        // Actualizar de inmediato la vista previa circular en pantalla
        if (previewWrap) {
          previewWrap.innerHTML = `
            <img
              src="${escapeHtml(uploaded.previewUrl)}"
              alt="Logo actualizado"
              style="width: 88px; height: 88px; border-radius: 50%; object-fit: cover; border: 3px solid #d4af37; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);"
              class="bg-white"
            />
          `;
        }

        // Guardar de inmediato en Turso (POST /api/empresa)
        const saveRes = await fetch('/api/empresa', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Email': session.email,
            'X-User-Id': session.credentialId,
          },
          body: JSON.stringify({
            email: session.email,
            usuario_id: session.credentialId,
            nombre: session.nombre,
            finca: fincaActual || undefined,
            ubicacion: ubicacionActual || undefined,
            telefono: telefonoActual || undefined,
            logo_empresa_url: uploaded.urlR2,
            unidad_id: session.unidadId || appState.activeUnidadId,
          }),
        });
        const savePayload = (await saveRes.json()) as { ok?: boolean; error?: string };
        if (!saveRes.ok || !savePayload.ok) {
          throw new Error(savePayload.error || 'El logo subió a R2 pero no se pudo guardar en Turso.');
        }

        updateActiveSession({
          logoEmpresaUrl: uploaded.urlR2,
        });

        if (statusEl) {
          statusEl.textContent = `✔ Logo guardado en R2 y Turso (${uploaded.sizeKb.toFixed(1)} KB WebP). Ya visible en tu vitrina pública.`;
        }
        pushToast('Logo de empresa actualizado en tu perfil y vitrina pública.', 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error subiendo logotipo.';
        if (statusEl) statusEl.textContent = `⚠️ ${msg}`;
        pushToast(msg, 'error');
      } finally {
        input.value = '';
      }
    });
  });

  // Mapa Interactivo Embebido (Leaflet + OpenStreetMap) — Sin salir a Google Maps
  const mapContainer = container.querySelector<HTMLElement>('#perfil-map-picker');
  const gpsStatusEl = container.querySelector<HTMLElement>('#perfil-gps-status');
  const ubicacionInputEl = container.querySelector<HTMLInputElement>('input[name="ubicacion"]');
  const publicGpsCheckbox = container.querySelector<HTMLInputElement>('#input-ubicacion-publica');

  const onCoordinatesPicked = (lat: number, lng: number, autoSuggestSector: boolean): void => {
    stagedLat = lat;
    stagedLng = lng;
    if (gpsStatusEl) {
      gpsStatusEl.textContent = `✔ Coordenadas fijadas: Lat ${lat.toFixed(6)}, Lng ${lng.toFixed(6)} (pulsa Guardar Cambios)`;
      gpsStatusEl.className = 'text-[11px] font-mono text-emerald-800 font-semibold';
    }
    if (publicGpsCheckbox && !publicGpsCheckbox.checked) {
      publicGpsCheckbox.checked = true;
    }
    if (autoSuggestSector && ubicacionInputEl && !ubicacionInputEl.value.trim()) {
      void reverseGeocodeSector(lat, lng).then((sector) => {
        if (sector && ubicacionInputEl && !ubicacionInputEl.value.trim()) {
          ubicacionInputEl.value = sector;
        }
      });
    }
  };

  const mapController = mapContainer
    ? mountInteractiveMapPicker({
        container: mapContainer,
        lat: stagedLat,
        lng: stagedLng,
        label: escapeHtml(fincaActual || session.nombre),
        onChange: (lat, lng) => {
          onCoordinatesPicked(lat, lng, true);
        },
      })
    : null;

  // Botón "Usar mi GPS actual" -> Centra el pin en el mapa embebido
  container.querySelector('#btn-perfil-gps')?.addEventListener('click', async () => {
    if (gpsStatusEl) {
      gpsStatusEl.textContent = 'Solicitando señal GPS del dispositivo…';
      gpsStatusEl.className = 'text-[11px] font-mono text-amber-800';
    }
    try {
      const pos = await captureCurrentGpsPosition();
      if (mapController) {
        mapController.setPosition(pos.latitud, pos.longitud, 16);
      } else {
        onCoordinatesPicked(pos.latitud, pos.longitud, true);
      }
      pushToast('GPS centrado en el mapa. Ajusta el pin si deseas y pulsa Guardar Cambios.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo obtener ubicación GPS.';
      if (gpsStatusEl) {
        gpsStatusEl.textContent = msg;
        gpsStatusEl.className = 'text-[11px] font-mono text-amber-800';
      }
      pushToast(msg, 'info');
    }
  });

  // Selector de Ciclo de Facturación (Mensual / Trimestral / Anual)
  container.querySelectorAll<HTMLButtonElement>('[data-billing-cycle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextCycle = btn.dataset.billingCycle as BillingCycle;
      if (nextCycle !== 'MONTHLY' && nextCycle !== 'QUARTERLY' && nextCycle !== 'ANNUAL') return;
      selectedPerfilBillingCycle = nextCycle;
      void renderPerfilView(container, { skipHydrate: true });
    });
  });

  // Botón "Suscribirme / Obtener" en Planes Pagos -> Abre Checkout Bancario / Binance
  container.querySelectorAll<HTMLButtonElement>('[data-subscribe-plan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPlan = btn.dataset.subscribePlan;
      if (
        targetPlan !== 'FINCA_PRO' &&
        targetPlan !== 'HACIENDA_ULTRA' &&
        targetPlan !== 'AGROINDUSTRIA_B2B'
      ) {
        return;
      }
      void openPaymentCheckoutModal({
        planTier: targetPlan,
        billingCycle: selectedPerfilBillingCycle,
        promoMonthsUsed: cachedPromoMonthsUsed,
        onSubmitted: () => {
          void renderPerfilView(container, { skipHydrate: false });
        },
      });
    });
  });

  // Botón Upgrade rápido a Hacienda Ultra IA desde tarjetas informativas
  container.querySelectorAll<HTMLButtonElement>('[data-upgrade-ultra]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void openPaymentCheckoutModal({
        planTier: 'HACIENDA_ULTRA',
        billingCycle: selectedPerfilBillingCycle,
        promoMonthsUsed: cachedPromoMonthsUsed,
        onSubmitted: () => {
          void renderPerfilView(container, { skipHydrate: false });
        },
      });
    });
  });

  // Botón Redactor IA de Descripción Comercial de Finca
  container.querySelector('#btn-perfil-ia-descripcion')?.addEventListener('click', async () => {
    if (!hasUltra) {
      pushToast('La redacción automática con IA está disponible en Hacienda Ultra IA.', 'info');
      void openPaymentCheckoutModal({
        planTier: 'HACIENDA_ULTRA',
        billingCycle: selectedPerfilBillingCycle,
        promoMonthsUsed: cachedPromoMonthsUsed,
        onSubmitted: () => void renderPerfilView(container, { skipHydrate: false }),
      });
      return;
    }
    const descInput = container.querySelector<HTMLInputElement>('#input-perfil-descripcion-empresa');
    const fincaInput = container.querySelector<HTMLInputElement>('input[name="finca"]');
    const ubiInput = container.querySelector<HTMLInputElement>('input[name="ubicacion"]');
    const codInput = container.querySelector<HTMLInputElement>('input[name="codigo_sanitario"]');
    try {
      const res = await fetch('/api/ia', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'generate_commercial',
          mode: 'empresa',
          email: session.email,
          usuario_id: session.credentialId,
          data: {
            finca: fincaInput?.value.trim() || fincaActual,
            ubicacion: ubiInput?.value.trim() || ubicacionActual,
            codigo_sanitario: codInput?.value.trim() || codigoSanitarioActual,
          },
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; description?: string; error?: string };
      if (!res.ok || !payload.ok || !payload.description) {
        throw new Error(payload.error || 'No se pudo generar la descripción.');
      }
      if (descInput) {
        descInput.value = payload.description;
      }
      pushToast('✨ Descripción comercial generada con IA. Pulsa Guardar Cambios para publicarla.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  });

  // Gestión de Equipo (Subcuentas Hacienda Ultra IA)
  container.querySelector<HTMLFormElement>('#form-add-team-member')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formEl = e.currentTarget as HTMLFormElement;
    const fd = new FormData(formEl);
    try {
      const res = await fetch('/api/equipo', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: 'add_member',
          email: session.email,
          usuario_id: session.credentialId,
          member_nombre: String(fd.get('member_nombre') || '').trim(),
          member_email: String(fd.get('member_email') || '').trim(),
          member_password: String(fd.get('member_password') || ''),
          team_role: String(fd.get('team_role') || 'VETERINARIO'),
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'No se pudo crear la subcuenta.');
      }
      pushToast('✔ Colaborador agregado al equipo de tu hacienda.', 'success');
      void renderPerfilView(container, { skipHydrate: false });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  });

  container.querySelectorAll<HTMLSelectElement>('[data-team-role-select]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const memberId = sel.dataset.teamRoleSelect;
      if (!memberId) return;
      try {
        const res = await fetch('/api/equipo', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'update_role',
            email: session.email,
            usuario_id: session.credentialId,
            member_id: memberId,
            team_role: sel.value,
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !payload.ok) throw new Error(payload.error || 'Error cambiando rol.');
        pushToast('Rol de subcuenta actualizado en Turso.', 'success');
        void renderPerfilView(container, { skipHydrate: false });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-remove-team-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const memberId = btn.dataset.removeTeamMember;
      if (!memberId) return;
      if (!window.confirm('¿Revocar el acceso de este colaborador de tu hacienda?')) return;
      try {
        const res = await fetch('/api/equipo', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'remove_member',
            email: session.email,
            usuario_id: session.credentialId,
            member_id: memberId,
          }),
        });
        const payload = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !payload.ok) throw new Error(payload.error || 'No se pudo revocar acceso.');
        pushToast('Acceso de colaborador revocado.', 'info');
        void renderPerfilView(container, { skipHydrate: false });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      }
    });
  });

  // Selección gratuita de Plan Semilla ($0) sin pasarela
  container.querySelectorAll<HTMLButtonElement>('[data-select-plan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextPlan = btn.dataset.selectPlan as PlanTier;
      if (
        nextPlan !== 'SEMILLA' &&
        nextPlan !== 'FINCA_PRO' &&
        nextPlan !== 'HACIENDA_ULTRA' &&
        nextPlan !== 'AGROINDUSTRIA_B2B'
      ) {
        return;
      }
      if (nextPlan === planTierActual) {
        pushToast(`Ya tienes activo el ${getPlanLabel(nextPlan)} en modo MVP.`, 'info');
        return;
      }

      btn.disabled = true;
      const originalText = btn.textContent || '';
      btn.textContent = 'Actualizando plan…';

      try {
        const res = await fetch('/api/empresa', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Email': session.email,
            'X-User-Id': session.credentialId,
          },
          body: JSON.stringify({
            email: session.email,
            usuario_id: session.credentialId,
            entity_type: entityTypeActual,
            plan_tier: nextPlan,
          }),
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          error?: string;
          empresa?: { entity_type?: EntityType; plan_tier?: PlanTier };
        };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'No se pudo actualizar el plan en Turso.');
        }

        const confirmedPlan = payload.empresa?.plan_tier ?? nextPlan;
        updateActiveSession({
          entityType: payload.empresa?.entity_type ?? entityTypeActual,
          planTier: confirmedPlan,
        });
        pushToast(`✔ ${getPlanLabel(confirmedPlan)} activado en modo MVP.`, 'success');
        void renderPerfilView(container, { skipHydrate: true });
      } catch (err) {
        btn.disabled = false;
        btn.textContent = originalText;
        pushToast(
          `Error actualizando plan: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
    });
  });

  // Envío de Verificación Legal del Productor (KYB)
  container.querySelector<HTMLFormElement>('#form-perfil-kyb')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formEl = e.currentTarget as HTMLFormElement;
    const fd = new FormData(formEl);
    const kybRif = String(fd.get('kyb_rif') || '').trim().toUpperCase();
    const runoppaFile = fd.get('kyb_runoppa_file') as File | null;
    const hierroFile = fd.get('kyb_hierro_file') as File | null;
    if (!kybRif || kybRif.length < 6 || !runoppaFile || runoppaFile.size === 0 || !hierroFile || hierroFile.size === 0) {
      pushToast('Ingresa un RIF válido y adjunta ambos documentos obligatorios (RUNOPPA y Registro de Hierro/Mercantil).', 'warning');
      return;
    }

    const submitBtn = formEl.querySelector<HTMLButtonElement>('#btn-submit-perfil-kyb');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Subiendo recaudos KYB…';
    }

    try {
      const [kybRunoppaUrl, kybHierroUrl] = await Promise.all([
        readKybDocumentAsDataUrl(runoppaFile),
        readKybDocumentAsDataUrl(hierroFile),
      ]);
      const res = await fetch('/api/empresa', {
        method: 'POST',
        headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          email: session.email,
          actor_email: session.email,
          usuario_id: session.credentialId,
          kyb_submit: true,
          kyb_rif: kybRif,
          kyb_runoppa_url: kybRunoppaUrl,
          kyb_hierro_url: kybHierroUrl,
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'No se pudieron guardar los recaudos KYB.');
      }
      updateActiveSession({
        rif: kybRif,
        kybStatus: 'PENDIENTE',
        kybRif,
        kybRunoppaUrl,
        kybHierroUrl,
        kybNotas: null,
      });
      pushToast('Recaudos KYB enviados. Quedan pendientes de aprobación por SUPER_ADMIN.', 'success');
      void renderPerfilView(container, { skipHydrate: true });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '📤 Enviar Recaudos KYB a Revisión';
      }
    }
  });

  // Guardar Cambios de Perfil y Sincronizar con Turso (POST /api/empresa)
  container.querySelector<HTMLFormElement>('#form-perfil-usuario')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formEl = e.currentTarget as HTMLFormElement;
    const fd = new FormData(formEl);
    const nuevoNombre = String(fd.get('nombre') || '').trim();
    const nuevaFinca = String(fd.get('finca') || '').trim();
    const nuevaUbicacion = String(fd.get('ubicacion') || '').trim();
    const nuevoTelefono = String(fd.get('telefono') || '').trim();
    const nuevoCorreoContacto = String(fd.get('correo_contacto') || '').trim() || session.email;
    const nuevoSitioWeb = String(fd.get('sitio_web') || '').trim();
    const nuevaDescripcion = String(fd.get('descripcion_empresa') || '').trim();
    const nuevoCodigoSanitario = String(fd.get('codigo_sanitario') || '').trim();
    const nuevoRif = String(fd.get('rif') || '').trim().toUpperCase();
    const nuevoSectorIndustrial = String(fd.get('sector_industrial') || '').trim();
    const nuevaUbicacionPublica = Boolean(
      formEl.querySelector<HTMLInputElement>('input[name="ubicacion_publica"]')?.checked,
    );

    if (!nuevoNombre || !nuevaFinca || !nuevaUbicacion || !nuevoTelefono) {
      pushToast('Nombre, Finca/Razón Social, Ubicación y Teléfono son obligatorios.', 'warning');
      return;
    }
    if (isAgroindustria && !nuevoRif) {
      pushToast('El RIF / ID Fiscal es obligatorio para perfiles de Agroindustria.', 'warning');
      return;
    }

    try {
      const nowIso = new Date().toISOString();
      let syncedSlug = session.empresaSlug;

      // Sincronizar datos comerciales, perfil de entidad, logo R2 y coordenadas del mapa en Turso
      const apiRes = await fetch('/api/empresa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Email': session.email,
          'X-User-Id': session.credentialId,
        },
        body: JSON.stringify({
          email: session.email,
          usuario_id: session.credentialId,
          nombre: nuevoNombre,
          finca: nuevaFinca,
          ubicacion: nuevaUbicacion,
          telefono: nuevoTelefono,
          correo_contacto: nuevoCorreoContacto,
          sitio_web: nuevoSitioWeb || undefined,
          descripcion_empresa: nuevaDescripcion || undefined,
          logo_empresa_url: stagedLogoUrl || undefined,
          rol_unidad: session.rolUnidad || 'Productor / Propietario',
          unidad_id: session.unidadId || appState.activeUnidadId,
          entity_type: entityTypeActual,
          plan_tier: planTierActual,
          codigo_sanitario: !isAgroindustria ? nuevoCodigoSanitario || undefined : undefined,
          rif: isAgroindustria ? nuevoRif : undefined,
          sector_industrial: isAgroindustria ? nuevoSectorIndustrial || undefined : undefined,
          latitud: stagedLat,
          longitud: stagedLng,
          latitude: stagedLat,
          longitude: stagedLng,
          ubicacion_publica: nuevaUbicacionPublica ? 1 : 0,
        }),
      });
      const apiPayload = (await apiRes.json()) as {
        ok?: boolean;
        error?: string;
        empresa?: {
          empresa_slug?: string;
          logo_empresa_url?: string | null;
          entity_type?: EntityType;
          plan_tier?: PlanTier;
          codigo_sanitario?: string | null;
          rif?: string | null;
          sector_industrial?: string | null;
          latitud?: number | null;
          longitud?: number | null;
          latitude?: number | null;
          longitude?: number | null;
          ubicacion_publica?: number;
        };
      };
      if (!apiRes.ok || !apiPayload.ok) {
        throw new Error(apiPayload.error || 'No se pudo sincronizar la empresa en Turso.');
      }
      if (apiPayload.empresa?.empresa_slug) {
        syncedSlug = apiPayload.empresa.empresa_slug;
      }

      const persistedLat =
        apiPayload.empresa?.latitud ?? apiPayload.empresa?.latitude ?? stagedLat;
      const persistedLng =
        apiPayload.empresa?.longitud ?? apiPayload.empresa?.longitude ?? stagedLng;

      // Actualizar Unidad de Producción local
      if (unidad && nuevaFinca) {
        await db.put('unidades_produccion', {
          ...unidad,
          nombre: nuevaFinca,
          municipio: nuevaUbicacion,
          propietario_nombre: nuevoNombre,
          updated_at: nowIso,
        });
      }

      // Actualizar credencial local
      const cred = await db.get('credenciales_dispositivo', session.credentialId);
      if (cred) {
        await db.put('credenciales_dispositivo', {
          ...cred,
          titular_nombre: nuevoNombre,
        });
      }

      await setConfigValue(
        `perfil_telefono::${session.email.toLowerCase()}`,
        nuevoTelefono,
        session.credentialId,
      );

      for (const rec of enrolled) {
        await db.put('biometria_enrolada', { ...rec, nombre: nuevoNombre });
      }

      syncLocalAccountName(session.email, nuevoNombre);

      updateActiveSession({
        nombre: nuevoNombre,
        telefono: nuevoTelefono,
        finca: nuevaFinca,
        ubicacion: nuevaUbicacion,
        correoContacto: nuevoCorreoContacto,
        sitioWeb: nuevoSitioWeb || undefined,
        descripcionEmpresa: nuevaDescripcion || undefined,
        logoEmpresaUrl: apiPayload.empresa?.logo_empresa_url || stagedLogoUrl || undefined,
        entityType: apiPayload.empresa?.entity_type ?? entityTypeActual,
        planTier: apiPayload.empresa?.plan_tier ?? planTierActual,
        codigoSanitario: !isAgroindustria
          ? apiPayload.empresa?.codigo_sanitario || nuevoCodigoSanitario || undefined
          : undefined,
        rif: isAgroindustria ? apiPayload.empresa?.rif || nuevoRif : undefined,
        sectorIndustrial: isAgroindustria
          ? apiPayload.empresa?.sector_industrial || nuevoSectorIndustrial || undefined
          : undefined,
        latitud: persistedLat,
        longitud: persistedLng,
        ubicacionPublica: nuevaUbicacionPublica,
        empresaSlug: syncedSlug,
      });

      lastProfileFeedback = 'Perfil, ubicación en mapa y vitrina pública sincronizados en Turso.';
      pushToast('Datos comerciales y vitrina pública actualizados.', 'success');
      void renderPerfilView(container, { skipHydrate: true });
    } catch (err) {
      pushToast(
        `Error guardando perfil: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  });

  // Guardar / Actualizar Contraseña en Turso (POST /api/auth/password)
  container.querySelector<HTMLFormElement>('#form-perfil-password')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formEl = e.currentTarget as HTMLFormElement;
    const fd = new FormData(formEl);
    const newPassword = String(fd.get('new_password') || '');
    const confirmPassword = String(fd.get('confirm_password') || '');
    const statusEl = container.querySelector<HTMLElement>('#perfil-password-status');
    const submitBtn = container.querySelector<HTMLButtonElement>('#btn-perfil-save-password');

    const showStatus = (msg: string, isError: boolean): void => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      statusEl.className = `text-xs font-semibold rounded-xl px-3.5 py-2.5 border ${
        isError
          ? 'bg-red-50 text-red-800 border-red-200'
          : 'bg-emerald-50 text-emerald-900 border-emerald-200'
      }`;
    };

    if (newPassword.length < 8) {
      showStatus('La contraseña debe tener al menos 8 caracteres.', true);
      return;
    }
    if (newPassword !== confirmPassword) {
      showStatus('Las contraseñas no coinciden.', true);
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando…';
    }

    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Email': session.email,
          'X-User-Id': session.credentialId,
        },
        body: JSON.stringify({
          action: 'set_password',
          email: session.email,
          usuario_id: session.credentialId,
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'No se pudo guardar la contraseña en Turso.');
      }
      formEl.reset();
      showStatus(`✔ ${payload.message || 'Contraseña actualizada correctamente.'}`, false);
      pushToast('Contraseña guardada en Turso. Ya puedes acceder con correo y clave.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error guardando contraseña.';
      showStatus(`⚠️ ${msg}`, true);
      pushToast(msg, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>🔐 Guardar Contraseña</span>';
      }
    }
  });

  // Registrar / Actualizar Huella Dactilar
  container.querySelector('#btn-perfil-enroll-fp')?.addEventListener('click', async () => {
    if (!isEffectivelyOnline()) {
      pushToast('Se requiere conexión a internet para registrar la huella por primera vez.', 'warning');
      return;
    }
    lastFpTestResult = null;
    try {
      const res = await enrollFingerprintOnline({
        email: session.email,
        nombre: session.nombre,
        rol: session.rol,
        credentialId: session.credentialId,
        unidadId: session.unidadId || appState.activeUnidadId,
      });
      lastFpTestResult = {
        ok: true,
        text: `Huella registrada correctamente (${res.usedPlatformWebAuthn ? 'WebAuthn Hardware' : 'Llave Hardware Dispositivo'}).`,
      };
      pushToast('Huella Dactilar registrada y cifrada en IndexedDB.', 'success');
      void renderPerfilView(container);
    } catch (err) {
      lastFpTestResult = {
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      };
      pushToast(lastFpTestResult.text, 'error');
      void renderPerfilView(container);
    }
  });

  // Probar Verificación de Huella
  container.querySelector('#btn-perfil-test-fp')?.addEventListener('click', async () => {
    if (!fpRecord) return;
    try {
      const check = await verifyEnrolledFingerprint(fpRecord);
      lastFpTestResult = check.verified
        ? {
            ok: true,
            text: `✔ Verificación biométrica exitosa (${check.usedPlatformWebAuthn ? 'WebAuthn nativo' : 'Bóveda AES-GCM-256'}).`,
          }
        : { ok: false, text: '✖ Verificación de huella fallida.' };
      pushToast(lastFpTestResult.text, check.verified ? 'success' : 'error');
      void renderPerfilView(container);
    } catch (err) {
      lastFpTestResult = {
        ok: false,
        text: `✖ ${err instanceof Error ? err.message : String(err)}`,
      };
      pushToast(lastFpTestResult.text, 'error');
      void renderPerfilView(container);
    }
  });

  // Registrar / Actualizar Face ID Multi-Ángulo
  container.querySelector('#btn-perfil-enroll-face')?.addEventListener('click', async () => {
    if (!isEffectivelyOnline()) {
      pushToast('Se requiere conexión a internet para registrar Face ID por primera vez.', 'warning');
      return;
    }
    lastFaceTestResult = null;
    const res = await enrollFaceIdMultiAngleOnline({
      email: session.email,
      nombre: session.nombre,
      rol: session.rol,
      credentialId: session.credentialId,
      unidadId: session.unidadId || appState.activeUnidadId,
    });
    if (res.cancelled) return;
    if (!res.success) {
      lastFaceTestResult = {
        ok: false,
        text: `✖ ${res.error ?? 'No se pudo completar el enrolamiento Face ID.'}`,
      };
      pushToast(lastFaceTestResult.text, 'error');
      void renderPerfilView(container);
      return;
    }
    lastFaceTestResult = {
      ok: true,
      text: '✔ Face ID Multi-Ángulo enrolado y cifrado en IndexedDB.',
    };
    pushToast('Face ID registrado correctamente.', 'success');
    void renderPerfilView(container);
  });

  // Probar Reconocimiento Facial
  container.querySelector('#btn-perfil-test-face')?.addEventListener('click', async () => {
    if (!faceRecord) return;
    const res = await verifyFaceIdOfflineOrOnline(session.email);
    if (res.cancelled) return;
    if (res.verified) {
      const pct = res.similarity ? `${Math.round(res.similarity * 100)}%` : 'OK';
      lastFaceTestResult = {
        ok: true,
        text: `✔ Rostro verificado correctamente (similitud ${pct} + prueba de vida).`,
      };
      pushToast(lastFaceTestResult.text, 'success');
    } else {
      lastFaceTestResult = {
        ok: false,
        text: `✖ ${res.error ?? 'El rostro no coincide con el perfil enrolado.'}`,
      };
      pushToast(lastFaceTestResult.text, 'error');
    }
    void renderPerfilView(container);
  });

  // Eliminar Credenciales Biométricas de este Dispositivo
  container.querySelector('#btn-perfil-wipe-biometrics')?.addEventListener('click', async () => {
    if (!hasAnyBiometrics) return;
    const confirmed = window.confirm(
      '¿Deseas eliminar todas las credenciales biométricas (Huella y Face ID) de este dispositivo? Podrás volver a enrolarlas con conexión a internet.',
    );
    if (!confirmed) return;

    for (const rec of enrolled) {
      await deleteBiometriaEnrolada(rec.id);
    }
    lastFpTestResult = null;
    lastFaceTestResult = null;
    pushToast('Credenciales biométricas eliminadas de este dispositivo.', 'info');
    void renderPerfilView(container);
  });
}
