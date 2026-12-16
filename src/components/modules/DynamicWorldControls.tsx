import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Crosshair,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileUp,
  Globe,
  Loader2,
  Pause,
  Play,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  DYNAMIC_WORLD_CLASSES,
  DYNAMIC_WORLD_COLLECTION_ID,
  DYNAMIC_WORLD_DOCS_URL,
  DYNAMIC_WORLD_MIN_DATE,
  DYNAMIC_WORLD_SEASONS,
  getAvailableDynamicWorldYears,
  MONTHS_ES,
} from '../../config/dynamicWorld';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useDynamicWorld } from '../../context/DynamicWorldContext';
import type {
  DynamicWorldCompositeMethod,
  DynamicWorldDisplayLayer,
  DynamicWorldSeasonId,
  DynamicWorldTemporalMode,
} from '../../types/dynamicWorld';

const TEMPORAL_MODES: Array<{ id: DynamicWorldTemporalMode; label: string }> = [
  { id: 'monthly', label: 'Mensual' },
  { id: 'annual', label: 'Anual' },
  { id: 'seasonal', label: 'Estacional' },
  { id: 'custom-range', label: 'Fechas' },
  { id: 'comparison', label: 'Comparar' },
  { id: 'animation', label: 'Animación' },
];

const YEARS = getAvailableDynamicWorldYears();

export function DynamicWorldControls() {
  const {
    studyArea,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
    interactionMode,
    setInteractionMode,
  } = useGeoCover();

  const {
    architectureMode,
    setArchitectureMode,
    backendUrl,
    setBackendUrl,
    sessionToken,
    setSessionToken,
    query,
    setTemporalMode,
    setYear,
    setMonth,
    setSeason,
    setDateRange,
    setComparePeriodA,
    setComparePeriodB,
    setCompositeMethod,
    setMinProbability,
    setMinValidObs,
    resolvedPeriod,
    isCheckingAvailability,
    availabilityError,
    checkAvailability,
    isRequestingBackend,
    backendError,
    runBackendComposite,
    frames,
    activeFrameId,
    setActiveFrameId,
    activeFrame,
    csvRecords,
    activeCsvId,
    setActiveCsvId,
    clipImportsToStudyArea,
    setClipImportsToStudyArea,
    isImporting,
    importError,
    importLocalGeoTiff,
    importPublicGeoTiffUrl,
    importLocalCsv,
    importPublicCsvUrl,
    removeFrame,
    removeCsvRecord,
    displayLayer,
    setDisplayLayer,
    selectedClassCodes,
    toggleClassCode,
    selectAllClasses,
    clearSelectedClasses,
    activeFrameStats,
    isAnimating,
    setIsAnimating,
    animationIntervalMs,
    setAnimationIntervalMs,
  } = useDynamicWorld();

  const tifInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [periodTag, setPeriodTag] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [publicType, setPublicType] = useState<'geotiff' | 'csv'>('geotiff');

  const dwLayer = layers.find((l) => l.id === 'dynamic-world-layer');
  const isLayerVisible = dwLayer?.visible ?? false;
  const layerOpacity = dwLayer?.opacity ?? 0.82;
  const isInspectMode = interactionMode === 'query-dynamic-world';

  const handleTifUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importLocalGeoTiff(file, periodTag || undefined);
    setPeriodTag('');
    e.target.value = '';
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importLocalCsv(file, periodTag || undefined);
    setPeriodTag('');
    e.target.value = '';
  };

  const handlePublicFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicUrl.trim()) return;
    if (publicType === 'geotiff') {
      await importPublicGeoTiffUrl(publicUrl, periodTag || undefined);
    } else {
      await importPublicCsvUrl(publicUrl, periodTag || undefined);
    }
    setPublicUrl('');
    setPeriodTag('');
  };

  const activeFrameIndex = Math.max(
    0,
    frames.findIndex((f) => f.id === activeFrame?.id)
  );

  return (
    <div className="space-y-4">
      {/* Official Dataset Identity */}
      <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 text-[11px] space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-semibold text-[#1B4332]">
            {DYNAMIC_WORLD_COLLECTION_ID}
          </span>
          <span className="font-mono text-[10px] text-[#6C7D72]">10 m</span>
        </div>
        <p className="text-[10px] leading-snug text-[#4B5D51]">
          Colección oficial de Google Earth Engine derivada de Sentinel-2 (9
          bandas de probabilidad + banda <code>label</code>, desde 27 jun 2015).
        </p>
        <a
          href={DYNAMIC_WORLD_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[10px] font-medium text-[#1B4332] hover:underline"
        >
          <span>Documentación oficial GEE</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* Architecture Mode: Import (Local/Public) vs Authorized GEE Backend */}
      <section className="space-y-2.5">
        <div className="text-[11px] font-semibold text-[#4B5D51]">
          Modalidad de procesamiento
        </div>
        <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
          <button
            type="button"
            onClick={() => setArchitectureMode('import')}
            className={`px-2 py-1.5 text-[10px] font-medium transition-colors ${
              architectureMode === 'import'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Importar GEE (GeoTIFF/CSV)
          </button>
          <button
            type="button"
            onClick={() => setArchitectureMode('backend')}
            className={`px-2 py-1.5 text-[10px] font-medium transition-colors ${
              architectureMode === 'backend'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Backend autorizado GEE
          </button>
        </div>

        {architectureMode === 'backend' ? (
          <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 space-y-2">
            <div className="flex items-start gap-1.5 text-[10px] text-[#1B4332]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="leading-snug">
                Las credenciales de Earth Engine residen únicamente en su
                backend autorizado. GeoCOVER nunca guarda claves privadas ni
                tokens permanentes en el navegador ni en GitHub.
              </p>
            </div>

            <div>
              <label
                htmlFor="dw-backend-url"
                className="block text-[10px] font-medium text-[#4B5D51]"
              >
                URL HTTPS del backend autorizado
              </label>
              <input
                id="dw-backend-url"
                type="url"
                value={backendUrl}
                onChange={(e) => setBackendUrl(e.target.value)}
                placeholder="https://mi-backend-gee.run.app"
                className="mt-1 w-full border border-[#C6D2C9] bg-white px-2 py-1 font-mono text-[10px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="dw-session-token"
                className="block text-[10px] font-medium text-[#4B5D51]"
              >
                Token efímero de sesión (opcional, solo en memoria RAM)
              </label>
              <input
                id="dw-session-token"
                type="password"
                value={sessionToken}
                onChange={(e) => setSessionToken(e.target.value)}
                placeholder="Se borra al recargar la página"
                autoComplete="off"
                className="mt-1 w-full border border-[#C6D2C9] bg-white px-2 py-1 font-mono text-[10px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => void runBackendComposite()}
              disabled={isRequestingBackend || !backendUrl.trim()}
              className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
            >
              {isRequestingBackend ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Procesando en Earth Engine...</span>
                </>
              ) : (
                <>
                  <Server className="h-3.5 w-3.5" />
                  <span>Generar composición vía backend</span>
                </>
              )}
            </button>

            {!backendUrl.trim() && (
              <p className="text-[10px] text-[#6C7D72]">
                Sin backend configurado: cambie a «Importar GEE (GeoTIFF/CSV)» o
                descargue el script independiente en la pestaña{' '}
                <strong>Script GEE</strong> del panel de resultados.
              </p>
            )}

            {backendError && (
              <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[10px] text-[#7A3519]">
                {backendError}
              </div>
            )}
          </div>
        ) : (
          <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 space-y-2.5">
            <label className="flex cursor-pointer items-start gap-2 text-[10px] text-[#4B5D51]">
              <input
                type="checkbox"
                checked={clipImportsToStudyArea}
                onChange={(e) => setClipImportsToStudyArea(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[#1B4332]"
              />
              <span>
                Recortar GeoTIFF importados al área de estudio{' '}
                {studyArea.feature ? `(${studyArea.name})` : '(sin AOI)'}
              </span>
            </label>

            <div>
              <label
                htmlFor="dw-period-tag"
                className="block text-[10px] font-medium text-[#4B5D51]"
              >
                Etiqueta del periodo (opcional)
              </label>
              <input
                id="dw-period-tag"
                type="text"
                value={periodTag}
                onChange={(e) => setPeriodTag(e.target.value)}
                placeholder={resolvedPeriod.label}
                className="mt-1 w-full border border-[#C6D2C9] bg-white px-2 py-1 text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>

            <input
              ref={tifInputRef}
              type="file"
              accept=".tif,.tiff,image/tiff"
              onChange={(e) => void handleTifUpload(e)}
              className="hidden"
            />
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleCsvUpload(e)}
              className="hidden"
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => tifInputRef.current?.click()}
                disabled={isImporting}
                className="flex items-center justify-center gap-1 bg-[#1B4332] px-2 py-1.5 text-[11px] font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
              >
                {isImporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileUp className="h-3.5 w-3.5" />
                )}
                <span>GeoTIFF</span>
              </button>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                disabled={isImporting}
                className="flex items-center justify-center gap-1 border border-[#1B4332] bg-white px-2 py-1.5 text-[11px] font-medium text-[#1B4332] hover:bg-[#E6F0EA] disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>CSV GEE</span>
              </button>
            </div>

            {/* Public HTTPS Server URL Import */}
            <form
              onSubmit={(e) => void handlePublicFetch(e)}
              className="border-t border-[#E5ECE7] pt-2 space-y-1.5"
            >
              <div className="text-[10px] font-medium text-[#4B5D51]">
                Recuperar desde servidor público HTTPS
              </div>
              <input
                type="url"
                value={publicUrl}
                onChange={(e) => setPublicUrl(e.target.value)}
                placeholder="https://servidor-publico/dw_2024_anual.tif"
                className="w-full border border-[#C6D2C9] bg-white px-2 py-1 font-mono text-[10px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
              <div className="flex gap-1.5">
                <select
                  value={publicType}
                  onChange={(e) =>
                    setPublicType(e.target.value as 'geotiff' | 'csv')
                  }
                  className="border border-[#C6D2C9] bg-white px-2 py-1 text-[10px] text-[#17231B]"
                >
                  <option value="geotiff">GeoTIFF (.tif)</option>
                  <option value="csv">CSV (.csv)</option>
                </select>
                <button
                  type="submit"
                  disabled={isImporting || !publicUrl.trim()}
                  className="flex flex-1 items-center justify-center gap-1 border border-[#1B4332] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:bg-[#E6F0EA] disabled:opacity-50"
                >
                  <Globe className="h-3 w-3" />
                  <span>Cargar URL</span>
                </button>
              </div>
            </form>

            {importError && (
              <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[10px] text-[#7A3519]">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{importError}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Temporal Selectors */}
      <section className="space-y-2.5 border-t border-[#E5ECE7] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-[#17231B]">
            <Calendar className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>Temporalidad</span>
          </h3>
          <span className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
            {resolvedPeriod.startDate} → {resolvedPeriod.endDate}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {TEMPORAL_MODES.map((m) => {
            const active = query.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setTemporalMode(m.id)}
                className={`border px-1.5 py-1 text-[10px] font-medium transition-colors ${
                  active
                    ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                    : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#9EB0A3]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Mode-specific temporal inputs */}
        {(query.mode === 'monthly' ||
          query.mode === 'annual' ||
          query.mode === 'seasonal') && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-[#6C7D72]">Año</label>
              <select
                value={query.year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-2 py-1 font-mono text-xs text-[#17231B]"
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            {query.mode === 'monthly' && (
              <div>
                <label className="block text-[10px] text-[#6C7D72]">Mes</label>
                <select
                  value={query.month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-2 py-1 text-xs text-[#17231B]"
                >
                  {MONTHS_ES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {query.mode === 'seasonal' && (
              <div>
                <label className="block text-[10px] text-[#6C7D72]">
                  Estación
                </label>
                <select
                  value={query.season}
                  onChange={(e) =>
                    setSeason(e.target.value as DynamicWorldSeasonId)
                  }
                  className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-1.5 py-1 text-[11px] text-[#17231B]"
                >
                  {DYNAMIC_WORLD_SEASONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {query.mode === 'custom-range' && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-[#6C7D72]">
                Fecha inicial
              </label>
              <input
                type="date"
                min={DYNAMIC_WORLD_MIN_DATE}
                value={query.startDate}
                onChange={(e) => setDateRange(e.target.value, query.endDate)}
                className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-1.5 py-1 font-mono text-[10px] text-[#17231B]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#6C7D72]">
                Fecha final
              </label>
              <input
                type="date"
                min={query.startDate}
                value={query.endDate}
                onChange={(e) => setDateRange(query.startDate, e.target.value)}
                className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-1.5 py-1 font-mono text-[10px] text-[#17231B]"
              />
            </div>
          </div>
        )}

        {query.mode === 'comparison' && (
          <div className="space-y-2 border border-[#E5ECE7] bg-[#FAFBF9] p-2 text-[10px]">
            <div className="font-semibold text-[#17231B]">Periodo A</div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="date"
                min={DYNAMIC_WORLD_MIN_DATE}
                value={query.comparePeriodA.startDate}
                onChange={(e) =>
                  setComparePeriodA({
                    ...query.comparePeriodA,
                    startDate: e.target.value,
                  })
                }
                className="border border-[#C6D2C9] bg-white px-1 py-0.5 font-mono text-[10px]"
              />
              <input
                type="date"
                min={query.comparePeriodA.startDate}
                value={query.comparePeriodA.endDate}
                onChange={(e) =>
                  setComparePeriodA({
                    ...query.comparePeriodA,
                    endDate: e.target.value,
                  })
                }
                className="border border-[#C6D2C9] bg-white px-1 py-0.5 font-mono text-[10px]"
              />
            </div>
            <div className="font-semibold text-[#17231B]">Periodo B</div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="date"
                min={DYNAMIC_WORLD_MIN_DATE}
                value={query.comparePeriodB.startDate}
                onChange={(e) =>
                  setComparePeriodB({
                    ...query.comparePeriodB,
                    startDate: e.target.value,
                  })
                }
                className="border border-[#C6D2C9] bg-white px-1 py-0.5 font-mono text-[10px]"
              />
              <input
                type="date"
                min={query.comparePeriodB.startDate}
                value={query.comparePeriodB.endDate}
                onChange={(e) =>
                  setComparePeriodB({
                    ...query.comparePeriodB,
                    endDate: e.target.value,
                  })
                }
                className="border border-[#C6D2C9] bg-white px-1 py-0.5 font-mono text-[10px]"
              />
            </div>
            <p className="text-[#6C7D72]">
              Cargue dos GeoTIFF o CSV (Periodo A y B) y consulte la diferencia
              exacta en la pestaña <strong>Comparar</strong> del panel de
              resultados.
            </p>
          </div>
        )}

        {query.mode === 'animation' && (
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 space-y-2">
            {frames.length < 2 ? (
              <p className="text-[10px] leading-snug text-[#6C7D72]">
                Cargue al menos 2 cuadros GeoTIFF (mensuales, estacionales o
                anuales) para reproducir la animación temporal sobre el visor.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAnimating(!isAnimating)}
                    className="flex items-center gap-1 bg-[#1B4332] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#2D6A4F]"
                  >
                    {isAnimating ? (
                      <>
                        <Pause className="h-3 w-3" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" />
                        <span>Reproducir</span>
                      </>
                    )}
                  </button>
                  <select
                    value={animationIntervalMs}
                    onChange={(e) =>
                      setAnimationIntervalMs(Number(e.target.value))
                    }
                    aria-label="Velocidad de animación"
                    className="border border-[#C6D2C9] bg-white px-1.5 py-1 font-mono text-[10px]"
                  >
                    <option value={600}>0.6 s</option>
                    <option value={1100}>1.1 s</option>
                    <option value={1800}>1.8 s</option>
                  </select>
                </div>
                <input
                  type="range"
                  min={0}
                  max={frames.length - 1}
                  value={activeFrameIndex}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    if (frames[idx]) setActiveFrameId(frames[idx].id);
                  }}
                  aria-label="Línea de tiempo de animación"
                  className="gis-slider w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-[#4B5D51]">
                  <span>
                    Cuadro {activeFrameIndex + 1}/{frames.length}
                  </span>
                  <span className="truncate font-semibold text-[#1B4332]">
                    {activeFrame?.label}
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => void checkAvailability()}
          disabled={isCheckingAvailability}
          className="flex w-full items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:opacity-50"
        >
          {isCheckingAvailability && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          <span>Consultar disponibilidad de imágenes</span>
        </button>

        {availabilityError && (
          <p className="text-[10px] text-[#7A3519]">{availabilityError}</p>
        )}
      </section>

      {/* Composition Method & Quality Filters */}
      <section className="space-y-2.5 border-t border-[#E5ECE7] pt-3.5">
        <h3 className="text-[11px] font-semibold text-[#17231B]">
          Composición y filtros de calidad
        </h3>

        <select
          value={query.compositeMethod}
          onChange={(e) =>
            setCompositeMethod(e.target.value as DynamicWorldCompositeMethod)
          }
          aria-label="Método de composición temporal"
          className="w-full border border-[#C6D2C9] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
        >
          <option value="label-mode">
            Moda temporal (banda label)
          </option>
          <option value="max-mean-prob">
            Mayor probabilidad media (9 bandas)
          </option>
        </select>

        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 space-y-2.5">
          <div>
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-medium text-[#4B5D51]">
                Umbral mínimo de probabilidad
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#17231B]">
                {(query.minProbability * 100).toFixed(0)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={0.95}
              step={0.05}
              value={query.minProbability}
              onChange={(e) => setMinProbability(Number(e.target.value))}
              aria-label="Umbral mínimo de probabilidad"
              className="gis-slider mt-1 w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-medium text-[#4B5D51]">
                Observaciones válidas mínimas / píxel
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#17231B]">
                {query.minValidObs}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={30}
              step={1}
              value={query.minValidObs}
              onChange={(e) => setMinValidObs(Number(e.target.value))}
              aria-label="Número mínimo de observaciones válidas"
              className="gis-slider mt-1 w-full"
            />
          </div>
        </div>
      </section>

      {/* Loaded Frames & CSV Queue */}
      {(frames.length > 0 || csvRecords.length > 0) && (
        <section className="space-y-2 border-t border-[#E5ECE7] pt-3.5">
          <h3 className="text-[11px] font-semibold text-[#17231B]">
            Series cargadas ({frames.length} ráster · {csvRecords.length} CSV)
          </h3>

          {frames.length > 0 && (
            <ul className="space-y-1">
              {frames.map((f) => {
                const selected = f.id === activeFrame?.id;
                return (
                  <li
                    key={f.id}
                    className={`flex items-center justify-between gap-1.5 border px-2 py-1 text-[10px] ${
                      selected
                        ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                        : 'border-[#E5ECE7] bg-white text-[#17231B]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveFrameId(f.id)}
                      className="min-w-0 flex-1 truncate text-left font-medium"
                    >
                      {f.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFrame(f.id)}
                      title="Quitar ráster"
                      className="text-[#7A3519] hover:opacity-75"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {csvRecords.length > 0 && (
            <ul className="space-y-1">
              {csvRecords.map((c) => {
                const selected = c.id === activeCsvId;
                return (
                  <li
                    key={c.id}
                    className={`flex items-center justify-between gap-1.5 border px-2 py-1 text-[10px] ${
                      selected
                        ? 'border-[#1B4332] bg-[#F2F7F4] text-[#1B4332]'
                        : 'border-[#E5ECE7] bg-white text-[#4B5D51]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveCsvId(c.id)}
                      className="min-w-0 flex-1 truncate text-left"
                    >
                      CSV: {c.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeCsvRecord(c.id)}
                      title="Quitar CSV"
                      className="text-[#7A3519] hover:opacity-75"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Layer Controls, Display Layer Switcher & Point Inspection */}
      <section className="space-y-2.5 border-t border-[#E5ECE7] pt-3.5">
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Capa en visor
            </span>
            <button
              type="button"
              onClick={() => toggleLayerVisibility('dynamic-world-layer')}
              className={`flex items-center gap-1 border px-2 py-0.5 text-[10px] font-medium ${
                isLayerVisible
                  ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                  : 'border-[#D6DFD8] bg-white text-[#6C7D72]'
              }`}
            >
              {isLayerVisible ? (
                <>
                  <Eye className="h-3 w-3" />
                  <span>Visible</span>
                </>
              ) : (
                <>
                  <EyeOff className="h-3 w-3" />
                  <span>Oculta</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'classification', label: '9 clases' },
                { id: 'confidence', label: 'Confianza' },
                { id: 'valid_obs', label: 'Obs. válidas' },
              ] as Array<{ id: DynamicWorldDisplayLayer; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDisplayLayer(opt.id)}
                className={`border py-1 text-[10px] font-medium transition-colors ${
                  displayLayer === opt.id
                    ? 'border-[#1B4332] bg-[#1B4332] text-white'
                    : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] text-[#6C7D72]">Transparencia</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={layerOpacity}
              disabled={!isLayerVisible}
              onChange={(e) =>
                setLayerOpacity('dynamic-world-layer', Number(e.target.value))
              }
              aria-label="Transparencia de Dynamic World"
              className="gis-slider flex-1 disabled:opacity-40"
            />
            <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#17231B]">
              {Math.round(layerOpacity * 100)}%
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            setInteractionMode(isInspectMode ? 'pan' : 'query-dynamic-world')
          }
          disabled={!activeFrame}
          className={`flex w-full items-center justify-center gap-1.5 border px-2.5 py-2 text-xs font-medium transition-colors disabled:opacity-40 ${
            isInspectMode
              ? 'border-[#1B4332] bg-[#1B4332] text-white'
              : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332]'
          }`}
        >
          <Crosshair className="h-3.5 w-3.5" />
          <span>
            {isInspectMode
              ? 'Inspeccionando píxel (clic para salir)'
              : 'Inspeccionar píxel (clase y 9 prob.)'}
          </span>
        </button>
      </section>

      {/* Official Dynamic World Legend */}
      <section className="border-t border-[#E5ECE7] pt-3.5">
        {displayLayer === 'classification' ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[11px] font-semibold text-[#17231B]">
                Leyenda Dynamic World (9 clases)
              </h3>
              <div className="flex items-center gap-2 text-[10px]">
                <button
                  type="button"
                  onClick={selectAllClasses}
                  className="font-medium text-[#1B4332] hover:underline"
                >
                  Todas
                </button>
                <span className="text-[#C6D2C9]">|</span>
                <button
                  type="button"
                  onClick={clearSelectedClasses}
                  className="font-medium text-[#6C7D72] hover:text-[#17231B] hover:underline"
                >
                  Ninguna
                </button>
              </div>
            </div>
            <ul className="mt-2 space-y-1">
              {DYNAMIC_WORLD_CLASSES.map((cls) => {
                const checked = selectedClassCodes.includes(cls.code);
                return (
                  <li key={cls.code}>
                    <label
                      className={`flex cursor-pointer items-center gap-2 border px-2 py-1 text-[11px] ${
                        checked
                          ? 'border-[#E5ECE7] bg-white text-[#17231B]'
                          : 'border-transparent bg-[#F8FAF8] text-[#8A9A8F]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleClassCode(cls.code)}
                        className="h-3.5 w-3.5 accent-[#1B4332]"
                      />
                      <span
                        className="h-3 w-3 shrink-0 border border-black/20"
                        style={{ backgroundColor: cls.color }}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {cls.nameEs}
                      </span>
                      <span className="font-mono text-[10px] text-[#6C7D72]">
                        {cls.code}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        ) : displayLayer === 'confidence' ? (
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold text-[#17231B]">
              Escala de confianza del modelo
            </h3>
            <div
              className="h-3 w-full border border-[#D6DFD8]"
              style={{
                background:
                  'linear-gradient(to right, #440154, #3B528B, #21918C, #5EC962, #FDE725)',
              }}
            />
            <div className="flex justify-between font-mono text-[10px] text-[#4B5D51]">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold text-[#17231B]">
              Observaciones válidas por píxel
            </h3>
            <div
              className="h-3 w-full border border-[#D6DFD8]"
              style={{
                background:
                  'linear-gradient(to right, #E6F0EA, #95D5B2, #2D6A4F, #0F291E)',
              }}
            />
            <div className="flex justify-between font-mono text-[10px] text-[#4B5D51]">
              <span>1 obs.</span>
              <span>
                Máx: {activeFrameStats?.maxValidObs ?? 'N/D'} obs.
              </span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
