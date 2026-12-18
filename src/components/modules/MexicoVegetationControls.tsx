import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Filter,
  Globe,
  HardDrive,
  Info,
  Layers,
  Loader2,
  MapPin,
  PlugZap,
  Scissors,
  Search,
  Trash2,
  X,
  XCircle,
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
import {
  inferFormatFromUrl,
  validateExternalVectorUrl,
} from '../../services/inegiExternalProbe';
import type {
  InegiCondition,
  InegiEntitySelectionMode,
  InegiExternalVectorFormat,
} from '../../types/mexicoVegetation';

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
    entitySelectionMode,
    setEntitySelectionMode,
    selectedEntityClaves,
    toggleSelectedEntityClave,
    selectAllIntersectingEntities,
    externalCatalog,
    catalogSourceLabel,
    isLoadingCatalog,
    catalogError,
    loadCatalogManifest,
    importCatalogJsonText,
    matchingCatalogEntriesForSelection,
    missingCatalogEntityNames,
    isProbingExternal,
    probeResults,
    runExternalUrlProbe,
    runSelectedCatalogProbe,
    clearProbeResults,
    cacheStats,
    clearExternalCache,
    availableArcGisSources,
    activeDataset,
    isLoadingVector,
    vectorLoadingStatus,
    vectorError,
    vectorErrorInfo,
    clipToStudyArea,
    setClipToStudyArea,
    loadArcGisVectorForActiveStudyArea,
    cancelVectorLoad,
    importLocalVector,
    loadExternalVector,
    loadMultiEntityCatalogVectors,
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
  const catalogFileInputRef = useRef<HTMLInputElement | null>(null);
  const [accessTab, setAccessTab] = useState<'rest' | 'local' | 'external'>(
    'rest'
  );
  const [showWmsLegend, setShowWmsLegend] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalUrlOrigin, setExternalUrlOrigin] = useState<
    'empty' | 'catalog' | 'manual'
  >('empty');
  const [externalFormat, setExternalFormat] =
    useState<InegiExternalVectorFormat>('fgb');
  const [manifestUrl, setManifestUrl] = useState('');
  const [entitySearch, setEntitySearch] = useState('');
  const [categorySearch, setCategorySearch] = useState('');

  const inegiLayer = layers.find((l) => l.id === 'inegi-usv-layer');
  const isLayerVisible = inegiLayer?.visible ?? false;
  const layerOpacity = inegiLayer?.opacity ?? 0.75;
  const activeSeriesMeta = INEGI_SERIES_MAP[selectedSeriesId];

  const selectedEntitiesList = useMemo(
    () =>
      MEXICAN_ENTITIES.filter((ent) =>
        selectedEntityClaves.includes(ent.clave)
      ),
    [selectedEntityClaves]
  );

  const primarySelectedEntity =
    selectedEntitiesList[0] ?? MEXICAN_ENTITIES[0];

  // Auto-populate External URL & Format from centralized catalog when a matching entry exists
  useEffect(() => {
    if (matchingCatalogEntriesForSelection.length > 0) {
      if (externalUrlOrigin !== 'manual') {
        const firstMatch = matchingCatalogEntriesForSelection[0];
        setExternalUrl(firstMatch.url);
        setExternalFormat(firstMatch.format);
        setExternalUrlOrigin('catalog');
      }
    } else if (externalUrlOrigin === 'catalog') {
      setExternalUrl('');
      setExternalUrlOrigin('empty');
    }
  }, [matchingCatalogEntriesForSelection, externalUrlOrigin]);

  const urlValidation = useMemo(
    () => validateExternalVectorUrl(externalUrl),
    [externalUrl]
  );

  const canUseMultiEntityCatalog =
    matchingCatalogEntriesForSelection.length > 1 &&
    externalUrlOrigin !== 'manual';

  const canSubmitExternalLoad =
    !isLoadingVector &&
    (canUseMultiEntityCatalog || urlValidation.valid);

  const canRunProbe =
    !isProbingExternal &&
    !isLoadingVector &&
    (canUseMultiEntityCatalog || urlValidation.valid);

  const filteredManualEntities = useMemo(() => {
    const q = entitySearch.trim().toLowerCase();
    const intersectingSet = new Set(intersectingEntities.map((e) => e.clave));
    const filtered = MEXICAN_ENTITIES.filter((ent) => {
      if (!q) return true;
      return (
        ent.name.toLowerCase().includes(q) ||
        ent.clave.includes(q) ||
        ent.region.toLowerCase().includes(q)
      );
    });
    return filtered.sort((a, b) => {
      const aInt = intersectingSet.has(a.clave) ? 0 : 1;
      const bInt = intersectingSet.has(b.clave) ? 0 : 1;
      if (aInt !== bInt) return aInt - bInt;
      return a.clave.localeCompare(b.clave);
    });
  }, [entitySearch, intersectingEntities]);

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

  const handleCatalogFileImport = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    importCatalogJsonText(text, `Archivo local (${file.name})`);
    setExternalUrlOrigin('empty');
    e.target.value = '';
  };

  const handleExternalUrlChange = (value: string) => {
    setExternalUrl(value);
    setExternalUrlOrigin(value.trim() ? 'manual' : 'empty');
    clearProbeResults();
    const inferred = inferFormatFromUrl(value);
    if (inferred) {
      setExternalFormat(inferred);
    }
  };

  const handleLoadExternalUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (canUseMultiEntityCatalog) {
      await loadMultiEntityCatalogVectors();
      return;
    }
    if (!urlValidation.valid || !urlValidation.normalizedUrl) return;
    const matchedEntry =
      matchingCatalogEntriesForSelection.find(
        (entry) => entry.url === urlValidation.normalizedUrl
      ) ?? null;
    const scopeLabel =
      matchedEntry?.entityName ||
      matchedEntry?.label ||
      (selectedEntitiesList.length > 0
        ? selectedEntitiesList.map((ent) => ent.name).join(' + ')
        : primarySelectedEntity.name);
    await loadExternalVector({
      url: urlValidation.normalizedUrl,
      format: externalFormat,
      scopeLabel,
      catalogEntry: matchedEntry,
    });
  };

  const handleProbeConnection = async () => {
    if (canUseMultiEntityCatalog) {
      await runSelectedCatalogProbe();
      return;
    }
    if (!urlValidation.valid || !urlValidation.normalizedUrl) return;
    const matchedEntry =
      matchingCatalogEntriesForSelection.find(
        (entry) => entry.url === urlValidation.normalizedUrl
      ) ?? null;
    await runExternalUrlProbe({
      url: urlValidation.normalizedUrl,
      format: externalFormat,
      catalogEntry: matchedEntry,
      label: matchedEntry?.entityName || primarySelectedEntity.name,
    });
  };

  const handleLoadManifest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manifestUrl.trim()) return;
    setExternalUrlOrigin('empty');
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
              El servicio WMS oficial de INEGI sirve como referencia cartográfica
              para las Series I–VII. Para obtener polígonos, atributos y
              superficies en el AOI, consulte la fuente vectorial REST
              independiente de la serie activa (Series I–VII), conecte un archivo
              FlatGeobuf remoto o importe sus archivos oficiales.
            </p>
          </div>
        )}
      </section>

      {/* Vector Data Access: Verified ArcGIS REST (AOI), Local Import & External Repository */}
      <section className="space-y-3 border-t border-[#E5ECE7] pt-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-[#17231B]">
            <Layers className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>Datos vectoriales INEGI ({activeSeriesMeta.label})</span>
          </h3>
        </div>

        <div className="grid grid-cols-3 gap-1 bg-[#E5ECE7] p-1">
          <button
            type="button"
            onClick={() => setAccessTab('rest')}
            className={`px-1.5 py-1 text-[10px] font-medium transition-colors ${
              accessTab === 'rest'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Servicio REST
          </button>
          <button
            type="button"
            onClick={() => setAccessTab('local')}
            className={`px-1.5 py-1 text-[10px] font-medium transition-colors ${
              accessTab === 'local'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Importar
          </button>
          <button
            type="button"
            onClick={() => setAccessTab('external')}
            className={`px-1.5 py-1 text-[10px] font-medium transition-colors ${
              accessTab === 'external'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            URL externa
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

        {accessTab === 'rest' ? (
          <div className="space-y-2.5">
            {availableArcGisSources.length > 0 ? (
              <>
                <div className="border border-[#D6DFD8] bg-white p-2.5 text-[10px] leading-snug text-[#4B5D51] space-y-1">
                  <div className="flex items-center justify-between gap-2 font-semibold text-[#17231B]">
                    <span>Fuente vectorial ({activeSeriesMeta.label})</span>
                    <span className="font-mono font-normal text-[#1B4332]">
                      {availableArcGisSources[0].corsMode === 'jsonp-fallback'
                        ? 'ArcGIS REST · Esri JSON'
                        : 'ArcGIS REST'}
                    </span>
                  </div>
                  <p className="font-medium text-[#17231B]">
                    {availableArcGisSources[0].name}
                  </p>
                  <p>{availableArcGisSources[0].coverageNote}</p>
                  {availableArcGisSources[0].complementaryAgroName && (
                    <p className="text-[#1B4332]">
                      Capa complementaria (misma serie):{' '}
                      {availableArcGisSources[0].complementaryAgroName}.
                    </p>
                  )}
                  {availableArcGisSources.length > 1 && (
                    <p className="text-[#6C7D72]">
                      Servidor alternativo (misma serie):{' '}
                      {availableArcGisSources[1].name}.
                    </p>
                  )}
                </div>

                {studyArea.feature ? (
                  <div className="space-y-1.5">
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void loadArcGisVectorForActiveStudyArea()}
                        disabled={isLoadingVector}
                        className="flex flex-1 items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-60"
                      >
                        {isLoadingVector ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Consultando {activeSeriesMeta.label}...</span>
                          </>
                        ) : (
                          <>
                            <Database className="h-3.5 w-3.5" />
                            <span>
                              Consultar polígonos ({activeSeriesMeta.label}) en AOI
                            </span>
                          </>
                        )}
                      </button>

                      {isLoadingVector && (
                        <button
                          type="button"
                          onClick={cancelVectorLoad}
                          title="Cancelar consulta espacial"
                          className="flex items-center justify-center border border-[#D8B4A0] bg-[#FAF3EE] px-2.5 text-[#7A3519] hover:bg-[#F3E2D8]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {isLoadingVector && vectorLoadingStatus && (
                      <p className="font-mono text-[10px] leading-snug text-[#1B4332]">
                        {vectorLoadingStatus}
                      </p>
                    )}

                    <p className="text-[10px] leading-snug text-[#6C7D72]">
                      Consulta únicamente los polígonos que intersectan el área de
                      estudio activa (EPSG:4326, GeoJSON/Esri JSON con paginación),
                      sin descargar la capa nacional completa.
                    </p>
                  </div>
                ) : (
                  <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] leading-snug text-[#6E4518] space-y-2">
                    <p>
                      Defina primero un área de estudio (polígono, rectángulo,
                      buffer o archivo) para consultar exclusivamente los polígonos
                      INEGI que intersectan su región.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveModuleId('study-area')}
                      className="inline-flex items-center gap-1 border border-[#8F5A1F] bg-white px-2.5 py-1 text-[10px] font-medium text-[#6E4518] hover:bg-[#F5EBD8]"
                    >
                      <MapPin className="h-3 w-3" />
                      <span>Ir al módulo 1 (Área de estudio)</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] leading-snug text-[#6E4518] space-y-2">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8F5A1F]" />
                  <div>
                    <p className="font-semibold">
                      Sin servicio vectorial REST verificado para{' '}
                      {activeSeriesMeta.label} ({activeSeriesMeta.referenceYear})
                    </p>
                    <p className="mt-1">
                      La visualización WMS oficial permanece activa como referencia
                      cartográfica, y GeoCOVER nunca mezcla polígonos de las Series
                      VI o VII en Series I–V. Para análisis cuantitativo de la{' '}
                      {activeSeriesMeta.label}, importe sus datos vectoriales
                      oficiales (GeoJSON, Shapefile ZIP o FlatGeobuf).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAccessTab('local')}
                  className="inline-flex items-center gap-1 border border-[#8F5A1F] bg-white px-2.5 py-1 text-[10px] font-medium text-[#6E4518] hover:bg-[#F5EBD8]"
                >
                  <FileUp className="h-3 w-3" />
                  <span>Importar archivo vectorial de {activeSeriesMeta.label}</span>
                </button>
              </div>
            )}
          </div>
        ) : accessTab === 'local' ? (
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
            {/* Multi-Entity Automatic / Manual Detection & Selection */}
            <div className="space-y-1.5 border border-[#E5ECE7] bg-[#FAFBF9] p-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="inegi-entity-mode"
                  className="text-[11px] font-semibold text-[#17231B]"
                >
                  Entidades federativas ({selectedEntitiesList.length} selec.)
                </label>
                {intersectingEntities.length > 0 && (
                  <span className="font-mono text-[10px] font-medium text-[#1B4332]">
                    {intersectingEntities.length} en el AOI
                  </span>
                )}
              </div>

              <select
                id="inegi-entity-mode"
                value={entitySelectionMode}
                onChange={(e) =>
                  setEntitySelectionMode(
                    e.target.value as InegiEntitySelectionMode
                  )
                }
                className="w-full border border-[#C6D2C9] bg-white px-2 py-1 text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                <option value="auto">
                  Automática (predeterminada · todas las del AOI)
                </option>
                <option value="all-intersected">
                  Todas las entidades intersectadas por el AOI
                </option>
                <option value="manual">
                  Selección manual (una o varias entidades)
                </option>
              </select>

              {entitySelectionMode !== 'manual' ? (
                intersectingEntities.length > 0 ? (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {intersectingEntities.map((ent) => (
                      <span
                        key={ent.clave}
                        className="inline-flex items-center gap-1 border border-[#C9DBD0] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#17231B]"
                      >
                        <span className="font-mono text-[#1B4332]">
                          {ent.clave}
                        </span>
                        <span>{ent.name}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[10px] text-[#6C7D72]">
                    Defina un AOI en México para detectar automáticamente las
                    entidades intersectadas o cambie a selección manual.
                  </p>
                )
              ) : (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={entitySearch}
                      onChange={(e) => setEntitySearch(e.target.value)}
                      placeholder="Filtrar entidad o clave (ej. 21, Puebla, Veracruz)..."
                      className="min-w-0 flex-1 border border-[#C6D2C9] bg-white px-2 py-1 text-[10px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
                    />
                    {intersectingEntities.length > 0 && (
                      <button
                        type="button"
                        onClick={selectAllIntersectingEntities}
                        className="shrink-0 border border-[#1B4332] bg-white px-1.5 py-1 text-[10px] font-medium text-[#1B4332] hover:bg-[#E6F0EA]"
                      >
                        Todas del AOI
                      </button>
                    )}
                  </div>
                  <div className="max-h-36 space-y-0.5 overflow-y-auto border border-[#D6DFD8] bg-white p-1">
                    {filteredManualEntities.map((ent) => {
                      const checked = selectedEntityClaves.includes(ent.clave);
                      const inAoi = intersectingEntities.some(
                        (ie) => ie.clave === ent.clave
                      );
                      return (
                        <label
                          key={ent.clave}
                          className={`flex cursor-pointer items-center justify-between gap-1.5 px-1.5 py-0.5 text-[10px] ${
                            checked
                              ? 'bg-[#E6F0EA] text-[#17231B]'
                              : 'hover:bg-[#FAFBF9] text-[#4B5D51]'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                toggleSelectedEntityClave(ent.clave)
                              }
                              className="h-3 w-3 accent-[#1B4332]"
                            />
                            <span className="font-mono text-[#1B4332]">
                              {ent.clave}
                            </span>
                            <span className="truncate">{ent.name}</span>
                          </span>
                          {inAoi && (
                            <span className="shrink-0 font-mono text-[9px] text-[#1B4332]">
                              AOI
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Centralized Catalog Status Banner (Never displays fictitious URLs as operational) */}
            {matchingCatalogEntriesForSelection.length > 0 ? (
              <div className="border border-[#B7D4C2] bg-[#F2F7F4] p-2 text-[10px] leading-snug text-[#17231B] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1B4332]">
                    Catálogo configurado ({matchingCatalogEntriesForSelection.length}{' '}
                    fuente(s) · {activeSeriesMeta.label})
                  </span>
                  {externalUrlOrigin === 'manual' && (
                    <button
                      type="button"
                      onClick={() => setExternalUrlOrigin('empty')}
                      className="text-[10px] font-medium text-[#1B4332] underline"
                    >
                      Usar catálogo
                    </button>
                  )}
                </div>
                <ul className="space-y-1">
                  {matchingCatalogEntriesForSelection.map((entry) => (
                    <li
                      key={entry.url}
                      className="border border-[#D6DFD8] bg-white px-2 py-1"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-medium text-[#17231B]">
                          {entry.entityName || entry.label}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] uppercase text-[#1B4332]">
                          {entry.format}
                          {entry.crs ? ` · ${entry.crs}` : ''}
                        </span>
                      </div>
                      <div className="text-[9px] text-[#6C7D72]">
                        {entry.referenceDate ? `Ref. ${entry.referenceDate}` : ''}
                        {entry.scale ? ` · ${entry.scale}` : ''}
                        {entry.originalSource ? ` · ${entry.originalSource}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
                {missingCatalogEntityNames.length > 0 && (
                  <p className="text-[10px] text-[#6E4518]">
                    Sin archivo en catálogo para:{' '}
                    <strong>{missingCatalogEntityNames.join(', ')}</strong>.
                  </p>
                )}
              </div>
            ) : (
              <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2 text-[10px] leading-snug text-[#6E4518]">
                <div className="flex items-start gap-1.5">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8F5A1F]" />
                  <div>
                    <span className="font-semibold">
                      Sin URLs configuradas en catálogo para {activeSeriesMeta.label}
                    </span>
                    {missingCatalogEntityNames.length > 0
                      ? ` (${missingCatalogEntityNames.join(', ')})`
                      : ''}
                    . Ingrese una dirección HTTPS real abajo, conecte un catálogo
                    JSON o utilice la pestaña «Servicio REST».
                  </div>
                </div>
              </div>
            )}

            {/* Direct External HTTPS Vector URL Form (.fgb / .geojson / .zip) */}
            <form
              onSubmit={(e) => void handleLoadExternalUrl(e)}
              className="space-y-2"
            >
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="inegi-ext-url"
                  className="block text-[11px] font-medium text-[#4B5D51]"
                >
                  Dirección HTTPS de archivo vectorial
                </label>
                <span className="font-mono text-[9px] text-[#6C7D72]">
                  {externalUrlOrigin === 'catalog'
                    ? 'Desde catálogo'
                    : externalUrlOrigin === 'manual'
                      ? 'URL manual'
                      : 'Sin configurar'}
                </span>
              </div>

              <input
                id="inegi-ext-url"
                type="url"
                value={externalUrl}
                onChange={(e) => handleExternalUrlChange(e.target.value)}
                placeholder={`Ej. (no configurada): https://servidor-real/usyv/${activeSeriesMeta.shortCode}/${primarySelectedEntity.clave}_${primarySelectedEntity.slug}.${externalFormat}`}
                className="w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />

              {externalUrl.trim().length > 0 && !urlValidation.valid && (
                <p className="text-[10px] text-[#7A3519]">
                  {urlValidation.error}
                </p>
              )}

              <div className="grid grid-cols-1 gap-1.5">
                <select
                  value={externalFormat}
                  onChange={(e) => {
                    setExternalFormat(
                      e.target.value as InegiExternalVectorFormat
                    );
                    clearProbeResults();
                  }}
                  aria-label="Formato del archivo externo"
                  className="w-full border border-[#C6D2C9] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
                >
                  <option value="fgb">
                    FlatGeobuf (.fgb · consulta parcial HTTP Range)
                  </option>
                  <option value="geojson">GeoJSON (.geojson)</option>
                  <option value="zip">Shapefile comprimido (.zip)</option>
                </select>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canRunProbe}
                    onClick={() => void handleProbeConnection()}
                    className="flex items-center justify-center gap-1 border border-[#1B4332] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1B4332] hover:bg-[#E6F0EA] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isProbingExternal ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PlugZap className="h-3.5 w-3.5" />
                    )}
                    <span>Comprobar conexión</span>
                  </button>

                  <button
                    type="submit"
                    disabled={!canSubmitExternalLoad}
                    className="flex flex-1 items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isLoadingVector ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Globe className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {canUseMultiEntityCatalog
                        ? `Cargar ${matchingCatalogEntriesForSelection.length} entidades`
                        : 'Cargar capa'}
                    </span>
                  </button>

                  {isLoadingVector && (
                    <button
                      type="button"
                      onClick={cancelVectorLoad}
                      title="Cancelar carga externa"
                      className="flex items-center justify-center border border-[#D8B4A0] bg-[#FAF3EE] px-2 py-1.5 text-[#7A3519] hover:bg-[#F3E2D8]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {isLoadingVector && vectorLoadingStatus && (
                <p className="font-mono text-[10px] leading-snug text-[#1B4332]">
                  {vectorLoadingStatus}
                </p>
              )}

              <p className="text-[10px] leading-snug text-[#6C7D72]">
                Para <strong>FlatGeobuf (.fgb)</strong>, GeoCOVER solicita
                únicamente los polígonos candidatos del AOI mediante{' '}
                <strong>HTTP Range</strong> y ejecuta después la intersección
                geométrica exacta.
              </p>
            </form>

            {/* 8-Point Connectivity Diagnostics Results */}
            {probeResults.length > 0 && (
              <div className="space-y-2 border border-[#D6DFD8] bg-white p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#17231B]">
                    Diagnóstico de conectividad ({probeResults.length})
                  </span>
                  <button
                    type="button"
                    onClick={clearProbeResults}
                    className="text-[10px] text-[#6C7D72] hover:text-[#17231B]"
                  >
                    Cerrar
                  </button>
                </div>

                {probeResults.map((pr) => (
                  <div
                    key={pr.url}
                    className="space-y-1.5 border-t border-[#E5ECE7] pt-1.5 first:border-t-0 first:pt-0"
                  >
                    <div className="flex items-start gap-1.5 text-[10px]">
                      {pr.ok ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B4332]" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7A3519]" />
                      )}
                      <div className="min-w-0">
                        {pr.label && (
                          <div className="font-semibold text-[#17231B]">
                            {pr.label}
                          </div>
                        )}
                        <div className="leading-snug text-[#4B5D51]">
                          {pr.summary}
                        </div>
                      </div>
                    </div>

                    <ul className="space-y-1 pl-1">
                      {pr.checks.map((chk) => (
                        <li
                          key={chk.id}
                          className="flex items-start gap-1.5 text-[10px] leading-snug"
                        >
                          <span
                            className={`mt-1 h-1.5 w-1.5 shrink-0 ${
                              chk.status === 'pass'
                                ? 'bg-[#1B4332]'
                                : chk.status === 'fail'
                                  ? 'bg-[#A63A1F]'
                                  : chk.status === 'warn'
                                    ? 'bg-[#B06F1B]'
                                    : 'bg-[#6C7D72]'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="text-[#4B5D51]">
                            <strong className="text-[#17231B]">
                              {chk.label}:
                            </strong>{' '}
                            {chk.detail}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}

            {/* Centralized / External JSON Catalog Connection */}
            <form
              onSubmit={(e) => void handleLoadManifest(e)}
              className="border-t border-[#E5ECE7] pt-2.5 space-y-1.5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="inegi-manifest-url"
                  className="block text-[10px] font-semibold text-[#4B5D51]"
                >
                  Catálogo JSON de fuentes (serie / entidad)
                </label>
                <input
                  ref={catalogFileInputRef}
                  type="file"
                  accept=".json"
                  onChange={(e) => void handleCatalogFileImport(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => catalogFileInputRef.current?.click()}
                  className="text-[10px] font-medium text-[#1B4332] hover:underline"
                >
                  Cargar JSON local
                </button>
              </div>
              <div className="flex gap-1.5">
                <input
                  id="inegi-manifest-url"
                  type="url"
                  value={manifestUrl}
                  onChange={(e) => setManifestUrl(e.target.value)}
                  placeholder="Ej. (no configurada): https://repositorio/inegi-catalog.json"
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
              {catalogSourceLabel && (
                <p className="text-[10px] text-[#1B4332]">
                  Catálogo activo: {catalogSourceLabel} ({externalCatalog.length}{' '}
                  entrada(s)).
                </p>
              )}
              {catalogError && (
                <p className="text-[10px] text-[#7A3519]">{catalogError}</p>
              )}
            </form>

            {/* IndexedDB Local Vector Cache Status */}
            {cacheStats && cacheStats.entryCount > 0 && (
              <div className="flex items-center justify-between gap-2 border border-[#E5ECE7] bg-[#FAFBF9] px-2 py-1.5 text-[10px] text-[#4B5D51]">
                <span className="flex items-center gap-1.5">
                  <HardDrive className="h-3 w-3 text-[#1B4332]" />
                  <span>
                    Caché local ({cacheStats.storageMode === 'indexeddb' ? 'IndexedDB' : 'memoria'}):{' '}
                    <strong>{cacheStats.entryCount}</strong> archivo(s) ·{' '}
                    {(cacheStats.approxBytes / (1024 * 1024)).toFixed(2)} MB
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void clearExternalCache()}
                  className="text-[10px] font-medium text-[#7A3519] hover:underline"
                >
                  Limpiar
                </button>
              </div>
            )}
          </div>
        )}

        {vectorError && (
          <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519] space-y-2">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="space-y-0.5">
                {vectorErrorInfo && (
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-[#5E240D]">
                    {vectorErrorInfo.categoryLabel}
                  </div>
                )}
                <p className="leading-snug">{vectorError}</p>
              </div>
            </div>
            {accessTab === 'rest' && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setAccessTab('external')}
                  className="inline-flex items-center gap-1 border border-[#B78468] bg-white px-2 py-0.5 text-[10px] font-medium text-[#5E240D] hover:bg-[#F5E7DF]"
                >
                  <Globe className="h-3 w-3" />
                  <span>Usar FlatGeobuf remoto</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAccessTab('local')}
                  className="inline-flex items-center gap-1 border border-[#B78468] bg-white px-2 py-0.5 text-[10px] font-medium text-[#5E240D] hover:bg-[#F5E7DF]"
                >
                  <FileUp className="h-3 w-3" />
                  <span>Importar archivo local</span>
                </button>
              </div>
            )}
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
