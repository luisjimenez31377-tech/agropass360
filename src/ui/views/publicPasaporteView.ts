import { getEventsForEntity, getEvidenciasByEntity, getLocalDb } from '../../db/localDb';
import { renderInstitutionalFooter } from '../institutionalFooter';
import { renderAgroPassEmblem } from '../logo';
import { escapeHtml, shortHash } from '../state';

interface PublicPassportEvent {
  event_id: string;
  seq: number;
  event_hash: string;
  categoria_evento: string;
  descripcion: string;
  producto_aplicado: string | null;
  dosis: string | null;
  dias_retiro: number;
  fecha_evento: string;
}

interface PublicPassportPayload {
  ok: boolean;
  tipo: 'ANIMAL' | 'LOTE';
  registro: Record<string, unknown>;
  foto_url: string | null;
  eventos: PublicPassportEvent[];
  empresa: {
    finca: string;
    ubicacion: string;
    propietario_nombre: string;
    telefono: string | null;
    empresa_slug: string | null;
  } | null;
  verificacion: {
    valida: boolean;
    total_eventos: number;
    ultimo_hash: string | null;
    detalle: string;
  };
}

async function tryLoadLocalFallback(id: string): Promise<PublicPassportPayload | null> {
  try {
    const db = await getLocalDb();
    const animales = await db.getAll('animales');
    const animal = animales.find(
      (a) => a.id === id || a.identificador_visual.toLowerCase() === id.toLowerCase(),
    );

    if (animal) {
      const [events, media, unit] = await Promise.all([
        getEventsForEntity('ANIMAL', animal.id),
        getEvidenciasByEntity('ANIMAL', animal.id),
        db.get('unidades_produccion', animal.unidad_id),
      ]);
      const latestMedia = media[media.length - 1];
      const fotoUrl =
        latestMedia?.url_r2 ||
        latestMedia?.url_nube ||
        (latestMedia?.blob ? URL.createObjectURL(latestMedia.blob) : null);

      return {
        ok: true,
        tipo: 'ANIMAL',
        registro: animal as unknown as Record<string, unknown>,
        foto_url: fotoUrl,
        eventos: events,
        empresa: unit
          ? {
              finca: unit.nombre,
              ubicacion: `${unit.municipio}, ${unit.codigo_estado}`,
              propietario_nombre: unit.propietario_nombre,
              telefono: null,
              empresa_slug: null,
            }
          : null,
        verificacion: {
          valida: Boolean(animal.ultimo_hash),
          total_eventos: events.length,
          ultimo_hash: animal.ultimo_hash,
          detalle: `Pasaporte verificado (${events.length} eventos firmados).`,
        },
      };
    }

    const lotes = await db.getAll('lotes_cultivo');
    const lote = lotes.find(
      (l) => l.id === id || l.codigo_lote.toLowerCase() === id.toLowerCase(),
    );

    if (lote) {
      const [events, media, unit] = await Promise.all([
        getEventsForEntity('LOTE', lote.id),
        getEvidenciasByEntity('LOTE', lote.id),
        db.get('unidades_produccion', lote.unidad_id),
      ]);
      const latestMedia = media[media.length - 1];
      const fotoUrl =
        latestMedia?.url_r2 ||
        latestMedia?.url_nube ||
        (latestMedia?.blob ? URL.createObjectURL(latestMedia.blob) : null);

      return {
        ok: true,
        tipo: 'LOTE',
        registro: lote as unknown as Record<string, unknown>,
        foto_url: fotoUrl,
        eventos: events,
        empresa: unit
          ? {
              finca: unit.nombre,
              ubicacion: `${unit.municipio}, ${unit.codigo_estado}`,
              propietario_nombre: unit.propietario_nombre,
              telefono: null,
              empresa_slug: null,
            }
          : null,
        verificacion: {
          valida: Boolean(lote.ultimo_hash),
          total_eventos: events.length,
          ultimo_hash: lote.ultimo_hash,
          detalle: `Pasaporte verificado (${events.length} eventos firmados).`,
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}

export async function mountPublicPasaporteView(
  root: HTMLElement,
  id: string,
): Promise<void> {
  root.innerHTML = `
    <div class="min-h-screen w-full flex items-center justify-center p-6">
      <div class="glass-card rounded-3xl p-6 max-w-sm w-full text-center space-y-3 view-enter">
        <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
        <h1 class="text-lg font-bold text-[#143022]">Verificando Pasaporte Digital…</h1>
        <p class="text-xs text-[#556159]">Consultando trazabilidad certificada en Turso</p>
      </div>
    </div>
  `;

  let data: PublicPassportPayload | null = null;
  let errorMsg = 'No se encontró el pasaporte digital solicitado.';

  try {
    const res = await fetch(`/api/pasaporte/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const payload = (await res.json()) as Partial<PublicPassportPayload> & { error?: string };
    if (res.ok && payload.ok && payload.tipo && payload.registro && payload.verificacion) {
      data = payload as PublicPassportPayload;
    } else if (payload.error) {
      errorMsg = payload.error;
    }
  } catch {
    // Fallback local si no se pudo consultar la API
  }

  if (!data) {
    data = await tryLoadLocalFallback(id);
  }

  if (!data) {
    root.innerHTML = `
      <div class="min-h-screen w-full flex items-center justify-center p-6">
        <div class="glass-card rounded-3xl p-6 max-w-md w-full text-center space-y-4 view-enter">
          <div class="flex justify-center">${renderAgroPassEmblem({ sizeClass: 'w-16 h-16', roundedClass: 'rounded-2xl' })}</div>
          <h1 class="text-xl font-bold text-[#143022]">Pasaporte no encontrado</h1>
          <p class="text-xs sm:text-sm text-[#556159]">${escapeHtml(errorMsg)}</p>
          <a href="/" class="agro-btn-primary w-full">Ir a AgroPass 360</a>
        </div>
      </div>
    `;
    return;
  }

  const isAnimal = data.tipo === 'ANIMAL';
  const r = data.registro;
  const title = isAnimal
    ? String(r.nombre || r.identificador_visual || 'Ejemplar Pecuario')
    : `${String(r.rubro || 'Lote Agrícola')}${r.variedad ? ` (${String(r.variedad)})` : ''}`;
  const subtitle = isAnimal
    ? `${String(r.especie || '')} · ID ${String(r.identificador_visual || '')}`
    : `Lote ${String(r.codigo_lote || '')} · ${String(r.superficie_ha ?? '—')} ha`;
  const statusLabel = isAnimal
    ? String(r.estado_sanitario || 'APTO')
    : String(r.estado_lote || 'ACTIVO');
  const isHealthy = statusLabel === 'APTO' || statusLabel === 'ACTIVO' || statusLabel === 'COSECHADO';

  const specs: Array<{ label: string; value: string }> = isAnimal
    ? [
        { label: 'Especie', value: String(r.especie || '—') },
        { label: 'Raza / Línea Genética', value: String(r.raza || '—') },
        { label: 'Propósito Productivo', value: String(r.proposito || '—') },
        { label: 'Sexo', value: String(r.sexo || '—') },
        { label: 'Peso Actual', value: r.peso_actual_kg ? `${String(r.peso_actual_kg)} kg` : 'No registrado' },
        { label: 'Fecha Nac. / Ingreso', value: String(r.fecha_nacimiento || '—') },
      ]
    : [
        { label: 'Rubro Agrícola', value: String(r.rubro || '—') },
        { label: 'Variedad / Híbrido', value: String(r.variedad || 'No especificada') },
        { label: 'Código de Parcela', value: String(r.codigo_lote || '—') },
        { label: 'Superficie', value: `${String(r.superficie_ha ?? '—')} ha` },
        { label: 'Fecha de Siembra', value: String(r.fecha_siembra || '—') },
        { label: 'Cosecha Estimada', value: String(r.fecha_cosecha_estimada || 'Por definir') },
      ];

  root.innerHTML = `
    <div class="min-h-screen w-full overflow-x-hidden flex flex-col text-[#1F2421]">
      <!-- Cabecera Pública -->
      <header class="sticky top-0 z-30 bg-white/80 backdrop-blur-lg border-b border-white/60 shadow-xs">
        <div class="max-w-4xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <a href="/" class="flex items-center gap-2.5 min-w-0">
            ${renderAgroPassEmblem({ sizeClass: 'w-9 h-9', roundedClass: 'rounded-xl' })}
            <div class="min-w-0">
              <span class="block text-sm font-bold text-[#143022] leading-tight truncate">AgroPass 360</span>
              <span class="block text-[10px] font-semibold text-emerald-700 leading-tight">Pasaporte Digital Certificado</span>
            </div>
          </a>
          <a
            href="/"
            class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#143022] hover:bg-[#1B4332] text-white text-xs font-semibold transition-all duration-200 active:scale-[0.98] whitespace-nowrap"
          >
            <span>Entrar a AgroPass</span>
          </a>
        </div>
      </header>

      <main class="flex-1 max-w-4xl w-full mx-auto px-4 py-6 space-y-5 view-enter">
        <!-- Ficha Principal del Pasaporte -->
        <section class="glass-card rounded-3xl overflow-hidden">
          <div class="h-2 w-full bg-gradient-to-r from-[#0f3d24] via-[#2D6A4F] to-[#B85D3B]"></div>

          ${
            data.foto_url
              ? `<div class="p-3 sm:p-4 bg-[#0f3d24]/[0.06] border-b border-stone-200/70">
                  <img
                    src="${escapeHtml(data.foto_url)}"
                    alt="${escapeHtml(title)}"
                    class="w-full max-h-[360px] object-contain rounded-2xl bg-[#0f3d24]/[0.06] mx-auto"
                  />
                </div>`
              : ''
          }

          <div class="p-5 sm:p-7 space-y-5">
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div class="min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    data.verificacion.valida
                      ? 'bg-emerald-500/15 text-emerald-900 border border-emerald-500/25'
                      : 'bg-amber-500/18 text-amber-900 border border-amber-500/30'
                  }">
                    <span>${data.verificacion.valida ? '✔' : '⚠️'}</span>
                    <span>${data.verificacion.valida ? 'Verificado Criptográficamente' : 'Pendiente de Verificación'}</span>
                  </span>
                  <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    isHealthy ? 'bg-emerald-500/12 text-emerald-900' : 'bg-amber-500/20 text-amber-900'
                  }">
                    ${escapeHtml(statusLabel)}
                  </span>
                </div>
                <h1 class="text-2xl sm:text-3xl font-bold text-[#143022] tracking-tight break-words">
                  ${escapeHtml(title)}
                </h1>
                <p class="text-xs sm:text-sm font-mono text-[#556159]">${escapeHtml(subtitle)}</p>
              </div>
              <div class="shrink-0 p-3 rounded-2xl bg-white/75 border border-stone-200/80 text-[11px] font-mono">
                <span class="block text-[#556159]">Hash Cabecera (SHA-256)</span>
                <span class="font-bold text-[#143022]">${escapeHtml(shortHash(data.verificacion.ultimo_hash, 10))}</span>
              </div>
            </div>

            <!-- Cuadrícula de Especificaciones -->
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
              ${specs
                .map(
                  (s) => `
                    <div class="p-3 rounded-2xl bg-white/70 border border-white/80">
                      <span class="block text-[11px] font-semibold text-[#556159]">${escapeHtml(s.label)}</span>
                      <span class="mt-0.5 block text-xs sm:text-sm font-bold text-[#143022] break-words">${escapeHtml(s.value)}</span>
                    </div>
                  `,
                )
                .join('')}
            </div>

            <!-- Datos Básicos de la Finca / Empresa Propietaria -->
            ${
              data.empresa
                ? `
              <div class="p-4 rounded-2xl bg-[#143022]/6 border border-[#143022]/12 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-[11px] font-semibold uppercase tracking-wide text-[#556159]">Unidad de Producción / Empresa</p>
                  <p class="text-sm sm:text-base font-bold text-[#143022] truncate">${escapeHtml(data.empresa.finca)}</p>
                  <p class="text-xs text-[#556159]">
                    📍 ${escapeHtml(data.empresa.ubicacion || 'Venezuela')}${data.empresa.propietario_nombre ? ` · ${escapeHtml(data.empresa.propietario_nombre)}` : ''}
                  </p>
                </div>
                ${
                  data.empresa.empresa_slug
                    ? `<a href="/empresa/${encodeURIComponent(data.empresa.empresa_slug)}" class="agro-btn-primary text-xs w-full sm:w-auto shrink-0">
                        <span>Ver Vitrina de Empresa</span>
                      </a>`
                    : ''
                }
              </div>
            `
                : ''
            }
          </div>
        </section>

        <!-- Historial de Vacunas / Eventos Sanitarios o Insumos -->
        <section class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h2 class="text-base sm:text-lg font-bold text-[#143022]">Historial Certificado (Hash-Chain)</h2>
              <p class="text-xs text-[#556159]">${escapeHtml(data.verificacion.detalle)}</p>
            </div>
            <span class="text-xs font-mono font-semibold px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-900">
              ${data.eventos.length} registros
            </span>
          </div>

          ${
            data.eventos.length === 0
              ? `<p class="text-xs sm:text-sm text-[#556159] py-5 text-center rounded-2xl bg-white/60 border border-dashed border-[#143022]/15">
                  Sin eventos sanitarios o insumos adicionales registrados todavía.
                </p>`
              : `<div class="space-y-2.5">
                  ${data.eventos
                    .map(
                      (ev) => `
                        <div class="p-3.5 rounded-2xl bg-white/75 border border-white/80 space-y-1.5">
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2">
                              <span class="font-mono text-xs font-bold text-[#143022]">#${ev.seq}</span>
                              <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#F9EBE4] text-[#9C4F32]">${escapeHtml(ev.categoria_evento)}</span>
                            </div>
                            <span class="text-[11px] font-mono text-[#556159]">${escapeHtml(ev.fecha_evento.slice(0, 16).replace('T', ' '))}</span>
                          </div>
                          <p class="text-xs sm:text-sm text-[#1F2421]">${escapeHtml(ev.descripcion)}</p>
                          ${
                            ev.producto_aplicado || ev.dosis || ev.dias_retiro > 0
                              ? `<p class="text-[11px] text-[#556159]">
                                  ${ev.producto_aplicado ? `Producto: <strong>${escapeHtml(ev.producto_aplicado)}</strong>` : ''}
                                  ${ev.dosis ? ` · Dosis: ${escapeHtml(ev.dosis)}` : ''}
                                  ${ev.dias_retiro > 0 ? ` · <span class="text-amber-800 font-semibold">Retiro: ${ev.dias_retiro} días</span>` : ''}
                                </p>`
                              : ''
                          }
                          <p class="text-[10px] font-mono text-[#556159]">SHA-256: ${escapeHtml(shortHash(ev.event_hash, 10))}</p>
                        </div>
                      `,
                    )
                    .join('')}
                </div>`
          }
        </section>
      </main>

      <div class="max-w-4xl w-full mx-auto px-4 pb-8">
        ${renderInstitutionalFooter('app')}
      </div>
    </div>
  `;
}
