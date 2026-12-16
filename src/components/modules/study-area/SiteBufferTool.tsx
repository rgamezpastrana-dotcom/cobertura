import React, { useEffect, useRef, useState } from 'react';
import {
  CircleDot,
  Crosshair,
  Loader2,
  MapPin,
  Search,
  X,
} from 'lucide-react';
import { useGeoCover } from '../../../context/GeoCoverContext';
import type { GeocodingCandidate } from '../../../types/geospatial';
import { searchGeographicSites } from '../../../utils/geocoding';
import { createGeodesicCircularBuffer } from '../../../utils/geometry';

const BUFFER_PRESETS_KM = [1, 5, 10, 20, 30, 50];

export function SiteBufferTool() {
  const {
    anchorPoint,
    setAnchorPoint,
    clearAnchorPoint,
    studyArea,
    setStudyAreaGeometry,
    interactionMode,
    setInteractionMode,
  } = useGeoCover();

  // Geographic search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodingCandidate[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Manual coordinates state
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [coordError, setCoordError] = useState<string | null>(null);

  // Custom buffer state
  const [customRadiusInput, setCustomRadiusInput] = useState('');
  const [bufferError, setBufferError] = useState<string | null>(null);

  useEffect(() => {
    if (anchorPoint && (anchorPoint.source === 'map-click' || anchorPoint.source === 'imported-point')) {
      setLatInput(anchorPoint.lat.toFixed(5));
      setLngInput(anchorPoint.lng.toFixed(5));
      setCoordError(null);
      setBufferError(null);
    }
  }, [anchorPoint]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchError('Ingrese al menos 2 caracteres para buscar un sitio.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsSearching(true);
    setSearchError(null);
    setHasSearched(false);

    try {
      const results = await searchGeographicSites(trimmed, controller.signal);
      setSearchResults(results);
      setHasSearched(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setSearchError(
        err instanceof Error
          ? err.message
          : 'No fue posible completar la búsqueda geográfica.'
      );
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectCandidate = (candidate: GeocodingCandidate) => {
    setAnchorPoint(
      {
        lat: Number(candidate.lat.toFixed(6)),
        lng: Number(candidate.lng.toFixed(6)),
        label: candidate.name,
        source: 'search',
      },
      true
    );
    setLatInput(candidate.lat.toFixed(5));
    setLngInput(candidate.lng.toFixed(5));
    setCoordError(null);
    setBufferError(null);
  };

  const handleLocateCoordinates = (e: React.FormEvent) => {
    e.preventDefault();
    setCoordError(null);

    const parsedLat = Number(latInput.trim().replace(',', '.'));
    const parsedLng = Number(lngInput.trim().replace(',', '.'));

    if (!latInput.trim() || !lngInput.trim() || Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) {
      setCoordError('Ingrese valores numéricos válidos en grados decimales (WGS84).');
      return;
    }

    if (Math.abs(parsedLat) > 90 || Math.abs(parsedLng) > 180) {
      setCoordError(
        'Coordenadas fuera de rango WGS84 (Latitud: -90 a 90; Longitud: -180 a 180). No introduzca coordenadas proyectadas en metros.'
      );
      return;
    }

    setAnchorPoint(
      {
        lat: Number(parsedLat.toFixed(6)),
        lng: Number(parsedLng.toFixed(6)),
        label: `Sitio (${parsedLat.toFixed(4)}°, ${parsedLng.toFixed(4)}°)`,
        source: 'coordinates',
      },
      true
    );
    setBufferError(null);
  };

  const applyCircularBuffer = (radiusKm: number) => {
    setBufferError(null);

    if (!anchorPoint) {
      setBufferError(
        'Primero seleccione un sitio mediante búsqueda, coordenadas o clic sobre el mapa.'
      );
      return;
    }

    if (!Number.isFinite(radiusKm) || radiusKm <= 0) {
      setBufferError('La distancia del buffer debe ser mayor a 0 km.');
      return;
    }

    if (radiusKm > 500) {
      setBufferError('El radio máximo permitido para buffer circular es de 500 km.');
      return;
    }

    const label = `Buffer ${radiusKm} km — ${anchorPoint.label}`;
    const circle = createGeodesicCircularBuffer(
      anchorPoint.lat,
      anchorPoint.lng,
      radiusKm,
      label
    );

    if (!circle) {
      setBufferError('No fue posible construir el buffer geodésico con estos parámetros.');
      return;
    }

    const res = setStudyAreaGeometry(circle, {
      name: label,
      source: 'circular-buffer',
      crsDetected: 'EPSG:4326 (WGS84 · Buffer geodésico)',
      bufferRadiusKm: radiusKm,
      sourceAttribution: 'Generación geodésica local (Turf.js)',
      autoCenter: true,
    });

    if (!res.ok) {
      setBufferError(res.error);
    }
  };

  const handleCustomBufferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(customRadiusInput.trim().replace(',', '.'));
    if (!customRadiusInput.trim() || Number.isNaN(val)) {
      setBufferError('Ingrese una distancia numérica en kilómetros (p. ej. 2.5 o 15).');
      return;
    }
    applyCircularBuffer(val);
  };

  return (
    <div className="space-y-4">
      {/* 1. Geographic Search */}
      <div>
        <label
          htmlFor="geocover-site-search"
          className="block text-[11px] font-semibold text-[#4B5D51]"
        >
          Búsqueda geográfica (OpenStreetMap)
        </label>
        <form onSubmit={handleSearch} className="mt-1.5 flex gap-1.5">
          <input
            id="geocover-site-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Ej. Calakmul, Xalapa, Nevado de Toluca..."
            className="min-w-0 flex-1 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] placeholder:text-[#8E9E93] focus:border-[#1B4332] focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSearching}
            aria-label="Buscar sitio geográfico"
            className="flex items-center justify-center border border-[#1B4332] bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-60"
          >
            {isSearching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
          </button>
        </form>

        {searchError && (
          <p
            role="alert"
            className="mt-1.5 border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[11px] leading-snug text-[#7A3519]"
          >
            {searchError}
          </p>
        )}

        {hasSearched && searchResults.length === 0 && !searchError && (
          <p className="mt-1.5 text-[11px] text-[#6C7D72]">
            No se encontraron coincidencias. Intente con el nombre del municipio, localidad o estado.
          </p>
        )}

        {searchResults.length > 0 && (
          <ul className="mt-1.5 max-h-36 divide-y divide-[#EDF1EE] overflow-y-auto border border-[#D6DFD8] bg-white">
            {searchResults.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleSelectCandidate(item)}
                  className="w-full px-2.5 py-1.5 text-left transition-colors hover:bg-[#F2F7F4]"
                >
                  <div className="truncate text-xs font-medium text-[#17231B]">
                    {item.name}
                  </div>
                  <div className="truncate text-[10px] text-[#6C7D72]">
                    {item.displayName}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 2. Manual Coordinates + Pick Point on Map */}
      <div className="border-t border-[#E5ECE7] pt-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#4B5D51]">
            Coordenadas WGS84 (DD) o punto en mapa
          </span>
        </div>

        <form onSubmit={handleLocateCoordinates} className="mt-1.5 space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label
                htmlFor="geocover-lat-input"
                className="block text-[10px] text-[#6C7D72]"
              >
                Latitud (°)
              </label>
              <input
                id="geocover-lat-input"
                type="text"
                inputMode="decimal"
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                placeholder="19.4326"
                className="mt-0.5 w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-[#17231B] placeholder:text-[#9EB0A3] focus:border-[#1B4332] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="geocover-lng-input"
                className="block text-[10px] text-[#6C7D72]"
              >
                Longitud (°)
              </label>
              <input
                id="geocover-lng-input"
                type="text"
                inputMode="decimal"
                value={lngInput}
                onChange={(e) => setLngInput(e.target.value)}
                placeholder="-99.1332"
                className="mt-0.5 w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-[#17231B] placeholder:text-[#9EB0A3] focus:border-[#1B4332] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="submit"
              className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] whitespace-nowrap"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>Ubicar</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setInteractionMode(
                  interactionMode === 'pick-point' ? 'pan' : 'pick-point'
                )
              }
              className={`flex items-center justify-center gap-1.5 border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                interactionMode === 'pick-point'
                  ? 'border-[#1B4332] bg-[#1B4332] text-white'
                  : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332]'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" />
              <span>Clic en mapa</span>
            </button>
          </div>
        </form>

        {coordError && (
          <p
            role="alert"
            className="mt-1.5 border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[11px] leading-snug text-[#7A3519]"
          >
            {coordError}
          </p>
        )}
      </div>

      {/* Active Site Anchor Summary */}
      {anchorPoint && (
        <div className="border border-[#C9DBD0] bg-[#F2F7F4] p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-medium text-[#2D6A4F]">
                Punto de referencia activo
              </div>
              <div className="truncate text-xs font-semibold text-[#17231B]">
                {anchorPoint.label}
              </div>
              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#4B5D51]">
                {anchorPoint.lat.toFixed(5)}°, {anchorPoint.lng.toFixed(5)}°
              </div>
            </div>
            <button
              type="button"
              onClick={clearAnchorPoint}
              title="Quitar punto de referencia"
              aria-label="Quitar punto de referencia"
              className="p-1 text-[#4B5D51] hover:text-[#17231B]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 3. Geodesic Circular Buffer Tool */}
      <div className="border-t border-[#E5ECE7] pt-3">
        <div className="flex items-center gap-1.5">
          <CircleDot className="h-3.5 w-3.5 text-[#1B4332]" aria-hidden="true" />
          <h4 className="text-[11px] font-semibold text-[#17231B]">
            Buffer circular geodésico
          </h4>
        </div>
        <p className="mt-1 text-[11px] leading-snug text-[#6C7D72]">
          Radio en kilómetros reales sobre WGS84 alrededor del punto activo.
        </p>

        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {BUFFER_PRESETS_KM.map((km) => {
            const isCurrent =
              studyArea.source === 'circular-buffer' &&
              studyArea.bufferRadiusKm === km;
            return (
              <button
                key={km}
                type="button"
                disabled={!anchorPoint}
                onClick={() => applyCircularBuffer(km)}
                className={`border py-1.5 font-mono text-xs font-medium tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  isCurrent
                    ? 'border-[#1B4332] bg-[#1B4332] text-white'
                    : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#E6F0EA] hover:text-[#1B4332]'
                }`}
              >
                {km} km
              </button>
            );
          })}
        </div>

        <form onSubmit={handleCustomBufferSubmit} className="mt-2 flex gap-1.5">
          <input
            type="text"
            inputMode="decimal"
            value={customRadiusInput}
            onChange={(e) => setCustomRadiusInput(e.target.value)}
            placeholder="Distancia personalizada (km)"
            disabled={!anchorPoint}
            aria-label="Distancia personalizada del buffer en kilómetros"
            className="min-w-0 flex-1 border border-[#D6DFD8] bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#17231B] placeholder:font-sans placeholder:text-[#8E9E93] focus:border-[#1B4332] focus:outline-none disabled:bg-[#F8FAF8] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!anchorPoint}
            className="border border-[#1B4332] bg-[#1B4332] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          >
            Aplicar
          </button>
        </form>

        {!anchorPoint && (
          <p className="mt-1.5 text-[11px] text-[#6C7D72]">
            Localice o marque un punto para habilitar los buffers circulares.
          </p>
        )}

        {bufferError && (
          <p
            role="alert"
            className="mt-1.5 border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[11px] leading-snug text-[#7A3519]"
          >
            {bufferError}
          </p>
        )}
      </div>
    </div>
  );
}
