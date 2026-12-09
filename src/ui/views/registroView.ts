import QRCode from 'qrcode';
import {
  GENESIS_HASH,
  signChainedEvent,
  type SignedEventEnvelope,
} from '../../crypto/offlineSecurity';
import {
  generateUUIDv7,
  type AnimalRecord,
  type CategoriaEvento,
  type EspeciePecuaria,
  type LoteCultivoRecord,
  type ModalidadRegistro,
  type PropositoAnimal,
  type SexoAnimal,
  type UnidadProduccionRecord,
} from '../../db/localDb';
import {
  compressImageToWebP,
  type CompressedWebPResult,
} from '../../media/imageProcessor';
import {
  generateSignedQrDataUrl,
  getWebNfcDiagnostics,
  isWebNfcSupported,
} from '../../nfc/hybridReaderWriter';
import {
  openSharePassportGuideModal,
  scanNfcTagAndOpen,
  sharePassportDirect,
  writeUrlToNfcTag,
} from '../shareNfcHelper';
import { openPaymentCheckoutModal } from '../paymentCheckoutModal';
import { renderUltraUpgradeCardHtml } from '../plansSection';
import {
  appState,
  buildAuthHeaders,
  buildPublicUrl,
  escapeHtml,
  formatBs,
  isHaciendaUltraSession,
  isSuperAdminSession,
  notifyState,
  pushToast,
  refreshTelemetry,
  shortHash,
  SPECIES_CATALOG,
} from '../state';

type RegistroSubTab = 'cultivos' | 'pecuario' | 'evento' | 'csv';

interface EspecieFormConfig {
  razaPlaceholder: string;
  nombrePlaceholder: string;
  propositos: Array<{ value: PropositoAnimal; label: string }>;
}

const PEC_ESPECIE_SUBTITLES: Record<EspeciePecuaria, string> = {
  BOVINO: 'Carne / Doble Propósito',
  BUFALINO: 'Leche / Carne de Agua',
  EQUINO: 'Trabajo / Cría y Paso',
  PORCINO: 'Engorde / Genética',
  OVINO: 'Carne / Lana Tropical',
  CAPRINO: 'Leche / Quesería',
  AVICOLA: 'Ponedoras / Engorde',
  CUNICOLA: 'Carne / Reproducción',
  APICOLA: 'Miel / Polinización',
};

const PEC_ESPECIE_CONFIG: Record<EspeciePecuaria, EspecieFormConfig> = {
  BOVINO: {
    razaPlaceholder: 'Ej. Carora, Brahman, Gyr, Girolando, Holstein',
    nombrePlaceholder: 'Ej. Tormenta / Lote Potrero Norte',
    propositos: [
      { value: 'LECHE', label: 'Leche' },
      { value: 'CEBA', label: 'Carne' },
      { value: 'LECHE', label: 'Doble Propósito' },
      { value: 'CRIA', label: 'Cría / Genética' },
    ],
  },
  BUFALINO: {
    razaPlaceholder: 'Ej. Murrah, Mediterráneo, Jafarabadi, Carabao',
    nombrePlaceholder: 'Ej. Reina del Caño / Módulo Apure',
    propositos: [
      { value: 'LECHE', label: 'Leche (Quesería)' },
      { value: 'CEBA', label: 'Carne' },
      { value: 'CRIA', label: 'Doble Propósito' },
      { value: 'TRABAJO', label: 'Trabajo / Tracción' },
    ],
  },
  AVICOLA: {
    razaPlaceholder: 'Ej. Cobb 500, Ross 308, Hy-Line Brown, Lohmann, Criolla',
    nombrePlaceholder: 'Ej. Galpón Norte B-02',
    propositos: [
      { value: 'CEBA', label: 'Engorde (Pollo de Carne)' },
      { value: 'POSTURA', label: 'Postura (Huevo Comercial)' },
      { value: 'CRIA', label: 'Reproducción / Genética' },
      { value: 'POSTURA', label: 'Doble Propósito' },
    ],
  },
  PORCINO: {
    razaPlaceholder: 'Ej. Landrace, Yorkshire, Duroc, Pietrain, Hampshire',
    nombrePlaceholder: 'Ej. Camada Nave Ceba 3',
    propositos: [
      { value: 'CEBA', label: 'Engorde / Ceba' },
      { value: 'CRIA', label: 'Cría / Maternidad' },
      { value: 'CRIA', label: 'Genética / Reproductor' },
    ],
  },
  CAPRINO: {
    razaPlaceholder: 'Ej. Alpina, Saanen, Nubian, Toggenburg, Canaria',
    nombrePlaceholder: 'Ej. Aprisco Lara 1',
    propositos: [
      { value: 'LECHE', label: 'Leche' },
      { value: 'CEBA', label: 'Carne' },
      { value: 'LECHE', label: 'Doble Propósito' },
      { value: 'CRIA', label: 'Cría / Genética' },
    ],
  },
  OVINO: {
    razaPlaceholder: 'Ej. West African, Santa Inés, Dorper, Katahdin, Pelibuey',
    nombrePlaceholder: 'Ej. Rebaño Aprisco Sur',
    propositos: [
      { value: 'CEBA', label: 'Carne' },
      { value: 'CRIA', label: 'Cría / Genética' },
      { value: 'CRIA', label: 'Piel / Lana' },
    ],
  },
  EQUINO: {
    razaPlaceholder: 'Ej. Criollo Venezolano, Cuarto de Milla, Pura Sangre, Paso Fino',
    nombrePlaceholder: 'Ej. Relámpago / Box #12',
    propositos: [
      { value: 'TRABAJO', label: 'Trabajo de Llano / Vaquería' },
      { value: 'DEPORTE', label: 'Deporte / Coleo' },
      { value: 'CRIA', label: 'Cría / Genética' },
      { value: 'DEPORTE', label: 'Recreación' },
    ],
  },
  CUNICOLA: {
    razaPlaceholder: 'Ej. Nueva Zelanda Blanco, California, Rex, Chinchilla',
    nombrePlaceholder: 'Ej. Módulo Jaulas C-4',
    propositos: [
      { value: 'CEBA', label: 'Carne' },
      { value: 'CRIA', label: 'Cría / Genética' },
      { value: 'CRIA', label: 'Piel / Reproducción' },
    ],
  },
  APICOLA: {
    razaPlaceholder: 'Ej. Apis mellifera, Italiana, Carniola, Melipona',
    nombrePlaceholder: 'Ej. Apiario Sierra Nevada',
    propositos: [
      { value: 'MIEL', label: 'Miel / Propóleo' },
      { value: 'TRABAJO', label: 'Polinización' },
      { value: 'CRIA', label: 'Cría de Reinas / Núcleos' },
    ],
  },
};

interface CultivoRubroConfig {
  key: string;
  icon: string;
  label: string;
  subtitle: string;
  lotePlaceholder: string;
  variedadPlaceholder: string;
  insumosPlaceholder: string;
}

const CULTIVO_RUBRO_CONFIG: CultivoRubroConfig[] = [
  {
    key: 'maiz',
    icon: '🌽',
    label: 'Maíz',
    subtitle: 'Blanco / Amarillo',
    lotePlaceholder: 'PARC-MAIZ-2026-A',
    variedadPlaceholder: 'Ej. Himeca 3005, Turén 2000, INIA-7',
    insumosPlaceholder: 'Ej. Urea + Fórmula Completa NPK 15-15-15',
  },
  {
    key: 'arroz',
    icon: '🌾',
    label: 'Arroz',
    subtitle: 'Paddy / Riego',
    lotePlaceholder: 'PARC-ARROZ-2026-01',
    variedadPlaceholder: 'Ej. Araure 4, Fonaiap 1, SD-20A',
    insumosPlaceholder: 'Ej. Biofertilizante + Control Biológico',
  },
  {
    key: 'cafe',
    icon: '☕',
    label: 'Café',
    subtitle: 'Arábica / Caturra',
    lotePlaceholder: 'FINCA-CAFE-2026-B',
    variedadPlaceholder: 'Ej. Caturra Rojo, Catuaí, Bourbon',
    insumosPlaceholder: 'Ej. Compost Orgánico + Caldo Bordelés',
  },
  {
    key: 'cacao',
    icon: '🍫',
    label: 'Cacao',
    subtitle: 'Criollo Porcelana / Chuao',
    lotePlaceholder: 'CAC-PORCELANA-2026',
    variedadPlaceholder: 'Ej. Criollo Porcelana, Chuao, Ocumare 61',
    insumosPlaceholder: 'Ej. Trichoderma harzianum + Abono Orgánico',
  },
  {
    key: 'cana',
    icon: '🎋',
    label: 'Caña de Azúcar',
    subtitle: 'Centrales Azucareros',
    lotePlaceholder: 'TABLON-CANA-2026-04',
    variedadPlaceholder: 'Ej. V75-6, PR61-632, C323-68',
    insumosPlaceholder: 'Ej. Madurante + Fertilización Foliar',
  },
  {
    key: 'platano',
    icon: '🍌',
    label: 'Plátano y Cambur',
    subtitle: 'Hartón / Cavendish',
    lotePlaceholder: 'PLAT-HARTON-2026-02',
    variedadPlaceholder: 'Ej. Plátano Hartón, Cambur Pineo Gigante',
    insumosPlaceholder: 'Ej. Potasio + Control Sigatoka Negra',
  },
  {
    key: 'papa',
    icon: '🥔',
    label: 'Papa',
    subtitle: 'Granola / Andina',
    lotePlaceholder: 'PAPA-ANDINA-2026-03',
    variedadPlaceholder: 'Ej. Granola, Única, Andinita',
    insumosPlaceholder: 'Ej. Micorrizas + Fungicida Preventivo',
  },
  {
    key: 'yuca',
    icon: '🌿',
    label: 'Yuca',
    subtitle: 'Dulce / Amarga',
    lotePlaceholder: 'YUCA-DULCE-2026-01',
    variedadPlaceholder: 'Ej. Valenciana, Tempranita, Bolívar 32',
    insumosPlaceholder: 'Ej. Enraizante Natural + Materia Orgánica',
  },
  {
    key: 'tomate',
    icon: '🍅',
    label: 'Tomate',
    subtitle: 'Perita / Manzano',
    lotePlaceholder: 'INV-TOMATE-2026-05',
    variedadPlaceholder: 'Ej. Río Grande, Perita, Santa Clara',
    insumosPlaceholder: 'Ej. Calcio-Boro + Extracto de Neem',
  },
  {
    key: 'cebolla',
    icon: '🧅',
    label: 'Cebolla',
    subtitle: 'Roja / Blanca',
    lotePlaceholder: 'CEB-QUIBOR-2026-02',
    variedadPlaceholder: 'Ej. Texas Early Grano, Roja Criolla',
    insumosPlaceholder: 'Ej. Azufre Agrícola + Humus de Lombriz',
  },
  {
    key: 'pimenton',
    icon: '🫑',
    label: 'Pimentón',
    subtitle: 'Californiano / Híbrido',
    lotePlaceholder: 'PIM-LOTE-2026-03',
    variedadPlaceholder: 'Ej. Cacique, Natalia, Magali',
    insumosPlaceholder: 'Ej. Fertirriego NPK + Trichoderma',
  },
  {
    key: 'aguacate',
    icon: '🥑',
    label: 'Aguacate',
    subtitle: 'Choquette / Hass',
    lotePlaceholder: 'AGUA-HASS-2026-01',
    variedadPlaceholder: 'Ej. Choquette, Hass, Pollock',
    insumosPlaceholder: 'Ej. Quelatos de Zinc + Abono Orgánico',
  },
];

function findCultivoConfig(rubroInput: string): CultivoRubroConfig | null {
  const normalized = rubroInput
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!normalized) return null;
  return (
    CULTIVO_RUBRO_CONFIG.find((item) => {
      const labelNorm = item.label
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return (
        normalized === item.key ||
        normalized.includes(item.key) ||
        labelNorm.includes(normalized) ||
        normalized.includes(labelNorm)
      );
    }) ?? null
  );
}

interface IssuedPassportState {
  title: string;
  subtitle: string;
  publicUrl: string;
  payload: string;
  qrDataUrl: string;
  envelope: SignedEventEnvelope;
  photoPreviewUrl: string | null;
  photoSizeKb: number | null;
  nfcWrittenUid: string | null;
}

async function generatePublicPassportQrDataUrl(publicUrl: string): Promise<string> {
  return QRCode.toDataURL(publicUrl, {
    errorCorrectionLevel: 'M',
    width: 320,
    margin: 2,
    color: { dark: '#0f3d24', light: '#FFFFFF' },
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function uploadEvidenceToR2Now(params: {
  evidenciaId: string;
  unidadId: string;
  entidadTipo: 'ANIMAL' | 'LOTE' | 'EVENTO';
  entidadId: string;
  fotoSha256: string;
  blob: Blob;
}): Promise<string | null> {
  const dataBase64 = await blobToBase64(params.blob);
  const res = await fetch('/api/upload-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      evidencia_id: params.evidenciaId,
      unidad_id: params.unidadId,
      entidad_tipo: params.entidadTipo,
      entidad_id: params.entidadId,
      foto_sha256: params.fotoSha256,
      content_type: 'image/webp',
      data_base64: dataBase64,
    }),
  });
  const payload = (await res.json()) as { ok?: boolean; url_r2?: string; error?: string };
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || `Error subiendo imagen a Cloudflare R2 (${res.status}).`);
  }
  return payload.url_r2 ?? null;
}

async function persistPasaporteInTurso(payload: Record<string, unknown>): Promise<{
  id: string;
  unidad_id: string;
  token_publico: string;
}> {
  const session = appState.currentSession;
  if (session && session.rol !== 'SUPER_ADMIN' && session.kybStatus !== 'APROBADO') {
    throw new Error(
      'Verificación Legal KYB requerida: completa tu RIF, RUNOPPA y Registro de Hierro en Perfil y espera aprobación de SUPER_ADMIN.',
    );
  }
  const res = await fetch('/api/pasaporte', {
    method: 'POST',
    headers: buildAuthHeaders(appState.currentSession, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    id?: string;
    unidad_id?: string;
    token_publico?: string;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.id) {
    throw new Error(
      data.error || 'No se pudo guardar el pasaporte en Turso. Verifica tu conexión a internet.',
    );
  }
  return {
    id: data.id,
    unidad_id: data.unidad_id || appState.activeUnidadId,
    token_publico: data.token_publico || data.id,
  };
}

const DRAFT_STORAGE_KEY = 'agropass_draft_registro';

let activeSubTab: RegistroSubTab = 'pecuario';
let selectedSpecies: EspeciePecuaria = 'BOVINO';
let selectedModalidad: ModalidadRegistro = 'INDIVIDUAL';
let selectedCultivoKey = 'maiz';
let stagedPhotoFile: File | null = null;
let stagedCompressed: CompressedWebPResult | null = null;
let stagedPhotoUrl: string | null = null;
let stagedOriginDocDataUrl: string | null = null;
let stagedOriginDocName: string | null = null;
let demoBypassEnabled = false;
let issuedPassport: IssuedPassportState | null = null;

const MAX_ORIGIN_DOC_BYTES = 2 * 1024 * 1024;

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('No se pudo codificar la fotografía.'));
    reader.readAsDataURL(blob);
  });
}

async function readOriginDocAsDataUrl(file: File): Promise<string> {
  if (file.size > MAX_ORIGIN_DOC_BYTES) {
    throw new Error(`El documento "${file.name}" supera el límite de 2 MB.`);
  }
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isImage = file.type.startsWith('image/');
  if (!isPdf && !isImage) {
    throw new Error(`Formato no válido para "${file.name}". Usa una imagen (JPG/PNG/WebP) o PDF.`);
  }
  const rawDataUrl = await blobToDataUrl(file);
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

interface RegistroDraftData {
  subTab: RegistroSubTab;
  species: EspeciePecuaria;
  fields: Record<string, string>;
}

function saveRegistroDraft(form: HTMLFormElement): void {
  try {
    const fields: Record<string, string> = {};
    form
      .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'input:not([type="file"]), select, textarea',
      )
      .forEach((el) => {
        const key = el.name || el.dataset.metaKey;
        if (key) {
          fields[key] = el.value;
        }
      });
    const draft: RegistroDraftData = {
      subTab: activeSubTab,
      species: selectedSpecies,
      fields,
    };
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage quota errors
  }
}

function restoreRegistroDraft(form: HTMLFormElement): void {
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw) as RegistroDraftData;
    if (!draft || draft.subTab !== activeSubTab) return;
    if (activeSubTab === 'pecuario' && draft.species !== selectedSpecies) return;

    for (const [key, val] of Object.entries(draft.fields ?? {})) {
      if (typeof val !== 'string' || val === '') continue;
      const el =
        form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          `[name="${CSS.escape(key)}"]`,
        ) ??
        form.querySelector<HTMLInputElement>(`[data-meta-key="${CSS.escape(key)}"]`);
      if (el) {
        el.value = val;
      }
    }
  } catch {
    // ignore invalid draft JSON
  }
}

let pendingDemoPreset: 'pecuario' | 'agricola' | null = null;
let pendingAiExtraction: Record<string, unknown> | null = null;
let aiScannerOpen = false;
let stagedCommercialCopy = '';
let csvImportMode: 'LOTE' | 'ANIMAL' = 'LOTE';
let csvRawText = '';

function applyDemoPresetToForm(form: HTMLFormElement, preset: 'pecuario' | 'agricola'): void {
  const setVal = (selector: string, val: string): void => {
    const el = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector);
    if (el) el.value = val;
  };

  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);

  if (preset === 'pecuario') {
    setVal('[name="identificador_visual"]', 'VE-CAR-2026-01');
    setVal('[name="nombre"]', 'Toro Reproductor Brahman Rojo · Hacienda Santa Rosa (Carabobo)');
    setVal('[name="raza"]', 'Brahman Rojo');
    setVal('[name="proposito"]', 'CRIA');
    setVal('[name="sexo"]', 'M');
    setVal('[name="peso_actual_kg"]', '680');
    setVal('[name="fecha_nacimiento"]', '2023-06-15');
    setVal('[data-meta-key="potrero"]', 'Potrero Norte · Hacienda Santa Rosa');
    setVal('[data-meta-key="hierro"]', 'HSR-VE-CAR');
    setVal('[name="producto_aplicado"]', 'Fiebre Aftosa + Rabia Bovina');
    setVal('[name="dosis"]', '5 ml subcutáneo');
    setVal('[name="dias_retiro"]', '0');
  } else {
    const harvestDate = new Date(today.getTime() + 90 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    setVal('[name="codigo_lote"]', 'CAC-2026-09');
    setVal('[name="rubro"]', 'Lote Cacao Porcelana · Finca El Mirador (Puerto Cabello)');
    setVal('[name="variedad"]', 'Criollo Porcelana');
    setVal('[name="superficie_ha"]', '8.5');
    setVal('[name="fecha_siembra"]', todayIso);
    setVal('[name="fecha_cosecha_estimada"]', harvestDate);
    setVal('[name="agroinsumos"]', 'Control Biológico Trichoderma · Retiro 0 días');
  }
  saveRegistroDraft(form);
}

function applyAiExtractionToForm(
  form: HTMLFormElement,
  extracted: Record<string, unknown>,
): void {
  const setVal = (selector: string, val: unknown): void => {
    if (val === undefined || val === null || String(val).trim() === '') return;
    const el = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector);
    if (el) el.value = String(val).trim();
  };

  if (extracted.subTab === 'cultivos') {
    setVal('[name="codigo_lote"]', extracted.codigo_lote);
    setVal('[name="rubro"]', extracted.rubro);
    setVal('[name="variedad"]', extracted.variedad);
    setVal('[name="superficie_ha"]', extracted.superficie_ha);
    setVal('[name="fecha_siembra"]', extracted.fecha_siembra);
    setVal('[name="agroinsumos"]', extracted.agroinsumos);
  } else {
    setVal('[name="identificador_visual"]', extracted.identificador_visual);
    setVal('[name="nombre"]', extracted.nombre);
    setVal('[name="raza"]', extracted.raza);
    setVal('[name="proposito"]', extracted.proposito);
    setVal('[name="sexo"]', extracted.sexo);
    setVal('[name="peso_actual_kg"]', extracted.peso_actual_kg);
    setVal('[name="fecha_nacimiento"]', extracted.fecha_nacimiento);
    setVal('[name="producto_aplicado"]', extracted.producto_aplicado);
    setVal('[name="dosis"]', extracted.dosis);
    if (extracted.dias_retiro !== undefined) {
      setVal('[name="dias_retiro"]', extracted.dias_retiro);
    }
  }
  saveRegistroDraft(form);
}

interface ParsedCsvBulkRow {
  tipo: 'ANIMAL' | 'LOTE';
  label: string;
  sublabel: string;
  payload: Record<string, unknown>;
}

function parseCsvRows(raw: string, mode: 'LOTE' | 'ANIMAL'): ParsedCsvBulkRow[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const splitLine = (line: string): string[] =>
    line.split(delimiter).map((cell) => cell.trim().replace(/^["']|["']$/g, ''));

  const firstCells = splitLine(lines[0]).map((c) => c.toLowerCase());
  const looksHeader =
    firstCells.some((c) =>
      ['codigo_lote', 'rubro', 'especie', 'identificador', 'identificador_visual', 'raza'].includes(c),
    );
  const dataLines = looksHeader ? lines.slice(1) : lines;

  return dataLines
    .slice(0, 100)
    .map((line, i) => {
      const cols = splitLine(line);
      if (mode === 'LOTE') {
        const codigo_lote = cols[0] || `LOTE-${i + 1}`;
        const rubro = cols[1] || 'Maíz';
        const variedad = cols[2] || '';
        const superficie_ha = Number.parseFloat((cols[3] || '1').replace(',', '.')) || 1;
        const fecha_siembra = cols[4] || new Date().toISOString().slice(0, 10);
        const estado_lote = cols[5] || 'ACTIVO';
        return {
          tipo: 'LOTE' as const,
          label: `${rubro}${variedad ? ` (${variedad})` : ''}`,
          sublabel: `${codigo_lote} · ${superficie_ha} ha · ${fecha_siembra}`,
          payload: {
            tipo: 'LOTE',
            codigo_lote,
            rubro,
            variedad: variedad || null,
            superficie_ha,
            fecha_siembra,
            estado_lote,
          },
        };
      }
      const especie = (cols[0] || 'BOVINO').toUpperCase();
      const identificador_visual = cols[1] || `VE-CSV-${i + 1}`;
      const nombre = cols[2] || '';
      const raza = cols[3] || 'Mestizo';
      const proposito = (cols[4] || 'CRIA').toUpperCase();
      const pesoRaw = cols[5] ? Number.parseFloat(cols[5].replace(',', '.')) : NaN;
      const peso_actual_kg = Number.isFinite(pesoRaw) ? pesoRaw : null;
      return {
        tipo: 'ANIMAL' as const,
        label: nombre ? `${nombre} (${identificador_visual})` : identificador_visual,
        sublabel: `${especie} · ${raza} · ${proposito}${peso_actual_kg ? ` · ${peso_actual_kg} kg` : ''}`,
        payload: {
          tipo: 'ANIMAL',
          especie,
          identificador_visual,
          nombre: nombre || null,
          raza,
          proposito,
          peso_actual_kg,
        },
      };
    });
}

function renderAiCommercialBoxHtml(hasUltra: boolean): string {
  if (!hasUltra) {
    return `
      <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div class="text-xs text-slate-600">
          <span class="font-semibold text-slate-800">✨ Redactor Comercial IA para Vitrina:</span>
          <span class="ml-1">Genera automáticamente la descripción de venta lista para publicar.</span>
        </div>
        <button type="button" data-upgrade-ultra="1" class="px-3 py-1 rounded-full text-[11px] font-semibold bg-[#D4AF37]/20 text-[#7F4F24] border border-[#D4AF37]/50 cursor-pointer">
          Disponible en Hacienda Ultra IA
        </button>
      </div>
    `;
  }
  return `
    <div class="p-4 rounded-2xl bg-[#F8FAF8] border border-[#1B4332]/20 space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <label class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">
          ✨ Ficha Comercial para Vitrina (Copiloto IA)
        </label>
        <div class="flex items-center gap-2">
          <button
            type="button"
            id="btn-ia-generate-commercial"
            class="px-3 py-1.5 rounded-full bg-[#1B4332] hover:bg-[#143022] text-white text-[11px] font-semibold transition cursor-pointer"
          >
            ✨ Generar Descripción Comercial con IA
          </button>
          ${
            stagedCommercialCopy
              ? `<button type="button" id="btn-ia-copy-commercial" class="px-3 py-1.5 rounded-full bg-white border border-slate-300 text-slate-700 text-[11px] font-semibold cursor-pointer">
                  📋 Copiar
                </button>`
              : ''
          }
        </div>
      </div>
      <textarea
        id="ia-commercial-description"
        name="descripcion_comercial_ia"
        rows="2"
        class="agro-input text-xs leading-relaxed"
        placeholder="Pulsa el botón para que la IA redacte una ficha comercial profesional con base en los campos del animal o lote…"
      >${escapeHtml(stagedCommercialCopy)}</textarea>
    </div>
  `;
}

function clearRegistroDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function renderPhotoPreviewHtml(required = false): string {
  if (stagedCompressed && stagedPhotoUrl) {
    return `<div class="flex items-center gap-3">
      <img src="${stagedPhotoUrl}" alt="Vista previa WebP" class="w-16 h-16 rounded-xl object-contain bg-[#0f3d24]/[0.06] border border-[#D5CEC0] shrink-0" />
      <div class="font-mono text-[11px] space-y-0.5 min-w-0">
        <p class="font-bold text-[#1B4332]">✔ WebP ${(stagedCompressed.peso_bytes / 1024).toFixed(1)} KB (${stagedCompressed.width}×${stagedCompressed.height})</p>
        <p class="text-[#5C645E] truncate">SHA-256: ${escapeHtml(shortHash(stagedCompressed.foto_sha256, 8))}</p>
      </div>
    </div>`;
  }
  return required
    ? 'Obligatoria. Elige una fotografía real del activo de tu galería o tómala al instante; se comprime automáticamente a WebP.'
    : 'Opcional. Elige una foto de tu galería o tómala al instante; se comprime automáticamente a WebP sin borrar el formulario.';
}

function renderOriginDocStatusHtml(): string {
  if (stagedOriginDocDataUrl && stagedOriginDocName) {
    return `<span class="font-mono text-[11px] font-bold text-[#1B4332]">✔ Documento listo: ${escapeHtml(stagedOriginDocName)}</span>`;
  }
  return '<span class="text-[11px] text-[#5C645E]">Obligatorio: Certificado de nacimiento, registro genealógico o guía INSAI (Imagen o PDF, máx. 2 MB).</span>';
}

function clearStagedPhoto(): void {
  if (stagedPhotoUrl) {
    URL.revokeObjectURL(stagedPhotoUrl);
  }
  stagedPhotoFile = null;
  stagedCompressed = null;
  stagedPhotoUrl = null;
  stagedOriginDocDataUrl = null;
  stagedOriginDocName = null;
}

function renderCommercialPricingBoxHtml(scope: 'pecuario' | 'cultivo'): string {
  const unitOptions =
    scope === 'pecuario'
      ? ['por ejemplar', 'por kg', 'por lote', 'por litro', 'por docena']
      : ['por kg', 'por saco', 'por tonelada', 'por lote', 'por caja'];

  return `
    <div class="p-4 rounded-2xl bg-[#F4F8F5] border border-[#2D6A4F]/25 space-y-3" data-commercial-pricing-box>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">Precio y Visibilidad Comercial (Opcional)</h4>
          <p class="text-[11px] text-[#5C645E]">Define si el precio aparece en QR, NFC y Vitrina o si queda privado a convenir.</p>
        </div>
        <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-white border border-[#2D6A4F]/20 text-[#1B4332]" data-price-bcv-preview>
          Tasa BCV: Bs. ${appState.bcvRate.toFixed(2)}/USD
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-[#5C645E] mb-1">Precio Referencial ($ USD)</label>
          <input name="price_usd" type="number" step="0.01" min="0" data-price-usd-input class="agro-input font-mono" placeholder="Ej. 450.00 (opcional)" />
          <p class="text-[11px] font-mono text-[#2D6A4F] mt-1" data-price-bs-live>Sin precio definido</p>
        </div>
        <div>
          <label class="block text-xs font-semibold text-[#5C645E] mb-1">Unidad de Precio</label>
          <select name="price_unit" class="agro-input">
            ${unitOptions.map((u) => `<option value="${u}">${u}</option>`).join('')}
          </select>
        </div>
      </div>

      <label class="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-stone-200 cursor-pointer">
        <input type="checkbox" name="show_price_public" value="1" data-show-price-toggle class="mt-0.5 rounded border-stone-300 text-emerald-700" />
        <div class="text-xs">
          <span class="font-bold text-[#143022] block">Mostrar precio públicamente (Vitrina, Código QR y Escaneo NFC)</span>
          <span class="text-[11px] text-[#5C645E]" data-show-price-hint>
            Desactivado: el comprador verá «Precio a convenir con la finca» y nunca verá tu monto referencial.
          </span>
        </div>
      </label>
    </div>
  `;
}

function renderPhotoDropzone(scope: 'pecuario' | 'cultivo' | 'evento' = 'evento'): string {
  const isAssetPassport = scope === 'pecuario' || scope === 'cultivo';
  const photoTitle =
    scope === 'pecuario'
      ? 'Fotografía Real del Animal (con hierro o arete) *'
      : scope === 'cultivo'
        ? 'Fotografía Real del Lote de Cosecha *'
        : 'Evidencia Fotográfica WebP (~60–80 KB)';

  return `
    <div class="space-y-4">
      ${
        isAssetPassport
          ? `
        <div class="p-4 rounded-2xl bg-[#FCFBF8] border border-[#D4AF37]/45 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label for="registro-origin-doc-input" class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">
              Documento de Respaldo del Activo *
            </label>
            <span class="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">Imagen o PDF · Obligatorio</span>
          </div>
          <input
            id="registro-origin-doc-input"
            type="file"
            accept="image/*,.pdf,application/pdf"
            class="agro-input text-xs"
          />
          <div id="registro-origin-doc-status">
            ${renderOriginDocStatusHtml()}
          </div>
        </div>`
          : ''
      }
      <div class="p-4 rounded-2xl bg-[#F6F4EE] border border-[#E2DDD2] space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label class="text-xs font-bold uppercase tracking-wide text-[#1B4332]">
            ${photoTitle}
          </label>
          <span class="font-mono text-[11px] text-[#7F4F24]">Compresión automática WebP · Cloudflare R2 + Turso</span>
        </div>
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input id="registro-photo-gallery-input" data-photo-input type="file" accept="image/*" class="hidden" />
          <input id="registro-photo-camera-input" data-photo-input type="file" accept="image/*" capture="environment" class="hidden" />
          <div class="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
            <button type="button" id="btn-registro-photo-gallery" class="agro-btn-secondary text-xs text-center">
              <span>🖼️ Subir de Galería</span>
            </button>
            <button type="button" id="btn-registro-photo-camera" class="agro-btn-primary text-xs text-center">
              <span>📸 Tomar Foto</span>
            </button>
          </div>
          <div id="registro-photo-status" class="text-xs text-[#5C645E] flex-1 min-w-0">
            ${renderPhotoPreviewHtml(isAssetPassport)}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderPassportCard(): string {
  if (!issuedPassport) return '';
  const nfcSupported = isWebNfcSupported();
  const { envelope } = issuedPassport;

  return `
    <section class="agro-card overflow-hidden border-2 border-[#1B4332]">
      <div class="bg-[#1B4332] text-white px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <p class="font-mono text-[11px] uppercase tracking-wider text-[#B7E4C7]">Pasaporte Criptográfico Emitido · Hash-Chain Seq #${envelope.event.seq}</p>
          <h3 class="text-lg font-bold">${escapeHtml(issuedPassport.title)}</h3>
          <p class="text-xs text-[#D8F3DC]">${escapeHtml(issuedPassport.subtitle)}</p>
        </div>
        <span class="font-mono text-xs bg-white/15 px-3 py-1 rounded-full self-start sm:self-center">
          ${escapeHtml(envelope.alg)} · Offline OK
        </span>
      </div>

      <div class="p-5 grid grid-cols-1 md:grid-cols-3 gap-5 items-center">
        <!-- QR Descargable -->
        <div class="flex flex-col items-center p-4 rounded-2xl bg-[#FCFBF8] border border-[#E2DDD2]">
          <img src="${issuedPassport.qrDataUrl}" alt="Código QR Pasaporte AgroPass 360" class="w-48 h-48 rounded-xl border border-[#E2DDD2] bg-white p-1.5" />
          <a
            href="${issuedPassport.qrDataUrl}"
            download="agropass360-${escapeHtml(envelope.event.event_id.slice(0, 8))}.png"
            class="mt-3 agro-btn-secondary w-full text-xs"
          >
            ⬇️ Descargar QR (.png)
          </a>
        </div>

        <!-- Metadatos Criptográficos y Acciones NFC -->
        <div class="md:col-span-2 space-y-3 min-w-0">
          <div class="p-3 rounded-xl bg-emerald-50/80 border border-emerald-500/25 min-w-0">
            <span class="text-[11px] font-semibold uppercase tracking-wide text-emerald-900 block">URL Pública del Pasaporte (Codificada en QR y NFC)</span>
            <a href="${escapeHtml(issuedPassport.publicUrl)}" target="_blank" rel="noopener noreferrer" class="text-xs sm:text-sm font-mono font-bold text-[#0f3d24] underline break-all">
              ${escapeHtml(issuedPassport.publicUrl)}
            </a>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono">
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] min-w-0">
              <span class="text-[#5C645E] block">Event ID (UUIDv7)</span>
              <span class="font-semibold text-[#1B4332] break-all">${escapeHtml(shortHash(envelope.event.event_id, 10))}</span>
            </div>
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] min-w-0">
              <span class="text-[#5C645E] block">Event Hash (SHA-256)</span>
              <span class="font-semibold text-[#1B4332] break-all">${escapeHtml(shortHash(envelope.event_hash, 10))}</span>
            </div>
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] min-w-0">
              <span class="text-[#5C645E] block">Estado NFC</span>
              <span class="font-semibold text-[#7F4F24] break-all">${escapeHtml(issuedPassport.nfcWrittenUid ?? envelope.event.nfc_uid ?? 'Listo para grabar URL')}</span>
            </div>
            <div class="p-3 rounded-xl bg-[#F6F4EE] border border-[#E2DDD2] min-w-0">
              <span class="text-[#5C645E] block">foto_sha256</span>
              <span class="font-semibold text-[#7F4F24] break-all">${escapeHtml(shortHash(envelope.event.foto_sha256, 8))}</span>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap gap-2.5 pt-2">
            <button type="button" id="btn-share-guide-modal" class="agro-btn-primary w-full lg:w-auto text-xs">
              <span>👥 Enviar Guía a Usuario / QR</span>
            </button>
            <button type="button" id="btn-share-passport" class="agro-btn-secondary w-full lg:w-auto text-xs">
              <span>📤 WhatsApp / Sistema</span>
            </button>
            <button type="button" id="btn-write-nfc-tag" class="${nfcSupported ? 'agro-btn-leather' : 'agro-btn-secondary'} w-full lg:w-auto text-xs">
              <span>📡 Grabar en Chip NFC</span>
            </button>
            <button type="button" id="btn-scan-nfc-tag" class="${nfcSupported ? 'agro-btn-amber' : 'agro-btn-secondary'} w-full lg:w-auto text-xs">
              <span>📲 Leer Chip NFC</span>
            </button>
            <button type="button" id="btn-copy-passport-payload" class="agro-btn-secondary w-full lg:w-auto text-xs">
              <span>📋 Copiar Enlace</span>
            </button>
            <button type="button" id="btn-send-to-audit" class="agro-btn-secondary w-full lg:w-auto text-xs">
              <span>🔍 Probar en Auditoría</span>
            </button>
          </div>
          <p id="passport-nfc-status" class="text-[11px] text-[#556159]">
            ${
              nfcSupported
                ? 'Graba en un chip físico NTAG213/215 o usa «Enviar Guía a Usuario / QR» para transferir sin tag físico.'
                : escapeHtml(getWebNfcDiagnostics().reason ?? 'Web NFC no detectado; usa «Enviar Guía a Usuario / QR».')
            }
          </p>
        </div>
      </div>
    </section>
  `;
}

export async function renderRegistroView(container: HTMLElement): Promise<void> {
  let unidades: UnidadProduccionRecord[] = [];
  let animales: AnimalRecord[] = [];
  let lotes: LoteCultivoRecord[] = [];
  let loadError = '';

  try {
    const res = await fetch('/api/pasaporte?list=1', {
      method: 'GET',
      cache: 'no-store',
      headers: buildAuthHeaders(appState.currentSession, { Accept: 'application/json' }),
    });
    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      unidades?: UnidadProduccionRecord[];
      animales?: AnimalRecord[];
      lotes?: LoteCultivoRecord[];
    };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || `Error consultando Turso (${res.status}).`);
    }
    unidades = payload.unidades ?? [];
    animales = payload.animales ?? [];
    lotes = payload.lotes ?? [];
  } catch (err) {
    loadError = err instanceof Error ? err.message : 'No se pudo cargar el inventario desde Turso.';
  }

  const session = appState.currentSession;
  const canUseDemoMode = isSuperAdminSession();
  const hasUltra = isHaciendaUltraSession(session);
  const kybBlocked = Boolean(session && session.rol !== 'SUPER_ADMIN' && session.kybStatus !== 'APROBADO');
  const parsedCsvPreview = activeSubTab === 'csv' && csvRawText ? parseCsvRows(csvRawText, csvImportMode) : [];
  if (unidades.length === 0) {
    const now = new Date().toISOString();
    unidades = [
      {
        id: session?.unidadId || appState.activeUnidadId || generateUUIDv7(),
        nombre: session?.finca || 'Mi Unidad Productiva',
        codigo_estado: 'VE-G',
        municipio: session?.ubicacion || 'Venezuela',
        vocacion: 'MIXTA',
        propietario_nombre: session?.nombre || 'Productor',
        created_at: now,
        updated_at: now,
      },
    ];
  }

  const activeSpeciesMeta =
    SPECIES_CATALOG.find((s) => s.code === selectedSpecies) ?? SPECIES_CATALOG[0];
  const activeSpeciesConfig = PEC_ESPECIE_CONFIG[selectedSpecies] ?? PEC_ESPECIE_CONFIG.BOVINO;
  const activeCultivoConfig =
    CULTIVO_RUBRO_CONFIG.find((c) => c.key === selectedCultivoKey) ?? CULTIVO_RUBRO_CONFIG[0];
  const todayStr = new Date().toISOString().slice(0, 10);

  const unitOptions = unidades
    .map(
      (u) =>
        `<option value="${escapeHtml(u.id)}" ${u.id === (session?.unidadId || appState.activeUnidadId) ? 'selected' : ''}>${escapeHtml(u.nombre)} (${escapeHtml(u.municipio || u.codigo_estado)})</option>`,
    )
    .join('');

  container.innerHTML = `
    <div class="space-y-6">
      ${
        loadError
          ? `<div class="rounded-2xl p-4 bg-red-50/95 border border-red-200 text-red-900 text-xs sm:text-sm font-semibold">
              ⚠️ Error de conexión con Turso: ${escapeHtml(loadError)}
            </div>`
          : ''
      }
      ${
        kybBlocked
          ? `<div class="mb-4 rounded-2xl p-4 bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p class="font-bold">🔒 Emisión de pasaportes bloqueada por Verificación Legal KYB (${escapeHtml(session?.kybStatus ?? 'NO_ENVIADO')})</p>
                <p class="mt-0.5 text-[11px]">Debes cargar tu RIF, Constancia RUNOPPA y Registro de Hierro en <strong>Perfil</strong> y contar con aprobación de <span class="font-mono">SUPER_ADMIN</span>.</p>
              </div>
              <button type="button" data-nav-tab="perfil" class="agro-btn-primary text-xs shrink-0">Ir a Verificación KYB</button>
            </div>`
          : ''
      }
      <section class="agro-card p-4 sm:p-6">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div class="min-w-0">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-[#1B4332] bg-[#E9F2EC] px-3 py-1 rounded-full">
              Emisión Offline con Firma Hardware
            </span>
            <h2 class="mt-2 text-xl sm:text-2xl font-bold text-[#1B4332]">Registro Unificado Agropecuario</h2>
          </div>
          <!-- Sub-tabs -->
          <div class="grid grid-cols-2 sm:inline-flex w-full sm:w-auto rounded-2xl bg-[#1B4332]/7 p-1 border border-white/70 gap-1">
            <button type="button" data-subtab="pecuario" class="px-2 sm:px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
              activeSubTab === 'pecuario' ? 'bg-[#9C4F32] text-white shadow-sm' : 'text-[#556159] hover:text-[#1B4332]'
            }">🐄 Pecuario</button>
            <button type="button" data-subtab="cultivos" class="px-2 sm:px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
              activeSubTab === 'cultivos' ? 'bg-[#1B4332] text-white shadow-sm' : 'text-[#556159] hover:text-[#1B4332]'
            }">🌾 Cultivos</button>
            <button type="button" data-subtab="evento" class="px-2 sm:px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
              activeSubTab === 'evento' ? 'bg-[#D97706] text-white shadow-sm' : 'text-[#556159] hover:text-[#1B4332]'
            }">💉 Evento</button>
            <button type="button" data-subtab="csv" class="px-2 sm:px-3 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 active:scale-[0.98] cursor-pointer ${
              activeSubTab === 'csv' ? 'bg-[#143022] text-[#F0D878] shadow-sm' : 'text-[#556159] hover:text-[#1B4332]'
            }">📥 Importar Lote CSV</button>
          </div>
        </div>

        ${
          canUseDemoMode
            ? `
        <!-- Modo Demo Guiado en Vivo (Exclusivo SUPER_ADMIN) -->
        <div class="mb-5 px-3.5 py-2.5 rounded-2xl bg-[#1B4332]/[0.04] border border-[#1B4332]/12 flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] font-semibold text-[#1B4332] flex items-center gap-1.5">
            <span>✨</span>
            <span>Autocompletar Caso Demo:</span>
          </span>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              id="btn-demo-pecuario"
              class="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-white hover:bg-[#9C4F32] hover:text-white border border-[#9C4F32]/30 text-[#9C4F32] transition-all duration-200 active:scale-[0.98] cursor-pointer"
            >
              🐄 Toro Brahman Rojo (Carabobo)
            </button>
            <button
              type="button"
              id="btn-demo-agricola"
              class="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-white hover:bg-[#1B4332] hover:text-white border border-[#1B4332]/30 text-[#1B4332] transition-all duration-200 active:scale-[0.98] cursor-pointer"
            >
              🌾 Cacao Porcelana (Puerto Cabello)
            </button>
            <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-300 text-[11px] font-semibold text-[#7F4F24] cursor-pointer">
              <input type="checkbox" id="chk-superadmin-demo-bypass" ${demoBypassEnabled ? 'checked' : ''} class="rounded border-amber-400 text-[#1B4332]" />
              <span>Modo Demo rápido (omitir adjuntos)</span>
            </label>
          </div>
        </div>`
            : ''
        }

        ${
          activeSubTab === 'pecuario' || activeSubTab === 'cultivos'
            ? hasUltra
              ? `
                <!-- Copiloto IA Agropecuario (Hacienda Ultra IA) -->
                <div class="mb-5 rounded-2xl p-4 bg-[#F1F5F2] border border-[#D4AF37]/50 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#1B4332] text-[#F0D878]">Hacienda Ultra IA</span>
                      <span class="text-xs font-semibold text-[#1B4332]">Copiloto Agropecuario (OCR + Redactor Comercial)</span>
                    </div>
                    <button
                      type="button"
                      id="btn-toggle-ai-scanner"
                      class="px-3.5 py-1.5 rounded-full bg-white hover:bg-[#1B4332] hover:text-white border border-[#1B4332]/25 text-[#1B4332] text-xs font-semibold transition cursor-pointer"
                    >
                      ${aiScannerOpen ? '✕ Cerrar Escáner IA' : '🤖 Autocompletar desde Guía / Documento con IA'}
                    </button>
                  </div>
                  ${
                    aiScannerOpen
                      ? `
                    <div id="ia-guide-scanner-panel" class="p-3.5 rounded-2xl bg-white border border-slate-200 space-y-3">
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label class="block text-xs font-semibold text-slate-700 mb-1">1. Subir Foto de Guía Sanitaria / Factura (Opcional)</label>
                          <input id="ia-guide-image-input" type="file" accept="image/*" class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-[#F1F5F2] file:text-[#1B4332] cursor-pointer" />
                        </div>
                        <div>
                          <label class="block text-xs font-semibold text-slate-700 mb-1">2. O Pega Texto / Notas de la Guía o Vacuna</label>
                          <textarea id="ia-guide-text-input" rows="2" class="agro-input text-xs" placeholder="Ej. Guía INSAI VE-CAR-9021 Toro Brahman Rojo 580 kg vacuna Fiebre Aftosa dosis 5 ml retiro 0 días"></textarea>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span id="ia-guide-status" class="text-[11px] text-slate-500">La IA extraerá especie, identificador, raza, producto y días de retiro automáticamente.</span>
                        <button type="button" id="btn-run-ai-extract" class="px-4 py-2 rounded-full bg-[#1B4332] hover:bg-[#143022] text-white text-xs font-semibold cursor-pointer">
                          ✨ Analizar y Autocompletar Formulario
                        </button>
                      </div>
                    </div>
                  `
                      : ''
                  }
                </div>
              `
              : `
                <div class="mb-5">
                  ${renderUltraUpgradeCardHtml({
                    featureTitle: 'Copiloto IA Agropecuario (OCR de Guías + Redactor Comercial)',
                    featureDescription:
                      'Escanea guías sanitarias o vacunas con IA para autorellenar este formulario y genera descripciones comerciales listas para la vitrina.',
                    compact: true,
                  })}
                </div>
              `
            : ''
        }

        ${
          activeSubTab === 'pecuario'
            ? `
            <form id="form-pecuario" class="space-y-5 view-enter">
              <!-- Selector Visual de 9 Especies -->
              <div>
                <label class="block text-xs font-bold uppercase tracking-wide text-[#1B4332] mb-2.5">
                  1. Selecciona la Especie Pecuaria (9 Especies Soportadas)
                </label>
                <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                  ${SPECIES_CATALOG.map((sp) => {
                    const isActive = selectedSpecies === sp.code;
                    const subtitle = PEC_ESPECIE_SUBTITLES[sp.code] ?? '';
                    return `
                      <button
                        type="button"
                        data-species="${sp.code}"
                        aria-pressed="${isActive ? 'true' : 'false'}"
                        class="flex flex-col items-center justify-center p-2.5 rounded-2xl text-center transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                          isActive
                            ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-md'
                            : 'bg-white/80 text-[#1F2421] border border-[#DCE4DA] hover:border-[#1b4332]/50 hover:bg-emerald-50/40'
                        }"
                      >
                        <span class="text-xl sm:text-2xl leading-none">${sp.icon}</span>
                        <span class="mt-1.5 text-[11px] font-bold leading-tight truncate max-w-full">${sp.label}</span>
                        <span class="mt-0.5 text-[10px] leading-tight truncate max-w-full ${
                          isActive ? 'text-[#f0d878]' : 'text-[#556159]'
                        }">${escapeHtml(subtitle)}</span>
                      </button>
                    `;
                  }).join('')}
                </div>
              </div>

              <!-- Modalidad INDIVIDUAL vs LOTE_ANIMAL -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Unidad de Producción</label>
                  <select name="unidad_id" class="agro-input" required>${unitOptions}</select>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Modalidad de Registro</label>
                  <div class="grid grid-cols-2 gap-2">
                    <button type="button" data-modalidad="INDIVIDUAL" class="py-2.5 px-3 rounded-xl text-xs font-bold border transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                      selectedModalidad === 'INDIVIDUAL'
                        ? 'bg-[#1B4332] text-white border-[#1B4332]'
                        : 'bg-white/75 text-[#556159] border-[#DCE4DA]'
                    }">🏷️ INDIVIDUAL</button>
                    <button type="button" data-modalidad="LOTE_ANIMAL" class="py-2.5 px-3 rounded-xl text-xs font-bold border transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                      selectedModalidad === 'LOTE_ANIMAL'
                        ? 'bg-[#1B4332] text-white border-[#1B4332]'
                        : 'bg-white/75 text-[#556159] border-[#DCE4DA]'
                    }">📦 LOTE_ANIMAL</button>
                  </div>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Identificador Visual (Arete/Chip/Lote) *</label>
                  <input name="identificador_visual" type="text" required class="agro-input font-mono" placeholder="${selectedModalidad === 'INDIVIDUAL' ? 'VE-G-00482' : 'LOTE-2026-01'}" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Nombre / Referencia</label>
                  <input name="nombre" type="text" class="agro-input" placeholder="${escapeHtml(activeSpeciesConfig.nombrePlaceholder)}" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Raza / Línea Genética *</label>
                  <input
                    id="pecuario-raza-input"
                    name="raza"
                    type="text"
                    required
                    class="agro-input"
                    placeholder="${escapeHtml(activeSpeciesConfig.razaPlaceholder)}"
                  />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Propósito Productivo *</label>
                  <select id="pecuario-proposito-select" name="proposito" class="agro-input" required>
                    ${activeSpeciesConfig.propositos
                      .map(
                        (opt) =>
                          `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`,
                      )
                      .join('')}
                  </select>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Sexo</label>
                  <select name="sexo" class="agro-input">
                    <option value="H">Hembra (H)</option>
                    <option value="M">Macho (M)</option>
                    <option value="MIXTO" ${selectedModalidad === 'LOTE_ANIMAL' ? 'selected' : ''}>Mixto (Lote)</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Peso Actual (kg)</label>
                  <input name="peso_actual_kg" type="number" step="0.1" min="0" class="agro-input font-mono" placeholder="420.5" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Fecha Nacimiento / Ingreso</label>
                  <input name="fecha_nacimiento" type="date" value="${todayStr}" class="agro-input font-mono" />
                </div>
              </div>

              <!-- Atributos Dinámicos JSON por Especie -->
              <div class="p-4 rounded-2xl bg-[#F5ECE3]/60 border border-[#E2DDD2]">
                <p class="text-xs font-bold uppercase tracking-wide text-[#7F4F24] mb-3">
                  Atributos Dinámicos (<span class="font-mono">metadatos_especie</span> JSON) · ${activeSpeciesMeta.icon} ${activeSpeciesMeta.label}
                </p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  ${activeSpeciesMeta.metaFields
                    .map(
                      (field) => `
                        <div>
                          <label class="block text-xs font-semibold text-[#5C645E] mb-1">${escapeHtml(field.label)}</label>
                          <input data-meta-key="${escapeHtml(field.key)}" type="text" class="agro-input" placeholder="${escapeHtml(field.placeholder)}" />
                        </div>
                      `,
                    )
                    .join('')}
                </div>
              </div>

              <!-- Vacuna / Sanidad Inicial -->
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Vacuna / Tratamiento Inicial</label>
                  <input name="producto_aplicado" type="text" class="agro-input" placeholder="Ej. Fiebre Aftosa / Ivermectina" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Dosis</label>
                  <input name="dosis" type="text" class="agro-input" placeholder="Ej. 2 ml subcutáneo" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Días de Retiro Sanitario</label>
                  <input name="dias_retiro" type="number" min="0" value="0" class="agro-input font-mono" />
                </div>
              </div>

              ${renderCommercialPricingBoxHtml('pecuario')}

              ${renderAiCommercialBoxHtml(hasUltra)}

              ${renderPhotoDropzone('pecuario')}

              <div class="flex justify-end">
                <button type="submit" class="agro-btn-primary w-full sm:w-auto">
                  <span>🔐 Firmar y Emitir Pasaporte Pecuario</span>
                </button>
              </div>
            </form>
          `
            : activeSubTab === 'cultivos'
              ? `
            <form id="form-cultivo" class="space-y-5 view-enter">
              <!-- Selector Visual de 12 Rubros Agrícolas de Venezuela -->
              <div>
                <label class="block text-xs font-bold uppercase tracking-wide text-[#1B4332] mb-2.5">
                  1. Rubros Frecuentes en Venezuela (12 Rubros · Sugerencia Dinámica)
                </label>
                <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                  ${CULTIVO_RUBRO_CONFIG.map((rub) => {
                    const isActive = rub.key === activeCultivoConfig.key;
                    return `
                      <button
                        type="button"
                        data-cultivo-chip="${escapeHtml(rub.key)}"
                        data-cultivo-label="${escapeHtml(rub.label)}"
                        aria-pressed="${isActive ? 'true' : 'false'}"
                        class="flex flex-col items-center justify-center p-2.5 rounded-2xl text-center transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                          isActive
                            ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-md'
                            : 'bg-white/80 text-[#1F2421] border border-[#DCE4DA] hover:border-[#1b4332]/50 hover:bg-emerald-50/40'
                        }"
                      >
                        <span class="text-xl sm:text-2xl leading-none">${rub.icon}</span>
                        <span class="mt-1.5 text-[11px] font-bold leading-tight truncate max-w-full">${escapeHtml(rub.label)}</span>
                        <span data-cultivo-sub class="mt-0.5 text-[10px] leading-tight truncate max-w-full ${
                          isActive ? 'text-[#f0d878]' : 'text-[#556159]'
                        }">${escapeHtml(rub.subtitle)}</span>
                      </button>
                    `;
                  }).join('')}
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Unidad de Producción</label>
                  <select name="unidad_id" class="agro-input" required>${unitOptions}</select>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Código de Parcela / Lote *</label>
                  <input id="cultivo-lote-input" name="codigo_lote" type="text" required class="agro-input font-mono" placeholder="${escapeHtml(activeCultivoConfig.lotePlaceholder)}" />
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Rubro Agrícola *</label>
                  <input
                    id="cultivo-rubro-input"
                    name="rubro"
                    type="text"
                    list="cultivo-rubros-list"
                    required
                    class="agro-input"
                    placeholder="Ej. Maíz, Arroz, Café, Cacao, Aguacate"
                  />
                  <datalist id="cultivo-rubros-list">
                    ${CULTIVO_RUBRO_CONFIG.map((r) => `<option value="${escapeHtml(r.label)}"></option>`).join('')}
                  </datalist>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Variedad / Híbrido</label>
                  <input
                    id="cultivo-variedad-input"
                    name="variedad"
                    type="text"
                    class="agro-input"
                    placeholder="${escapeHtml(activeCultivoConfig.variedadPlaceholder)}"
                  />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Superficie (ha) *</label>
                  <input name="superficie_ha" type="number" step="0.1" min="0.1" required class="agro-input font-mono" placeholder="12.5" />
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Fecha de Siembra *</label>
                  <input name="fecha_siembra" type="date" value="${todayStr}" required class="agro-input font-mono" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Fecha Estimada de Cosecha</label>
                  <input name="fecha_cosecha_estimada" type="date" class="agro-input font-mono" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#556159] mb-1">Agroinsumos Aplicados</label>
                  <input id="cultivo-insumos-input" name="agroinsumos" type="text" class="agro-input" placeholder="${escapeHtml(activeCultivoConfig.insumosPlaceholder)}" />
                </div>
              </div>

              ${renderCommercialPricingBoxHtml('cultivo')}

              ${renderAiCommercialBoxHtml(hasUltra)}

              ${renderPhotoDropzone('cultivo')}

              <div class="flex justify-end">
                <button type="submit" class="agro-btn-primary w-full sm:w-auto">
                  <span>🔐 Firmar y Emitir Pasaporte de Cosecha</span>
                </button>
              </div>
            </form>
          `
              : activeSubTab === 'csv'
                ? hasUltra
                  ? `
            <div class="space-y-4 view-enter">
              <div class="p-4 rounded-2xl bg-[#F8FAF8] border border-slate-200 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 class="text-sm font-bold text-[#1B4332]">📥 Importador Masivo CSV / Excel (Hacienda Ultra IA)</h3>
                    <p class="text-xs text-slate-600">Emite hasta 100 pasaportes firmados con ML-DSA-65 + Ed25519 en un solo bloque bajo el <span class="font-mono">owner_id</span> de tu finca.</p>
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" data-csv-mode="LOTE" class="px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${csvImportMode === 'LOTE' ? 'bg-[#1B4332] text-white' : 'bg-white border border-slate-300 text-slate-700'}">🌾 Lotes Agrícolas</button>
                    <button type="button" data-csv-mode="ANIMAL" class="px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${csvImportMode === 'ANIMAL' ? 'bg-[#9C4F32] text-white' : 'bg-white border border-slate-300 text-slate-700'}">🐄 Pecuario</button>
                    <button type="button" id="btn-download-csv-template" class="px-3 py-1.5 rounded-full bg-white border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer">⬇️ Descargar Plantilla CSV</button>
                  </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-xs font-semibold text-slate-700 mb-1">Subir archivo .CSV</label>
                    <input id="csv-file-input" type="file" accept=".csv,text/csv,.txt" class="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-[#F1F5F2] file:text-[#1B4332] cursor-pointer" />
                  </div>
                  <div>
                    <label class="block text-xs font-semibold text-slate-700 mb-1">Unidad de Producción destino</label>
                    <select id="csv-unidad-select" class="agro-input text-xs">${unitOptions}</select>
                  </div>
                </div>

                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1">
                    Contenido CSV (${csvImportMode === 'LOTE' ? 'codigo_lote,rubro,variedad,superficie_ha,fecha_siembra,estado_lote' : 'especie,identificador_visual,nombre,raza,proposito,peso_actual_kg'})
                  </label>
                  <textarea
                    id="csv-raw-textarea"
                    rows="5"
                    class="agro-input font-mono text-xs"
                    placeholder="${csvImportMode === 'LOTE' ? 'LOTE-MAIZ-01,Maíz,Himeca 3005,12.5,2026-06-01,ACTIVO\nLOTE-CAFE-02,Café,Caturra Rojo,4.0,2026-05-15,ACTIVO' : 'BOVINO,VE-CAR-101,Estrella,Brahman Rojo,CRIA,480\nBUFALINO,VE-APU-202,Luna,Murrah,LECHE,510'}"
                  >${escapeHtml(csvRawText)}</textarea>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-xs text-slate-600">
                    Registros detectados: <strong class="font-mono text-[#1B4332]">${parsedCsvPreview.length}</strong> (máx. 100 por lote)
                  </span>
                  <div class="flex items-center gap-2">
                    <button type="button" id="btn-preview-csv" class="agro-btn-secondary text-xs">👁️ Previsualizar Filas</button>
                    <button type="button" id="btn-submit-bulk-csv" ${parsedCsvPreview.length === 0 ? 'disabled' : ''} class="agro-btn-primary text-xs ${parsedCsvPreview.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}">
                      🚀 Emitir ${parsedCsvPreview.length} Pasaportes en Bloque
                    </button>
                  </div>
                </div>

                ${
                  parsedCsvPreview.length > 0
                    ? `
                  <div class="max-h-56 overflow-y-auto rounded-2xl border border-slate-200 bg-white">
                    <table class="w-full text-left text-xs">
                      <thead class="bg-[#F1F5F2] text-[#1B4332]">
                        <tr>
                          <th class="p-2">#</th>
                          <th class="p-2">Tipo</th>
                          <th class="p-2">Registro</th>
                          <th class="p-2">Detalle</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-slate-100">
                        ${parsedCsvPreview
                          .map(
                            (row, idx) => `
                              <tr>
                                <td class="p-2 font-mono text-slate-500">${idx + 1}</td>
                                <td class="p-2 font-mono font-bold text-[#1B4332]">${row.tipo}</td>
                                <td class="p-2 font-semibold text-slate-900">${escapeHtml(row.label)}</td>
                                <td class="p-2 text-slate-600 font-mono">${escapeHtml(row.sublabel)}</td>
                              </tr>
                            `,
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>
                `
                    : ''
                }
              </div>
            </div>
          `
                  : renderUltraUpgradeCardHtml({
                      featureTitle: 'Carga Masiva de Lotes y Animales por CSV / Excel',
                      featureDescription:
                        'Importa archivos CSV exportados desde Excel o Google Sheets y emite hasta 100 pasaportes digitales firmados simultáneamente.',
                    })
                : `
            <form id="form-evento" class="space-y-5 view-enter">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Entidad Registrada (Animal o Lote) *</label>
                  <select name="target_entity" class="agro-input" required>
                    <option value="">— Selecciona un registro existente —</option>
                    ${animales
                      .map(
                        (a) =>
                          `<option value="ANIMAL:${escapeHtml(a.id)}">🐾 [${escapeHtml(a.especie)}] ${escapeHtml(a.nombre || a.identificador_visual)} (${escapeHtml(a.identificador_visual)})</option>`,
                      )
                      .join('')}
                    ${lotes
                      .map(
                        (l) =>
                          `<option value="LOTE:${escapeHtml(l.id)}">🌾 [LOTE] ${escapeHtml(l.rubro)} (${escapeHtml(l.codigo_lote)})</option>`,
                      )
                      .join('')}
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Categoría de Evento *</label>
                  <select name="categoria_evento" class="agro-input" required>
                    <option value="VACUNA">VACUNA</option>
                    <option value="DESPARASITACION">DESPARASITACION</option>
                    <option value="HERRAJE">HERRAJE</option>
                    <option value="COSECHA">COSECHA</option>
                    <option value="INSUMO">INSUMO</option>
                    <option value="MOVILIZACION">MOVILIZACION</option>
                  </select>
                </div>
              </div>

              <div>
                <label class="block text-xs font-semibold text-[#5C645E] mb-1">Descripción Clínica / Productiva *</label>
                <input name="descripcion" type="text" required class="agro-input" placeholder="Ej. Refuerzo Aftosa ciclo 2026 / Despacho a centro de acopio" />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Producto / Vacuna Aplicada</label>
                  <input name="producto_aplicado" type="text" class="agro-input" placeholder="Ej. Oxitetraciclina LA" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Dosis</label>
                  <input name="dosis" type="text" class="agro-input" placeholder="Ej. 10 ml IM" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-[#5C645E] mb-1">Días de Retiro (Alerta Sanitaria)</label>
                  <input name="dias_retiro" type="number" min="0" value="0" class="agro-input font-mono" />
                </div>
              </div>

              ${renderPhotoDropzone()}

              <div class="flex justify-end">
                <button type="submit" class="agro-btn-amber w-full sm:w-auto">
                  <span>⛓️ Encadenar Evento en Hash-Chain</span>
                </button>
              </div>
            </form>
          `
        }
      </section>

      <div id="passport-output-slot">${renderPassportCard()}</div>
    </div>
  `;

  // Restaurar borrador automático (si el navegador móvil suspendió la pestaña al abrir cámara)
  const activeFormEl =
    container.querySelector<HTMLFormElement>('#form-pecuario') ??
    container.querySelector<HTMLFormElement>('#form-cultivo') ??
    container.querySelector<HTMLFormElement>('#form-evento');

  if (activeFormEl) {
    if (pendingAiExtraction && hasUltra) {
      const extractedToApply = pendingAiExtraction;
      pendingAiExtraction = null;
      applyAiExtractionToForm(activeFormEl, extractedToApply);
    } else if (pendingDemoPreset && canUseDemoMode) {
      const presetToApply = pendingDemoPreset;
      pendingDemoPreset = null;
      applyDemoPresetToForm(activeFormEl, presetToApply);
    } else {
      pendingAiExtraction = null;
      pendingDemoPreset = null;
      restoreRegistroDraft(activeFormEl);
    }
    activeFormEl.addEventListener('input', () => saveRegistroDraft(activeFormEl));
    activeFormEl.addEventListener('change', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (target?.type === 'file') return;
      saveRegistroDraft(activeFormEl);
    });
  }

  // Upgrade rápido a Hacienda Ultra IA desde tarjetas informativas
  container.querySelectorAll<HTMLButtonElement>('[data-upgrade-ultra]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void openPaymentCheckoutModal({
        planTier: 'HACIENDA_ULTRA',
        billingCycle: 'MONTHLY',
        promoMonthsUsed: session?.promoMonthsUsed ?? 0,
        onSubmitted: () => void renderRegistroView(container),
      });
    });
  });

  // Copiloto IA Agropecuario (Escáner de Guías + Redactor Comercial)
  if (hasUltra) {
    container.querySelector('#btn-toggle-ai-scanner')?.addEventListener('click', () => {
      aiScannerOpen = !aiScannerOpen;
      void renderRegistroView(container);
    });

    container.querySelector('#btn-run-ai-extract')?.addEventListener('click', async () => {
      const fileInp = container.querySelector<HTMLInputElement>('#ia-guide-image-input');
      const textInp = container.querySelector<HTMLTextAreaElement>('#ia-guide-text-input');
      const statusEl = container.querySelector<HTMLElement>('#ia-guide-status');
      const runBtn = container.querySelector<HTMLButtonElement>('#btn-run-ai-extract');
      const guideText = textInp?.value.trim() || '';
      const imgFile = fileInp?.files?.[0] ?? null;

      if (!guideText && !imgFile) {
        pushToast('Sube una imagen de la guía o pega el texto/notas del documento.', 'warning');
        return;
      }

      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = 'Analizando guía con IA…';
      }
      if (statusEl) {
        statusEl.textContent = 'Procesando documento agropecuario…';
      }

      try {
        let imageBase64: string | undefined;
        let imageMime: string | undefined;
        if (imgFile) {
          const compressed = await compressImageToWebP(imgFile);
          imageBase64 = await blobToBase64(compressed.blob);
          imageMime = 'image/webp';
        }

        const res = await fetch('/api/ia', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'extract_guide',
            email: session?.email,
            usuario_id: session?.credentialId,
            sub_tab: activeSubTab === 'cultivos' ? 'cultivos' : 'pecuario',
            guide_text: guideText,
            image_base64: imageBase64,
            image_mime: imageMime,
            filename: imgFile?.name || '',
          }),
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          error?: string;
          extracted?: Record<string, unknown>;
        };
        if (!res.ok || !payload.ok || !payload.extracted) {
          throw new Error(payload.error || 'No se pudo analizar la guía con IA.');
        }

        const ext = payload.extracted;
        const targetTab = ext.subTab === 'cultivos' ? 'cultivos' : 'pecuario';
        aiScannerOpen = false;
        if (targetTab === 'pecuario' && typeof ext.especie === 'string') {
          const matchedSp = SPECIES_CATALOG.find((s) => s.code === ext.especie);
          if (matchedSp) selectedSpecies = matchedSp.code;
        }
        if (targetTab === activeSubTab && activeFormEl) {
          applyAiExtractionToForm(activeFormEl, ext);
        } else {
          activeSubTab = targetTab;
          pendingAiExtraction = ext;
          void renderRegistroView(container);
        }
        pushToast(`✨ ${String(ext.summary || 'Formulario autocompletado con Copiloto IA.')}`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        if (runBtn) {
          runBtn.disabled = false;
          runBtn.textContent = '✨ Analizar y Autocompletar Formulario';
        }
      }
    });

    container.querySelector('#btn-ia-generate-commercial')?.addEventListener('click', async () => {
      if (!activeFormEl) return;
      const fd = new FormData(activeFormEl);
      const dataObj: Record<string, unknown> = {
        subTab: activeSubTab,
        especie: selectedSpecies,
        finca: session?.finca || 'Hacienda Certificada',
        ubicacion: session?.ubicacion || 'Venezuela',
      };
      fd.forEach((v, k) => {
        if (typeof v === 'string' && v.trim()) {
          dataObj[k] = v.trim();
        }
      });

      const genBtn = container.querySelector<HTMLButtonElement>('#btn-ia-generate-commercial');
      if (genBtn) {
        genBtn.disabled = true;
        genBtn.textContent = 'Redactando…';
      }
      try {
        const res = await fetch('/api/ia', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'generate_commercial',
            mode: 'passport',
            email: session?.email,
            usuario_id: session?.credentialId,
            data: dataObj,
          }),
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          description?: string;
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.description) {
          throw new Error(payload.error || 'Error redactando ficha comercial.');
        }
        stagedCommercialCopy = payload.description;
        const area = container.querySelector<HTMLTextAreaElement>('#ia-commercial-description');
        if (area) area.value = stagedCommercialCopy;
        saveRegistroDraft(activeFormEl);
        pushToast('✨ Ficha comercial generada y lista para vitrina.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        if (genBtn) {
          genBtn.disabled = false;
          genBtn.textContent = '✨ Generar Descripción Comercial con IA';
        }
      }
    });

    container.querySelector('#btn-ia-copy-commercial')?.addEventListener('click', async () => {
      const area = container.querySelector<HTMLTextAreaElement>('#ia-commercial-description');
      const txt = area?.value.trim() || stagedCommercialCopy;
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        pushToast('Ficha comercial copiada al portapapeles.', 'success');
      } catch {
        pushToast('No se pudo copiar automáticamente.', 'warning');
      }
    });
  }

  // Importador Masivo CSV (Hacienda Ultra IA)
  if (activeSubTab === 'csv' && hasUltra) {
    container.querySelectorAll<HTMLButtonElement>('[data-csv-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.csvMode as 'LOTE' | 'ANIMAL';
        if (mode !== 'LOTE' && mode !== 'ANIMAL') return;
        csvImportMode = mode;
        csvRawText = '';
        void renderRegistroView(container);
      });
    });

    container.querySelector('#btn-download-csv-template')?.addEventListener('click', () => {
      const content =
        csvImportMode === 'LOTE'
          ? 'codigo_lote,rubro,variedad,superficie_ha,fecha_siembra,estado_lote\nLOTE-MAIZ-01,Maíz,Himeca 3005,12.5,2026-06-01,ACTIVO\nLOTE-CACAO-02,Cacao,Criollo Porcelana,6.0,2026-05-15,ACTIVO\n'
          : 'especie,identificador_visual,nombre,raza,proposito,peso_actual_kg\nBOVINO,VE-CAR-101,Tormenta,Brahman Rojo,CRIA,480\nBUFALINO,VE-APU-202,Reina,Murrah,LECHE,510\n';
      const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `plantilla-agropass-${csvImportMode.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });

    const csvTextarea = container.querySelector<HTMLTextAreaElement>('#csv-raw-textarea');
    container.querySelector<HTMLInputElement>('#csv-file-input')?.addEventListener('change', async (e) => {
      const file = (e.currentTarget as HTMLInputElement).files?.[0];
      if (!file) return;
      csvRawText = await file.text();
      void renderRegistroView(container);
    });

    container.querySelector('#btn-preview-csv')?.addEventListener('click', () => {
      csvRawText = csvTextarea?.value ?? '';
      void renderRegistroView(container);
    });

    container.querySelector('#btn-submit-bulk-csv')?.addEventListener('click', async () => {
      const currentRaw = csvTextarea?.value ?? csvRawText;
      const rows = parseCsvRows(currentRaw, csvImportMode);
      if (rows.length === 0) {
        pushToast('Pega o sube un archivo CSV con al menos 1 fila válida.', 'warning');
        return;
      }
      const unidadSelect = container.querySelector<HTMLSelectElement>('#csv-unidad-select');
      const targetUnidadId = unidadSelect?.value || session?.unidadId || appState.activeUnidadId;
      const unidadActual = unidades.find((u) => u.id === targetUnidadId) ?? unidades[0];
      const submitBtn = container.querySelector<HTMLButtonElement>('#btn-submit-bulk-csv');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = `Emitiendo ${rows.length} pasaportes…`;
      }

      try {
        const res = await fetch('/api/pasaporte', {
          method: 'POST',
          headers: buildAuthHeaders(session, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            tipo: 'BULK_CSV',
            usuario: session
              ? {
                  id: session.credentialId,
                  email: session.email,
                  nombre: session.nombre,
                  rol: session.rol,
                  finca: session.finca,
                  ubicacion: session.ubicacion,
                }
              : undefined,
            unidad: unidadActual,
            items: rows.map((r) => r.payload),
          }),
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          createdCount?: number;
          error?: string;
        };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'Error en emisión masiva CSV.');
        }
        csvRawText = '';
        await refreshTelemetry();
        pushToast(
          `✔ ${payload.createdCount ?? rows.length} pasaportes firmados PQC y publicados bajo tu finca.`,
          'success',
        );
        void renderRegistroView(container);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'error');
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = `🚀 Emitir ${rows.length} Pasaportes en Bloque`;
        }
      }
    });
  }

  // Botones Modo Demo Guiado en Vivo (Exclusivo SUPER_ADMIN)
  if (canUseDemoMode) {
    const demoBypassChk = container.querySelector<HTMLInputElement>('#chk-superadmin-demo-bypass');
    demoBypassChk?.addEventListener('change', () => {
      demoBypassEnabled = Boolean(demoBypassChk.checked);
    });

    container.querySelector('#btn-demo-pecuario')?.addEventListener('click', (e) => {
      e.preventDefault();
      demoBypassEnabled = true;
      if (demoBypassChk) demoBypassChk.checked = true;
      if (activeSubTab === 'pecuario' && selectedSpecies === 'BOVINO' && selectedModalidad === 'INDIVIDUAL' && activeFormEl) {
        applyDemoPresetToForm(activeFormEl, 'pecuario');
        pushToast('Caso Demo Pecuario cargado (Toro Brahman Rojo · 680 kg). Listo para firmar.', 'info');
      } else {
        activeSubTab = 'pecuario';
        selectedSpecies = 'BOVINO';
        selectedModalidad = 'INDIVIDUAL';
        pendingDemoPreset = 'pecuario';
        clearStagedPhoto();
        pushToast('Caso Demo Pecuario cargado (Toro Brahman Rojo · 680 kg). Listo para firmar.', 'info');
        void renderRegistroView(container);
      }
    });

    container.querySelector('#btn-demo-agricola')?.addEventListener('click', (e) => {
      e.preventDefault();
      demoBypassEnabled = true;
      if (demoBypassChk) demoBypassChk.checked = true;
      if (activeSubTab === 'cultivos' && activeFormEl) {
        applyDemoPresetToForm(activeFormEl, 'agricola');
        pushToast('Caso Demo Agrícola cargado (Cacao Porcelana · CAC-2026-09). Listo para firmar.', 'info');
      } else {
        activeSubTab = 'cultivos';
        pendingDemoPreset = 'agricola';
        clearStagedPhoto();
        pushToast('Caso Demo Agrícola cargado (Cacao Porcelana · CAC-2026-09). Listo para firmar.', 'info');
        void renderRegistroView(container);
      }
    });
  }

  // Sub-tabs
  container.querySelectorAll<HTMLButtonElement>('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      activeSubTab = btn.dataset.subtab as RegistroSubTab;
      clearStagedPhoto();
      void renderRegistroView(container);
    });
  });

  // Selector 9 especies
  container.querySelectorAll<HTMLButtonElement>('[data-species]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const spCode = btn.dataset.species as EspeciePecuaria;
      selectedSpecies = spCode;
      const meta = SPECIES_CATALOG.find((s) => s.code === spCode);
      if (meta) {
        selectedModalidad = meta.defaultMode;
      }
      void renderRegistroView(container);
    });
  });

  // Selector modalidad
  container.querySelectorAll<HTMLButtonElement>('[data-modalidad]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      selectedModalidad = btn.dataset.modalidad as ModalidadRegistro;
      void renderRegistroView(container);
    });
  });

  // Sugerencias dinámicas de lote, variedad e insumos según rubro agrícola venezolano
  const rubroInputEl = container.querySelector<HTMLInputElement>('#cultivo-rubro-input');
  const loteInputEl = container.querySelector<HTMLInputElement>('#cultivo-lote-input');
  const variedadInputEl = container.querySelector<HTMLInputElement>('#cultivo-variedad-input');
  const insumosInputEl = container.querySelector<HTMLInputElement>('#cultivo-insumos-input');

  const updateCultivoChipStyles = (activeKey: string): void => {
    container.querySelectorAll<HTMLButtonElement>('[data-cultivo-chip]').forEach((btn) => {
      const isActive = btn.dataset.cultivoChip === activeKey;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.className = `flex flex-col items-center justify-center p-2.5 rounded-2xl text-center transition-all duration-200 active:scale-[0.98] cursor-pointer ${
        isActive
          ? 'bg-[#1b4332] text-white border-2 border-[#d4af37] shadow-md'
          : 'bg-white/80 text-[#1F2421] border border-[#DCE4DA] hover:border-[#1b4332]/50 hover:bg-emerald-50/40'
      }`;
      const subEl = btn.querySelector<HTMLElement>('[data-cultivo-sub]');
      if (subEl) {
        subEl.className = `mt-0.5 text-[10px] leading-tight truncate max-w-full ${
          isActive ? 'text-[#f0d878]' : 'text-[#556159]'
        }`;
      }
    });
  };

  const applyCultivoPlaceholders = (cfg: CultivoRubroConfig): void => {
    selectedCultivoKey = cfg.key;
    updateCultivoChipStyles(cfg.key);
    if (loteInputEl) loteInputEl.placeholder = cfg.lotePlaceholder;
    if (variedadInputEl) variedadInputEl.placeholder = cfg.variedadPlaceholder;
    if (insumosInputEl) insumosInputEl.placeholder = cfg.insumosPlaceholder;
  };

  const syncCultivoFromInput = (): void => {
    if (!rubroInputEl) return;
    const matched = findCultivoConfig(rubroInputEl.value);
    if (matched) {
      applyCultivoPlaceholders(matched);
    }
  };
  rubroInputEl?.addEventListener('input', syncCultivoFromInput);
  rubroInputEl?.addEventListener('change', syncCultivoFromInput);

  container.querySelectorAll<HTMLButtonElement>('[data-cultivo-chip]').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      e.preventDefault();
      const key = chip.dataset.cultivoChip ?? '';
      const cfg = CULTIVO_RUBRO_CONFIG.find((c) => c.key === key);
      if (!cfg) return;
      if (rubroInputEl) {
        rubroInputEl.value = cfg.label;
      }
      applyCultivoPlaceholders(cfg);
      if (activeFormEl) saveRegistroDraft(activeFormEl);
    });
  });

  // Botones de Galería y Cámara (type="button" + preventDefault para evitar submit accidental)
  const photoGalleryInput = container.querySelector<HTMLInputElement>('#registro-photo-gallery-input');
  const photoCameraInput = container.querySelector<HTMLInputElement>('#registro-photo-camera-input');

  container.querySelector('#btn-registro-photo-gallery')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (activeFormEl) saveRegistroDraft(activeFormEl);
    photoGalleryInput?.click();
  });

  container.querySelector('#btn-registro-photo-camera')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (activeFormEl) saveRegistroDraft(activeFormEl);
    photoCameraInput?.click();
  });

  const originDocInput = container.querySelector<HTMLInputElement>('#registro-origin-doc-input');
  originDocInput?.addEventListener('change', async () => {
    const file = originDocInput.files?.[0];
    if (!file) return;
    const statusEl = container.querySelector<HTMLElement>('#registro-origin-doc-status');
    if (statusEl) {
      statusEl.innerHTML =
        '<span class="font-semibold text-[#1B4332]">Procesando documento de respaldo…</span>';
    }
    try {
      const docDataUrl = await readOriginDocAsDataUrl(file);
      stagedOriginDocDataUrl = docDataUrl;
      stagedOriginDocName = file.name;
      if (statusEl) {
        statusEl.innerHTML = renderOriginDocStatusHtml();
      }
      pushToast(`Documento "${file.name}" adjuntado como respaldo del activo.`, 'success');
    } catch (err) {
      stagedOriginDocDataUrl = null;
      stagedOriginDocName = null;
      if (statusEl) {
        statusEl.innerHTML = renderOriginDocStatusHtml();
      }
      pushToast(err instanceof Error ? err.message : String(err), 'error');
      originDocInput.value = '';
    }
  });

  // Inputs de foto WebP — actualiza SOLO #registro-photo-status sin re-renderizar el formulario
  container.querySelectorAll<HTMLInputElement>('[data-photo-input]').forEach((photoInput) => {
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      if (!file) return;
      const statusEl = container.querySelector<HTMLElement>('#registro-photo-status');
      if (statusEl) {
        statusEl.innerHTML =
          '<span class="font-semibold text-[#1B4332]">Comprimiendo imagen a WebP (~60–80 KB)…</span>';
      }
      try {
        clearStagedPhoto();
        const compressed = await compressImageToWebP(file);
        stagedPhotoFile = file;
        stagedCompressed = compressed;
        stagedPhotoUrl = URL.createObjectURL(compressed.blob);
        if (statusEl) {
          statusEl.innerHTML = renderPhotoPreviewHtml();
        }
        pushToast(
          `Foto comprimida a ${(compressed.peso_bytes / 1024).toFixed(1)} KB WebP.`,
          'success',
        );
      } catch (err) {
        if (statusEl) {
          statusEl.innerHTML = renderPhotoPreviewHtml();
        }
        pushToast(
          `Error comprimiendo imagen: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      } finally {
        photoInput.value = '';
      }
    });
  });

  // Previsualización en vivo de Precio BCV y visibilidad comercial
  container.querySelectorAll<HTMLElement>('[data-commercial-pricing-box]').forEach((box) => {
    const priceInput = box.querySelector<HTMLInputElement>('[data-price-usd-input]');
    const bsLive = box.querySelector<HTMLElement>('[data-price-bs-live]');
    const showToggle = box.querySelector<HTMLInputElement>('[data-show-price-toggle]');
    const hintEl = box.querySelector<HTMLElement>('[data-show-price-hint]');

    const updatePricePreview = () => {
      const val = Number.parseFloat(priceInput?.value || '');
      if (bsLive) {
        bsLive.textContent =
          Number.isFinite(val) && val > 0
            ? `Equivalente BCV: ${formatBs(val, appState.bcvRate)}`
            : 'Sin precio definido';
      }
    };
    const updateVisibilityHint = () => {
      if (!hintEl || !showToggle) return;
      hintEl.textContent = showToggle.checked
        ? 'Activado: los compradores verán tu precio en USD y Bs. BCV junto al botón de Agregar al Carrito.'
        : 'Desactivado: el comprador verá «Precio a convenir con la finca» y nunca verá tu monto referencial.';
    };

    priceInput?.addEventListener('input', updatePricePreview);
    showToggle?.addEventListener('change', updateVisibilityHint);
  });

  // Form Pecuario
  container.querySelector<HTMLFormElement>('#form-pecuario')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const fd = new FormData(form);
    const unidadId = String(fd.get('unidad_id') || appState.activeUnidadId);
    const identificador = String(fd.get('identificador_visual') || '').trim();
    const nombre = String(fd.get('nombre') || '').trim() || null;
    const raza = String(fd.get('raza') || '').trim();
    const proposito = String(fd.get('proposito') || 'CRIA') as PropositoAnimal;
    const sexo = String(fd.get('sexo') || 'H') as SexoAnimal;
    const pesoRaw = String(fd.get('peso_actual_kg') || '').trim();
    const fechaNac = String(fd.get('fecha_nacimiento') || '').trim() || null;
    const producto = String(fd.get('producto_aplicado') || '').trim() || null;
    const dosis = String(fd.get('dosis') || '').trim() || null;
    const diasRetiro = Math.max(0, Number.parseInt(String(fd.get('dias_retiro') || '0'), 10) || 0);
    const rawPriceUsd = String(fd.get('price_usd') || '').trim();
    const parsedPriceUsd = rawPriceUsd ? Number.parseFloat(rawPriceUsd) : NaN;
    const priceUsd = Number.isFinite(parsedPriceUsd) && parsedPriceUsd > 0 ? Number(parsedPriceUsd.toFixed(2)) : null;
    const priceUnit = priceUsd ? String(fd.get('price_unit') || '').trim() || null : null;
    const showPricePublic = fd.get('show_price_public') ? 1 : 0;

    const metaObj: Record<string, string> = {};
    form.querySelectorAll<HTMLInputElement>('[data-meta-key]').forEach((input) => {
      const k = input.dataset.metaKey;
      const v = input.value.trim();
      if (k && v) metaObj[k] = v;
    });
    const iaDesc = String(fd.get('descripcion_comercial_ia') || '').trim();
    if (iaDesc) {
      metaObj.descripcion_comercial = iaDesc;
    }

    const animalId = generateUUIDv7();
    const nowIso = new Date().toISOString();
    const fechaFinRetiro =
      diasRetiro > 0
        ? new Date(Date.now() + diasRetiro * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        : null;

    try {
      const isDemoBypass = Boolean(canUseDemoMode && demoBypassEnabled);
      let fotoSha256: string | null = null;
      let photoPreviewUrl: string | null = null;
      let photoSizeKb: number | null = null;

      let compressedPhoto: CompressedWebPResult | null = stagedCompressed;
      if (!compressedPhoto && stagedPhotoFile) {
        compressedPhoto = await compressImageToWebP(stagedPhotoFile);
      }
      if (!isDemoBypass) {
        if (!stagedOriginDocDataUrl) {
          pushToast(
            'Debes adjuntar obligatoriamente el documento de respaldo (certificado/genealogía/guía INSAI) antes de emitir.',
            'warning',
          );
          return;
        }
        if (!compressedPhoto) {
          pushToast(
            'Debes adjuntar obligatoriamente la fotografía real del animal (con su hierro o arete) antes de emitir.',
            'warning',
          );
          return;
        }
      }
      let fotoActivoDataUrl: string | null = null;
      if (compressedPhoto) {
        fotoSha256 = compressedPhoto.foto_sha256;
        photoSizeKb = compressedPhoto.peso_bytes / 1024;
        photoPreviewUrl = URL.createObjectURL(compressedPhoto.blob);
        fotoActivoDataUrl = await blobToDataUrl(compressedPhoto.blob);
      }

      const { envelope, eventRecord } = await signChainedEvent({
        credentialId: appState.activeCredentialId,
        unidadId,
        entidadTipo: 'ANIMAL',
        entidadId: animalId,
        seq: 1,
        prevHash: GENESIS_HASH,
        categoriaEvento: producto ? 'VACUNA' : 'INSUMO',
        descripcion: `Alta ${selectedSpecies} (${selectedModalidad}) ${identificador}${nombre ? ` - ${nombre}` : ''}, raza ${raza}`,
        productoAplicado: producto,
        dosis,
        diasRetiro,
        nfcUid: null,
        fotoSha256,
        requireBiometric: false,
      });

      const animalRecord: AnimalRecord = {
        id: animalId,
        unidad_id: unidadId,
        especie: selectedSpecies,
        modalidad_registro: selectedModalidad,
        identificador_visual: identificador,
        nfc_uid: null,
        nombre,
        raza,
        sexo,
        fecha_nacimiento: fechaNac,
        proposito,
        peso_actual_kg: pesoRaw ? Number.parseFloat(pesoRaw) : null,
        metadatos_especie: Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null,
        estado_sanitario: diasRetiro > 0 ? 'EN_RETIRO' : 'APTO',
        fecha_fin_retiro: fechaFinRetiro,
        price_usd: priceUsd,
        price_unit: priceUnit,
        show_price_public: showPricePublic,
        ultimo_hash: eventRecord.event_hash,
        seq_actual: 1,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const unidadActual = unidades.find((u) => u.id === unidadId) ?? unidades[0];

      // Persistencia obligatoria 100% en Turso antes de emitir el QR público
      const tursoConfirmed = await persistPasaporteInTurso({
        tipo: 'ANIMAL',
        usuario: session
          ? {
              id: session.credentialId,
              email: session.email,
              nombre: session.nombre,
              rol: session.rol,
              finca: session.finca,
              ubicacion: session.ubicacion,
            }
          : undefined,
        unidad: unidadActual,
        animal: {
          ...animalRecord,
          publico_vitrina: 1,
          doc_origen_url: stagedOriginDocDataUrl,
          foto_activo_url: fotoActivoDataUrl,
        },
        evento: eventRecord,
        demo_mode: isDemoBypass,
      });

      if (compressedPhoto) {
        await uploadEvidenceToR2Now({
          evidenciaId: generateUUIDv7(),
          unidadId: tursoConfirmed.unidad_id,
          entidadTipo: 'ANIMAL',
          entidadId: tursoConfirmed.id,
          fotoSha256: compressedPhoto.foto_sha256,
          blob: compressedPhoto.blob,
        });
      }

      const qr = await generateSignedQrDataUrl(envelope);
      const publicUrl = buildPublicUrl(`/v/${encodeURIComponent(tursoConfirmed.token_publico)}`);
      const publicQrDataUrl = await generatePublicPassportQrDataUrl(publicUrl);

      issuedPassport = {
        title: `${activeSpeciesMeta.icon} ${nombre || identificador} (${selectedSpecies})`,
        subtitle: `Raza ${raza} · ${selectedModalidad} · ${diasRetiro > 0 ? `Retiro ${diasRetiro} días` : 'APTO'}`,
        publicUrl,
        payload: qr.payload,
        qrDataUrl: publicQrDataUrl,
        envelope,
        photoPreviewUrl,
        photoSizeKb,
        nfcWrittenUid: null,
      };

      clearStagedPhoto();
      clearRegistroDraft();
      await refreshTelemetry();
      pushToast('Pasaporte pecuario guardado en Turso y listo para escanear desde cualquier dispositivo.', 'success');
      void renderRegistroView(container);
    } catch (err) {
      pushToast(`Error al registrar animal: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  });

  // Form Cultivo
  container.querySelector<HTMLFormElement>('#form-cultivo')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const unidadId = String(fd.get('unidad_id') || appState.activeUnidadId);
    const codigoLote = String(fd.get('codigo_lote') || '').trim();
    const rubro = String(fd.get('rubro') || '').trim();
    const variedad = String(fd.get('variedad') || '').trim() || null;
    const superficieHa = Number.parseFloat(String(fd.get('superficie_ha') || '1')) || 1;
    const fechaSiembra = String(fd.get('fecha_siembra') || todayStr);
    const fechaCosecha = String(fd.get('fecha_cosecha_estimada') || '').trim() || null;
    const agroinsumos = String(fd.get('agroinsumos') || '').trim() || null;
    const rawPriceUsd = String(fd.get('price_usd') || '').trim();
    const parsedPriceUsd = rawPriceUsd ? Number.parseFloat(rawPriceUsd) : NaN;
    const priceUsd = Number.isFinite(parsedPriceUsd) && parsedPriceUsd > 0 ? Number(parsedPriceUsd.toFixed(2)) : null;
    const priceUnit = priceUsd ? String(fd.get('price_unit') || '').trim() || null : null;
    const showPricePublic = fd.get('show_price_public') ? 1 : 0;

    const loteId = generateUUIDv7();
    const nowIso = new Date().toISOString();

    try {
      const isDemoBypass = Boolean(canUseDemoMode && demoBypassEnabled);
      let fotoSha256: string | null = null;
      let photoPreviewUrl: string | null = null;
      let photoSizeKb: number | null = null;

      let compressedPhoto: CompressedWebPResult | null = stagedCompressed;
      if (!compressedPhoto && stagedPhotoFile) {
        compressedPhoto = await compressImageToWebP(stagedPhotoFile);
      }
      if (!isDemoBypass) {
        if (!stagedOriginDocDataUrl) {
          pushToast(
            'Debes adjuntar obligatoriamente el documento de respaldo (certificado/genealogía/guía INSAI) antes de emitir.',
            'warning',
          );
          return;
        }
        if (!compressedPhoto) {
          pushToast(
            'Debes adjuntar obligatoriamente la fotografía real del lote de cosecha antes de emitir.',
            'warning',
          );
          return;
        }
      }
      let fotoActivoDataUrl: string | null = null;
      if (compressedPhoto) {
        fotoSha256 = compressedPhoto.foto_sha256;
        photoSizeKb = compressedPhoto.peso_bytes / 1024;
        photoPreviewUrl = URL.createObjectURL(compressedPhoto.blob);
        fotoActivoDataUrl = await blobToDataUrl(compressedPhoto.blob);
      }

      const { envelope, eventRecord } = await signChainedEvent({
        credentialId: appState.activeCredentialId,
        unidadId,
        entidadTipo: 'LOTE',
        entidadId: loteId,
        seq: 1,
        prevHash: GENESIS_HASH,
        categoriaEvento: 'COSECHA',
        descripcion: `Lote agrícola ${codigoLote}: ${rubro}${variedad ? ` (${variedad})` : ''}, ${superficieHa} ha`,
        productoAplicado: agroinsumos,
        dosis: null,
        diasRetiro: 0,
        nfcUid: null,
        fotoSha256,
        requireBiometric: false,
      });

      const loteRecord: LoteCultivoRecord = {
        id: loteId,
        unidad_id: unidadId,
        codigo_lote: codigoLote,
        nfc_uid: null,
        rubro,
        variedad,
        superficie_ha: superficieHa,
        fecha_siembra: fechaSiembra,
        fecha_cosecha_estimada: fechaCosecha,
        estado_lote: 'ACTIVO',
        price_usd: priceUsd,
        price_unit: priceUnit,
        show_price_public: showPricePublic,
        ultimo_hash: eventRecord.event_hash,
        seq_actual: 1,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const unidadActual = unidades.find((u) => u.id === unidadId) ?? unidades[0];

      // Persistencia obligatoria 100% en Turso antes de emitir el QR público
      const tursoConfirmed = await persistPasaporteInTurso({
        tipo: 'LOTE',
        usuario: session
          ? {
              id: session.credentialId,
              email: session.email,
              nombre: session.nombre,
              rol: session.rol,
              finca: session.finca,
              ubicacion: session.ubicacion,
            }
          : undefined,
        unidad: unidadActual,
        lote: {
          ...loteRecord,
          publico_vitrina: 1,
          doc_origen_url: stagedOriginDocDataUrl,
          foto_activo_url: fotoActivoDataUrl,
        },
        evento: eventRecord,
        demo_mode: isDemoBypass,
      });

      if (compressedPhoto) {
        await uploadEvidenceToR2Now({
          evidenciaId: generateUUIDv7(),
          unidadId: tursoConfirmed.unidad_id,
          entidadTipo: 'LOTE',
          entidadId: tursoConfirmed.id,
          fotoSha256: compressedPhoto.foto_sha256,
          blob: compressedPhoto.blob,
        });
      }

      const qr = await generateSignedQrDataUrl(envelope);
      const publicUrl = buildPublicUrl(`/v/${encodeURIComponent(tursoConfirmed.token_publico)}`);
      const publicQrDataUrl = await generatePublicPassportQrDataUrl(publicUrl);

      issuedPassport = {
        title: `🌾 ${rubro} · ${codigoLote}`,
        subtitle: `${superficieHa} ha · Siembra ${fechaSiembra}`,
        publicUrl,
        payload: qr.payload,
        qrDataUrl: publicQrDataUrl,
        envelope,
        photoPreviewUrl,
        photoSizeKb,
        nfcWrittenUid: null,
      };

      clearStagedPhoto();
      clearRegistroDraft();
      await refreshTelemetry();
      pushToast('Pasaporte de cosecha guardado en Turso y listo en QR/NFC.', 'success');
      void renderRegistroView(container);
    } catch (err) {
      pushToast(`Error al registrar cultivo: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  });

  // Form Evento Sanitario / Encadenado
  container.querySelector<HTMLFormElement>('#form-evento')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget as HTMLFormElement);
    const targetRaw = String(fd.get('target_entity') || '');
    const [entidadTipo, entidadId] = targetRaw.split(':') as ['ANIMAL' | 'LOTE', string];
    if (!entidadTipo || !entidadId) {
      pushToast('Selecciona un animal o lote existente.', 'warning');
      return;
    }

    const categoria = String(fd.get('categoria_evento') || 'VACUNA') as CategoriaEvento;
    const descripcion = String(fd.get('descripcion') || '').trim();
    const producto = String(fd.get('producto_aplicado') || '').trim() || null;
    const dosis = String(fd.get('dosis') || '').trim() || null;
    const diasRetiro = Math.max(0, Number.parseInt(String(fd.get('dias_retiro') || '0'), 10) || 0);

    try {
      const entity =
        entidadTipo === 'ANIMAL'
          ? animales.find((a) => a.id === entidadId)
          : lotes.find((l) => l.id === entidadId);
      if (!entity) {
        pushToast('No se encontró la entidad seleccionada en Turso.', 'error');
        return;
      }

      const nextSeq = Number(entity.seq_actual || 0) + 1;
      const prevHash = entity.ultimo_hash;
      const unidadId = entity.unidad_id;

      let fotoSha256: string | null = null;
      let compressedPhoto: CompressedWebPResult | null = stagedCompressed;
      if (!compressedPhoto && stagedPhotoFile) {
        compressedPhoto = await compressImageToWebP(stagedPhotoFile);
      }
      if (compressedPhoto) {
        fotoSha256 = compressedPhoto.foto_sha256;
      }

      const { envelope, eventRecord } = await signChainedEvent({
        credentialId: appState.activeCredentialId,
        unidadId,
        entidadTipo,
        entidadId,
        seq: nextSeq,
        prevHash,
        categoriaEvento: categoria,
        descripcion,
        productoAplicado: producto,
        dosis,
        diasRetiro,
        nfcUid: entity.nfc_uid,
        fotoSha256,
        requireBiometric: false,
      });

      let estadoUpdate: string | undefined;
      let retiroUpdate: string | null | undefined;
      if (entidadTipo === 'ANIMAL' && diasRetiro > 0) {
        estadoUpdate = 'EN_RETIRO';
        retiroUpdate = new Date(Date.now() + diasRetiro * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
      }

      // Persistencia obligatoria 100% en Turso antes de emitir el QR
      const tursoConfirmed = await persistPasaporteInTurso({
        tipo: 'EVENTO',
        usuario: session
          ? {
              id: session.credentialId,
              email: session.email,
              nombre: session.nombre,
              rol: session.rol,
              finca: session.finca,
              ubicacion: session.ubicacion,
            }
          : undefined,
        evento: eventRecord,
        estado_sanitario_update: estadoUpdate,
        fecha_fin_retiro_update: retiroUpdate,
      });

      if (compressedPhoto) {
        await uploadEvidenceToR2Now({
          evidenciaId: generateUUIDv7(),
          unidadId: tursoConfirmed.unidad_id,
          entidadTipo,
          entidadId: tursoConfirmed.id,
          fotoSha256: compressedPhoto.foto_sha256,
          blob: compressedPhoto.blob,
        });
      }

      const qr = await generateSignedQrDataUrl(envelope);
      const publicUrl = buildPublicUrl(`/v/${encodeURIComponent(tursoConfirmed.token_publico)}`);
      const publicQrDataUrl = await generatePublicPassportQrDataUrl(publicUrl);

      issuedPassport = {
        title: `⛓️ Evento #${nextSeq} · ${categoria}`,
        subtitle: descripcion,
        publicUrl,
        payload: qr.payload,
        qrDataUrl: publicQrDataUrl,
        envelope,
        photoPreviewUrl: null,
        photoSizeKb: null,
        nfcWrittenUid: entity.nfc_uid,
      };

      clearStagedPhoto();
      clearRegistroDraft();
      await refreshTelemetry();
      pushToast(`Evento #${nextSeq} encadenado al Hash-Chain correctamente.`, 'success');
      void renderRegistroView(container);
    } catch (err) {
      pushToast(`Error al encadenar evento: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  });

  // Botones de la tarjeta pasaporte emitida
  container.querySelector('#btn-share-guide-modal')?.addEventListener('click', () => {
    if (!issuedPassport) return;
    void openSharePassportGuideModal({
      passportId: issuedPassport.envelope.event.entidad_id,
      passportTipo: issuedPassport.envelope.event.entidad_tipo === 'LOTE' ? 'LOTE' : 'ANIMAL',
      title: issuedPassport.title,
      subtitle: issuedPassport.subtitle,
      publicUrl: issuedPassport.publicUrl,
      qrDataUrl: issuedPassport.qrDataUrl,
    });
  });

  container.querySelector('#btn-share-passport')?.addEventListener('click', () => {
    if (!issuedPassport) return;
    void sharePassportDirect({
      title: `Pasaporte AgroPass 360 — ${issuedPassport.title}`,
      text: `${issuedPassport.title} (${issuedPassport.subtitle})`,
      url: issuedPassport.publicUrl,
    });
  });

  container.querySelector('#btn-copy-passport-payload')?.addEventListener('click', async () => {
    if (!issuedPassport) return;
    try {
      await navigator.clipboard.writeText(issuedPassport.publicUrl);
      pushToast('URL pública del pasaporte copiada al portapapeles.', 'success');
    } catch {
      pushToast('No se pudo acceder al portapapeles.', 'warning');
    }
  });

  container.querySelector('#btn-send-to-audit')?.addEventListener('click', () => {
    if (!issuedPassport) return;
    appState.pendingAuditPayload = issuedPassport.payload;
    appState.activeTab = 'auditoria';
    notifyState();
  });

  const setPassportNfcStatus = (msg: string): void => {
    const el = container.querySelector<HTMLElement>('#passport-nfc-status');
    if (el) el.textContent = msg;
  };

  container.querySelector('#btn-write-nfc-tag')?.addEventListener('click', async () => {
    if (!issuedPassport) return;
    const ok = await writeUrlToNfcTag(issuedPassport.publicUrl, setPassportNfcStatus, issuedPassport.title);
    if (ok) {
      issuedPassport = {
        ...issuedPassport,
        nfcWrittenUid: 'URL grabada en Tag NFC',
      };
      void renderRegistroView(container);
    }
  });

  container.querySelector('#btn-scan-nfc-tag')?.addEventListener('click', () => {
    void scanNfcTagAndOpen(setPassportNfcStatus);
  });
}
