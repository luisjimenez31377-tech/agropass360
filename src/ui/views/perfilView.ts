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
  appState,
  escapeHtml,
  isEffectivelyOnline,
  notifyState,
  pushToast,
  saveActiveSession,
  shortHash,
} from '../state';

const ACCOUNTS_STORAGE_KEY = 'agropass360_local_accounts_v1';

let lastProfileFeedback = '';
let lastFpTestResult: { ok: boolean; text: string } | null = null;
let lastFaceTestResult: { ok: boolean; text: string } | null = null;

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

export async function renderPerfilView(container: HTMLElement): Promise<void> {
  const session = appState.currentSession;
  if (!session) {
    container.innerHTML = `
      <div class="agro-card p-6 text-center text-sm text-[#5C645E]">
        Inicia sesión para administrar tu perfil y seguridad biométrica.
      </div>
    `;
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
  const telefonoActual = session.telefono ?? savedPhone ?? '';
  const fincaActual = unidad?.nombre ?? '';

  const hasCameraApi =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  container.innerHTML = `
    <div class="space-y-6">
      <!-- Encabezado de Vista -->
      <section class="agro-card p-5 sm:p-6 bg-gradient-to-br from-white via-[#FCFBF8] to-[#F4EFE6]">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="min-w-0">
            <span class="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#1B4332] bg-[#E9F2EC] px-3 py-1 rounded-full">
              <span>🛡️</span>
              <span>Mi Perfil y Seguridad Biométrica</span>
            </span>
            <h2 class="mt-2.5 text-2xl font-bold text-[#1B4332] tracking-tight">
              ${escapeHtml(session.nombre)}
            </h2>
            <p class="mt-0.5 text-xs sm:text-sm text-[#5C645E] break-all">
              <span class="font-mono">${escapeHtml(session.email)}</span> · Rol <span class="font-mono font-bold text-[#7F4F24]">${escapeHtml(session.rol)}</span>
            </p>
          </div>
          <span class="self-start sm:self-center font-mono text-xs px-3 py-1.5 rounded-full border ${
            onlineNow
              ? 'bg-[#E9F2EC] text-[#1B4332] border-[#B7E4C7]'
              : 'bg-[#FEF3C7] text-[#B45309] border-[#FCD34D]'
          }">
            ${onlineNow ? '● En Línea (Enrolamiento habilitado)' : '● Modo Avión (Solo verificación local)'}
          </span>
        </div>
      </section>

      <!-- Bloque 1: Datos Editables del Usuario -->
      <section class="agro-card p-5 sm:p-6 space-y-4">
        <div>
          <h3 class="text-lg font-bold text-[#1B4332]">Datos del Titular y Unidad Productiva</h3>
          <p class="text-xs text-[#5C645E]">Actualiza tu información local en IndexedDB sin cerrar sesión ni perder tu estado offline.</p>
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
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Unidad de Producción / Finca</label>
              <input
                name="finca"
                type="text"
                value="${escapeHtml(fincaActual)}"
                class="agro-input"
                placeholder="Ej. Hacienda San Rafael"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-[#5C645E] mb-1">Teléfono de Contacto</label>
              <input
                name="telefono"
                type="tel"
                value="${escapeHtml(telefonoActual)}"
                class="agro-input font-mono"
                placeholder="Ej. +58 412-555-0192"
              />
            </div>
          </div>

          <div class="flex justify-end">
            <button type="submit" class="agro-btn-primary w-full sm:w-auto">
              <span>💾 Guardar Cambios</span>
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

  // Guardar Cambios de Perfil
  container.querySelector<HTMLFormElement>('#form-perfil-usuario')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const nuevoNombre = String(fd.get('nombre') || '').trim();
    const nuevaFinca = String(fd.get('finca') || '').trim();
    const nuevoTelefono = String(fd.get('telefono') || '').trim();

    if (!nuevoNombre) {
      pushToast('El nombre completo es obligatorio.', 'warning');
      return;
    }

    try {
      const nowIso = new Date().toISOString();

      // Actualizar Unidad de Producción si existe
      if (unidad && nuevaFinca) {
        await db.put('unidades_produccion', {
          ...unidad,
          nombre: nuevaFinca,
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

      // Guardar teléfono en configuracion_sistema local
      await setConfigValue(
        `perfil_telefono::${session.email.toLowerCase()}`,
        nuevoTelefono,
        session.credentialId,
      );

      // Actualizar registros biométricos existentes con el nuevo nombre
      for (const rec of enrolled) {
        await db.put('biometria_enrolada', { ...rec, nombre: nuevoNombre });
      }

      syncLocalAccountName(session.email, nuevoNombre);

      saveActiveSession({
        ...session,
        nombre: nuevoNombre,
        telefono: nuevoTelefono,
      });
      appState.activeTab = 'perfil';
      notifyState();

      lastProfileFeedback = 'Perfil actualizado correctamente en IndexedDB y sesión activa.';
      pushToast('Datos de perfil guardados.', 'success');
      void renderPerfilView(container);
    } catch (err) {
      pushToast(
        `Error guardando perfil: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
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
