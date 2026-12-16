import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileUp,
  Info,
  Layers,
  Loader2,
  MapPin,
  Play,
  Search,
  Trash2,
} from 'lucide-react';
import { MONTHS_ES } from '../../config/dynamicWorld';
import {
  SPECTRAL_INDEX_MAP,
  SPECTRAL_INDICES,
  SPECTRAL_SEASONS,
} from '../../config/spectralIndices';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useSpectral } from '../../context/SpectralContext';
import type {
  SpectralSeasonId,
  SpectralSourceMode,
  SpectralTemporalMode,
} from '../../types/spectral';

const S2_YEARS = [2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017];

export function SpectralIndicesControls() {
  const {
    studyArea,
    setActiveModuleId,
    interactionMode,
    setInteractionMode,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
  } = useGeoCover();

  const {
    sourceMode,
    setSourceMode,
    geeBackendUrl,
    setGeeBackendUrl,
    geeSessionToken,
    setGeeSessionToken,
    query,
    setIndexId,
    setTemporalMode,
    setYear,
    setMonth,
    setSeason,
    setDateRange,
    setPrePeriod,
    setPostPeriod,
    setCompositeReducer,
    setCloudScoreThreshold,
    setMaxSceneCloudPct,
    resolvedPeriod,
    availability,
    isCheckingAvailability,
    isProcessing,
    progressText,
    errorMessage,
    checkAvailability,
    computeComposite,
    importLocalRaster,
    spectralLayers,
    activeLayerId,
    setActiveLayerId,
    activeLayer,
    removeSpectralLayer,
    geeScript,
  } = useSpectral();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localImportMode, setLocalImportMode] = useState<
    'single-index' | 'multiband-s2'
  >('single-index');
  const [localConvertDn, setLocalConvertDn] = useState(true);
  const [localPeriodLabel, setLocalPeriodLabel] = useState('');
  const [showGeeScript, setShowGeeScript] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const selectedDef = SPECTRAL_INDEX_MAP[query.indexId];
  const spectralMapLayer = layers.find((l) => l.id === 'spectral-raster-layer');
  const isPointQueryActive = interactionMode === 'query-spectral';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importLocalRaster({
      file,
      mode: localImportMode,
      convertDn: localConvertDn,
      periodLabel: localPeriodLabel.trim() || undefined,
    });
    e.target.value = '';
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(geeScript);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const handleDownloadScript = () => {
    const blob = new Blob([geeScript], {
      type: 'application/javascript;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geocover_sentinel2_${query.indexId.toLowerCase()}_gee.js`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Study Area Prerequisite */}
      {!studyArea.feature ? (
        <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-3 text-[#6E4518]">
          <div className="flex items-center gap-1.5 font-semibold">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span>Área de estudio requerida</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug">
            Defina primero un polígono, rectángulo o buffer en el módulo 1 para
            consultar escenas reales Sentinel-2 y calcular índices espectrales.
          </p>
          <button
            type="button"
            onClick={() => setActiveModuleId('study-area')}
            className="mt-2 w-full border border-[#1B4332] bg-[#1B4332] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#2D6A4F]"
          >
            Ir al módulo 1 · Área de estudio
          </button>
        </div>
      ) : (
        <div className="border border-[#D6DFD8] bg-[#FAFBF9] px-2.5 py-2">
          <div className="text-[10px] font-medium text-[#6C7D72]">
            Área de estudio activa
          </div>
          <div className="mt-0.5 truncate font-semibold text-[#17231B]">
            {studyArea.name}
          </div>
          {studyArea.metrics && (
            <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#4B5D51]">
              {studyArea.metrics.areaHectares.toLocaleString('es-MX', {
                maximumFractionDigits: 1,
              })}{' '}
              ha · {studyArea.metrics.areaSqKm.toFixed(2)} km²
            </div>
          )}
        </div>
      )}

      {/* Data Source Selector */}
      <section className="space-y-2">
        <div className="text-[11px] font-semibold text-[#4B5D51]">
          Fuente de datos Sentinel-2
        </div>
        <div className="grid grid-cols-3 gap-1 bg-[#E5ECE7] p-1">
          {(
            [
              { id: 'stac-cog', label: 'S2 L2A COG' },
              { id: 'gee-backend', label: 'Backend GEE' },
              { id: 'local-geotiff', label: 'GeoTIFF' },
            ] as Array<{ id: SpectralSourceMode; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSourceMode(opt.id)}
              className={`px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                sourceMode === opt.id
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {sourceMode === 'stac-cog' && (
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[11px] leading-snug text-[#4B5D51]">
            <p>
              Lectura directa HTTP Range de escenas{' '}
              <span className="font-mono text-[10px] text-[#17231B]">
                Sentinel-2 L2A
              </span>{' '}
              armonizadas (ajuste BOA −1000 en PB ≥ 04.00, reflectancia ÷10 000)
              con máscara de nubes y sombras <span className="font-mono text-[10px]">SCL</span>.
            </p>
            <div className="mt-2">
              <div className="mb-1 flex items-center justify-between text-[10px]">
                <span className="text-[#4B5D51]">
                  Nubosidad máxima de escena
                </span>
                <span className="font-mono tabular-nums text-[#17231B]">
                  ≤ {query.maxSceneCloudPct}%
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={80}
                step={5}
                value={query.maxSceneCloudPct}
                onChange={(e) => setMaxSceneCloudPct(Number(e.target.value))}
                aria-label="Nubosidad máxima por escena"
                className="gis-slider w-full"
              />
            </div>
          </div>
        )}

        {sourceMode === 'gee-backend' && (
          <div className="space-y-2 border border-[#D6DFD8] bg-[#FAFBF9] p-2.5">
            <p className="text-[11px] leading-snug text-[#4B5D51]">
              Colección oficial{' '}
              <span className="font-mono text-[10px] text-[#17231B]">
                COPERNICUS/S2_SR_HARMONIZED
              </span>{' '}
              enlazada con{' '}
              <span className="font-mono text-[10px] text-[#17231B]">
                Cloud Score+ (cs_cdf)
              </span>{' '}
              mediante proxy autorizado HTTPS.
            </p>
            <div>
              <label
                htmlFor="s2-gee-url"
                className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
              >
                URL del backend autorizado GEE (HTTPS)
              </label>
              <input
                id="s2-gee-url"
                type="url"
                value={geeBackendUrl}
                onChange={(e) => setGeeBackendUrl(e.target.value)}
                placeholder="https://mi-proxy-gee.ejemplo.edu"
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="s2-gee-token"
                className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
              >
                Token Bearer de sesión (solo en memoria)
              </label>
              <input
                id="s2-gee-token"
                type="password"
                autoComplete="off"
                value={geeSessionToken}
                onChange={(e) => setGeeSessionToken(e.target.value)}
                placeholder="Opcional si el proxy gestiona OAuth"
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[10px]">
                <span className="text-[#4B5D51]">
                  Umbral Cloud Score+ (cs_cdf)
                </span>
                <span className="font-mono tabular-nums text-[#17231B]">
                  ≥ {query.cloudScoreThreshold.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={0.9}
                step={0.05}
                value={query.cloudScoreThreshold}
                onChange={(e) =>
                  setCloudScoreThreshold(Number(e.target.value))
                }
                aria-label="Umbral Cloud Score+"
                className="gis-slider w-full"
              />
            </div>
          </div>
        )}
      </section>

      {/* Spectral Index Selector (All 8 indices with strict 10 m vs 20 m metadata) */}
      <section className="space-y-2 border-t border-[#EDF1EE] pt-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#4B5D51]">
            Índice espectral Sentinel-2
          </span>
          <span className="font-mono text-[10px] text-[#6C7D72]">
            Resolución: {selectedDef.effectiveResolutionM} m
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1">
          {SPECTRAL_INDICES.map((idx) => {
            const active = query.indexId === idx.id;
            return (
              <button
                key={idx.id}
                type="button"
                onClick={() => setIndexId(idx.id)}
                className={`border px-1.5 py-1.5 text-left transition-colors ${
                  active
                    ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                    : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#9EB0A3] hover:bg-[#FAFBF9]'
                }`}
              >
                <div className="font-mono text-[11px] font-semibold leading-tight">
                  {idx.id}
                </div>
                <div className="mt-0.5 font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  {idx.effectiveResolutionM} m
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Index Scientific Formula & Resolution Documentation */}
        <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 space-y-1.5">
          <div className="font-semibold leading-snug text-[#17231B]">
            {selectedDef.nameEs}
          </div>
          <div className="border border-[#E5ECE7] bg-white px-2 py-1 font-mono text-[10px] text-[#1B4332]">
            {selectedDef.formula}
          </div>
          <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[10px] text-[#4B5D51]">
            <span>
              Bandas:{' '}
              {selectedDef.requiredBands
                .map((b) => `${b.band} (${b.nativeResolutionM} m)`)
                .join(', ')}
            </span>
          </div>
          <p className="text-[10px] leading-snug text-[#4B5D51]">
            {selectedDef.resamplingDocumentation}
          </p>
        </div>
      </section>

      {/* Local GeoTIFF Import Mode */}
      {sourceMode === 'local-geotiff' ? (
        <section className="space-y-2.5 border-t border-[#EDF1EE] pt-3">
          <div className="text-[11px] font-semibold text-[#4B5D51]">
            Importar GeoTIFF espectral (EPSG:4326)
          </div>

          <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
            <button
              type="button"
              onClick={() => setLocalImportMode('single-index')}
              className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                localImportMode === 'single-index'
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51]'
              }`}
            >
              Índice (1 banda)
            </button>
            <button
              type="button"
              onClick={() => setLocalImportMode('multiband-s2')}
              className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                localImportMode === 'multiband-s2'
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51]'
              }`}
            >
              Stack S2 (4–7 b.)
            </button>
          </div>

          {localImportMode === 'multiband-s2' && (
            <label className="flex items-start gap-2 text-[11px] text-[#4B5D51]">
              <input
                type="checkbox"
                checked={localConvertDn}
                onChange={(e) => setLocalConvertDn(e.target.checked)}
                className="mt-0.5 accent-[#1B4332]"
              />
              <span>
                Convertir valores digitales (DN) a reflectancia superficial (÷
                10 000) antes de aplicar {query.indexId}.
              </span>
            </label>
          )}

          <div>
            <label
              htmlFor="local-spectral-label"
              className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
            >
              Etiqueta de fecha / periodo (opcional)
            </label>
            <input
              id="local-spectral-label"
              type="text"
              value={localPeriodLabel}
              onChange={(e) => setLocalPeriodLabel(e.target.value)}
              placeholder="Ej. Estiaje 2024"
              className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff,image/tiff"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            disabled={isProcessing}
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
          >
            {isProcessing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileUp className="h-3.5 w-3.5" />
            )}
            <span>Seleccionar GeoTIFF (.tif)</span>
          </button>

          <p className="text-[10px] leading-snug text-[#6C7D72]">
            Compatible con GeoTIFFs exportados desde Google Earth Engine (script
            incluido abajo) o QGIS en WGS84 (EPSG:4326). Para stacks multibanda
            use orden [B2, B3, B4, B8, B8A, B11, B12].
          </p>
        </section>
      ) : (
        /* Temporal Composition Controls (STAC COG or GEE Backend) */
        <section className="space-y-2.5 border-t border-[#EDF1EE] pt-3">
          <div className="text-[11px] font-semibold text-[#4B5D51]">
            Temporalidad y composición
          </div>

          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'monthly', label: 'Mensual' },
                { id: 'seasonal', label: 'Estacional' },
                { id: 'annual', label: 'Anual' },
                { id: 'custom-range', label: 'Fechas' },
                { id: 'comparison', label: 'Dos fechas' },
              ] as Array<{ id: SpectralTemporalMode; label: string }>
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setTemporalMode(mode.id)}
                className={`border px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                  query.temporalMode === mode.id
                    ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                    : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:bg-[#FAFBF9]'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {query.temporalMode === 'monthly' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="s2-year-m"
                  className="mb-1 block text-[10px] text-[#6C7D72]"
                >
                  Año
                </label>
                <select
                  id="s2-year-m"
                  value={query.year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B]"
                >
                  {S2_YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="s2-month"
                  className="mb-1 block text-[10px] text-[#6C7D72]"
                >
                  Mes
                </label>
                <select
                  id="s2-month"
                  value={query.month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
                >
                  {MONTHS_ES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {query.temporalMode === 'seasonal' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="s2-year-s"
                  className="mb-1 block text-[10px] text-[#6C7D72]"
                >
                  Año
                </label>
                <select
                  id="s2-year-s"
                  value={query.year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B]"
                >
                  {S2_YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="s2-season"
                  className="mb-1 block text-[10px] text-[#6C7D72]"
                >
                  Estación
                </label>
                <select
                  id="s2-season"
                  value={query.season}
                  onChange={(e) =>
                    setSeason(e.target.value as SpectralSeasonId)
                  }
                  className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
                >
                  {SPECTRAL_SEASONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {query.temporalMode === 'annual' && (
            <div>
              <label
                htmlFor="s2-year-a"
                className="mb-1 block text-[10px] text-[#6C7D72]"
              >
                Año de composición anual
              </label>
              <select
                id="s2-year-a"
                value={query.year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B]"
              >
                {S2_YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          )}

          {query.temporalMode === 'custom-range' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="s2-start"
                  className="mb-1 block text-[10px] text-[#6C7D72]"
                >
                  Fecha inicial
                </label>
                <input
                  id="s2-start"
                  type="date"
                  value={query.startDate}
                  onChange={(e) => setDateRange(e.target.value, query.endDate)}
                  className="w-full border border-[#D6DFD8] bg-white px-1.5 py-1.5 font-mono text-[10px] text-[#17231B]"
                />
              </div>
              <div>
                <label
                  htmlFor="s2-end"
                  className="mb-1 block text-[10px] text-[#6C7D72]"
                >
                  Fecha final
                </label>
                <input
                  id="s2-end"
                  type="date"
                  value={query.endDate}
                  onChange={(e) =>
                    setDateRange(query.startDate, e.target.value)
                  }
                  className="w-full border border-[#D6DFD8] bg-white px-1.5 py-1.5 font-mono text-[10px] text-[#17231B]"
                />
              </div>
            </div>
          )}

          {query.temporalMode === 'comparison' && (
            <div className="space-y-2 border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] font-semibold text-[#1B4332]">
                {query.indexId === 'dNBR'
                  ? 'dNBR = NBR anterior − NBR posterior'
                  : `Comparación multitemporal de ${query.indexId}`}
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-medium text-[#4B5D51]">
                  Periodo anterior (T1)
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="date"
                    aria-label="Fecha inicial periodo anterior"
                    value={query.prePeriod.startDate}
                    onChange={(e) =>
                      setPrePeriod({
                        ...query.prePeriod,
                        startDate: e.target.value,
                        label: `${e.target.value} a ${query.prePeriod.endDate}`,
                      })
                    }
                    className="border border-[#D6DFD8] bg-white px-1.5 py-1 font-mono text-[10px]"
                  />
                  <input
                    type="date"
                    aria-label="Fecha final periodo anterior"
                    value={query.prePeriod.endDate}
                    onChange={(e) =>
                      setPrePeriod({
                        ...query.prePeriod,
                        endDate: e.target.value,
                        label: `${query.prePeriod.startDate} a ${e.target.value}`,
                      })
                    }
                    className="border border-[#D6DFD8] bg-white px-1.5 py-1 font-mono text-[10px]"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-medium text-[#4B5D51]">
                  Periodo posterior (T2)
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="date"
                    aria-label="Fecha inicial periodo posterior"
                    value={query.postPeriod.startDate}
                    onChange={(e) =>
                      setPostPeriod({
                        ...query.postPeriod,
                        startDate: e.target.value,
                        label: `${e.target.value} a ${query.postPeriod.endDate}`,
                      })
                    }
                    className="border border-[#D6DFD8] bg-white px-1.5 py-1 font-mono text-[10px]"
                  />
                  <input
                    type="date"
                    aria-label="Fecha final periodo posterior"
                    value={query.postPeriod.endDate}
                    onChange={(e) =>
                      setPostPeriod({
                        ...query.postPeriod,
                        endDate: e.target.value,
                        label: `${query.postPeriod.startDate} a ${e.target.value}`,
                      })
                    }
                    className="border border-[#D6DFD8] bg-white px-1.5 py-1 font-mono text-[10px]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Reducer */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-medium text-[#4B5D51]">
              Reductor temporal
            </span>
            <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-0.5">
              <button
                type="button"
                onClick={() => setCompositeReducer('median')}
                className={`px-2 py-1 text-[10px] font-medium ${
                  query.compositeReducer === 'median'
                    ? 'bg-white text-[#1B4332]'
                    : 'text-[#4B5D51]'
                }`}
              >
                Mediana
              </button>
              <button
                type="button"
                onClick={() => setCompositeReducer('mean')}
                className={`px-2 py-1 text-[10px] font-medium ${
                  query.compositeReducer === 'mean'
                    ? 'bg-white text-[#1B4332]'
                    : 'text-[#4B5D51]'
                }`}
              >
                Media
              </button>
            </div>
          </div>

          <div className="text-[10px] text-[#6C7D72]">
            Ventana: <span className="font-mono">{resolvedPeriod.startDate}</span>{' '}
            → <span className="font-mono">{resolvedPeriod.endDate}</span>
          </div>

          {/* Primary Actions */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!studyArea.feature || isCheckingAvailability || isProcessing}
              onClick={checkAvailability}
              className="flex items-center justify-center gap-1 border border-[#D6DFD8] bg-white px-2 py-2 text-[11px] font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] disabled:opacity-50"
            >
              {isCheckingAvailability ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>Escenas</span>
            </button>

            <button
              type="button"
              disabled={!studyArea.feature || isProcessing}
              onClick={computeComposite}
              className="flex items-center justify-center gap-1 border border-[#1B4332] bg-[#1B4332] px-2 py-2 text-[11px] font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
            >
              {isProcessing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>Calcular {query.indexId}</span>
            </button>
          </div>
        </section>
      )}

      {/* Progress / Error / Availability Notice */}
      {progressText && (
        <div className="flex items-center gap-2 border border-[#C9DBD0] bg-[#F2F7F4] px-2.5 py-2 text-[11px] text-[#1B4332]">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span className="leading-snug">{progressText}</span>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-start gap-2 border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="leading-snug">{errorMessage}</span>
        </div>
      )}

      {availability && (
        <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 text-[11px]">
          <div className="flex items-center justify-between font-semibold text-[#17231B]">
            <span>Disponibilidad Sentinel-2</span>
            <span className="font-mono text-[#1B4332]">
              {availability.sceneCount} escenas
            </span>
          </div>
          <p className="mt-1 text-[10px] leading-snug text-[#4B5D51]">
            {availability.note}
          </p>
          {availability.firstSceneDate && availability.lastSceneDate && (
            <div className="mt-1 font-mono text-[10px] text-[#6C7D72]">
              Rango observado: {availability.firstSceneDate} a{' '}
              {availability.lastSceneDate}
            </div>
          )}
        </div>
      )}

      {/* Active Layer Controls: Point Query + Visibility + Opacity */}
      {activeLayer && (
        <section className="space-y-2.5 border-t border-[#EDF1EE] pt-3">
          <div className="text-[11px] font-semibold text-[#4B5D51]">
            Interacción en mapa
          </div>

          <button
            type="button"
            onClick={() =>
              setInteractionMode(isPointQueryActive ? 'pan' : 'query-spectral')
            }
            className={`flex w-full items-center justify-center gap-1.5 border px-2.5 py-2 text-[11px] font-medium transition-colors ${
              isPointQueryActive
                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4]'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>
              {isPointQueryActive
                ? 'Consulta puntual activa (clic en mapa)'
                : `Consultar valor puntual (${activeLayer.indexId})`}
            </span>
          </button>

          {spectralMapLayer && (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#17231B]">
                  Capa espectral en visor
                </span>
                <button
                  type="button"
                  onClick={() => toggleLayerVisibility('spectral-raster-layer')}
                  className={`flex h-6 w-6 items-center justify-center border ${
                    spectralMapLayer.visible
                      ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                      : 'border-[#D6DFD8] bg-white text-[#6C7D72]'
                  }`}
                  aria-label={
                    spectralMapLayer.visible
                      ? 'Ocultar capa espectral'
                      : 'Mostrar capa espectral'
                  }
                >
                  {spectralMapLayer.visible ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[10px] text-[#6C7D72]">Opacidad</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={spectralMapLayer.opacity}
                  disabled={!spectralMapLayer.visible}
                  onChange={(e) =>
                    setLayerOpacity(
                      'spectral-raster-layer',
                      Number(e.target.value)
                    )
                  }
                  aria-label="Opacidad de la capa espectral"
                  className="gis-slider flex-1 disabled:opacity-40"
                />
                <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#4B5D51]">
                  {Math.round(spectralMapLayer.opacity * 100)}%
                </span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Loaded Spectral Layers List */}
      {spectralLayers.length > 0 && (
        <section className="space-y-1.5 border-t border-[#EDF1EE] pt-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#4B5D51]">
            <span className="flex items-center gap-1">
              <Layers className="h-3.5 w-3.5" />
              <span>Capas calculadas ({spectralLayers.length})</span>
            </span>
          </div>
          <div className="space-y-1">
            {spectralLayers.map((layer) => {
              const isSelected = activeLayerId === layer.id;
              return (
                <div
                  key={layer.id}
                  className={`flex items-center justify-between gap-1.5 border px-2 py-1.5 ${
                    isSelected
                      ? 'border-[#1B4332] bg-[#E6F0EA]'
                      : 'border-[#D6DFD8] bg-white hover:bg-[#FAFBF9]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveLayerId(layer.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[11px] font-semibold text-[#17231B]">
                      {layer.label}
                    </div>
                    <div className="font-mono text-[10px] text-[#6C7D72]">
                      {layer.indexId} · {layer.effectiveResolutionM} m ·{' '}
                      {layer.dateLabel}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeSpectralLayer(layer.id)}
                    aria-label={`Eliminar ${layer.label}`}
                    className="shrink-0 p-1 text-[#6C7D72] hover:text-[#7A3519]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Reproducible Google Earth Engine Script (COPERNICUS/S2_SR_HARMONIZED + Cloud Score+) */}
      <section className="border-t border-[#EDF1EE] pt-3">
        <button
          type="button"
          onClick={() => setShowGeeScript((v) => !v)}
          className="flex w-full items-center justify-between border border-[#D6DFD8] bg-[#FAFBF9] px-2.5 py-2 text-left text-[11px] font-semibold text-[#17231B] hover:border-[#1B4332]"
        >
          <span className="flex items-center gap-1.5">
            <Code2 className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>Script GEE (S2_SR_HARMONIZED)</span>
          </span>
          {showGeeScript ? (
            <ChevronUp className="h-3.5 w-3.5 text-[#6C7D72]" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-[#6C7D72]" />
          )}
        </button>

        {showGeeScript && (
          <div className="mt-2 space-y-2 border border-[#D6DFD8] bg-white p-2.5">
            <p className="flex items-start gap-1.5 text-[10px] leading-snug text-[#4B5D51]">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-[#1B4332]" />
              <span>
                Ejecutable en Google Earth Engine Code Editor con{' '}
                <span className="font-mono">COPERNICUS/S2_SR_HARMONIZED</span>,
                máscara <span className="font-mono">Cloud Score+</span> y
                resolución nativa ({selectedDef.effectiveResolutionM} m).
              </span>
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleCopyScript}
                className="flex items-center justify-center gap-1 border border-[#D6DFD8] bg-[#FAFBF9] px-2 py-1.5 text-[10px] font-medium text-[#17231B] hover:border-[#1B4332]"
              >
                {copiedScript ? (
                  <Check className="h-3 w-3 text-[#1B4332]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedScript ? 'Copiado' : 'Copiar script'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadScript}
                className="flex items-center justify-center gap-1 border border-[#1B4332] bg-[#E6F0EA] px-2 py-1.5 text-[10px] font-medium text-[#1B4332] hover:bg-[#1B4332] hover:text-white"
              >
                <Download className="h-3 w-3" />
                <span>Descargar .js</span>
              </button>
            </div>
            <pre className="gis-scroll max-h-40 overflow-auto border border-[#E5ECE7] bg-[#F8FAF8] p-2 font-mono text-[9px] leading-relaxed text-[#17231B]">
              {geeScript}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
