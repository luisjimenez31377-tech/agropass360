import QRCode from 'qrcode';
import type {
  AnimalRecord,
  EventoTrazabilidadRecord,
  LoteCultivoRecord,
} from '../db/localDb';
import {
  appState,
  buildPublicUrl,
  escapeHtml,
  pushToast,
  shortHash,
} from './state';

function ensurePrintStyles(): void {
  if (document.getElementById('agropass-dossier-print-styles')) return;
  const style = document.createElement('style');
  style.id = 'agropass-dossier-print-styles';
  style.textContent = `
    @media print {
      body > *:not(#agropass-dossier-print-modal) {
        display: none !important;
      }
      #agropass-dossier-print-modal {
        position: static !important;
        inset: auto !important;
        background: #ffffff !important;
        backdrop-filter: none !important;
        padding: 0 !important;
        overflow: visible !important;
      }
      #agropass-dossier-print-modal .dossier-no-print {
        display: none !important;
      }
      #agropass-dossier-print-sheet {
        box-shadow: none !important;
        border: none !important;
        max-width: 100% !important;
        max-height: none !important;
        overflow: visible !important;
      }
    }
  `;
  document.head.appendChild(style);
}

export async function openDossierPdfModal(params: {
  mode: 'single' | 'consolidated';
  tipo?: 'ANIMAL' | 'LOTE';
  animal?: AnimalRecord;
  lote?: LoteCultivoRecord;
  animales?: AnimalRecord[];
  lotes?: LoteCultivoRecord[];
  eventos: EventoTrazabilidadRecord[];
}): Promise<void> {
  ensurePrintStyles();
  document.querySelectorAll('#agropass-dossier-print-modal').forEach((el) => el.remove());

  const session = appState.currentSession;
  const fincaName = session?.finca || 'Hacienda Certificada AgroPass 360';
  const ubicacion = session?.ubicacion || 'Venezuela';
  const logoUrl = session?.logoEmpresaUrl || '';
  const codigoSanitario = session?.codigoSanitario || session?.rif || 'Mini-PKI Verificado';
  const nowStr = new Date().toLocaleString('es-VE', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const targetUrl =
    params.mode === 'single'
      ? buildPublicUrl(`/v/${encodeURIComponent(params.animal?.id ?? params.lote?.id ?? '')}`)
      : session?.empresaSlug
        ? buildPublicUrl(`/empresa/${encodeURIComponent(session.empresaSlug)}`)
        : buildPublicUrl('/');

  const qrDataUrl = await QRCode.toDataURL(targetUrl, {
    errorCorrectionLevel: 'M',
    width: 220,
    margin: 1,
    color: { dark: '#143022', light: '#FFFFFF' },
  });

  let bodyHtml = '';
  let headerSubtitle = '';

  if (params.mode === 'single' && params.tipo === 'ANIMAL' && params.animal) {
    const a = params.animal;
    const relatedEvents = params.eventos.filter((ev) => ev.entidad_id === a.id);
    headerSubtitle = `Dossier Sanitario y Criptográfico Pecuario · ${a.especie} (${a.identificador_visual})`;
    bodyHtml = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center p-4 rounded-2xl bg-[#F8FAF8] border border-slate-200">
        <div class="sm:col-span-2 space-y-1.5">
          <span class="inline-block text-[10px] font-mono font-bold uppercase px-2.5 py-0.5 rounded-full bg-[#1B4332] text-white">
            ${escapeHtml(a.especie)} · ${escapeHtml(a.estado_sanitario)}
          </span>
          <h2 class="text-xl font-bold text-[#143022]">${escapeHtml(a.nombre || a.identificador_visual)}</h2>
          <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-700 pt-1">
            <p><strong>ID Visual:</strong> <span class="font-mono">${escapeHtml(a.identificador_visual)}</span></p>
            <p><strong>Raza / Genética:</strong> ${escapeHtml(a.raza)}</p>
            <p><strong>Propósito:</strong> ${escapeHtml(a.proposito)}</p>
            <p><strong>Sexo:</strong> ${escapeHtml(a.sexo || '—')}</p>
            <p><strong>Peso Actual:</strong> ${a.peso_actual_kg ? `${a.peso_actual_kg} kg` : '—'}</p>
            <p><strong>Seq Hash-Chain:</strong> #${a.seq_actual}</p>
          </div>
        </div>
        <div class="flex flex-col items-center justify-center p-2 bg-white rounded-xl border border-slate-200">
          <img src="${qrDataUrl}" alt="QR Verificación" class="w-28 h-28" />
          <span class="mt-1 text-[10px] font-mono text-slate-500">Escanea para auditar</span>
        </div>
      </div>

      <div class="space-y-2">
        <h3 class="text-sm font-bold text-[#143022] uppercase tracking-wide">Historial Sanitario Encadenado (${relatedEvents.length})</h3>
        ${
          relatedEvents.length === 0
            ? `<p class="text-xs text-slate-600 p-3 rounded-xl bg-slate-50 border border-slate-200">Registro inicial certificado en Turso (Hash cabecera: ${escapeHtml(shortHash(a.ultimo_hash, 12))}).</p>`
            : `<table class="w-full text-left text-xs border-collapse border border-slate-200">
                <thead class="bg-[#F1F5F2] text-[#143022]">
                  <tr>
                    <th class="p-2 border border-slate-200">Seq</th>
                    <th class="p-2 border border-slate-200">Categoría</th>
                    <th class="p-2 border border-slate-200">Descripción / Producto</th>
                    <th class="p-2 border border-slate-200">Retiro</th>
                    <th class="p-2 border border-slate-200">Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  ${relatedEvents
                    .map(
                      (ev) => `
                    <tr>
                      <td class="p-2 border border-slate-200 font-mono">#${ev.seq}</td>
                      <td class="p-2 border border-slate-200 font-semibold">${escapeHtml(ev.categoria_evento)}</td>
                      <td class="p-2 border border-slate-200">${escapeHtml(ev.descripcion)}${ev.producto_aplicado ? ` · ${escapeHtml(ev.producto_aplicado)}` : ''}${ev.dosis ? ` (${escapeHtml(ev.dosis)})` : ''}</td>
                      <td class="p-2 border border-slate-200 font-mono">${ev.dias_retiro} d</td>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(String(ev.fecha_evento).slice(0, 10))}</td>
                    </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>`
        }
      </div>
    `;
  } else if (params.mode === 'single' && params.tipo === 'LOTE' && params.lote) {
    const l = params.lote;
    const relatedEvents = params.eventos.filter((ev) => ev.entidad_id === l.id);
    headerSubtitle = `Dossier Agrícola y Trazabilidad de Cosecha · Lote ${l.codigo_lote}`;
    bodyHtml = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center p-4 rounded-2xl bg-[#F8FAF8] border border-slate-200">
        <div class="sm:col-span-2 space-y-1.5">
          <span class="inline-block text-[10px] font-mono font-bold uppercase px-2.5 py-0.5 rounded-full bg-[#1B4332] text-white">
            LOTE AGRÍCOLA · ${escapeHtml(l.estado_lote)}
          </span>
          <h2 class="text-xl font-bold text-[#143022]">${escapeHtml(l.rubro)}${l.variedad ? ` (${escapeHtml(l.variedad)})` : ''}</h2>
          <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-700 pt-1">
            <p><strong>Código Lote:</strong> <span class="font-mono">${escapeHtml(l.codigo_lote)}</span></p>
            <p><strong>Superficie:</strong> ${l.superficie_ha} ha</p>
            <p><strong>Siembra:</strong> ${escapeHtml(l.fecha_siembra)}</p>
            <p><strong>Cosecha Est.:</strong> ${escapeHtml(l.fecha_cosecha_estimada || 'Por definir')}</p>
          </div>
        </div>
        <div class="flex flex-col items-center justify-center p-2 bg-white rounded-xl border border-slate-200">
          <img src="${qrDataUrl}" alt="QR Verificación" class="w-28 h-28" />
          <span class="mt-1 text-[10px] font-mono text-slate-500">Escanea para auditar</span>
        </div>
      </div>

      <div class="space-y-2">
        <h3 class="text-sm font-bold text-[#143022] uppercase tracking-wide">Trazabilidad Agronómica (${relatedEvents.length})</h3>
        ${
          relatedEvents.length === 0
            ? `<p class="text-xs text-slate-600 p-3 rounded-xl bg-slate-50 border border-slate-200">Lote sellado en Turso (Hash cabecera: ${escapeHtml(shortHash(l.ultimo_hash, 12))}).</p>`
            : `<table class="w-full text-left text-xs border-collapse border border-slate-200">
                <thead class="bg-[#F1F5F2] text-[#143022]">
                  <tr>
                    <th class="p-2 border border-slate-200">Seq</th>
                    <th class="p-2 border border-slate-200">Evento</th>
                    <th class="p-2 border border-slate-200">Detalle / Agroinsumos</th>
                    <th class="p-2 border border-slate-200">Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  ${relatedEvents
                    .map(
                      (ev) => `
                    <tr>
                      <td class="p-2 border border-slate-200 font-mono">#${ev.seq}</td>
                      <td class="p-2 border border-slate-200 font-semibold">${escapeHtml(ev.categoria_evento)}</td>
                      <td class="p-2 border border-slate-200">${escapeHtml(ev.descripcion)}${ev.producto_aplicado ? ` · ${escapeHtml(ev.producto_aplicado)}` : ''}</td>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(String(ev.fecha_evento).slice(0, 10))}</td>
                    </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>`
        }
      </div>
    `;
  } else {
    const animales = params.animales ?? [];
    const lotes = params.lotes ?? [];
    headerSubtitle = `Dossier Consolidado de Hacienda · ${animales.length} Pecuarios · ${lotes.length} Lotes`;
    bodyHtml = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center p-4 rounded-2xl bg-[#F8FAF8] border border-slate-200">
        <div class="sm:col-span-2 grid grid-cols-3 gap-3 text-center">
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <p class="text-[10px] uppercase text-slate-500 font-semibold">Pecuario</p>
            <p class="text-2xl font-bold font-mono text-[#143022]">${animales.length}</p>
          </div>
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <p class="text-[10px] uppercase text-slate-500 font-semibold">Lotes Agrícolas</p>
            <p class="text-2xl font-bold font-mono text-[#143022]">${lotes.length}</p>
          </div>
          <div class="p-3 rounded-xl bg-white border border-slate-200">
            <p class="text-[10px] uppercase text-slate-500 font-semibold">Eventos PQC</p>
            <p class="text-2xl font-bold font-mono text-[#143022]">${params.eventos.length}</p>
          </div>
        </div>
        <div class="flex flex-col items-center justify-center p-2 bg-white rounded-xl border border-slate-200">
          <img src="${qrDataUrl}" alt="QR Vitrina" class="w-24 h-24" />
          <span class="mt-1 text-[10px] font-mono text-slate-500">Vitrina Pública</span>
        </div>
      </div>

      ${
        animales.length > 0
          ? `<div class="space-y-1.5">
              <h3 class="text-xs font-bold uppercase text-[#143022]">Inventario Pecuario Certificado</h3>
              <table class="w-full text-left text-xs border-collapse border border-slate-200">
                <thead class="bg-[#F1F5F2] text-[#143022]">
                  <tr>
                    <th class="p-2 border border-slate-200">ID Visual</th>
                    <th class="p-2 border border-slate-200">Especie / Nombre</th>
                    <th class="p-2 border border-slate-200">Raza / Propósito</th>
                    <th class="p-2 border border-slate-200">Estatus</th>
                    <th class="p-2 border border-slate-200">Hash PQC</th>
                  </tr>
                </thead>
                <tbody>
                  ${animales
                    .map(
                      (a) => `
                    <tr>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(a.identificador_visual)}</td>
                      <td class="p-2 border border-slate-200 font-semibold">${escapeHtml(a.especie)}${a.nombre ? ` · ${escapeHtml(a.nombre)}` : ''}</td>
                      <td class="p-2 border border-slate-200">${escapeHtml(a.raza)} (${escapeHtml(a.proposito)})</td>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(a.estado_sanitario)}</td>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(shortHash(a.ultimo_hash, 6))}</td>
                    </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }

      ${
        lotes.length > 0
          ? `<div class="space-y-1.5">
              <h3 class="text-xs font-bold uppercase text-[#143022]">Inventario de Lotes Agrícolas</h3>
              <table class="w-full text-left text-xs border-collapse border border-slate-200">
                <thead class="bg-[#F1F5F2] text-[#143022]">
                  <tr>
                    <th class="p-2 border border-slate-200">Código</th>
                    <th class="p-2 border border-slate-200">Rubro / Variedad</th>
                    <th class="p-2 border border-slate-200">Superficie</th>
                    <th class="p-2 border border-slate-200">Estado</th>
                    <th class="p-2 border border-slate-200">Hash PQC</th>
                  </tr>
                </thead>
                <tbody>
                  ${lotes
                    .map(
                      (l) => `
                    <tr>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(l.codigo_lote)}</td>
                      <td class="p-2 border border-slate-200 font-semibold">${escapeHtml(l.rubro)}${l.variedad ? ` (${escapeHtml(l.variedad)})` : ''}</td>
                      <td class="p-2 border border-slate-200 font-mono">${l.superficie_ha} ha</td>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(l.estado_lote)}</td>
                      <td class="p-2 border border-slate-200 font-mono">${escapeHtml(shortHash(l.ultimo_hash, 6))}</td>
                    </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }
    `;
  }

  const modal = document.createElement('div');
  modal.id = 'agropass-dossier-print-modal';
  modal.className =
    'fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-[#14261D]/70 backdrop-blur-sm overflow-y-auto';

  const close = (): void => modal.remove();
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  modal.innerHTML = `
    <div id="agropass-dossier-print-sheet" class="w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92dvh] overflow-y-auto">
      <div class="dossier-no-print flex items-center justify-between gap-3 px-6 py-3.5 bg-[#F1F5F2] border-b border-slate-200">
        <span class="text-xs font-semibold text-[#1B4332]">Dossier Oficial PDF · Hacienda Ultra IA</span>
        <div class="flex items-center gap-2">
          <button type="button" id="btn-dossier-print-pdf" class="px-4 py-1.5 rounded-full bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-semibold cursor-pointer">
            📄 Descargar / Guardar PDF
          </button>
          <button type="button" id="btn-dossier-close" class="w-8 h-8 rounded-full bg-white border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer">
            ✕
          </button>
        </div>
      </div>

      <div class="p-6 sm:p-8 space-y-6">
        <!-- Encabezado Institucional del Dossier -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b-2 border-[#1B4332]">
          <div class="flex items-center gap-3.5">
            ${
              logoUrl && /^https?:\/\//i.test(logoUrl)
                ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(fincaName)}" class="w-16 h-16 rounded-full object-cover border-2 border-[#D4AF37] bg-white shrink-0" />`
                : `<div class="w-16 h-16 rounded-full bg-[#1B4332] text-white font-bold text-xl flex items-center justify-center border-2 border-[#D4AF37] shrink-0">
                    ${escapeHtml(fincaName.slice(0, 2).toUpperCase())}
                  </div>`
            }
            <div>
              <p class="text-[11px] font-bold uppercase tracking-wider text-[#7F4F24]">AgroPass 360 · Certificado Oficial de Trazabilidad</p>
              <h1 class="text-2xl font-bold text-[#143022]">${escapeHtml(fincaName)}</h1>
              <p class="text-xs text-slate-600">${escapeHtml(ubicacion)} · ${escapeHtml(codigoSanitario)}</p>
            </div>
          </div>
          <div class="text-left sm:text-right text-[11px] font-mono text-slate-500">
            <p class="font-bold text-[#1B4332]">Plan Hacienda Ultra IA</p>
            <p>Emitido: ${escapeHtml(nowStr)}</p>
          </div>
        </div>

        <p class="text-xs font-semibold text-[#1B4332] bg-[#F1F5F2] px-3.5 py-2 rounded-xl border border-[#1B4332]/15">
          ${escapeHtml(headerSubtitle)}
        </p>

        ${bodyHtml}

        <!-- Pie Criptográfico PQC -->
        <div class="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
          <span>Sello Híbrido Post-Cuántico: NIST FIPS 204 ML-DSA-65 + Ed25519 · SHA3-256</span>
          <span>Verificación pública: ${escapeHtml(targetUrl)}</span>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  modal.querySelector('#btn-dossier-close')?.addEventListener('click', close);
  modal.querySelector('#btn-dossier-print-pdf')?.addEventListener('click', () => {
    pushToast('Abriendo diálogo de exportación PDF / Impresión…', 'info');
    window.print();
  });
}
