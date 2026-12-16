import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Filter,
  Globe,
  Layers,
  Loader2,
  MapPin,
  Scissors,
  Search,
  Trash2,
} from 'lucide-react';
import {
  buildInegiWmsLegendUrl,
  INEGI_SCALE_WARNING_TEXT,
  INEGI_SERIES_CATALOG,
  INEGI_SERIES_MAP,
  INEGI_USOSUELO_URL,
  INEGI_USYV_PROGRAMA_URL,
  MEXICAN_ENTITIES,
} from '../../config/inegiCatalog';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useMexicoVegetation } from '../../context/MexicoVegetationContext';
import type { InegiCondition } from '../../types/mexicoVegetation';

const CONDITION_FILTERS: Array<InegiCondition | 'Todas'> = [
  'Todas',
  'Primaria',
  'Secundaria',
  'Uso antrópico',
  'Cuerpo de agua',
  'Sin vegetación aparente',
];

export function MexicoVegetationControls() {
  const {
    studyArea,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
    setActiveModuleId,
  } = useGeoCover();

  const {
    selectedSeriesId,
    setSelectedSeriesId,
    wmsEnabled,
    setWmsEnabled,
    intersectingEntities,
    selectedEntityClave,
    setSelectedEntityClave,
    externalCatalog,
    isLoadingCatalog,
    catalogError,
    loadCatalogManifest,
    activeDataset,
    isLoadingVector,
    vectorError,
    clipToStudyArea,
    setClipToStudyArea,
    importLocalVector,
    loadExternalVector,
    applyClipToActiveStudyArea,
    clearVectorDataset,
    categoryViewMode,
    setCategoryViewMode,
    availableOriginalCategories,
    activeOriginalCategoryKeys,
    toggleOriginalCategoryKey,
    selectAllOriginalCategories,
    clearOriginalCategories,
    conditionFilter,
    setConditionFilter,
    visibleFeatures,
  } = useMexicoVegetation();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [accessTab, setAccessTab] = useState<'local' | 'external'>('local');
  const [showWmsLegend, setShowWmsLegend] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalFormat, setExternalFormat] = useState<'fgb' | 'geojson'>('fgb');
  const [manifestUrl, setManifestUrl] = useState('');
  const [categorySearch, setCategorySearch] = useState('');

  const inegiLayer = layers.find((l) => l.id === 'inegi-usv-layer');
  const isLayerVisible = inegiLayer?.visible ?? false;
  const layerOpacity = inegiLayer?.opacity ?? 0.75;
  const activeSeriesMeta = INEGI_SERIES_MAP[selectedSeriesId];
  const selectedEntity =
    MEXICAN_ENTITIES.find((e) => e.clave === selectedEntityClave) ??
    MEXICAN_ENTITIES[0];

  const filteredCatalogEntries = useMemo(() => {
    return externalCatalog.filter((entry) => {
      if (entry.seriesId !== selectedSeriesId) return false;
      if (
        selectedEntityClave &&
        entry.entityClave &&
        entry.entityClave !== selectedEntityClave
      ) {
        return false;
      }
      return true;
    });
  }, [externalCatalog, selectedSeriesId, selectedEntityClave]);

  const filteredLegendCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    return availableOriginalCategories.filter((c) => {
      if (conditionFilter !== 'Todas' && c.condition !== conditionFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)
      );
    });
  }, [availableOriginalCategories, conditionFilter, categorySearch]);

  const handleLocalFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importLocalVector(file);
    e.target.value = '';
  };

  const handleLoadExternalUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!externalUrl.trim()) return;
    await loadExternalVector({
      url: externalUrl,
      format: externalFormat,
      scopeLabel: `${selectedEntity.name} (${selectedEntity.clave})`,
    });
  };

  const handleLoadManifest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manifestUrl.trim()) return;
    await loadCatalogManifest(manifestUrl);
  };

  return (
    <div className="space-y-4">
      {/* Official INEGI Series Selector (I – VII) */}
      <section className="space-y-2.5 border border-[#D6DFD8] bg-[#FAFBF9] p-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#17231B]">
            INEGI USyV · Escala 1:250 000
          </h3>
          <span className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
            Ref. {activeSeriesMeta.referenceYear}
          </span>
        </div>

        <div
          className="grid grid-cols-7 gap-1"
          role="radiogroup"
          aria-label="Seleccionar serie cartográfica INEGI"
        >
          {INEGI_SERIES_CATALOG.map((series) => {
            const active = series.id === selectedSeriesId;
            return (
              <button
                key={series.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setSelectedSeriesId(series.id)}
                title={`${series.label} (${series.referenceYear})`}
                className={`border py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                  active
                    ? 'border-[#1B4332] bg-[#1B4332] text-white'
                    : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#E6F0EA]'
                }`}
              >
                {series.id}
              </button>
            );
          })}
        </div>

        <div className="border border-[#E5ECE7] bg-white p-2 text-[10px] leading-snug text-[#4B5D51] space-y-1">
          <div className="flex items-center justify-between gap-2 font-semibold text-[#17231B]">
            <span>{activeSeriesMeta.label}</span>
            <span className="font-mono font-normal text-[#6C7D72]">
              WMS {activeSeriesMeta.wmsLayerName}
            </span>
          </div>
          <p className="text-[#6C7D72]">
            Periodo: {activeSeriesMeta.surveyPeriod}
          </p>
          <p>{activeSeriesMeta.methodologyNotes}</p>
        </div>

        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
          <a
            href={INEGI_USOSUELO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-[#1B4332] hover:underline"
          >
            <span>Tema Uso del Suelo</span>
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={INEGI_USYV_PROGRAMA_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-[#1B4332] hover:underline"
          >
            <span>Programa USyV INEGI</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </section>

      {/* Mandatory Scale 1:250 000 Notice */}
      <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] leading-snug text-[#6E4518]">
        <div className="flex items-start gap-1.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8F5A1F]" />
          <p>
            <strong>Escala 1:250 000:</strong> {INEGI_SCALE_WARNING_TEXT}
          </p>
        </div>
      </div>

      {/* Layer Visibility, Official INEGI WMS Service & Transparency */}
      <section className="space-y-2.5 border border-[#E5ECE7] bg-[#FAFBF9] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#17231B]">
            Capa INEGI en visor
          </span>
          <button
            type="button"
            onClick={() => toggleLayerVisibility('inegi-usv-layer')}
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

        <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-[#4B5D51]">
          <span>Servicio WMS oficial INEGI ({activeSeriesMeta.label})</span>
          <input
            type="checkbox"
            checked={wmsEnabled}
            onChange={(e) => setWmsEnabled(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#1B4332]"
          />
        </label>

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
              setLayerOpacity('inegi-usv-layer', Number(e.target.value))
            }
            aria-label="Transparencia de vegetación INEGI"
            className="gis-slider flex-1 disabled:opacity-40"
          />
          <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#17231B]">
            {Math.round(layerOpacity * 100)}%
          </span>
        </div>

        {wmsEnabled && (
          <div className="border-t border-[#E5ECE7] pt-2">
            <button
              type="button"
              onClick={() => setShowWmsLegend((v) => !v)}
              className="flex w-full items-center justify-between text-[10px] font-medium text-[#1B4332] hover:underline"
            >
              <span>Ver simbología oficial WMS ({activeSeriesMeta.label})</span>
              {showWmsLegend ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
            {showWmsLegend && (
              <div className="mt-2 max-h-48 overflow-y-auto border border-[#E5ECE7] bg-white p-1.5">
                <img
                  src={buildInegiWmsLegendUrl(selectedSeriesId)}
                  alt={`Leyenda oficial INEGI ${activeSeriesMeta.label}`}
                  className="max-w-full"
                  loading="lazy"
                />
              </div>
            )}
            <p className="mt-1.5 text-[10px] leading-snug text-[#6C7D72]">
              El servicio WMS oficial de INEGI permite visualizar las Series
              I–VII en el mapa, pero no expone descarga vectorial CORS; para
              recortar al AOI, filtrar polígonos y calcular áreas, cargue un
              archivo vectorial por entidad/región abajo.
            </p>
          </div>
        )}
      </section>

      {/* Vector Data Access: Local Import vs Partitioned External Repository */}
      <section className="space-y-3 border-t border-[#E5ECE7] pt-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-[#17231B]">
            <Layers className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>Datos vectoriales INEGI (por serie/entidad)</span>
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
          <button
            type="button"
            onClick={() => setAccessTab('local')}
            className={`px-2 py-1 text-[11px] font-medium transition-colors ${
              accessTab === 'local'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Importar archivo
          </button>
          <button
            type="button"
            onClick={() => setAccessTab('external')}
            className={`px-2 py-1 text-[11px] font-medium transition-colors ${
              accessTab === 'external'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Repositorio externo
          </button>
        </div>

        {/* Auto-clip to active Study Area toggle */}
        <label className="flex cursor-pointer items-start gap-2 border border-[#E5ECE7] bg-[#FAFBF9] px-2.5 py-2 text-[11px] text-[#4B5D51]">
          <input
            type="checkbox"
            checked={clipToStudyArea}
            onChange={(e) => setClipToStudyArea(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 accent-[#1B4332]"
          />
          <span className="leading-snug">
            Recortar automáticamente al área de estudio activa{' '}
            {studyArea.feature ? (
              <span className="font-medium text-[#1B4332]">
                ({studyArea.name})
              </span>
            ) : (
              <span className="text-[#6C7D72]">(sin AOI definido)</span>
            )}
          </span>
        </label>

        {accessTab === 'local' ? (
          <div className="space-y-2.5">
            <p className="text-[11px] leading-snug text-[#6C7D72]">
              Importe archivos <strong>GeoJSON</strong>,{' '}
              <strong>Shapefile ZIP</strong> (con reproyección automática desde
              ITRF92 / CCL EPSG:6372) o <strong>FlatGeobuf (.fgb)</strong>{' '}
              correspondientes a la <strong>{activeSeriesMeta.label}</strong>.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".geojson,.json,.zip,.fgb"
              onChange={(e) => void handleLocalFileChange(e)}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoadingVector}
              className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-60"
            >
              {isLoadingVector ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Procesando polígonos INEGI...</span>
                </>
              ) : (
                <>
                  <FileUp className="h-3.5 w-3.5" />
                  <span>Importar GeoJSON / Shapefile ZIP</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Entity Partition Selector */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="inegi-entity-select"
                  className="text-[11px] font-medium text-[#4B5D51]"
                >
                  Entidad federativa (partición)
                </label>
                {intersectingEntities.length > 0 && (
                  <span className="text-[10px] font-medium text-[#1B4332]">
                    {intersectingEntities.length} en el AOI
                  </span>
                )}
              </div>

              <select
                id="inegi-entity-select"
                value={selectedEntityClave}
                onChange={(e) => setSelectedEntityClave(e.target.value)}
                className="w-full border border-[#C6D2C9] bg-white px-2 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                {intersectingEntities.length > 0 && (
                  <optgroup label="Entidades que intersectan el área de estudio">
                    {intersectingEntities.map((ent) => (
                      <option key={`aoi-${ent.clave}`} value={ent.clave}>
                        {ent.clave} — {ent.name} ({ent.region})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Todas las entidades federativas (32)">
                  {MEXICAN_ENTITIES.map((ent) => (
                    <option key={ent.clave} value={ent.clave}>
                      {ent.clave} — {ent.name} ({ent.region})
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            {/* Direct External FlatGeobuf / GeoJSON URL */}
            <form onSubmit={(e) => void handleLoadExternalUrl(e)} className="space-y-2">
              <label
                htmlFor="inegi-ext-url"
                className="block text-[11px] font-medium text-[#4B5D51]"
              >
                URL de archivo externo ({activeSeriesMeta.shortCode} /{' '}
                {selectedEntity.slug})
              </label>
              <input
                id="inegi-ext-url"
                type="url"
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder={`https://servidor/usyv/${activeSeriesMeta.shortCode}/${selectedEntity.clave}_${selectedEntity.slug}.fgb`}
                className="w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <select
                  value={externalFormat}
                  onChange={(e) =>
                    setExternalFormat(e.target.value as 'fgb' | 'geojson')
                  }
                  aria-label="Formato del archivo externo"
                  className="border border-[#C6D2C9] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
                >
                  <option value="fgb">FlatGeobuf (.fgb · Range)</option>
                  <option value="geojson">GeoJSON (.geojson)</option>
                </select>
                <button
                  type="submit"
                  disabled={isLoadingVector || !externalUrl.trim()}
                  className="flex flex-1 items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
                >
                  {isLoadingVector ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Globe className="h-3.5 w-3.5" />
                  )}
                  <span>Cargar capa</span>
                </button>
              </div>
              <p className="text-[10px] leading-snug text-[#6C7D72]">
                En formato FlatGeobuf (.fgb), GeoCOVER consulta solo el
                rectángulo espacial del área de estudio vía HTTP Range sin
                descargar la entidad completa.
              </p>
            </form>

            {/* Optional External Catalog Manifest JSON */}
            <form
              onSubmit={(e) => void handleLoadManifest(e)}
              className="border-t border-[#E5ECE7] pt-2.5 space-y-1.5"
            >
              <label
                htmlFor="inegi-manifest-url"
                className="block text-[10px] font-medium text-[#4B5D51]"
              >
                Catálogo externo JSON (opcional, por serie/entidad)
              </label>
              <div className="flex gap-1.5">
                <input
                  id="inegi-manifest-url"
                  type="url"
                  value={manifestUrl}
                  onChange={(e) => setManifestUrl(e.target.value)}
                  placeholder="https://repositorio/inegi-usyv-catalog.json"
                  className="min-w-0 flex-1 border border-[#C6D2C9] bg-white px-2 py-1 font-mono text-[10px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isLoadingCatalog || !manifestUrl.trim()}
                  className="border border-[#1B4332] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:bg-[#E6F0EA] disabled:opacity-50"
                >
                  {isLoadingCatalog ? '...' : 'Conectar'}
                </button>
              </div>
              {catalogError && (
                <p className="text-[10px] text-[#7A3519]">{catalogError}</p>
              )}
              {filteredCatalogEntries.length > 0 && (
                <ul className="mt-1.5 space-y-1">
                  {filteredCatalogEntries.map((entry) => (
                    <li key={entry.url}>
                      <button
                        type="button"
                        onClick={() =>
                          void loadExternalVector({
                            url: entry.url,
                            format: entry.format,
                            scopeLabel: entry.label,
                          })
                        }
                        className="flex w-full items-center justify-between border border-[#D6DFD8] bg-white px-2 py-1 text-left text-[11px] hover:border-[#1B4332] hover:bg-[#E6F0EA]"
                      >
                        <span className="truncate font-medium text-[#17231B]">
                          {entry.label}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[#1B4332]">
                          {entry.format}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </form>
          </div>
        )}

        {vectorError && (
          <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="leading-snug">{vectorError}</p>
            </div>
          </div>
        )}

        {/* Active Loaded Vector Dataset Summary */}
        {activeDataset && (
          <div className="border border-[#C9DBD0] bg-[#F2F7F4] p-2.5 text-[11px] space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-semibold text-[#17231B]">
                  {activeDataset.label}
                </div>
                <div className="text-[10px] text-[#4B5D51]">
                  {INEGI_SERIES_MAP[activeDataset.seriesId].label} (
                  {activeDataset.referenceYear}) · {activeDataset.scopeLabel}
                </div>
              </div>
              <button
                type="button"
                onClick={clearVectorDataset}
                title="Quitar capa vectorial cargada"
                className="flex h-6 w-6 shrink-0 items-center justify-center border border-[#D6DFD8] bg-white text-[#7A3519] hover:border-[#D8B4A0] hover:bg-[#FAF3EE]"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>

            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[#4B5D51]">
              <span>
                {visibleFeatures.length} / {activeDataset.features.length}{' '}
                polígonos visibles
              </span>
              <span>{activeDataset.clippedToStudyArea ? 'Recortado' : 'Completo'}</span>
            </div>

            {!activeDataset.clippedToStudyArea && studyArea.feature && (
              <button
                type="button"
                onClick={applyClipToActiveStudyArea}
                className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1B4332] hover:bg-[#E6F0EA]"
              >
                <Scissors className="h-3.5 w-3.5" />
                <span>Recortar al área de estudio actual</span>
              </button>
            )}

            {!studyArea.feature && (
              <button
                type="button"
                onClick={() => setActiveModuleId('study-area')}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#1B4332] hover:underline"
              >
                <MapPin className="h-3 w-3" />
                <span>Definir área de estudio para recortar</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* Interactive Original INEGI Vegetation Filter & Symbology Mode */}
      {activeDataset && availableOriginalCategories.length > 0 && (
        <section className="space-y-2.5 border-t border-[#E5ECE7] pt-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-[#17231B]">
              <Filter className="h-3.5 w-3.5 text-[#1B4332]" />
              <span>Filtro de vegetación INEGI</span>
            </h3>
            <div className="flex items-center gap-2 text-[10px]">
              <button
                type="button"
                onClick={selectAllOriginalCategories}
                className="font-medium text-[#1B4332] hover:underline"
              >
                Todas
              </button>
              <span className="text-[#C6D2C9]">|</span>
              <button
                type="button"
                onClick={clearOriginalCategories}
                className="font-medium text-[#6C7D72] hover:text-[#17231B] hover:underline"
              >
                Ninguna
              </button>
            </div>
          </div>

          {/* Symbology View Toggle: Original INEGI vs Generalized */}
          <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
            <button
              type="button"
              onClick={() => setCategoryViewMode('original')}
              className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                categoryViewMode === 'original'
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              Originales INEGI
            </button>
            <button
              type="button"
              onClick={() => setCategoryViewMode('generalized')}
              className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                categoryViewMode === 'generalized'
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              Generalizadas
            </button>
          </div>

          {/* Condition Filter */}
          <select
            value={conditionFilter}
            onChange={(e) =>
              setConditionFilter(e.target.value as InegiCondition | 'Todas')
            }
            aria-label="Filtrar por condición de la vegetación"
            className="w-full border border-[#C6D2C9] bg-white px-2 py-1 text-[11px] text-[#17231B]"
          >
            {CONDITION_FILTERS.map((cond) => (
              <option key={cond} value={cond}>
                Condición: {cond}
              </option>
            ))}
          </select>

          {/* Search box */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C7D72]" />
            <input
              type="text"
              value={categorySearch}
              onChange={(e) => setCategorySearch(e.target.value)}
              placeholder="Buscar tipo o clave (ej. BP, SBC, VSa)..."
              className="w-full border border-[#C6D2C9] bg-white py-1 pr-2 pl-7 text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
            />
          </div>

          {/* Original Categories Checklist */}
          <ul className="max-h-60 space-y-1 overflow-y-auto pr-0.5">
            {filteredLegendCategories.map((cat) => {
              const checked = activeOriginalCategoryKeys.includes(cat.key);
              return (
                <li key={cat.key}>
                  <label
                    className={`flex cursor-pointer items-start gap-2 border px-2 py-1.5 text-[11px] transition-colors ${
                      checked
                        ? 'border-[#E5ECE7] bg-white text-[#17231B]'
                        : 'border-transparent bg-[#F8FAF8] text-[#8A9A8F]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOriginalCategoryKey(cat.key)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#1B4332]"
                    />
                    <span
                      className="mt-0.5 h-3 w-3 shrink-0 border border-black/20"
                      style={{ backgroundColor: cat.color }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 leading-snug">
                      <span className="block truncate font-medium">
                        {cat.name}
                      </span>
                      <span className="font-mono text-[9px] text-[#6C7D72]">
                        {cat.code} · {cat.condition} ({cat.polygonCount})
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
