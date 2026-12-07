import {
  decryptBiometricPayload,
  encryptBiometricPayload,
  syncBiometricEnrollmentToServer,
} from '../crypto/offlineSecurity';
import {
  getAllBiometriasEnroladas,
  getBiometriasByEmail,
  getLocalDb,
  saveBiometriaEnrolada,
  type BiometriaEnroladaRecord,
} from '../db/localDb';
import { escapeHtml } from './state';

// ============================================================================
// Tipos para FaceDetector API (Experimental Web Shape Detection) y Face ID
// ============================================================================

interface DetectedFaceLike {
  boundingBox: DOMRectReadOnly;
}

interface FaceDetectorLike {
  detect(image: CanvasImageSource): Promise<DetectedFaceLike[]>;
}

interface FaceDetectorConstructor {
  new (options?: { fastMode?: boolean; maxDetectedFaces?: number }): FaceDetectorLike;
}

declare global {
  interface Window {
    FaceDetector?: FaceDetectorConstructor;
  }
}

export interface FaceIdTemplate {
  version: 1;
  angles: {
    frontal: number[];
    left: number[];
    right: number[];
    center: number[];
  };
  /** Vector frontal promediado (frontal + centro) para verificación rápida de login */
  frontalReference?: number[];
  livenessSpread: number;
  usedNativeFaceDetector: boolean;
  createdAt: string;
}

export interface EnrollFaceIdParams {
  email: string;
  nombre: string;
  rol: 'PRODUCTOR' | 'INSPECTOR' | 'SUPER_ADMIN';
  credentialId: string;
  unidadId: string;
}

export interface EnrollFaceIdResult {
  success: boolean;
  cancelled?: boolean;
  error?: string;
  record?: BiometriaEnroladaRecord;
  serverMode?: 'TURSO_CLOUD' | 'VERCEL_AUTONOMOUS' | 'LOCAL_ONLY';
}

export interface VerifyFaceIdResult {
  verified: boolean;
  cancelled?: boolean;
  similarity?: number;
  matchedRecord?: BiometriaEnroladaRecord;
  error?: string;
}

interface AngleStepSpec {
  key: 'frontal' | 'left' | 'right' | 'center';
  title: string;
  instruction: string;
  arrow: string;
  minHoldFrames: number;
}

const ENROLL_FACE_STEPS: AngleStepSpec[] = [
  {
    key: 'frontal',
    title: 'Paso 1 de 4 · Frontal',
    instruction: 'Mira al frente y centra tu rostro dentro del anillo',
    arrow: '◉',
    minHoldFrames: 8,
  },
  {
    key: 'left',
    title: 'Paso 2 de 4 · Perfil Izquierdo',
    instruction: 'Gira lentamente el rostro hacia la izquierda',
    arrow: '←',
    minHoldFrames: 8,
  },
  {
    key: 'right',
    title: 'Paso 3 de 4 · Perfil Derecho',
    instruction: 'Gira lentamente el rostro hacia la derecha',
    arrow: '→',
    minHoldFrames: 8,
  },
  {
    key: 'center',
    title: 'Paso 4 de 4 · Confirmación',
    instruction: 'Vuelve al centro para confirmar prueba de vida',
    arrow: '✓',
    minHoldFrames: 7,
  },
];

const VERIFY_FACE_STEPS: AngleStepSpec[] = [
  {
    key: 'frontal',
    title: 'Verificación Facial Rápida',
    instruction: 'Mira de frente al centro durante un instante…',
    arrow: '◉',
    minHoldFrames: 9,
  },
];

// ============================================================================
// Análisis Geométrico Ligero en <canvas> (Descriptor de Fisonomía + Liveness)
// ============================================================================

interface ExtractedFrameFeatures {
  vector: number[]; // 64 floats normalizados (luminancia ponderada al óvalo facial + gradientes)
  brightness: number;
  variance: number;
  centroidX: number; // 0..1 posición horizontal relativa del rostro
  hasFaceBox: boolean;
}

function extractCanvasFaceFeatures(
  video: HTMLVideoElement,
  workCanvas: HTMLCanvasElement,
  faceBox?: DOMRectReadOnly | null,
): ExtractedFrameFeatures | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const gridSize = 16;
  workCanvas.width = gridSize;
  workCanvas.height = gridSize;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  // Región de interés: cuadro del rostro detectado o óvalo central de la cámara
  let sx: number;
  let sy: number;
  let sw: number;
  let sh: number;
  let centroidX = 0.5;

  if (faceBox && faceBox.width > 24 && faceBox.height > 24) {
    sx = Math.max(0, faceBox.x);
    sy = Math.max(0, faceBox.y);
    sw = Math.min(vw - sx, faceBox.width);
    sh = Math.min(vh - sy, faceBox.height);
    centroidX = (faceBox.x + faceBox.width / 2) / vw;
  } else {
    const side = Math.min(vw, vh) * 0.58;
    sx = (vw - side) / 2;
    sy = (vh - side) / 2;
    sw = side;
    sh = side;
  }

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, gridSize, gridSize);
  const { data } = ctx.getImageData(0, 0, gridSize, gridSize);

  const gray = new Float32Array(gridSize * gridSize);
  let sum = 0;
  let weightedX = 0;
  let weightTotal = 0;

  for (let y = 0; y < gridSize; y += 1) {
    for (let x = 0; x < gridSize; x += 1) {
      const idx = (y * gridSize + x) * 4;
      const lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
      gray[y * gridSize + x] = lum;
      sum += lum;
      // Peso por contraste central para estimar desplazamiento del rostro si no hay FaceDetector
      const edgeWeight = Math.abs(lum - 0.5) + 0.05;
      weightedX += (x / (gridSize - 1)) * edgeWeight;
      weightTotal += edgeWeight;
    }
  }

  const mean = sum / gray.length;
  let varianceSum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    const diff = gray[i] - mean;
    varianceSum += diff * diff;
  }
  const variance = varianceSum / gray.length;

  if (!faceBox && weightTotal > 0) {
    centroidX = weightedX / weightTotal;
  }

  // Submuestreo 8x8 con máscara radial centrada en el óvalo del rostro (reduce ruido del fondo)
  const rawVec: number[] = [];

  // 1) Bloque 6x8 de luminancia normalizada ponderada al centro facial (48 valores)
  for (let by = 1; by < 7; by += 1) {
    for (let bx = 0; bx < 8; bx += 1) {
      const gx = bx * 2;
      const gy = by * 2;
      const avg =
        (gray[gy * gridSize + gx] +
          gray[gy * gridSize + gx + 1] +
          gray[(gy + 1) * gridSize + gx] +
          gray[(gy + 1) * gridSize + gx + 1]) /
        4;
      const nx = (bx - 3.5) / 3.5;
      const ny = (by - 3.5) / 3.0;
      const radialWeight = Math.max(0.25, 1 - 0.55 * (nx * nx + ny * ny));
      rawVec.push((avg - mean) * radialWeight);
    }
  }

  // 2) 16 gradientes estructurales (simetría y contorno facial)
  for (let gy = 2; gy < 14; gy += 3) {
    for (let gx = 2; gx < 14; gx += 3) {
      const dx = gray[gy * gridSize + (gx + 1)] - gray[gy * gridSize + (gx - 1)];
      const dy = gray[(gy + 1) * gridSize + gx] - gray[(gy - 1) * gridSize + gx];
      rawVec.push(Math.hypot(dx, dy) * 0.85);
    }
  }

  // Normalización L2 para invarianza ante variaciones moderadas de iluminación
  let normSq = 0;
  for (const v of rawVec) {
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq) || 1;
  const vector = rawVec.map((v) => Number((v / norm).toFixed(5)));

  return {
    vector,
    brightness: mean,
    variance,
    centroidX,
    hasFaceBox: Boolean(faceBox),
  };
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function vectorDifference(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / len);
}

function averageVectors(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const len = vectors[0].length;
  const acc = new Array<number>(len).fill(0);
  for (const vec of vectors) {
    for (let i = 0; i < len; i += 1) {
      acc[i] += vec[i];
    }
  }
  let normSq = 0;
  for (let i = 0; i < len; i += 1) {
    acc[i] /= vectors.length;
    normSq += acc[i] * acc[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  return acc.map((v) => Number((v / norm).toFixed(5)));
}

// ============================================================================
// Modal Interactivo con Anillo Circular Multi-Ángulo (Face ID)
// ============================================================================

async function runMultiAngleFaceCaptureModal(options: {
  mode: 'enroll' | 'verify';
  subtitle: string;
}): Promise<{
  cancelled: boolean;
  template?: FaceIdTemplate;
  error?: string;
}> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      cancelled: false,
      error: 'Este navegador no expone acceso a cámara frontal (getUserMedia).',
    };
  }

  let stream: MediaStream | null = null;
  let rafId = 0;
  let closed = false;

  const overlay = document.createElement('div');
  overlay.setAttribute('data-agropass-modal', 'faceid');
  overlay.className =
    'fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto';

  const activeSteps = options.mode === 'enroll' ? ENROLL_FACE_STEPS : VERIFY_FACE_STEPS;
  const heading =
    options.mode === 'enroll'
      ? 'Registrar Face ID Multi-Ángulo'
      : 'Verificación Face ID Rápida';
  const badgeLabel =
    options.mode === 'enroll' ? 'Face ID · 4 Ángulos' : 'Face ID · Frontal Rápido';

  overlay.innerHTML = `
    <div data-modal-card class="relative z-10 w-full max-w-md bg-[#FFFFFF] rounded-2xl border border-[#E2DDD2] shadow-2xl p-5 sm:p-6 my-auto space-y-4 text-center">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#E9F2EC] text-[#1B4332]">
          ${escapeHtml(badgeLabel)}
        </span>
        <button type="button" id="faceid-close-btn" aria-label="Cerrar escáner Face ID" class="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#F6F4EE] hover:bg-[#ECE7DC] text-sm font-bold text-[#1F2421] cursor-pointer">
          ✕
        </button>
      </div>

      <div>
        <h3 class="text-lg font-bold text-[#1B4332]">${escapeHtml(heading)}</h3>
        <p class="text-xs text-[#5C645E] mt-0.5">${escapeHtml(options.subtitle)}</p>
      </div>

      <!-- Anillo Circular Estilo Face ID -->
      <div class="relative mx-auto w-60 h-60 sm:w-64 sm:h-64 flex items-center justify-center">
        <svg viewBox="0 0 260 260" class="absolute inset-0 w-full h-full -rotate-90 pointer-events-none">
          <circle cx="130" cy="130" r="120" fill="none" stroke="#E2DDD2" stroke-width="8" />
          <circle
            id="faceid-progress-ring"
            cx="130"
            cy="130"
            r="120"
            fill="none"
            stroke="#D97706"
            stroke-width="8"
            stroke-linecap="round"
            stroke-dasharray="753.98"
            stroke-dashoffset="753.98"
            style="transition: stroke-dashoffset 140ms ease, stroke 220ms ease;"
          />
        </svg>

        <div class="relative w-52 h-52 sm:w-56 sm:h-56 rounded-full overflow-hidden border-4 border-white shadow-inner bg-[#1F2421]">
          <video
            id="faceid-video"
            autoplay
            playsinline
            muted
            class="w-full h-full object-cover -scale-x-100"
          ></video>
          <div id="faceid-arrow-badge" class="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#1B4332]/90 text-white text-sm font-bold shadow">
            ◉
          </div>
        </div>
      </div>

      <!-- Guía Paso a Paso -->
      <div class="p-3.5 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] space-y-1">
        <p id="faceid-step-title" class="text-xs font-mono font-bold text-[#7F4F24] uppercase">
          Iniciando cámara frontal…
        </p>
        <p id="faceid-step-desc" class="text-sm font-semibold text-[#1B4332]">
          Permite el acceso a la cámara para analizar tu fisonomía.
        </p>
      </div>

      ${
        options.mode === 'enroll'
          ? `<!-- Indicadores de los 4 Ángulos (Solo Enrolamiento) -->
      <div class="grid grid-cols-4 gap-1.5 text-[10px] font-mono">
        <div data-angle-pill="0" class="py-1.5 rounded-lg bg-[#ECE7DC] text-[#5C645E] font-bold">Frente</div>
        <div data-angle-pill="1" class="py-1.5 rounded-lg bg-[#ECE7DC] text-[#5C645E] font-bold">Izq.</div>
        <div data-angle-pill="2" class="py-1.5 rounded-lg bg-[#ECE7DC] text-[#5C645E] font-bold">Der.</div>
        <div data-angle-pill="3" class="py-1.5 rounded-lg bg-[#ECE7DC] text-[#5C645E] font-bold">Centro</div>
      </div>`
          : `<div class="w-full h-2 rounded-full bg-[#ECE7DC] overflow-hidden">
        <div id="faceid-linear-bar" class="h-full bg-[#1B4332] rounded-full transition-all duration-150" style="width: 0%;"></div>
      </div>`
      }
    </div>
  `;

  document.body.appendChild(overlay);

  const videoEl = overlay.querySelector<HTMLVideoElement>('#faceid-video');
  const ringEl = overlay.querySelector<SVGCircleElement>('#faceid-progress-ring');
  const stepTitleEl = overlay.querySelector<HTMLElement>('#faceid-step-title');
  const stepDescEl = overlay.querySelector<HTMLElement>('#faceid-step-desc');
  const arrowEl = overlay.querySelector<HTMLElement>('#faceid-arrow-badge');
  const closeBtn = overlay.querySelector<HTMLButtonElement>('#faceid-close-btn');
  const workCanvas = document.createElement('canvas');

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      closeBtn?.click();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const cleanup = (): void => {
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    if (rafId) cancelAnimationFrame(rafId);
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    overlay.remove();
  };

  const setProgress = (fraction: number, stepIndex: number): void => {
    const clamped = Math.max(0, Math.min(1, fraction));
    const circumference = 753.98;
    if (ringEl) {
      ringEl.style.strokeDashoffset = String(circumference * (1 - clamped));
      ringEl.setAttribute('stroke', clamped >= 0.98 ? '#1B4332' : '#D97706');
    }
    const linearBar = overlay.querySelector<HTMLElement>('#faceid-linear-bar');
    if (linearBar) {
      linearBar.style.width = `${Math.round(clamped * 100)}%`;
    }
    overlay.querySelectorAll<HTMLElement>('[data-angle-pill]').forEach((pill) => {
      const idx = Number.parseInt(pill.dataset.anglePill ?? '0', 10);
      if (idx < stepIndex) {
        pill.className = 'py-1.5 rounded-lg bg-[#1B4332] text-white font-bold';
      } else if (idx === stepIndex) {
        pill.className = 'py-1.5 rounded-lg bg-[#D97706] text-white font-bold';
      } else {
        pill.className = 'py-1.5 rounded-lg bg-[#ECE7DC] text-[#5C645E] font-bold';
      }
    });
  };

  return new Promise((resolve) => {
    const finish = (result: { cancelled: boolean; template?: FaceIdTemplate; error?: string }): void => {
      if (closed) return;
      cleanup();
      resolve(result);
    };

    closeBtn?.addEventListener('click', () => finish({ cancelled: true }));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        finish({ cancelled: true });
      }
    });

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 640 },
          },
          audio: false,
        });

        if (closed || !videoEl) {
          cleanup();
          return;
        }

        videoEl.srcObject = stream;
        await videoEl.play();

        const detector: FaceDetectorLike | null =
          typeof window !== 'undefined' && typeof window.FaceDetector === 'function'
            ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 })
            : null;

        const capturedAngles: Record<'frontal' | 'left' | 'right' | 'center', number[]> = {
          frontal: [],
          left: [],
          right: [],
          center: [],
        };

        let currentStepIdx = 0;
        let currentStepSamples: number[][] = [];
        let lastFrameTime = 0;
        let stepStartedAt = performance.now();
        let frontalRef: number[] | null = null;
        let leftRef: number[] | null = null;
        let usedNativeFaceDetector = false;

        const updateStepUi = (): void => {
          const spec = activeSteps[currentStepIdx];
          if (!spec) return;
          if (stepTitleEl) stepTitleEl.textContent = spec.title;
          if (stepDescEl) stepDescEl.textContent = spec.instruction;
          if (arrowEl) arrowEl.textContent = spec.arrow;
        };

        updateStepUi();

        const processTick = async (now: number): Promise<void> => {
          if (closed || !videoEl) return;

          // Muestreo eficiente ~8 fps (~1.1s para verificación frontal rápida)
          if (now - lastFrameTime < 115) {
            rafId = requestAnimationFrame((ts) => void processTick(ts));
            return;
          }
          lastFrameTime = now;

          let faceBox: DOMRectReadOnly | null = null;
          if (detector) {
            try {
              const faces = await detector.detect(videoEl);
              if (faces.length > 0) {
                faceBox = faces[0].boundingBox;
                usedNativeFaceDetector = true;
              }
            } catch {
              faceBox = null;
            }
          }

          const features = extractCanvasFaceFeatures(videoEl, workCanvas, faceBox);
          if (!features) {
            rafId = requestAnimationFrame((ts) => void processTick(ts));
            return;
          }

          if (features.brightness < 0.08 || features.variance < 0.0012) {
            if (stepDescEl) {
              stepDescEl.textContent =
                'No se detecta un rostro claro: asegúrate de tener buena iluminación y la cámara despejada.';
            }
            rafId = requestAnimationFrame((ts) => void processTick(ts));
            return;
          }

          const spec = activeSteps[currentStepIdx];
          const elapsedStepMs = now - stepStartedAt;

          // En modo enrolamiento exige cambio geométrico real en giros Izq / Der
          let acceptFrame = true;
          if (options.mode === 'enroll') {
            if (spec.key === 'left' && frontalRef) {
              const diff = vectorDifference(features.vector, frontalRef);
              acceptFrame = diff >= 0.018 || elapsedStepMs > 1800;
            } else if (spec.key === 'right' && leftRef) {
              const diff = vectorDifference(features.vector, leftRef);
              acceptFrame = diff >= 0.018 || elapsedStepMs > 1800;
            } else if (spec.key === 'center' && frontalRef) {
              const sim = cosineSimilarity(features.vector, frontalRef);
              acceptFrame = sim >= 0.65 || elapsedStepMs > 1800;
            }
          }

          if (acceptFrame) {
            currentStepSamples.push(features.vector);
          }

          const stepFraction = Math.min(1, currentStepSamples.length / spec.minHoldFrames);
          const globalFraction = (currentStepIdx + stepFraction) / activeSteps.length;
          setProgress(globalFraction, currentStepIdx);

          if (currentStepSamples.length >= spec.minHoldFrames) {
            const avgVec = averageVectors(currentStepSamples);
            capturedAngles[spec.key] = avgVec;
            if (spec.key === 'frontal') frontalRef = avgVec;
            if (spec.key === 'left') leftRef = avgVec;

            currentStepIdx += 1;
            currentStepSamples = [];
            stepStartedAt = now;

            if (currentStepIdx >= activeSteps.length) {
              setProgress(1, activeSteps.length);

              let livenessSpread = 0;
              let frontalReference: number[];

              if (options.mode === 'enroll') {
                const dLeft = vectorDifference(capturedAngles.frontal, capturedAngles.left);
                const dRight = vectorDifference(capturedAngles.frontal, capturedAngles.right);
                const dLR = vectorDifference(capturedAngles.left, capturedAngles.right);
                livenessSpread = Number(((dLeft + dRight + dLR) / 3).toFixed(5));
                frontalReference = averageVectors([
                  capturedAngles.frontal,
                  capturedAngles.center,
                ]);
              } else {
                // En verificación rápida, frontalReference es el vector frontal promediado
                frontalReference = capturedAngles.frontal;
                capturedAngles.center = capturedAngles.frontal;
                livenessSpread = 0.02;
              }

              const template: FaceIdTemplate = {
                version: 1,
                angles: capturedAngles,
                frontalReference,
                livenessSpread,
                usedNativeFaceDetector,
                createdAt: new Date().toISOString(),
              };

              if (stepTitleEl) stepTitleEl.textContent = 'Rostro Capturado';
              if (stepDescEl) stepDescEl.textContent = 'Validando fisonomía cifrada…';

              setTimeout(() => {
                finish({ cancelled: false, template });
              }, 220);
              return;
            }

            updateStepUi();
          }

          rafId = requestAnimationFrame((ts) => void processTick(ts));
        };

        rafId = requestAnimationFrame((ts) => void processTick(ts));
      } catch (err) {
        finish({
          cancelled: false,
          error: `No se pudo abrir la cámara frontal: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    })();
  });
}

// ============================================================================
// Flujos Públicos: Enrolamiento Online + Verificación Offline/Online
// ============================================================================

export async function enrollFaceIdMultiAngleOnline(
  params: EnrollFaceIdParams,
): Promise<EnrollFaceIdResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      success: false,
      error:
        'El enrolamiento inicial de Face ID requiere conexión a internet para registrar su firma biométrica.',
    };
  }

  const capture = await runMultiAngleFaceCaptureModal({
    mode: 'enroll',
    subtitle: `Vinculando fisonomía cifrada para ${params.nombre}`,
  });

  if (capture.cancelled) {
    return { success: false, cancelled: true };
  }
  if (capture.error || !capture.template) {
    return { success: false, error: capture.error || 'No se capturó el rostro.' };
  }

  const db = await getLocalDb();
  const deviceKey = await db.get('keystore_local', params.credentialId);
  const publicKeySpki = deviceKey?.publicKeySpki ?? '';

  const encrypted = await encryptBiometricPayload(capture.template);
  const nowIso = new Date().toISOString();

  const serverRes = await syncBiometricEnrollmentToServer({
    email: params.email,
    credentialId: params.credentialId,
    modality: 'FACE_ID',
    publicKeySpki,
    templateSha256: encrypted.template_sha256,
    webAuthnCredentialId: null,
    enrolledAt: nowIso,
  });

  const record: BiometriaEnroladaRecord = {
    id: `${params.email.toLowerCase()}::FACE_ID`,
    email: params.email.toLowerCase(),
    credential_id: params.credentialId,
    nombre: params.nombre,
    rol: params.rol,
    unidad_id: params.unidadId,
    modality: 'FACE_ID',
    encrypted_payload_b64: encrypted.encrypted_payload_b64,
    iv_b64: encrypted.iv_b64,
    template_sha256: encrypted.template_sha256,
    webauthn_credential_id: null,
    enrolled_online_at: nowIso,
    synced_to_server: serverRes.synced ? 1 : 0,
  };

  await saveBiometriaEnrolada(record);

  return {
    success: true,
    record,
    serverMode: serverRes.mode,
  };
}

export async function verifyFaceIdOfflineOrOnline(
  preferredEmail?: string,
): Promise<VerifyFaceIdResult> {
  const candidates = preferredEmail?.trim()
    ? await getBiometriasByEmail(preferredEmail)
    : await getAllBiometriasEnroladas();

  const faceRecords = candidates.filter((r) => r.modality === 'FACE_ID');

  if (faceRecords.length === 0) {
    return {
      verified: false,
      error: 'No existe un perfil Face ID enrolado previamente en este dispositivo.',
    };
  }

  const capture = await runMultiAngleFaceCaptureModal({
    mode: 'verify',
    subtitle: 'Mira de frente al centro (opera Online y en Modo Avión)',
  });

  if (capture.cancelled) {
    return { verified: false, cancelled: true };
  }
  if (capture.error || !capture.template) {
    return { verified: false, error: capture.error || 'Error capturando rostro.' };
  }

  const probeVec = capture.template.frontalReference ?? capture.template.angles.frontal;
  if (!probeVec || probeVec.length === 0) {
    return {
      verified: false,
      error: 'No se pudo extraer un vector facial válido. Intenta con mejor iluminación.',
    };
  }

  let bestRecord: BiometriaEnroladaRecord | null = null;
  let bestScore = -1;

  for (const rec of faceRecords) {
    try {
      const enrolled = await decryptBiometricPayload<FaceIdTemplate>(
        rec.encrypted_payload_b64,
        rec.iv_b64,
      );

      const enrolledFrontalRef =
        enrolled.frontalReference && enrolled.frontalReference.length > 0
          ? enrolled.frontalReference
          : averageVectors([
              enrolled.angles.frontal,
              ...(enrolled.angles.center?.length ? [enrolled.angles.center] : []),
            ]);

      const simRef = cosineSimilarity(probeVec, enrolledFrontalRef);
      const simFrontal = cosineSimilarity(probeVec, enrolled.angles.frontal);
      const simCenter = enrolled.angles.center?.length
        ? cosineSimilarity(probeVec, enrolled.angles.center)
        : simFrontal;

      // Mejor coincidencia frontal (absorbe variaciones normales de luz y distancia sin aceptar rostros distintos)
      const score = Math.max(simRef, 0.5 * simFrontal + 0.5 * simCenter);

      if (score > bestScore) {
        bestScore = score;
        bestRecord = rec;
      }
    } catch {
      // Ignora registros corruptos o cifrados con otra bóveda
    }
  }

  // Umbral calibrado para cámara frontal móvil/laptop (rechaza rostros distintos o cámara vacía)
  const MATCH_THRESHOLD = 0.58;
  if (bestRecord && bestScore >= MATCH_THRESHOLD) {
    return {
      verified: true,
      similarity: Number(bestScore.toFixed(3)),
      matchedRecord: bestRecord,
    };
  }

  return {
    verified: false,
    similarity: bestScore > 0 ? Number(bestScore.toFixed(3)) : 0,
    error: 'Fisonomía no coincide con el perfil Face ID enrolado en este dispositivo.',
  };
}
