import type { SignedEventEnvelope } from '../crypto/offlineSecurity';
import {
  enqueueSyncItem,
  getConfigValue,
  getLocalDb,
  getPendingSyncItems,
  setConfigValue,
  updateSyncItemStatus,
  type ColaSincronizacionRecord,
  type OperacionSync,
} from '../db/localDb';
import { serializeEnvelopePayload } from '../nfc/hybridReaderWriter';

// ============================================================================
// Tipos del Motor Delta Sync Idempotente
// ============================================================================

export type SyncExecutionMode =
  | 'OFFLINE'
  | 'LOCAL_AUTONOMOUS'
  | 'LOCAL_SIMULATION'
  | 'TURSO_CLOUD';

export interface SyncRejectedItem {
  event_id: string;
  reason: string;
}

export interface SyncApiResponse {
  ok: boolean;
  mode: 'LOCAL_SIMULATION' | 'TURSO_CLOUD';
  confirmedIds: string[];
  rejected: SyncRejectedItem[];
  persistedInTurso: boolean;
  timestamp: string;
  message?: string;
}

export interface SyncRunResult {
  ok: boolean;
  mode: SyncExecutionMode;
  processedCount: number;
  confirmedCount: number;
  rejectedCount: number;
  pendingRemaining: number;
  rejected: SyncRejectedItem[];
  message: string;
  timestamp: string;
}

export interface SyncEngineOptions {
  syncEndpoint?: string;
  batchSize?: number;
  maxRetries?: number;
  includeErroredRetries?: boolean;
  requestTimeoutMs?: number;
}

export interface BcvRateResult {
  tasa_bcv_usd: number;
  fecha_actualizacion: string;
  source: 'API_BCV' | 'LOCAL_CACHE';
  stale: boolean;
}

const DEFAULT_SYNC_ENDPOINT = '/api/sync';
const DEFAULT_BCV_ENDPOINT = '/api/tasa-bcv';
const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_TIMEOUT_MS = 12_000;

let activeSyncPromise: Promise<SyncRunResult> | null = null;

// ============================================================================
// Utilidades de Conectividad y Cola Local
// ============================================================================

export function isNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined') {
    return true;
  }
  return navigator.onLine;
}

export async function enqueueSignedEnvelope(params: {
  envelope: SignedEventEnvelope;
  tablaDestino?: string;
  operacion?: OperacionSync;
}): Promise<ColaSincronizacionRecord> {
  const payload = serializeEnvelopePayload(params.envelope);
  return enqueueSyncItem({
    event_id: params.envelope.event.event_id,
    tabla_destino: params.tablaDestino ?? 'eventos_trazabilidad',
    operacion: params.operacion ?? 'INSERT',
    payload_cbor_b64: payload,
    firma_hardware: params.envelope.firma_hardware,
  });
}

export async function getSyncQueueStats(): Promise<{
  pending: number;
  synced: number;
  error: number;
  total: number;
}> {
  const db = await getLocalDb();
  const all = await db.getAll('cola_sincronizacion');
  let pending = 0;
  let synced = 0;
  let error = 0;

  for (const item of all) {
    if (item.status === 'PENDING') pending += 1;
    else if (item.status === 'SYNCED') synced += 1;
    else error += 1;
  }

  return { pending, synced, error, total: all.length };
}

async function collectSyncCandidates(
  includeErroredRetries: boolean,
  maxRetries: number,
): Promise<ColaSincronizacionRecord[]> {
  const pending = await getPendingSyncItems();
  let candidates = [...pending];

  if (includeErroredRetries) {
    const db = await getLocalDb();
    const errored = await db.getAllFromIndex('cola_sincronizacion', 'by-status', 'ERROR');
    candidates = candidates.concat(errored.filter((item) => item.intentos < maxRetries));
  }

  // Orden cronológico por created_at y event_id (UUIDv7) para preservar secuencia Hash-Chain
  candidates.sort((a, b) => {
    const byDate = a.created_at.localeCompare(b.created_at);
    return byDate !== 0 ? byDate : a.event_id.localeCompare(b.event_id);
  });

  return candidates;
}

// ============================================================================
// Ejecución Idempotente de Delta Sync (con Mutex Anti-Concurrencia)
// ============================================================================

async function executeSyncBatch(
  endpoint: string,
  batch: ColaSincronizacionRecord[],
  timeoutMs: number,
): Promise<
  | { reachable: true; data: SyncApiResponse }
  | { reachable: false; reason: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        items: batch.map((item) => ({
          event_id: item.event_id,
          tabla_destino: item.tabla_destino,
          operacion: item.operacion,
          payload_cbor_b64: item.payload_cbor_b64,
          firma_hardware: item.firma_hardware,
        })),
      }),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.includes('application/json')) {
      return {
        reachable: false,
        reason: `Endpoint ${endpoint} no disponible en entorno local (HTTP ${response.status}).`,
      };
    }

    const data = (await response.json()) as SyncApiResponse;
    if (!data || !Array.isArray(data.confirmedIds) || !Array.isArray(data.rejected)) {
      return {
        reachable: false,
        reason: 'Respuesta inesperada del endpoint de sincronización.',
      };
    }

    return { reachable: true, data };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      reachable: false,
      reason: `Sin enlace con ${endpoint}: ${message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runDeltaSyncInternal(options: SyncEngineOptions = {}): Promise<SyncRunResult> {
  const nowIso = new Date().toISOString();
  const endpoint = options.syncEndpoint ?? DEFAULT_SYNC_ENDPOINT;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const includeErroredRetries = options.includeErroredRetries ?? true;
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  const candidates = await collectSyncCandidates(includeErroredRetries, maxRetries);

  if (!isNavigatorOnline()) {
    return {
      ok: true,
      mode: 'OFFLINE',
      processedCount: 0,
      confirmedCount: 0,
      rejectedCount: 0,
      pendingRemaining: candidates.length,
      rejected: [],
      message: 'Dispositivo sin conexión. Eventos resguardados localmente en IndexedDB.',
      timestamp: nowIso,
    };
  }

  if (candidates.length === 0) {
    return {
      ok: true,
      mode: 'LOCAL_AUTONOMOUS',
      processedCount: 0,
      confirmedCount: 0,
      rejectedCount: 0,
      pendingRemaining: 0,
      rejected: [],
      message: 'Cola de sincronización al día.',
      timestamp: nowIso,
    };
  }

  let confirmedCount = 0;
  let processedCount = 0;
  const allRejected: SyncRejectedItem[] = [];
  let detectedMode: SyncExecutionMode = 'LOCAL_AUTONOMOUS';

  for (let offset = 0; offset < candidates.length; offset += batchSize) {
    const batch = candidates.slice(offset, offset + batchSize);
    const result = await executeSyncBatch(endpoint, batch, timeoutMs);

    if (!result.reachable) {
      // Modo autónomo local sin errores fatales: preserva la cola intacta en PENDING
      const stats = await getSyncQueueStats();
      return {
        ok: true,
        mode: 'LOCAL_AUTONOMOUS',
        processedCount,
        confirmedCount,
        rejectedCount: allRejected.length,
        pendingRemaining: stats.pending,
        rejected: allRejected,
        message: `Modo autónomo local activo (${result.reason}). Eventos conservados en cola local.`,
        timestamp: new Date().toISOString(),
      };
    }

    detectedMode = result.data.mode;
    processedCount += batch.length;

    const confirmedSet = new Set(result.data.confirmedIds);
    const rejectedMap = new Map(
      result.data.rejected.map((item) => [item.event_id, item.reason]),
    );

    for (const item of batch) {
      if (confirmedSet.has(item.event_id)) {
        await updateSyncItemStatus(item.event_id, 'SYNCED', false);
        confirmedCount += 1;
      } else if (rejectedMap.has(item.event_id)) {
        await updateSyncItemStatus(item.event_id, 'ERROR', true);
        allRejected.push({
          event_id: item.event_id,
          reason: rejectedMap.get(item.event_id) ?? 'Evento rechazado por validación remota.',
        });
      }
    }
  }

  const finalStats = await getSyncQueueStats();
  const modeMessage =
    detectedMode === 'TURSO_CLOUD'
      ? `Sincronización Turso completada (${confirmedCount} confirmados).`
      : `Sincronización en modo simulación local completada (${confirmedCount} validados, sin Turso configurado).`;

  return {
    ok: allRejected.length === 0,
    mode: detectedMode,
    processedCount,
    confirmedCount,
    rejectedCount: allRejected.length,
    pendingRemaining: finalStats.pending,
    rejected: allRejected,
    message: modeMessage,
    timestamp: new Date().toISOString(),
  };
}

export function runDeltaSync(options: SyncEngineOptions = {}): Promise<SyncRunResult> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = runDeltaSyncInternal(options).finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

// ============================================================================
// Tasa Oficial BCV (Consulta con Caché Local en IndexedDB)
// ============================================================================

export async function syncTasaBcvOfflineSafe(
  endpoint: string = DEFAULT_BCV_ENDPOINT,
): Promise<BcvRateResult> {
  const fallbackRateStr = (await getConfigValue('tasa_bcv_usd')) ?? '0';
  const fallbackDate = (await getConfigValue('tasa_bcv_fecha')) ?? new Date().toISOString();
  const fallbackRate = Number.parseFloat(fallbackRateStr) || 0;

  if (!isNavigatorOnline()) {
    return {
      tasa_bcv_usd: fallbackRate,
      fecha_actualizacion: fallbackDate,
      source: 'LOCAL_CACHE',
      stale: true,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);

  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.includes('application/json')) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      ok?: boolean;
      tasa_bcv_usd?: number;
      fecha_actualizacion?: string;
    };

    if (
      typeof payload.tasa_bcv_usd !== 'number' ||
      !Number.isFinite(payload.tasa_bcv_usd) ||
      payload.tasa_bcv_usd <= 0
    ) {
      throw new Error('Valor de tasa BCV inválido.');
    }

    const fecha = payload.fecha_actualizacion ?? new Date().toISOString();
    await setConfigValue('tasa_bcv_usd', String(payload.tasa_bcv_usd));
    await setConfigValue('tasa_bcv_fecha', fecha);

    return {
      tasa_bcv_usd: payload.tasa_bcv_usd,
      fecha_actualizacion: fecha,
      source: 'API_BCV',
      stale: false,
    };
  } catch {
    return {
      tasa_bcv_usd: fallbackRate,
      fecha_actualizacion: fallbackDate,
      source: 'LOCAL_CACHE',
      stale: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// Auto-Sincronización al Recuperar Conectividad
// ============================================================================

export function startAutoSync(params?: {
  options?: SyncEngineOptions;
  syncOnStartIfOnline?: boolean;
  onSyncComplete?: (result: SyncRunResult) => void;
}): { stop: () => void } {
  const triggerSync = (): void => {
    void runDeltaSync(params?.options).then((result) => {
      params?.onSyncComplete?.(result);
    });
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', triggerSync);
  }

  if (params?.syncOnStartIfOnline && isNavigatorOnline()) {
    triggerSync();
  }

  return {
    stop: () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', triggerSync);
      }
    },
  };
}
