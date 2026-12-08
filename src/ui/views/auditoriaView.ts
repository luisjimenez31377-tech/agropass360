import { getLocalDb } from '../../db/localDb';
import { createEvidencePreviewUrl, verifyEvidenceIntegrity } from '../../media/imageProcessor';
import {
  getWebNfcDiagnostics,
  isWebNfcSupported,
  scanNfcTagFlexible,
  startQrScannerAndVerify,
  verifyRawPayloadOffline,
  type HybridVerificationResult,
} from '../../nfc/hybridReaderWriter';
import { appState, buildAuthHeaders, escapeHtml, pushToast, shortHash } from '../state';

let activeQrStop: (() => Promise<void>) | null = null;
let activeNfcController: AbortController | null = null;
let lastResult: HybridVerificationResult | null = null;
let lastPhotoPreviewUrl: string | null = null;
let lastPhotoVerifiedLocal: boolean | null = null;
let lastAnimalWithdrawalWarning: string | null = null;

export async function cleanupAuditoriaResources(): Promise<void> {
  if (activeQrStop) {
    try {
      await activeQrStop();
    } catch {
      // ignore stop errors
    }
    activeQrStop = null;
  }
  if (activeNfcController) {
    activeNfcController.abort();
    activeNfcController = null;
  }
}

async function inspectVerificationResult(result: HybridVerificationResult): Promise<void> {
  lastResult = result;
  lastPhotoPreviewUrl = null;
  lastPhotoVerifiedLocal = null;
  lastAnimalWithdrawalWarning = null;

  const db = await getLocalDb();

  // Verificar si el animal está en retiro sanitario localmente
  if (result.envelope.event.entidad_tipo === 'ANIMAL') {
    const animal = await db.get('animales', result.envelope.event.entidad_id);
    if (animal && animal.estado_sanitario === 'EN_RETIRO') {
      lastAnimalWithdrawalWarning = `Animal en período de retiro sanitario hasta ${animal.fecha_fin_retiro ?? 'fecha registrada'}.`;
    } else if (result.envelope.event.dias_retiro > 0) {
      lastAnimalWithdrawalWarning = `Evento con ${result.envelope.event.dias_retiro} días de retiro sanitario declarados.`;
    }
  }

  // Verificar foto WebP local contra foto_sha256 del payload firmado
  const signedPhotoHash = result.envelope.event.foto_sha256;
  if (signedPhotoHash) {
    const matches = await db.getAllFromIndex('evidencias_multimedia', 'by-sha256', signedPhotoHash);
    if (matches.length > 0) {
      const ev = matches[0];
      const integrity = await verifyEvidenceIntegrity(ev.id, signedPhotoHash);
      lastPhotoVerifiedLocal = integrity.valid;
      lastPhotoPreviewUrl = await createEvidencePreviewUrl(ev.id);
    }
  }
}

function renderResultCard(): string {
  if (!lastResult) {
    return `
      <div class="agro-card p-8 text-center">
        <div class="mx-auto w-14 h-14 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2] flex items-center justify-center text-2xl">
          🛡️
        </div>
        <h3 class="mt-3 text-base font-bold text-[#1B4332]">Listo para Auditoría Offline</h3>
        <p class="mt-1 text-sm text-[#5C645E] max-w-md mx-auto">
          Acerca una etiqueta NFC, escanea un código QR con la cámara o pega un payload firmado para verificar la cadena Mini-PKI sin internet.
        </p>
      </div>
    `;
  }

  const { verification, isClonedTag, envelope, transport, physicalNfcUid } = lastResult;

  let bannerBg = 'bg-[#1B4332] text-white';
  let badgeText = 'AUTÉNTICO · VERIFICADO OFFLINE';
  let badgeIcon = '✅';
  let bannerSub = 'Cadena Mini-PKI válida, firma hardware verificada y Hash-Chain íntegro.';

  if (isClonedTag) {
    bannerBg = 'bg-red-700 text-white';
    badgeText = 'ALERTA DE CLONACIÓN NFC';
    badgeIcon = '🚨';
    bannerSub =
      'El UID físico de fábrica del chip NO coincide con el nfc_uid sellado criptográficamente en el pasaporte.';
  } else if (!verification.valid) {
    bannerBg = 'bg-red-700 text-white';
    badgeText = 'PASAPORTE ADULTERADO O INVÁLIDO';
    badgeIcon = '⛔';
    bannerSub = `Falló la validación criptográfica: ${verification.errors.join(', ')}.`;
  } else if (lastAnimalWithdrawalWarning) {
    bannerBg = 'bg-[#D97706] text-white';
    badgeText = 'AUTÉNTICO · EN PERÍODO DE RETIRO';
    badgeIcon = '⚠️';
    bannerSub = lastAnimalWithdrawalWarning;
  }

  const checkRow = (label: string, ok: boolean, detail: string): string => `
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2 py-2 border-b border-[#EFECE4] last:border-b-0 text-xs min-w-0">
      <span class="text-[#5C645E]">${escapeHtml(label)}</span>
      <span class="font-mono font-semibold break-all ${ok ? 'text-[#1B4332]' : 'text-red-700'}">
        ${ok ? '✔' : '✖'} ${escapeHtml(detail)}
      </span>
    </div>
  `;

  return `
    <div class="agro-card overflow-hidden border-2 ${
      isClonedTag || !verification.valid
        ? 'border-red-600'
        : lastAnimalWithdrawalWarning
          ? 'border-[#D97706]'
          : 'border-[#1B4332]'
    }">
      <!-- Semáforo Criptográfico -->
      <div class="p-5 ${bannerBg}">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <span class="text-3xl">${badgeIcon}</span>
            <div>
              <p class="text-xs font-mono uppercase tracking-wider opacity-85">Pasaporte AgroPass 360 · ${escapeHtml(transport)}</p>
              <h3 class="text-lg sm:text-xl font-bold tracking-tight">${badgeText}</h3>
            </div>
          </div>
          <span class="font-mono text-xs bg-white/15 px-3 py-1 rounded-full">
            ${escapeHtml(envelope.alg)}
          </span>
        </div>
        <p class="mt-2 text-xs sm:text-sm opacity-95">${escapeHtml(bannerSub)}</p>
      </div>

      <!-- Cuerpo del Pasaporte -->
      <div class="p-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div class="lg:col-span-2 space-y-4">
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2]">
              <p class="text-[#5C645E]">Entidad</p>
              <p class="mt-1 font-bold text-[#1B4332]">${escapeHtml(envelope.event.entidad_tipo)}</p>
              <p class="font-mono text-[11px] text-[#5C645E] truncate">${escapeHtml(shortHash(envelope.event.entidad_id, 7))}</p>
            </div>
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2]">
              <p class="text-[#5C645E]">Categoría</p>
              <p class="mt-1 font-bold text-[#7F4F24]">${escapeHtml(envelope.event.categoria_evento)}</p>
              <p class="font-mono text-[11px] text-[#5C645E]">Seq #${envelope.event.seq}</p>
            </div>
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2]">
              <p class="text-[#5C645E]">Emisor Certificado</p>
              <p class="mt-1 font-bold text-[#1F2421] truncate">${escapeHtml(envelope.delegation_cert.payload.titular_nombre)}</p>
              <p class="font-mono text-[11px] text-[#2D6A4F]">${escapeHtml(envelope.delegation_cert.payload.rol)} · ${escapeHtml(envelope.delegation_cert.payload.codigo_estado)}</p>
            </div>
          </div>

          <div class="p-4 rounded-xl bg-[#FCFBF8] border border-[#E2DDD2] text-sm">
            <p class="text-xs uppercase font-semibold text-[#5C645E]">Detalle del Evento</p>
            <p class="mt-1 font-medium text-[#1F2421]">${escapeHtml(envelope.event.descripcion)}</p>
            ${
              envelope.event.producto_aplicado
                ? `<p class="mt-1.5 text-xs text-[#7F4F24]">Producto: <strong>${escapeHtml(envelope.event.producto_aplicado)}</strong> ${envelope.event.dosis ? `· Dosis: ${escapeHtml(envelope.event.dosis)}` : ''} · Retiro: ${envelope.event.dias_retiro} días</p>`
                : ''
            }
          </div>

          <!-- Lista de Chequeo Criptográfico -->
          <div class="p-4 rounded-xl bg-white border border-[#E2DDD2]">
            <p class="text-xs font-bold uppercase tracking-wide text-[#1B4332] mb-2">Auditoría Criptográfica Offline</p>
            ${checkRow('1. Raíz Nacional → Certificado Delegado', verification.checks.rootCertValid, verification.checks.rootCertValid ? 'Firma Raíz OK' : 'Inválida')}
            ${checkRow('2. Vigencia del Certificado', verification.checks.certNotExpired, envelope.delegation_cert.payload.expires_at.slice(0, 10))}
            ${checkRow('3. Delegado → Firma Hardware', verification.checks.eventSignatureValid, shortHash(envelope.firma_hardware, 8))}
            ${checkRow('4. Integridad SHA-256 (Hash-Chain)', verification.checks.eventHashValid, shortHash(envelope.event_hash, 8))}
            ${checkRow(
              '5. Vinculación UID Físico NFC',
              verification.checks.nfcUidValid,
              transport === 'NFC'
                ? `Chip: ${physicalNfcUid ?? 'N/A'} / Firmado: ${envelope.event.nfc_uid ?? 'null'}`
                : 'Modo QR (sin chip NFC)',
            )}
            ${checkRow(
              '6. Evidencia Fotográfica (foto_sha256)',
              verification.checks.fotoHashValid && lastPhotoVerifiedLocal !== false,
              envelope.event.foto_sha256
                ? lastPhotoVerifiedLocal === true
                  ? `WebP local verificado (${shortHash(envelope.event.foto_sha256, 6)})`
                  : `Hash sellado (${shortHash(envelope.event.foto_sha256, 6)})`
                : 'Sin foto adjunta',
            )}
          </div>
        </div>

        <!-- Columna de Evidencia Visual -->
        <div class="space-y-3">
          <div class="p-4 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] h-full flex flex-col justify-between">
            <div>
              <p class="text-xs font-bold uppercase tracking-wide text-[#7F4F24]">Evidencia Fotográfica</p>
              ${
                lastPhotoPreviewUrl
                  ? `<img src="${lastPhotoPreviewUrl}" alt="Evidencia WebP verificada" class="mt-3 w-full h-48 object-cover rounded-xl border border-[#D5CEC0]" />
                     <p class="mt-2 text-xs font-mono ${lastPhotoVerifiedLocal ? 'text-[#1B4332]' : 'text-red-700'}">
                       ${lastPhotoVerifiedLocal ? '✔ SHA-256 binario coincide con el QR/NFC' : '✖ Binario alterado'}
                     </p>`
                  : `<div class="mt-3 h-40 rounded-xl border border-dashed border-[#D5CEC0] flex items-center justify-center text-xs text-[#5C645E] text-center p-4 bg-white">
                       ${
                         envelope.event.foto_sha256
                           ? `Hash foto_sha256 sellado en firma:<br/><span class="font-mono mt-1 block">${escapeHtml(shortHash(envelope.event.foto_sha256, 8))}</span>`
                           : 'Este evento no incluye fotografía.'
                       }
                     </div>`
              }
            </div>
            <div class="mt-4 pt-3 border-t border-[#E2DDD2] text-[11px] font-mono text-[#5C645E] space-y-1">
              <p>Event ID: ${escapeHtml(shortHash(envelope.event.event_id, 8))}</p>
              <p>Prev Hash: ${escapeHtml(shortHash(envelope.event.prev_hash, 8))}</p>
              <p>Fecha: ${escapeHtml(envelope.event.fecha_evento.slice(0, 19).replace('T', ' '))}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

interface SharedGuideInboxItem {
  id: string;
  passport_id: string;
  passport_tipo: string;
  passport_title: string;
  passport_subtitle: string | null;
  public_url: string;
  sender_name: string;
  sender_email: string;
  note: string | null;
  status: string;
  created_at: string;
}

export async function renderAuditoriaView(container: HTMLElement): Promise<void> {
  const nfcDiag = getWebNfcDiagnostics();
  const nfcSupported = isWebNfcSupported();
  const initialPayload = appState.pendingAuditPayload;

  container.innerHTML = `
    <div class="space-y-6">
      <section class="agro-card p-5 sm:p-6">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <span class="text-xs font-semibold uppercase tracking-wider text-[#7F4F24] bg-[#F5ECE3] px-3 py-1 rounded-full">
              Modo Inspector / Comprador · 100 % Offline
            </span>
            <h2 class="mt-2 text-2xl font-bold text-[#1B4332]">Verificación y Auditoría Híbrida</h2>
            <p class="text-sm text-[#5C645E]">Valida certificados Mini-PKI, firmas hardware, clonación de chips NFC y evidencia fotográfica sin internet.</p>
          </div>
        </div>

        <!-- Botones Táctiles de Alto Contraste -->
        <div class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            id="btn-scan-nfc"
            class="flex items-center justify-center gap-3 p-4 rounded-2xl font-bold text-base transition cursor-pointer ${
              nfcSupported
                ? 'bg-[#1B4332] hover:bg-[#2D6A4F] text-white shadow-sm'
                : 'bg-[#ECE7DC] text-[#5C645E] border border-[#D5CEC0]'
            }"
          >
            <span class="text-2xl">📡</span>
            <div class="text-left">
              <div>Acercar Chip / Crotal NFC</div>
              <div class="text-xs font-normal opacity-85">
                ${
                  nfcSupported
                    ? 'Web NFC físico detectado (anti-clonación UID + URL)'
                    : escapeHtml(nfcDiag.reason ?? 'No detectado en este navegador (usa QR o bandeja directa)')
                }
              </div>
            </div>
          </button>

          <button
            type="button"
            id="btn-scan-qr"
            class="flex items-center justify-center gap-3 p-4 rounded-2xl bg-[#7F4F24] hover:bg-[#6B411D] text-white font-bold text-base shadow-sm transition cursor-pointer"
          >
            <span class="text-2xl">📷</span>
            <div class="text-left">
              <div id="btn-scan-qr-label">Escanear QR con Cámara</div>
              <div class="text-xs font-normal opacity-85">Lee QR offline AP360.1 o guías públicas</div>
            </div>
          </button>
        </div>

        <!-- Estado Activo de Lectura NFC con Cancelar y Timeout 15s -->
        <div id="audit-nfc-live-box" class="hidden mt-4 p-4 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <span id="audit-nfc-live-icon" class="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-xl animate-pulse shrink-0">📡</span>
            <div class="min-w-0">
              <p id="audit-nfc-live-msg" class="text-xs sm:text-sm font-bold text-[#143022]">
                Acerque la etiqueta / crotal NFC a la parte trasera del teléfono... Esperando lectura
              </p>
              <p id="audit-nfc-live-sub" class="text-[11px] font-mono text-[#2D6A4F]">
                Web NFC lee chips físicos NTAG213/215 (no transferencia teléfono-a-teléfono). Tiempo máx: 15 s
              </p>
            </div>
          </div>
          <button type="button" id="btn-cancel-audit-nfc" class="px-3.5 py-2 rounded-xl bg-white border border-stone-300 text-xs font-bold text-[#143022] hover:bg-stone-100 shrink-0 cursor-pointer">
            Cancelar
          </button>
        </div>

        <!-- Contenedor Cámara QR -->
        <div id="qr-reader-wrapper" class="hidden mt-4 p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2]">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-bold uppercase text-[#1B4332]">Cámara Activa — Apunta al Código QR</span>
            <button type="button" id="btn-stop-qr" class="text-xs font-semibold text-red-700 hover:underline cursor-pointer">Detener cámara</button>
          </div>
          <div id="agropass-qr-reader" class="w-full max-w-sm mx-auto rounded-xl overflow-hidden"></div>
        </div>

        <!-- Pegado Rápido para Demo en Laptop -->
        <div class="mt-5 pt-5 border-t border-[#E2DDD2]">
          <label for="audit-payload-input" class="block text-xs font-bold uppercase tracking-wide text-[#5C645E] mb-2">
            Pegado Rápido de Payload Compacto (<span class="font-mono">AP360.1...</span>) — Ideal para demostración en laptop
          </label>
          <textarea
            id="audit-payload-input"
            rows="3"
            class="agro-input font-mono text-xs"
            placeholder="Pega aquí un payload firmado AP360.1... emitido desde el módulo de Registro..."
          >${escapeHtml(initialPayload)}</textarea>

          <div class="mt-3 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
            <button type="button" id="btn-verify-payload" class="agro-btn-primary w-full sm:w-auto">
              <span>🛡️ Verificar Offline</span>
            </button>
            <button type="button" id="btn-simulate-clone" class="agro-btn-amber w-full sm:w-auto">
              <span>🚨 Simular Clonación NFC (UID alterado)</span>
            </button>
            <button type="button" id="btn-simulate-tamper" class="agro-btn-secondary w-full sm:w-auto">
              <span>⚠️ Simular Payload Adulterado</span>
            </button>
          </div>
        </div>
      </section>

      <!-- Resultado de Auditoría -->
      <section id="audit-result-slot">
        ${renderResultCard()}
      </section>

      <!-- Bandeja Directa de Guías Compartidas por Otros Usuarios -->
      <section id="audit-shared-guides-slot" class="agro-card p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-[#1B4332]">📥 Guías Recibidas de Otros Usuarios</h3>
            <p class="text-xs text-[#5C645E]">Pasaportes enviados directamente a tu cuenta sin requerir chip NFC físico.</p>
          </div>
          <button type="button" id="btn-refresh-audit-guides" class="px-3 py-1.5 rounded-xl bg-white border border-stone-200 text-xs font-bold text-[#1B4332] hover:bg-emerald-50 cursor-pointer">
            ↻ Actualizar
          </button>
        </div>
        <div id="audit-shared-guides-list" class="text-xs text-[#5C645E]">
          ${appState.currentSession?.credentialId ? 'Cargando guías compartidas...' : 'Inicia sesión para recibir guías directas de otros usuarios.'}
        </div>
      </section>
    </div>
  `;

  const payloadInput = container.querySelector<HTMLTextAreaElement>('#audit-payload-input');
  const resultSlot = container.querySelector<HTMLElement>('#audit-result-slot');
  const qrWrapper = container.querySelector<HTMLElement>('#qr-reader-wrapper');
  const btnScanQrLabel = container.querySelector<HTMLElement>('#btn-scan-qr-label');

  const updateResultSlot = (): void => {
    if (resultSlot) {
      resultSlot.innerHTML = renderResultCard();
    }
  };

  const runPayloadVerification = async (
    raw: string,
    overrideOpts?: { transport?: 'NFC' | 'QR'; physicalNfcUid?: string | null },
  ): Promise<void> => {
    const trimmed = raw.trim();
    if (!trimmed) {
      pushToast('Pega un payload AP360.1... primero para auditar.', 'warning');
      return;
    }
    try {
      const res = await verifyRawPayloadOffline(trimmed, appState.rootPublicKeySpki, {
        transport: overrideOpts?.transport ?? 'QR',
        physicalNfcUid: overrideOpts?.physicalNfcUid,
      });
      await inspectVerificationResult(res);
      updateResultSlot();
      if (res.isClonedTag) {
        pushToast('🚨 ALERTA CRÍTICA: Etiqueta NFC clonada detectada.', 'error');
      } else if (res.verification.valid) {
        pushToast('✅ Pasaporte auténtico verificado offline.', 'success');
      } else {
        pushToast('⛔ Pasaporte adulterado o firma inválida.', 'error');
      }
    } catch (err) {
      pushToast(`Error al decodificar payload: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  // Auto-verificar si venimos desde el botón "Auditar" de otro módulo
  if (initialPayload) {
    appState.pendingAuditPayload = '';
    void runPayloadVerification(initialPayload);
  }

  container.querySelector('#btn-verify-payload')?.addEventListener('click', () => {
    void runPayloadVerification(payloadInput?.value ?? '');
  });

  container.querySelector('#btn-simulate-clone')?.addEventListener('click', () => {
    void runPayloadVerification(payloadInput?.value ?? '', {
      transport: 'NFC',
      physicalNfcUid: 'DE:AD:BE:EF:99:88:77',
    });
  });

  container.querySelector('#btn-simulate-tamper')?.addEventListener('click', () => {
    const raw = (payloadInput?.value ?? '').trim();
    if (!raw) {
      pushToast('Pega un payload primero para simular adulteración.', 'warning');
      return;
    }
    try {
      // Altera un carácter de la firma/payload para demostrar rechazo criptográfico inmediato
      const mid = Math.max(10, Math.floor(raw.length / 2));
      const flippedChar = raw[mid] === 'A' ? 'B' : 'A';
      const tampered = raw.slice(0, mid) + flippedChar + raw.slice(mid + 1);
      void runPayloadVerification(tampered);
    } catch {
      pushToast('No se pudo adulterar el payload.', 'error');
    }
  });

  const nfcLiveBox = container.querySelector<HTMLElement>('#audit-nfc-live-box');
  const nfcLiveIcon = container.querySelector<HTMLElement>('#audit-nfc-live-icon');
  const nfcLiveMsg = container.querySelector<HTMLElement>('#audit-nfc-live-msg');
  const nfcLiveSub = container.querySelector<HTMLElement>('#audit-nfc-live-sub');
  const btnCancelAuditNfc = container.querySelector<HTMLButtonElement>('#btn-cancel-audit-nfc');

  btnCancelAuditNfc?.addEventListener('click', () => {
    if (activeNfcController) {
      activeNfcController.abort();
      activeNfcController = null;
    }
    nfcLiveBox?.classList.add('hidden');
    pushToast('Escaneo NFC cancelado.', 'info');
  });

  container.querySelector('#btn-scan-nfc')?.addEventListener('click', async () => {
    if (!nfcSupported) {
      const reason =
        nfcDiag.reason ||
        'Web NFC requiere Chrome en Android con HTTPS y NFC activo. Usa Escanear QR o Guías Recibidas.';
      if (nfcLiveBox && nfcLiveMsg && nfcLiveSub && nfcLiveIcon) {
        nfcLiveBox.classList.remove('hidden');
        nfcLiveIcon.classList.remove('animate-pulse');
        nfcLiveIcon.textContent = '⚠️';
        nfcLiveMsg.textContent = reason;
        nfcLiveSub.textContent = 'Respaldo activo: usa "Escanear QR con Cámara" o la bandeja de Guías Recibidas.';
      }
      pushToast(reason, 'warning', 4500);
      return;
    }

    await cleanupAuditoriaResources();
    const controller = new AbortController();
    activeNfcController = controller;
    let remainingSec = 15;
    let timerId: ReturnType<typeof setInterval> | null = null;

    if (nfcLiveBox && nfcLiveMsg && nfcLiveSub && nfcLiveIcon) {
      nfcLiveBox.classList.remove('hidden');
      nfcLiveIcon.className = 'w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center text-xl animate-pulse shrink-0';
      nfcLiveIcon.textContent = '📡';
      nfcLiveMsg.textContent = 'Acerque la etiqueta / crotal NFC a la parte trasera del teléfono... Esperando lectura';
      nfcLiveSub.textContent = 'Tiempo restante: 15 s (solo chips NFC físicos, no teléfono a teléfono)';
      timerId = setInterval(() => {
        remainingSec -= 1;
        if (nfcLiveSub && remainingSec >= 0) {
          nfcLiveSub.textContent = `Tiempo restante: ${remainingSec} s · Mantén el chip NFC inmóvil detrás del teléfono`;
        }
      }, 1000);
    }

    try {
      const scanOutcome = await scanNfcTagFlexible(appState.rootPublicKeySpki, {
        signal: controller.signal,
        timeoutMs: 15_000,
      });

      if (timerId) clearInterval(timerId);

      if (scanOutcome.kind === 'PAYLOAD') {
        const res = scanOutcome.result;
        await inspectVerificationResult(res);
        if (payloadInput) payloadInput.value = res.rawPayload;
        updateResultSlot();
        if (nfcLiveIcon && nfcLiveMsg && nfcLiveSub) {
          nfcLiveIcon.classList.remove('animate-pulse');
          nfcLiveIcon.textContent = res.isClonedTag ? '🚨' : res.verification.valid ? '✅' : '⛔';
          nfcLiveMsg.textContent = res.isClonedTag
            ? 'ALERTA: Etiqueta NFC clonada detectada'
            : res.verification.valid
              ? 'Chip NFC leído y verificado correctamente (offline)'
              : 'Chip NFC leído con firma inválida';
          nfcLiveSub.textContent = `UID físico: ${res.physicalNfcUid ?? 'N/D'}`;
        }
        pushToast(
          res.isClonedTag
            ? '🚨 ALERTA: Etiqueta NFC clonada detectada.'
            : res.verification.valid
              ? '✅ Tag NFC auténtico verificado offline.'
              : '⛔ Firma inválida en tag NFC.',
          res.verification.valid && !res.isClonedTag ? 'success' : 'error',
        );
      } else {
        if (nfcLiveIcon && nfcLiveMsg && nfcLiveSub) {
          nfcLiveIcon.classList.remove('animate-pulse');
          nfcLiveIcon.textContent = '✅';
          nfcLiveMsg.textContent = 'Enlace público de pasaporte leído desde chip NFC';
          nfcLiveSub.textContent = scanOutcome.url;
        }
        pushToast('Etiqueta NFC leída correctamente. Abriendo guía…', 'success');
        window.location.assign(scanOutcome.url);
      }
    } catch (err) {
      if (timerId) clearInterval(timerId);
      const errMsg = err instanceof Error ? err.message : String(err);
      if (nfcLiveIcon && nfcLiveMsg && nfcLiveSub) {
        nfcLiveIcon.classList.remove('animate-pulse');
        nfcLiveIcon.textContent = '⚠️';
        nfcLiveMsg.textContent = errMsg;
        nfcLiveSub.textContent = 'Puedes reintentar acercando un chip NTAG o usar Escanear QR / Guías Recibidas.';
      }
      pushToast(`NFC: ${errMsg}`, 'warning', 4500);
    } finally {
      if (timerId) clearInterval(timerId);
      activeNfcController = null;
    }
  });

  const stopCamera = async (): Promise<void> => {
    await cleanupAuditoriaResources();
    qrWrapper?.classList.add('hidden');
    if (btnScanQrLabel) btnScanQrLabel.textContent = 'Escanear QR con Cámara';
  };

  container.querySelector('#btn-stop-qr')?.addEventListener('click', () => {
    void stopCamera();
  });

  container.querySelector('#btn-scan-qr')?.addEventListener('click', async () => {
    if (activeQrStop) {
      await stopCamera();
      return;
    }
    qrWrapper?.classList.remove('hidden');
    if (btnScanQrLabel) btnScanQrLabel.textContent = 'Detener Cámara QR';

    try {
      const handle = await startQrScannerAndVerify({
        elementId: 'agropass-qr-reader',
        trustedRootPublicKeySpki: appState.rootPublicKeySpki,
        onVerified: (res) => {
          void (async () => {
            await inspectVerificationResult(res);
            if (payloadInput) payloadInput.value = res.rawPayload;
            updateResultSlot();
            await stopCamera();
            pushToast(
              res.verification.valid
                ? '✅ Código QR auténtico verificado offline.'
                : '⛔ Código QR adulterado o inválido.',
              res.verification.valid ? 'success' : 'error',
            );
          })();
        },
        onUrlDetected: (url) => {
          void (async () => {
            await stopCamera();
            pushToast('Código QR de pasaporte leído correctamente. Abriendo guía…', 'success');
            window.location.assign(url);
          })();
        },
        onParseError: (err) => {
          pushToast(`QR no reconocido: ${err.message}`, 'warning');
        },
      });
      activeQrStop = handle.stop;
    } catch (err) {
      await stopCamera();
      pushToast(
        `No se pudo iniciar la cámara: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  });

  const loadSharedGuides = async (): Promise<void> => {
    const listEl = container.querySelector<HTMLElement>('#audit-shared-guides-list');
    const session = appState.currentSession;
    if (!listEl || !session?.credentialId) return;
    try {
      const resp = await fetch('/api/ordenes?guides=1', {
        headers: buildAuthHeaders(session),
      });
      const data = (await resp.json()) as { ok?: boolean; received?: SharedGuideInboxItem[]; error?: string };
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      const guides = Array.isArray(data.received) ? data.received : [];
      if (guides.length === 0) {
        listEl.innerHTML = `<p class="text-xs text-[#5C645E] py-3">No tienes guías enviadas por otros usuarios todavía.</p>`;
        return;
      }
      listEl.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${guides
            .map(
              (g) => `
            <div class="p-3.5 rounded-2xl border ${g.status === 'UNREAD' ? 'border-[#1B4332]/40 bg-emerald-50/50' : 'border-stone-200 bg-white'} space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${g.status === 'UNREAD' ? 'bg-[#1B4332] text-white' : 'bg-stone-100 text-stone-700'}">
                  ${g.status === 'UNREAD' ? 'Nueva Guía' : 'Vista'}
                </span>
                <span class="text-[10px] text-[#5C645E]">${new Date(g.created_at).toLocaleString('es-VE')}</span>
              </div>
              <p class="font-bold text-sm text-[#143022] truncate">${escapeHtml(g.passport_title)}</p>
              ${g.passport_subtitle ? `<p class="text-xs text-[#5C645E] truncate">${escapeHtml(g.passport_subtitle)}</p>` : ''}
              <p class="text-[11px] text-[#1B4332]">Enviada por: <strong>${escapeHtml(g.sender_name)}</strong> (${escapeHtml(g.sender_email)})</p>
              ${g.note ? `<p class="text-[11px] italic text-[#5C645E] bg-white/80 p-2 rounded-lg border border-stone-200">“${escapeHtml(g.note)}”</p>` : ''}
              <div class="flex flex-wrap items-center gap-2 pt-1">
                <a href="${escapeHtml(g.public_url)}" data-open-shared-guide="${escapeHtml(g.id)}" class="px-3 py-1.5 rounded-xl bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-bold">
                  🔍 Abrir Guía / Pasaporte
                </a>
                ${
                  g.status === 'UNREAD'
                    ? `<button type="button" data-mark-guide-read="${escapeHtml(g.id)}" class="px-2.5 py-1.5 rounded-xl bg-white border border-stone-300 text-xs font-semibold text-[#143022] cursor-pointer">
                        ✓ Marcar vista
                      </button>`
                    : ''
                }
              </div>
            </div>
          `,
            )
            .join('')}
        </div>
      `;

      listEl.querySelectorAll<HTMLButtonElement>('[data-mark-guide-read]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const guideId = btn.dataset.markGuideRead;
          if (!guideId) return;
          await fetch('/api/ordenes', {
            method: 'POST',
            headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'mark_guide_opened', guide_id: guideId }),
          });
          void loadSharedGuides();
        });
      });

      listEl.querySelectorAll<HTMLAnchorElement>('[data-open-shared-guide]').forEach((lnk) => {
        lnk.addEventListener('click', () => {
          const guideId = lnk.dataset.openSharedGuide;
          if (!guideId) return;
          void fetch('/api/ordenes', {
            method: 'POST',
            headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'mark_guide_opened', guide_id: guideId }),
          });
        });
      });
    } catch (err) {
      listEl.innerHTML = `<p class="text-xs text-rose-700">${escapeHtml(err instanceof Error ? err.message : 'Error cargando guías.')}</p>`;
    }
  };

  container.querySelector('#btn-refresh-audit-guides')?.addEventListener('click', () => {
    void loadSharedGuides();
  });
  void loadSharedGuides();
}
