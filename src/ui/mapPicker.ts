import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// ============================================================================
// Selector de Mapa Interactivo y Minimapa Embebido — Leaflet + OpenStreetMap
//   - Sin API keys ni enlaces externos (100 % compatible Web + PWA + Android TWA)
//   - Pin SVG inline (evita iconos rotos en builds Vite/ServiceWorker)
// ============================================================================

const VENEZUELA_DEFAULT_LAT = 10.16202;
const VENEZUELA_DEFAULT_LNG = -68.00765;

const activeMaps = new WeakMap<HTMLElement, L.Map>();

function createAgroPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'agropass-leaflet-pin',
    html: `
      <div style="position:relative;width:34px;height:42px;display:flex;align-items:center;justify-content:center;">
        <svg viewBox="0 0 34 42" width="34" height="42" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 4px 6px rgba(15,61,36,0.45));">
          <path d="M17 1.5C8.99 1.5 2.5 7.99 2.5 16c0 10.22 12.66 23.06 13.73 24.13a1.1 1.1 0 0 0 1.54 0C18.84 39.06 31.5 26.22 31.5 16 31.5 7.99 25.01 1.5 17 1.5Z" fill="#1b4332" stroke="#d4af37" stroke-width="2.5"/>
          <circle cx="17" cy="15.5" r="5.5" fill="#d4af37"/>
        </svg>
      </div>
    `,
    iconSize: [34, 42],
    iconAnchor: [17, 41],
    popupAnchor: [0, -36],
  });
}

function cleanupExistingMap(container: HTMLElement): void {
  const prev = activeMaps.get(container);
  if (prev) {
    try {
      prev.remove();
    } catch {
      // ignore cleanup error
    }
    activeMaps.delete(container);
  }
}

export interface InteractiveMapController {
  setPosition: (lat: number, lng: number, zoom?: number) => void;
  destroy: () => void;
}

export function mountInteractiveMapPicker(params: {
  container: HTMLElement;
  lat: number | null;
  lng: number | null;
  label?: string;
  onChange: (lat: number, lng: number) => void;
}): InteractiveMapController {
  cleanupExistingMap(params.container);

  const hasInitial =
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng);

  const startLat = hasInitial ? (params.lat as number) : VENEZUELA_DEFAULT_LAT;
  const startLng = hasInitial ? (params.lng as number) : VENEZUELA_DEFAULT_LNG;
  const startZoom = hasInitial ? 15 : 6;

  const map = L.map(params.container, {
    center: [startLat, startLng],
    zoom: startZoom,
    zoomControl: true,
    attributionControl: true,
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(map);

  const pinIcon = createAgroPinIcon();
  let marker: L.Marker | null = null;

  const placeOrMoveMarker = (lat: number, lng: number, emit: boolean): void => {
    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));

    if (!marker) {
      marker = L.marker([roundedLat, roundedLng], {
        draggable: true,
        icon: pinIcon,
      }).addTo(map);
      if (params.label) {
        marker.bindPopup(`<strong>${params.label}</strong>`).openPopup();
      }
      marker.on('dragend', () => {
        if (!marker) return;
        const pos = marker.getLatLng();
        const dLat = Number(pos.lat.toFixed(6));
        const dLng = Number(pos.lng.toFixed(6));
        params.onChange(dLat, dLng);
      });
    } else {
      marker.setLatLng([roundedLat, roundedLng]);
    }

    if (emit) {
      params.onChange(roundedLat, roundedLng);
    }
  };

  if (hasInitial) {
    placeOrMoveMarker(startLat, startLng, false);
  }

  map.on('click', (evt: L.LeafletMouseEvent) => {
    placeOrMoveMarker(evt.latlng.lat, evt.latlng.lng, true);
  });

  activeMaps.set(params.container, map);

  // Recalcular dimensiones del mapa tras transiciones de vista o WebView Android
  window.setTimeout(() => {
    try {
      map.invalidateSize();
    } catch {
      // ignore
    }
  }, 180);

  return {
    setPosition(lat: number, lng: number, zoom = 15): void {
      placeOrMoveMarker(lat, lng, true);
      map.setView([lat, lng], zoom, { animate: true });
      window.setTimeout(() => {
        try {
          map.invalidateSize();
        } catch {
          // ignore
        }
      }, 120);
    },
    destroy(): void {
      cleanupExistingMap(params.container);
    },
  };
}

export function mountReadOnlyMiniMap(params: {
  container: HTMLElement;
  lat: number;
  lng: number;
  popupTitle: string;
  popupSubtitle?: string;
}): { destroy: () => void } {
  cleanupExistingMap(params.container);

  const map = L.map(params.container, {
    center: [params.lat, params.lng],
    zoom: 14,
    zoomControl: true,
    scrollWheelZoom: false,
    attributionControl: true,
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(map);

  const marker = L.marker([params.lat, params.lng], {
    draggable: false,
    icon: createAgroPinIcon(),
  }).addTo(map);

  const popupHtml = params.popupSubtitle
    ? `<div style="font-size:12px;line-height:1.35;"><strong>${params.popupTitle}</strong><br/><span style="color:#556159;">${params.popupSubtitle}</span></div>`
    : `<div style="font-size:12px;"><strong>${params.popupTitle}</strong></div>`;
  marker.bindPopup(popupHtml);

  activeMaps.set(params.container, map);

  window.setTimeout(() => {
    try {
      map.invalidateSize();
    } catch {
      // ignore
    }
  }, 180);

  return {
    destroy(): void {
      cleanupExistingMap(params.container);
    },
  };
}

export async function reverseGeocodeSector(lat: number, lng: number): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&accept-language=es`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      },
    );
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      address?: {
        state?: string;
        county?: string;
        city?: string;
        town?: string;
        village?: string;
        municipality?: string;
        suburb?: string;
      };
    };
    const a = data.address;
    if (!a) return null;
    const locality = a.municipality || a.city || a.town || a.village || a.county || a.suburb || '';
    const state = a.state || '';
    const parts = [state, locality].filter((p) => p && p.trim().length > 0);
    return parts.length > 0 ? parts.join(', ') : null;
  } catch {
    return null;
  }
}
