import { useRef } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Grid,
  Loader2,
  MapPin,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandCover } from '../../context/LandCoverContext';
import {
  ESA_WORLDCOVER_DOCS_URL,
  ESA_WORLDCOVER_GITHUB_URL,
} from '../../services/esaWorldCover';
import { ESRI_S2_IMAGESERVER_URL } from '../../services/esriLandCover';
import type { LandCoverSourceId, WorldCoverYear } from '../../types/landcover';

const SOURCE_OPTIONS: { id: LandCoverSourceId; label: string }[] = [
  { id: 'esri-s2', label: 'Esri S2' },
  { id: 'esa-worldcover', label: 'WorldCover' },
  { id: 'local-geotiff', label: 'GeoTIFF' },
];

export function GlobalLandCoverControls() {
  const {
    studyArea,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
    interactionMode,
    setInteractionMode,
    setActiveModuleId,
  } = useGeoCover();

  const {
    activeSource,
    setActiveSource,
    esriMetadata,
    esriMetadataLoading,
    esriMetadataError,
    reloadEsriMetadata,
    esriSelectedYear,
    setEsriSelectedYear,
    activeEsriYearItem,
    worldCoverYear,
    setWorldCoverYear,
    worldCoverTiles,
    worldCoverBuffer,
    worldCoverLoading,
    worldCoverError,
    loadWorldCoverForActiveStudyArea,
    localBuffer,
    localSchemeLabel,
    localNativeDims,
    localLoading,
    localError,
    importLocalGeoTiff,
    clearLocalGeoTiff,
    activeClasses,
    selectedClassCodes,
    toggleClassCode,
    selectAllClasses,
    clearSelectedClasses,
    isQueryingPoint,
    isComputingStats,
    statsError,
    computeAreaStatistics,
  } = useLandCover();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const lcLayer = layers.find((l) => l.id === 'global-lc-layer');
  const isLayerVisible = lcLayer?.visible ?? true;
  const layerOpacity = lcLayer?.opacity ?? 0.8;
  const isQueryMode = interactionMode === 'query-landcover';

  const handleTogglePointQuery = () => {
    setInteractionMode(isQueryMode ? 'pan' : 'query-landcover');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importLocalGeoTiff(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-4">
      {/* Source Selector */}
      <div>
        <label className="block text-[11px] font-semibold text-[#4B5D51]">
          Fuente de cobertura terrestre
        </label>
        <div
          className="mt-1.5 grid grid-cols-3 gap-1 bg-[#E5ECE7] p-1"
          role="tablist"
          aria-label="Fuentes de cobertura terrestre mundial"
        >
          {SOURCE_OPTIONS.map((opt) => {
            const active = activeSource === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSource(opt.id)}
                className={`px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#1B4332] shadow-xs'
                    : 'text-[#4B5D51] hover:text-[#17231B]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SOURCE 1: Esri Sentinel-2 10m Land Use / Land Cover */}
      {activeSource === 'esri-s2' && (
        <section className="space-y-3 border border-[#D6DFD8] bg-[#FAFBF9] p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#17231B]">
                Esri Sentinel-2 Land Cover (10 m)
              </h3>
              <p className="mt-0.5 text-[11px] leading-snug text-[#6C7D72]">
                Servicio oficial ArcGIS ImageServer · Impact Observatory / Esri
              </p>
            </div>
            <button
              type="button"
              onClick={() => void reloadEsriMetadata()}
              disabled={esriMetadataLoading}
              title="Actualizar metadatos del servicio"
              className="flex h-7 w-7 shrink-0 items-center justify-center border border-[#D6DFD8] bg-white text-[#4B5D51] transition-colors hover:border-[#1B4332] hover:text-[#1B4332] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${esriMetadataLoading ? 'animate-spin' : ''}`}
              />
            </button>
          </div>

          {esriMetadataLoading && !esriMetadata && (
            <div className="flex items-center gap-2 border border-[#E5ECE7] bg-white px-2.5 py-2 text-[11px] text-[#4B5D51]">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1B4332]" />
              <span>Consultando metadatos y catálogo anual...</span>
            </div>
          )}

          {esriMetadataError && (
            <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Servicio Esri temporalmente inaccesible
                  </p>
                  <p className="leading-snug">{esriMetadataError}</p>
                  <p className="text-[10px] text-[#6E4518]">
                    Las demás fuentes (ESA WorldCover COG y GeoTIFF local)
                    permanecen completamente funcionales.
                  </p>
                </div>
              </div>
            </div>
          )}

          {esriMetadata && (
            <>
              {/* Year Selection from live Year attribute */}
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="esri-year-select"
                    className="text-[11px] font-medium text-[#4B5D51]"
                  >
                    Año del catálogo (atributo Year)
                  </label>
                  <span className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
                    {esriMetadata.availableYears.length} años
                  </span>
                </div>
                <select
                  id="esri-year-select"
                  value={esriSelectedYear ?? ''}
                  onChange={(e) => setEsriSelectedYear(Number(e.target.value))}
                  className="mt-1 w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 font-mono text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
                >
                  {[...esriMetadata.availableYears].reverse().map((item) => (
                    <option key={item.objectId} value={item.year}>
                      {item.year} — OBJECTID {item.objectId}
                    </option>
                  ))}
                </select>
              </div>

              {activeEsriYearItem && (
                <div className="border border-[#E5ECE7] bg-white px-2.5 py-2 text-[10px] text-[#4B5D51] space-y-1">
                  <div className="flex items-center gap-1.5 font-medium text-[#1B4332]">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    <span className="truncate">{activeEsriYearItem.name}</span>
                  </div>
                  <div className="flex items-center justify-between font-mono tabular-nums text-[#6C7D72]">
                    <span>
                      Píxel: {esriMetadata.pixelSizeX}×{esriMetadata.pixelSizeY} m
                    </span>
                    <span>Máx: {esriMetadata.maxImageWidth}px</span>
                  </div>
                </div>
              )}

              <a
                href={`${ESRI_S2_IMAGESERVER_URL}?f=html`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#1B4332] hover:underline"
              >
                <span>Metadatos oficiales ImageServer</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </>
          )}
        </section>
      )}

      {/* SOURCE 2: ESA WorldCover 10m COG */}
      {activeSource === 'esa-worldcover' && (
        <section className="space-y-3 border border-[#D6DFD8] bg-[#FAFBF9] p-3">
          <div>
            <h3 className="text-xs font-semibold text-[#17231B]">
              ESA WorldCover (10 m · COG)
            </h3>
            <p className="mt-0.5 text-[11px] leading-snug text-[#6C7D72]">
              Lectura parcial por rangos HTTP Range sin descargar mosaicos
              completos de 3° × 3°.
            </p>
          </div>

          {/* Year & Algorithm Version Selector */}
          <div>
            <span className="block text-[11px] font-medium text-[#4B5D51]">
              Producto y versión
            </span>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              {([2020, 2021] as WorldCoverYear[]).map((yr) => {
                const selected = worldCoverYear === yr;
                const ver = yr === 2020 ? 'v100' : 'v200';
                return (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => setWorldCoverYear(yr)}
                    className={`border px-2.5 py-1.5 text-left transition-colors ${
                      selected
                        ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                        : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#9EB0A3]'
                    }`}
                  >
                    <div className="font-mono text-xs font-semibold tabular-nums">
                      {yr}
                    </div>
                    <div className="text-[10px] text-[#4B5D51]">
                      Versión {ver}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mandatory Algorithm Difference Warning */}
          <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[11px] text-[#6E4518]">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8F5A1F]" />
              <p className="leading-snug">
                <strong>Advertencia metodológica:</strong> WorldCover 2020
                (v100) y 2021 (v200) utilizaron versiones distintas de su
                algoritmo de clasificación. No deben compararse directamente
                como cambio real de cobertura sin validación adicional.
              </p>
            </div>
          </div>

          {/* Intersecting 3x3 Tiles Preview */}
          <div className="border border-[#E5ECE7] bg-white p-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[#17231B]">
                <Grid className="h-3.5 w-3.5 text-[#1B4332]" />
                <span>Mosaicos 3°×3° que intersectan el AOI</span>
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
                {worldCoverTiles.length}
              </span>
            </div>

            {!studyArea.feature ? (
              <div className="mt-2 space-y-2 text-[11px] text-[#6C7D72]">
                <p className="leading-snug">
                  Defina un área de estudio para detectar automáticamente los
                  mosaicos y cargar solo la ventana de interés.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveModuleId('study-area')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1B4332] hover:underline"
                >
                  <MapPin className="h-3 w-3" />
                  <span>Ir a 1. Área de estudio</span>
                </button>
              </div>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-1">
                  {worldCoverTiles.map((tile) => (
                    <span
                      key={tile.tileId}
                      className={`border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                        tile.status === 'loaded'
                          ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                          : tile.status === 'not-found'
                            ? 'border-[#E2C8A5] bg-[#FAF7F2] text-[#6E4518]'
                            : 'border-[#D6DFD8] bg-[#F4F6F4] text-[#4B5D51]'
                      }`}
                    >
                      {tile.tileId}
                    </span>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void loadWorldCoverForActiveStudyArea()}
                  disabled={worldCoverLoading}
                  className="mt-2.5 flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-60"
                >
                  {worldCoverLoading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Leyendo rangos COG...</span>
                    </>
                  ) : (
                    <span>
                      {worldCoverBuffer
                        ? 'Recargar ventana COG y recalcular'
                        : 'Cargar ventana COG y calcular'}
                    </span>
                  )}
                </button>
              </>
            )}
          </div>

          {worldCoverError && (
            <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="space-y-1">
                  <p className="leading-snug">{worldCoverError}</p>
                  <p className="text-[10px] text-[#6E4518]">
                    Puede utilizar Esri Sentinel-2 o importar el mosaico GeoTIFF
                    localmente en la pestaña GeoTIFF.
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1 text-[10px] leading-snug text-[#6C7D72]">
            <p>
              Nota CORS: el bucket oficial AWS S3 de ESA no envía cabeceras CORS
              para navegadores; GeoCOVER consulta los mismos archivos COG
              oficiales v100/v200 mediante peticiones HTTP Range desde el
              repositorio abierto STAC de Planetary Computer (sin clave API).
            </p>
            <div className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5">
              <a
                href={ESA_WORLDCOVER_DOCS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-[#1B4332] hover:underline"
              >
                <span>Acceso oficial ESA</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              <a
                href={ESA_WORLDCOVER_GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-[#1B4332] hover:underline"
              >
                <span>GitHub WorldCover</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </section>
      )}

      {/* SOURCE 3: Local GeoTIFF Alternative */}
      {activeSource === 'local-geotiff' && (
        <section className="space-y-3 border border-[#D6DFD8] bg-[#FAFBF9] p-3">
          <div>
            <h3 className="text-xs font-semibold text-[#17231B]">
              Importar GeoTIFF categórico local
            </h3>
            <p className="mt-0.5 text-[11px] leading-snug text-[#6C7D72]">
              Método alternativo sin conexión para rásteres GeoTIFF (.tif /
              .tiff) en WGS84 (EPSG:4326) como mosaicos descargados de ESA
              WorldCover o Esri Land Cover.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff,image/tiff"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={localLoading}
            className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-white px-3 py-2 text-xs font-medium text-[#1B4332] transition-colors hover:bg-[#E6F0EA] disabled:opacity-60"
          >
            {localLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Leyendo ráster con GeoTIFF.js...</span>
              </>
            ) : (
              <>
                <FileUp className="h-3.5 w-3.5" />
                <span>Seleccionar archivo .tif / .tiff</span>
              </>
            )}
          </button>

          {localError && (
            <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <p className="leading-snug">{localError}</p>
              </div>
            </div>
          )}

          {localBuffer && (
            <div className="border border-[#C9DBD0] bg-white p-2.5 text-[11px] space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[#17231B]">
                    {localBuffer.label}
                  </div>
                  <div className="text-[10px] text-[#4B5D51]">
                    {localSchemeLabel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearLocalGeoTiff}
                  title="Quitar GeoTIFF local"
                  className="flex h-6 w-6 shrink-0 items-center justify-center border border-[#E5ECE7] text-[#7A3519] hover:border-[#D8B4A0] hover:bg-[#FAF3EE]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
              {localNativeDims && (
                <div className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
                  Nativo: {localNativeDims.width}×{localNativeDims.height} px ·{' '}
                  {localBuffer.crsLabel}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Common Map & Analysis Controls */}
      <section className="space-y-3 border-t border-[#E5ECE7] pt-3.5">
        {/* Visibility & Transparency */}
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Capa de cobertura en visor
            </span>
            <button
              type="button"
              onClick={() => toggleLayerVisibility('global-lc-layer')}
              className={`flex items-center gap-1 border px-2 py-0.5 text-[10px] font-medium transition-colors ${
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

          <div className="mt-2.5 flex items-center gap-2">
            <span className="text-[10px] text-[#6C7D72]">Transparencia</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={layerOpacity}
              disabled={!isLayerVisible}
              onChange={(e) =>
                setLayerOpacity('global-lc-layer', Number(e.target.value))
              }
              aria-label="Transparencia de la capa de cobertura terrestre"
              className="gis-slider flex-1 disabled:opacity-40"
            />
            <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#17231B]">
              {Math.round(layerOpacity * 100)}%
            </span>
          </div>
        </div>

        {/* Point Query & Surface Statistics Actions */}
        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={handleTogglePointQuery}
            disabled={isQueryingPoint}
            className={`flex w-full items-center justify-center gap-1.5 border px-3 py-2 text-xs font-medium transition-colors ${
              isQueryMode
                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332]'
            }`}
          >
            {isQueryingPoint ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Crosshair className="h-3.5 w-3.5" />
            )}
            <span>
              {isQueryMode
                ? 'Consultando en mapa (clic para cancelar)'
                : 'Consultar categoría de un punto'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void computeAreaStatistics()}
            disabled={isComputingStats || worldCoverLoading}
            className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-60"
          >
            {isComputingStats || worldCoverLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Calculando superficies...</span>
              </>
            ) : (
              <>
                <BarChart3 className="h-3.5 w-3.5" />
                <span>Calcular superficies en AOI</span>
              </>
            )}
          </button>
        </div>

        {statsError && (
          <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="leading-snug">{statsError}</p>
            </div>
          </div>
        )}
      </section>

      {/* Official Categorical Legend & Class Filter */}
      <section className="border-t border-[#E5ECE7] pt-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[11px] font-semibold text-[#17231B]">
            Leyenda oficial y filtro de clases
          </h3>
          {activeClasses.length > 0 && (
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
          )}
        </div>

        {activeClasses.length === 0 ? (
          <p className="mt-2 text-[11px] text-[#6C7D72]">
            Importe un archivo GeoTIFF categórico para desplegar sus clases.
          </p>
        ) : (
          <ul className="mt-2 space-y-1">
            {activeClasses.map((cls) => {
              const checked = selectedClassCodes.includes(cls.code);
              return (
                <li key={cls.code}>
                  <label
                    className={`flex cursor-pointer items-center gap-2 border px-2 py-1.5 text-[11px] transition-colors ${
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
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{cls.nameEs}</span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#6C7D72]">
                      {cls.code}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
