import { appState, escapeHtml, isSuperAdminSession, pushToast, shortHash } from '../state';

interface AuditLogEntry {
  id: string;
  endpoint: string;
  method: string;
  actor_email: string;
  status_code: number;
  latency_ms: number;
  event_type: string;
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  detail: string;
  created_at: string;
}

interface SampleRecord {
  tipo: 'ANIMAL' | 'LOTE';
  id: string;
  label: string;
  nonce_unico: string | null;
  hasPqc: boolean;
}

interface AdminPqcOverview {
  ok: boolean;
  pqcKeys: {
    algoritmo: string;
    ed25519PublicKeyHex: string;
    mldsa65PublicKeyFingerprintSha3: string;
    mldsa65PublicKeyBytes: number;
    mldsa65SignatureBytes: number;
    seedSource: 'PQC_MASTER_SEED' | 'TURSO_DERIVED';
  };
  metrics: {
    totalLogs: number;
    blockedAttacks: number;
    avgLatencyMs: number;
  };
  logs: AuditLogEntry[];
  sampleRecords: SampleRecord[];
}

function statusBadgeClass(code: number): string {
  if (code >= 200 && code < 300) {
    return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
  }
  if (code === 409 || code === 422 || code === 403) {
    return 'bg-red-500/20 text-red-300 border border-red-500/45';
  }
  return 'bg-amber-500/20 text-amber-300 border border-amber-500/40';
}

export async function renderPqcConsoleView(container: HTMLElement): Promise<void> {
  if (!isSuperAdminSession() || !appState.currentSession) {
    container.innerHTML = `
      <div class="glass-card rounded-3xl p-8 text-center space-y-3 border border-red-200">
        <p class="text-3xl">🔒</p>
        <h2 class="text-lg font-bold text-red-800">403 Forbidden · Acceso Exclusivo SUPER_ADMIN</h2>
        <p class="text-xs text-[#556159]">La Consola de API & Firma Post-Cuántica (NIST ML-DSA-65 + Ed25519) está restringida al administrador de infraestructura.</p>
      </div>
    `;
    return;
  }

  const session = appState.currentSession;
  const actorEmail = (session.email || '').trim().toLowerCase();
  const actorUserId = (session.credentialId || '').trim();
  const actorUsername = (session.nombre || session.email || '').trim();

  const buildAuthHeaders = (includeJson = false): Record<string, string> => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-User-Email': actorEmail,
      'X-User-Id': actorUserId,
      'X-User-Name': actorUsername,
      'X-Actor-Email': actorEmail,
    };
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    try {
      const storedToken =
        localStorage.getItem('agropass360_id_token') ||
        localStorage.getItem('agropass360_auth_token') ||
        sessionStorage.getItem('agropass360_id_token') ||
        '';
      if (storedToken.trim()) {
        headers.Authorization = `Bearer ${storedToken.trim()}`;
      }
    } catch {
      // ignore storage access errors
    }
    return headers;
  };

  container.innerHTML = `
    <div class="space-y-5">
      <!-- Encabezado Terminal Oscuro -->
      <section class="rounded-3xl bg-[#091510] text-emerald-50 border border-emerald-500/30 p-5 sm:p-6 shadow-xl space-y-4">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                SUPER_ADMIN · MODO CONSOLA EN VIVO
              </span>
              <span class="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">
                NIST FIPS 204 · ML-DSA-65 + Ed25519
              </span>
            </div>
            <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-white">
              Consola de API, Firma Post-Cuántica & Simulador Anti-Clonación
            </h1>
            <p class="text-xs text-emerald-200/75 font-mono">
              Operador autorizado: ${escapeHtml(actorEmail)} · Hash canónico: SHA3-256 · Almacenamiento: Turso LibSQL
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              id="btn-pqc-refresh"
              class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-xs font-mono font-bold transition-all active:scale-[0.98] cursor-pointer"
            >
              <span>↻ Actualizar Monitor</span>
            </button>
          </div>
        </div>

        <!-- Métricas y Estado de Llaves PQC -->
        <div id="pqc-metrics-grid" class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="p-3.5 rounded-2xl bg-black/40 border border-emerald-500/20 animate-pulse h-20"></div>
          <div class="p-3.5 rounded-2xl bg-black/40 border border-emerald-500/20 animate-pulse h-20"></div>
          <div class="p-3.5 rounded-2xl bg-black/40 border border-emerald-500/20 animate-pulse h-20"></div>
          <div class="p-3.5 rounded-2xl bg-black/40 border border-emerald-500/20 animate-pulse h-20"></div>
        </div>
      </section>

      <!-- Banco de Pruebas Híbrido PQC + Simulador de Ataques -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <!-- Panel 1: Firma Híbrida en Vivo -->
        <section class="rounded-3xl bg-[#0d1c16] text-emerald-50 border border-emerald-500/25 p-5 space-y-4 shadow-lg">
          <div class="space-y-1">
            <span class="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-bold">
              BANCO CRIPTOGRÁFICO HÍBRIDO
            </span>
            <h2 class="text-base sm:text-lg font-bold text-white">
              Firmar y Verificar Registro con ML-DSA-65 + Ed25519
            </h2>
            <p class="text-xs text-emerald-200/70">
              Selecciona un animal o lote real de Turso (o usa el ejemplar demo) para emitir y verificar su huella <code class="text-cyan-300">SHA3-256</code> y firmas duales en vivo.
            </p>
          </div>

          <div class="space-y-2.5">
            <label for="pqc-record-select" class="block text-[11px] font-mono text-emerald-300/80">
              Registro objetivo en Turso
            </label>
            <select
              id="pqc-record-select"
              class="w-full px-3.5 py-2.5 rounded-xl bg-black/50 border border-emerald-500/35 text-xs font-mono text-emerald-100 focus:outline-none focus:border-emerald-400"
            >
              <option value="">Ejemplar Demo Cuántico (#VE-PQC-001)</option>
            </select>
            <button
              type="button"
              id="btn-pqc-sign-demo"
              class="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07150e] text-xs font-mono font-bold shadow-md transition-all active:scale-[0.98] cursor-pointer"
            >
              <span>⚡ Firmar y Verificar Híbrido PQC</span>
            </button>
          </div>

          <div
            id="pqc-sign-output"
            class="rounded-2xl bg-black/55 border border-emerald-500/25 p-4 font-mono text-[11px] text-emerald-200/80 min-h-[150px] overflow-x-auto"
          >
            <p class="text-emerald-400/70">// Esperando ejecución de firma híbrida NIST ML-DSA-65 + Ed25519…</p>
          </div>
        </section>

        <!-- Panel 2: Simulador de Ataques (Anti-Clonación & Tampering) -->
        <section class="rounded-3xl bg-[#180d0e] text-red-50 border border-red-500/35 p-5 space-y-4 shadow-lg">
          <div class="space-y-1">
            <span class="text-[10px] font-mono uppercase tracking-wider text-red-400 font-bold">
              RED TEAM · DEFENSA EN TIEMPO REAL
            </span>
            <h2 class="text-base sm:text-lg font-bold text-white">
              Simulador de Ataques QR/NFC y Alteración de Datos
            </h2>
            <p class="text-xs text-red-200/75">
              Ejecuta pruebas de penetración controladas contra el motor PQC y anti-clonación. Cada bloqueo queda registrado en <code class="text-red-300">auditoria_api_logs</code>.
            </p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              id="btn-sim-replay"
              class="inline-flex flex-col items-start gap-1 p-3.5 rounded-2xl bg-red-600 hover:bg-red-500 text-white text-left transition-all active:scale-[0.98] shadow-md cursor-pointer"
            >
              <span class="text-xs font-mono font-bold">🚨 Simular Clonación QR/NFC</span>
              <span class="text-[10px] text-red-100/90">Reutiliza nonce único → HTTP 409 Conflict</span>
            </button>

            <button
              type="button"
              id="btn-sim-tamper"
              class="inline-flex flex-col items-start gap-1 p-3.5 rounded-2xl bg-rose-700 hover:bg-rose-600 text-white text-left transition-all active:scale-[0.98] shadow-md cursor-pointer"
            >
              <span class="text-xs font-mono font-bold">🛡️ Simular Alteración de Datos</span>
              <span class="text-[10px] text-rose-100/90">Adultera peso sin re-firmar → HTTP 422</span>
            </button>
          </div>

          <div
            id="pqc-attack-output"
            class="rounded-2xl bg-black/60 border border-red-500/30 p-4 font-mono text-[11px] text-red-200/80 min-h-[150px] overflow-x-auto"
          >
            <p class="text-red-300/70">// Pulsa un botón rojo para inyectar un ataque simulado y observar el bloqueo criptográfico en vivo…</p>
          </div>
        </section>
      </div>

      <!-- Monitor de Tráfico API en Tiempo Real -->
      <section class="rounded-3xl bg-[#091510] text-emerald-50 border border-emerald-500/25 p-5 space-y-4 shadow-xl">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 class="text-base sm:text-lg font-bold text-white">
              Monitor de Tráfico API & Auditoría Forense (<code class="text-emerald-300 text-xs">auditoria_api_logs</code>)
            </h2>
            <p class="text-xs text-emerald-200/70">
              Últimos 40 eventos persistidos en Turso con código HTTP, latencia real en milisegundos y severidad.
            </p>
          </div>
          <span id="pqc-logs-count" class="text-[11px] font-mono px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 self-start sm:self-auto">
            Cargando…
          </span>
        </div>

        <div class="overflow-x-auto rounded-2xl border border-emerald-500/20 bg-black/45">
          <table class="w-full text-left border-collapse font-mono text-[11px]">
            <thead>
              <tr class="border-b border-emerald-500/20 text-emerald-300/80 bg-emerald-950/40">
                <th class="py-2.5 px-3">Hora (UTC)</th>
                <th class="py-2.5 px-3">HTTP</th>
                <th class="py-2.5 px-3">Endpoint</th>
                <th class="py-2.5 px-3">Evento</th>
                <th class="py-2.5 px-3">Latencia</th>
                <th class="py-2.5 px-3">Detalle</th>
              </tr>
            </thead>
            <tbody id="pqc-logs-tbody" class="divide-y divide-emerald-500/10">
              <tr>
                <td colspan="6" class="py-6 text-center text-emerald-300/60">Consultando telemetría de Turso…</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  const metricsGrid = container.querySelector<HTMLElement>('#pqc-metrics-grid');
  const selectEl = container.querySelector<HTMLSelectElement>('#pqc-record-select');
  const logsTbody = container.querySelector<HTMLElement>('#pqc-logs-tbody');
  const logsCount = container.querySelector<HTMLElement>('#pqc-logs-count');
  const signOutput = container.querySelector<HTMLElement>('#pqc-sign-output');
  const attackOutput = container.querySelector<HTMLElement>('#pqc-attack-output');

  const loadMonitorData = async (): Promise<void> => {
    try {
      const qs = new URLSearchParams({
        action: 'logs',
        email: actorEmail,
        usuario_id: actorUserId,
        username: actorUsername,
        actor_email: actorEmail,
      });
      const res = await fetch(`/api/admin-pqc?${qs.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: buildAuthHeaders(false),
      });
      const data = (await res.json()) as AdminPqcOverview & { error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      if (metricsGrid) {
        metricsGrid.innerHTML = `
          <div class="p-3.5 rounded-2xl bg-black/45 border border-emerald-500/25 space-y-1">
            <span class="text-[10px] font-mono text-emerald-300/75 uppercase">Algoritmo Activo</span>
            <p class="text-xs sm:text-sm font-mono font-bold text-emerald-300">ML-DSA-65 + Ed25519</p>
            <p class="text-[10px] font-mono text-emerald-200/60">Firma: ${data.pqcKeys.mldsa65SignatureBytes} B · ${data.pqcKeys.seedSource}</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-black/45 border border-cyan-500/25 space-y-1">
            <span class="text-[10px] font-mono text-cyan-300/75 uppercase">Fingerprint PK (SHA3)</span>
            <p class="text-xs font-mono font-bold text-cyan-200 break-all">${escapeHtml(shortHash(data.pqcKeys.mldsa65PublicKeyFingerprintSha3, 10))}</p>
            <p class="text-[10px] font-mono text-cyan-200/60">Ed25519: ${escapeHtml(shortHash(data.pqcKeys.ed25519PublicKeyHex, 8))}</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-black/45 border border-emerald-500/25 space-y-1">
            <span class="text-[10px] font-mono text-emerald-300/75 uppercase">Latencia Promedio API</span>
            <p class="text-lg font-mono font-bold text-white">${data.metrics.avgLatencyMs} ms</p>
            <p class="text-[10px] font-mono text-emerald-200/60">${data.metrics.totalLogs} eventos auditados</p>
          </div>
          <div class="p-3.5 rounded-2xl bg-black/45 border border-red-500/35 space-y-1">
            <span class="text-[10px] font-mono text-red-300/80 uppercase">Ataques Bloqueados</span>
            <p class="text-lg font-mono font-bold text-red-400">${data.metrics.blockedAttacks}</p>
            <p class="text-[10px] font-mono text-red-200/65">HTTP 409 / 422 / 403</p>
          </div>
        `;
      }

      if (selectEl) {
        const previousVal = selectEl.value;
        selectEl.innerHTML = [
          `<option value="">Ejemplar Demo Cuántico (#VE-PQC-001)</option>`,
          ...data.sampleRecords.map(
            (r) =>
              `<option value="${escapeHtml(r.tipo)}::${escapeHtml(r.id)}">[${escapeHtml(r.tipo)}] ${escapeHtml(r.label)} ${r.hasPqc ? '· PQC ✔' : '· sin PQC'}</option>`,
          ),
        ].join('');
        if (previousVal) {
          selectEl.value = previousVal;
        }
      }

      if (logsCount) {
        logsCount.textContent = `${data.logs.length} eventos en vivo`;
      }

      if (logsTbody) {
        if (data.logs.length === 0) {
          logsTbody.innerHTML = `
            <tr>
              <td colspan="6" class="py-6 text-center text-emerald-300/60">Sin eventos registrados todavía. Ejecuta una firma o simulación arriba.</td>
            </tr>
          `;
        } else {
          logsTbody.innerHTML = data.logs
            .map(
              (log) => `
                <tr class="hover:bg-emerald-500/5 transition-colors">
                  <td class="py-2.5 px-3 whitespace-nowrap text-emerald-200/70">${escapeHtml(String(log.created_at).slice(11, 19))}</td>
                  <td class="py-2.5 px-3 whitespace-nowrap">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeClass(Number(log.status_code))}">
                      ${escapeHtml(log.status_code)}
                    </span>
                  </td>
                  <td class="py-2.5 px-3 whitespace-nowrap text-cyan-300">${escapeHtml(log.method)} ${escapeHtml(log.endpoint)}</td>
                  <td class="py-2.5 px-3 whitespace-nowrap font-bold ${
                    log.severity === 'CRITICAL' ? 'text-red-400' : 'text-emerald-300'
                  }">${escapeHtml(log.event_type)}</td>
                  <td class="py-2.5 px-3 whitespace-nowrap text-emerald-100">${escapeHtml(log.latency_ms)} ms</td>
                  <td class="py-2.5 px-3 text-emerald-100/85 max-w-md break-words">${escapeHtml(log.detail)}</td>
                </tr>
              `,
            )
            .join('');
        }
      }
    } catch (err) {
      pushToast(`Error cargando Consola PQC: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  container.querySelector('#btn-pqc-refresh')?.addEventListener('click', () => {
    void loadMonitorData();
  });

  container.querySelector('#btn-pqc-sign-demo')?.addEventListener('click', async () => {
    if (!signOutput) return;
    signOutput.innerHTML = `<p class="text-cyan-300 animate-pulse">⏳ Ejecutando SHA3-256 + Ed25519 + NIST ML-DSA-65 en el servidor…</p>`;

    const selected = selectEl?.value || '';
    const [record_tipo, record_id] = selected.includes('::') ? selected.split('::') : ['', ''];

    try {
      const res = await fetch('/api/admin-pqc', {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          action: 'sign_demo',
          email: actorEmail,
          usuario_id: actorUserId,
          username: actorUsername,
          actor_email: actorEmail,
          record_tipo: record_tipo || undefined,
          record_id: record_id || undefined,
        }),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok || !json.ok) {
        throw new Error(String(json.error || `HTTP ${res.status}`));
      }

      signOutput.innerHTML = `
        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-emerald-500/25">
            <span class="text-emerald-300 font-bold">✔ FIRMA HÍBRIDA VERIFICADA (HTTP 200)</span>
            <span class="text-cyan-300">Firma: ${escapeHtml(String(json.signDurationMs))} ms · Verif: ${escapeHtml(String(json.verifyDurationMs))} ms</span>
          </div>
          <p><span class="text-emerald-400/75">Objetivo:</span> ${escapeHtml(String(json.targetLabel))}</p>
          <p><span class="text-emerald-400/75">Algoritmo:</span> ${escapeHtml(String(json.algoritmo))}</p>
          <p><span class="text-emerald-400/75">Nonce Único:</span> <span class="text-cyan-200">${escapeHtml(String(json.nonce_unico))}</span></p>
          <p class="break-all"><span class="text-emerald-400/75">SHA3-256:</span> <span class="text-white">${escapeHtml(String(json.hash_sha3_256))}</span></p>
          <p class="break-all"><span class="text-emerald-400/75">Ed25519 (64 B):</span> ${escapeHtml(String(json.firma_ed25519))}</p>
          <p class="break-all"><span class="text-emerald-400/75">ML-DSA-65 (3309 B):</span> ${escapeHtml(String(json.firma_mldsa65_preview))}</p>
        </div>
      `;
      pushToast('Firma híbrida NIST ML-DSA-65 + Ed25519 verificada con éxito.', 'success');
      await loadMonitorData();
    } catch (err) {
      signOutput.innerHTML = `<p class="text-red-400">✖ Error: ${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
    }
  });

  container.querySelector('#btn-sim-replay')?.addEventListener('click', async () => {
    if (!attackOutput) return;
    attackOutput.innerHTML = `<p class="text-amber-300 animate-pulse">🚨 Inyectando credencial QR/NFC clonada (Replay Attack)…</p>`;
    try {
      const res = await fetch('/api/admin-pqc', {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          action: 'simulate_replay',
          email: actorEmail,
          usuario_id: actorUserId,
          username: actorUsername,
          actor_email: actorEmail,
        }),
      });
      const json = (await res.json()) as Record<string, unknown>;
      attackOutput.innerHTML = `
        <div class="space-y-2 border-l-4 border-red-500 pl-3">
          <p class="text-red-400 font-bold">🛑 ATAQUE BLOQUEADO · HTTP ${res.status} (${escapeHtml(String(json.code || 'REPLAY_ATTACK_DETECTED'))})</p>
          <p class="text-red-100">${escapeHtml(String(json.error || ''))}</p>
          <p><span class="text-red-300/75">Nonce Clonado:</span> <span class="text-amber-300">${escapeHtml(String(json.replayedNonce || ''))}</span></p>
          <p><span class="text-red-300/75">Registro Protegido:</span> ${escapeHtml(String(json.targetLabel || ''))}</p>
          <p class="text-emerald-300/90 text-[10px]">✔ ${escapeHtml(String(json.mitigation || ''))}</p>
        </div>
      `;
      pushToast('Clonación QR/NFC bloqueada con HTTP 409 Conflict.', 'warning');
      await loadMonitorData();
    } catch (err) {
      attackOutput.innerHTML = `<p class="text-red-400">✖ Fallo de red: ${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
    }
  });

  container.querySelector('#btn-sim-tamper')?.addEventListener('click', async () => {
    if (!attackOutput) return;
    attackOutput.innerHTML = `<p class="text-amber-300 animate-pulse">🛡️ Inyectando payload con peso adulterado sin re-firmar…</p>`;
    try {
      const res = await fetch('/api/admin-pqc', {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          action: 'simulate_tamper',
          email: actorEmail,
          usuario_id: actorUserId,
          username: actorUsername,
          actor_email: actorEmail,
        }),
      });
      const json = (await res.json()) as Record<string, unknown>;
      attackOutput.innerHTML = `
        <div class="space-y-2 border-l-4 border-rose-500 pl-3">
          <p class="text-red-400 font-bold">🛑 ALTERACIÓN DETECTADA · HTTP ${res.status} (${escapeHtml(String(json.code || 'PQC_SIGNATURE_MISMATCH'))})</p>
          <p class="text-red-100">${escapeHtml(String(json.error || ''))}</p>
          <p><span class="text-red-300/75">Mutación inyectada:</span> <span class="text-amber-300">${escapeHtml(String(json.mutation || ''))}</span></p>
          <p class="break-all"><span class="text-emerald-300/80">SHA3-256 Original:</span> ${escapeHtml(String(json.originalHashSha3 || ''))}</p>
          <p class="break-all"><span class="text-red-300/80">SHA3-256 Alterado:</span> ${escapeHtml(String(json.tamperedHashSha3 || ''))}</p>
          <p class="text-emerald-300/90 text-[10px]">✔ ML-DSA-65 válida: ${String(json.mldsa65Valid)} · Ed25519 válida: ${String(json.ed25519Valid)} · Detectado en ${escapeHtml(String(json.verifyDurationMs))} ms</p>
        </div>
      `;
      pushToast('Alteración de datos bloqueada por verificador ML-DSA-65 (HTTP 422).', 'warning');
      await loadMonitorData();
    } catch (err) {
      attackOutput.innerHTML = `<p class="text-red-400">✖ Fallo de red: ${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
    }
  });

  await loadMonitorData();
}
