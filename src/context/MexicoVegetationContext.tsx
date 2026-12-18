import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as turf from '@turf/turf';
import {
  DEFAULT_HOMOLOGATION_RULES,
  INEGI_ARCGIS_VECTOR_SOURCES,
  INEGI_SERIES_MAP,
  MEXICAN_ENTITIES,
} from '../config/inegiCatalog';
import {
  clearExternalVectorCache,
  getExternalCacheStats,
  type ExternalVectorCacheStats,
} from '../services/inegiExternalCache';
import { probeExternalVectorUrl } from '../services/inegiExternalProbe';
import {
  clipInegiFeaturesToStudyAreaWithAudit,
  computeInegiStatistics,
  fetchArcGisInegiVector,
  fetchExternalCatalogManifest,
  fetchExternalInegiVector,
  fetchMultiEntityExternalInegiVectors,
  identifyIntersectingMexicanEntities,
  importInegiVectorFile,
  parseExternalCatalogPayload,
} from '../services/inegiVegetation';
import {
  computeAoiTopologyQualityReport,
  deduplicateVectorPolygons,
} from '../services/topologyQualityControl';
import {
  getRestErrorCategoryLabel,
  InegiArcGisRestError,
} from '../services/inegiArcgisRest';
import {
  DEFAULT_TOPOLOGY_DIAGNOSTICS_STATE,
  type ExternalUrlProbeResult,
  type HomologationRule,
  type InegiAnalysisStats,
  type InegiArcGisVectorSource,
  type InegiCondition,
  type InegiEntitySelectionMode,
  type InegiExternalCatalogEntry,
  type InegiExternalVectorFormat,
  type InegiGeneralizedGroupId,
  type InegiSeriesId,
  type InegiVectorDataset,
  type InegiVectorErrorInfo,
  type InegiVectorFeature,
  type MexicanEntityMeta,
  type TopologyDiagnosticLayersState,
} from '../types/mexicoVegetation';
import { useGeoCover } from './GeoCoverContext';

const HOMOLOGATION_STORAGE_KEY = 'geocover_inegi_homologation_v1';

function loadStoredHomologationRules(): HomologationRule[] {
  try {
    const raw = window.localStorage.getItem(HOMOLOGATION_STORAGE_KEY);
    if (!raw) return DEFAULT_HOMOLOGATION_RULES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as HomologationRule[];
    }
  } catch {
    // Fallback to documented defaults
  }
  return DEFAULT_HOMOLOGATION_RULES;
}

export interface OriginalCategoryOption {
  key: string; // `${code}::${name}`
  code: string;
  name: string;
  condition: InegiCondition;
  polygonCount: number;
  areaHectares: number;
  color: string;
}

interface MexicoVegetationContextValue {
  // Series selection (I–VII)
  selectedSeriesId: InegiSeriesId;
  setSelectedSeriesId: (id: InegiSeriesId) => void;

  // Official INEGI WMS visual overlay
  wmsEnabled: boolean;
  setWmsEnabled: (enabled: boolean) => void;

  // Spatial organization: multi-entity detection & selection
  intersectingEntities: MexicanEntityMeta[];
  entitySelectionMode: InegiEntitySelectionMode;
  setEntitySelectionMode: (mode: InegiEntitySelectionMode) => void;
  selectedEntityClaves: string[];
  toggleSelectedEntityClave: (clave: string) => void;
  selectAllIntersectingEntities: () => void;
  selectedEntityClave: string;
  setSelectedEntityClave: (clave: string) => void;

  // Centralized & custom external JSON catalog
  externalCatalog: InegiExternalCatalogEntry[];
  catalogSourceLabel: string | null;
  isLoadingCatalog: boolean;
  catalogError: string | null;
  loadCatalogManifest: (manifestUrl: string) => Promise<void>;
  importCatalogJsonText: (jsonText: string, sourceLabel: string) => { ok: boolean; count: number; error?: string };
  matchingCatalogEntriesForSelection: InegiExternalCatalogEntry[];
  missingCatalogEntityNames: string[];

  // Connectivity probe ("Comprobar conexión")
  isProbingExternal: boolean;
  probeResults: ExternalUrlProbeResult[];
  runExternalUrlProbe: (params: {
    url: string;
    format: InegiExternalVectorFormat;
    catalogEntry?: InegiExternalCatalogEntry | null;
    label?: string;
  }) => Promise<ExternalUrlProbeResult>;
  runSelectedCatalogProbe: () => Promise<ExternalUrlProbeResult[]>;
  clearProbeResults: () => void;

  // IndexedDB local vector cache management
  cacheStats: ExternalVectorCacheStats | null;
  refreshCacheStats: () => Promise<void>;
  clearExternalCache: () => Promise<void>;

  // Vector dataset (from ArcGIS REST, external FGB/GeoJSON/ZIP, or local import)
  availableArcGisSources: InegiArcGisVectorSource[];
  rawDataset: InegiVectorDataset | null;
  activeDataset: InegiVectorDataset | null;
  isLoadingVector: boolean;
  vectorLoadingStatus: string | null;
  vectorError: string | null;
  vectorErrorInfo: InegiVectorErrorInfo | null;
  clipToStudyArea: boolean;
  setClipToStudyArea: (clip: boolean) => void;
  loadArcGisVectorForActiveStudyArea: () => Promise<void>;
  cancelVectorLoad: () => void;
  importLocalVector: (file: File) => Promise<void>;
  loadExternalVector: (params: {
    url: string;
    format: InegiExternalVectorFormat;
    scopeLabel: string;
    catalogEntry?: InegiExternalCatalogEntry | null;
    bypassCache?: boolean;
  }) => Promise<void>;
  loadMultiEntityCatalogVectors: (options?: {
    entries?: InegiExternalCatalogEntry[];
    bypassCache?: boolean;
  }) => Promise<void>;
  applyClipToActiveStudyArea: () => void;
  clearVectorDataset: () => void;

  // Category display mode & filtering (original INEGI vs optional generalized view)
  categoryViewMode: 'original' | 'generalized';
  setCategoryViewMode: (mode: 'original' | 'generalized') => void;
  availableOriginalCategories: OriginalCategoryOption[];
  activeOriginalCategoryKeys: string[];
  toggleOriginalCategoryKey: (key: string) => void;
  selectAllOriginalCategories: () => void;
  clearOriginalCategories: () => void;
  conditionFilter: InegiCondition | 'Todas';
  setConditionFilter: (cond: InegiCondition | 'Todas') => void;
  visibleFeatures: InegiVectorFeature[];

  // Polygon selection for detailed attribute inspection
  selectedFeature: InegiVectorFeature | null;
  setSelectedFeature: (feat: InegiVectorFeature | null) => void;

  // Composition statistics (original & generalized)
  stats: InegiAnalysisStats | null;

  // Optional visual topological quality diagnostic layers (OFF by default)
  topologyDiagnostics: TopologyDiagnosticLayersState;
  setTopologyDiagnosticsEnabled: (enabled: boolean) => void;
  toggleTopologyDiagnosticLayer: (
    key: keyof Omit<TopologyDiagnosticLayersState, 'enabled'>
  ) => void;

  // Editable & documented temporal homologation table
  homologationRules: HomologationRule[];
  updateHomologationRule: (
    id: string,
    patch: Partial<
      Pick<
        HomologationRule,
        'originalCode' | 'originalName' | 'generalizedGroupId' | 'seriesEquivalenceNote'
      >
    >
  ) => void;
  addHomologationRule: (rule: {
    originalCode: string;
    originalName: string;
    generalizedGroupId: InegiGeneralizedGroupId;
    seriesEquivalenceNote: string;
  }) => void;
  deleteHomologationRule: (id: string) => void;
  resetHomologationRules: () => void;
  importHomologationRulesJson: (jsonText: string) => { ok: boolean; error?: string };
}

const MexicoVegetationContext =
  createContext<MexicoVegetationContextValue | null>(null);

export function MexicoVegetationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const {
    studyArea,
    setLayerVisibility,
    setIsResultsOpen,
    dispatchMapCommand,
  } = useGeoCover();

  const [selectedSeriesId, setSelectedSeriesIdState] =
    useState<InegiSeriesId>('VII');
  const [wmsEnabled, setWmsEnabledState] = useState(true);

  const [entitySelectionMode, setEntitySelectionModeState] =
    useState<InegiEntitySelectionMode>('auto');
  const [selectedEntityClaves, setSelectedEntityClaves] = useState<string[]>([
    '09',
  ]);

  const [externalCatalog, setExternalCatalog] = useState<
    InegiExternalCatalogEntry[]
  >([]);
  const [catalogSourceLabel, setCatalogSourceLabel] = useState<string | null>(
    null
  );
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [isProbingExternal, setIsProbingExternal] = useState(false);
  const [probeResults, setProbeResults] = useState<ExternalUrlProbeResult[]>(
    []
  );
  const [cacheStats, setCacheStats] =
    useState<ExternalVectorCacheStats | null>(null);

  const [rawDataset, setRawDataset] = useState<InegiVectorDataset | null>(null);
  const [activeDataset, setActiveDataset] =
    useState<InegiVectorDataset | null>(null);
  const [isLoadingVector, setIsLoadingVector] = useState(false);
  const [vectorLoadingStatus, setVectorLoadingStatus] = useState<string | null>(
    null
  );
  const [vectorError, setVectorError] = useState<string | null>(null);
  const [vectorErrorInfo, setVectorErrorInfo] =
    useState<InegiVectorErrorInfo | null>(null);
  const [clipToStudyArea, setClipToStudyArea] = useState(true);

  const availableArcGisSources = useMemo<InegiArcGisVectorSource[]>(
    () => INEGI_ARCGIS_VECTOR_SOURCES[selectedSeriesId] ?? [],
    [selectedSeriesId]
  );

  const [categoryViewMode, setCategoryViewMode] = useState<
    'original' | 'generalized'
  >('original');
  const [activeOriginalCategoryKeys, setActiveOriginalCategoryKeys] = useState<
    string[]
  >([]);
  const [conditionFilter, setConditionFilter] = useState<
    InegiCondition | 'Todas'
  >('Todas');
  const [selectedFeature, setSelectedFeature] =
    useState<InegiVectorFeature | null>(null);

  const [topologyDiagnostics, setTopologyDiagnostics] =
    useState<TopologyDiagnosticLayersState>(DEFAULT_TOPOLOGY_DIAGNOSTICS_STATE);

  const setTopologyDiagnosticsEnabled = useCallback((enabled: boolean) => {
    setTopologyDiagnostics((prev) => ({ ...prev, enabled }));
  }, []);

  const toggleTopologyDiagnosticLayer = useCallback(
    (key: keyof Omit<TopologyDiagnosticLayersState, 'enabled'>) => {
      setTopologyDiagnostics((prev) => ({ ...prev, [key]: !prev[key] }));
    },
    []
  );

  const [homologationRules, setHomologationRules] = useState<HomologationRule[]>(
    () => loadStoredHomologationRules()
  );

  const fetchAbortRef = useRef<AbortController | null>(null);
  const probeAbortRef = useRef<AbortController | null>(null);

  const refreshCacheStats = useCallback(async () => {
    try {
      const st = await getExternalCacheStats();
      setCacheStats(st);
    } catch {
      // Ignore cache read error
    }
  }, []);

  const clearExternalCache = useCallback(async () => {
    await clearExternalVectorCache();
    await refreshCacheStats();
  }, [refreshCacheStats]);

  // Auto-load centralized JSON catalog on mount (env override or relative ./config/inegi-external-catalog.json)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const envUrl =
      typeof import.meta !== 'undefined' &&
      import.meta.env &&
      typeof import.meta.env.VITE_INEGI_EXTERNAL_CATALOG_URL === 'string'
        ? import.meta.env.VITE_INEGI_EXTERNAL_CATALOG_URL.trim()
        : '';

    const baseUrl =
      typeof import.meta !== 'undefined' &&
      import.meta.env &&
      typeof import.meta.env.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : './';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const defaultConfigUrl = `${normalizedBase}config/inegi-external-catalog.json`;
    const targetUrl = envUrl || defaultConfigUrl;

    void (async () => {
      try {
        const entries = await fetchExternalCatalogManifest(
          targetUrl,
          controller.signal,
          { allowEmpty: true, allowRelative: !envUrl }
        );
        if (!cancelled && entries.length > 0) {
          setExternalCatalog(entries);
          setCatalogSourceLabel(
            envUrl
              ? `Catálogo centralizado (${envUrl})`
              : 'Catálogo centralizado (config/inegi-external-catalog.json)'
          );
        }
      } catch {
        // Silent when centralized catalog is absent or not yet populated
      }
    })();

    void refreshCacheStats();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [refreshCacheStats]);

  // Persist user edits to homologation table
  useEffect(() => {
    try {
      window.localStorage.setItem(
        HOMOLOGATION_STORAGE_KEY,
        JSON.stringify(homologationRules)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [homologationRules]);

  const intersectingEntities = useMemo(
    () => identifyIntersectingMexicanEntities(studyArea.feature),
    [studyArea.feature]
  );

  // Sync selected entities automatically with ALL intersecting entities when in auto / all-intersected mode
  useEffect(() => {
    if (
      entitySelectionMode === 'auto' ||
      entitySelectionMode === 'all-intersected'
    ) {
      if (intersectingEntities.length > 0) {
        setSelectedEntityClaves(intersectingEntities.map((e) => e.clave));
      }
    }
  }, [intersectingEntities, entitySelectionMode]);

  const setEntitySelectionMode = useCallback(
    (mode: InegiEntitySelectionMode) => {
      setEntitySelectionModeState(mode);
      if (
        (mode === 'auto' || mode === 'all-intersected') &&
        intersectingEntities.length > 0
      ) {
        setSelectedEntityClaves(intersectingEntities.map((e) => e.clave));
      }
    },
    [intersectingEntities]
  );

  const toggleSelectedEntityClave = useCallback((clave: string) => {
    setEntitySelectionModeState('manual');
    setSelectedEntityClaves((prev) =>
      prev.includes(clave) ? prev.filter((c) => c !== clave) : [...prev, clave]
    );
  }, []);

  const selectAllIntersectingEntities = useCallback(() => {
    setEntitySelectionModeState('all-intersected');
    if (intersectingEntities.length > 0) {
      setSelectedEntityClaves(intersectingEntities.map((e) => e.clave));
    }
  }, [intersectingEntities]);

  const selectedEntityClave = selectedEntityClaves[0] ?? '09';
  const setSelectedEntityClave = useCallback((clave: string) => {
    setEntitySelectionModeState('manual');
    setSelectedEntityClaves([clave]);
  }, []);

  // Resolve matching catalog entries for the active series & selected entities
  const { matchingCatalogEntriesForSelection, missingCatalogEntityNames } =
    useMemo(() => {
      const seriesEntries = externalCatalog.filter(
        (e) => e.seriesId === selectedSeriesId
      );
      if (seriesEntries.length === 0) {
        const entityMap = new Map(MEXICAN_ENTITIES.map((e) => [e.clave, e.name]));
        return {
          matchingCatalogEntriesForSelection: [] as InegiExternalCatalogEntry[],
          missingCatalogEntityNames: selectedEntityClaves
            .map((c) => entityMap.get(c))
            .filter((n): n is string => Boolean(n)),
        };
      }

      // Check for national continuum entry ('00' or unspecified entityClave)
      const nationalEntry = seriesEntries.find(
        (e) => !e.entityClave || e.entityClave === '00'
      );

      const matched: InegiExternalCatalogEntry[] = [];
      const missingNames: string[] = [];
      const entityMap = new Map(MEXICAN_ENTITIES.map((e) => [e.clave, e.name]));

      for (const clave of selectedEntityClaves) {
        const byEntity = seriesEntries.find((e) => e.entityClave === clave);
        if (byEntity) {
          matched.push(byEntity);
        } else if (!nationalEntry) {
          const name = entityMap.get(clave);
          if (name) missingNames.push(name);
        }
      }

      if (matched.length === 0 && nationalEntry) {
        matched.push(nationalEntry);
      }

      return {
        matchingCatalogEntriesForSelection: matched,
        missingCatalogEntityNames: missingNames,
      };
    }, [externalCatalog, selectedSeriesId, selectedEntityClaves]);

  const setSelectedSeriesId = useCallback(
    (id: InegiSeriesId) => {
      setSelectedSeriesIdState(id);
      setVectorError(null);
      setVectorErrorInfo(null);
      setProbeResults([]);
      if (wmsEnabled) {
        setLayerVisibility('inegi-usv-layer', true);
      }
    },
    [wmsEnabled, setLayerVisibility]
  );

  const setWmsEnabled = useCallback(
    (enabled: boolean) => {
      setWmsEnabledState(enabled);
      if (enabled) {
        setLayerVisibility('inegi-usv-layer', true);
      }
    },
    [setLayerVisibility]
  );

  const clearProbeResults = useCallback(() => {
    probeAbortRef.current?.abort();
    setProbeResults([]);
  }, []);

  const runExternalUrlProbe = useCallback(
    async (params: {
      url: string;
      format: InegiExternalVectorFormat;
      catalogEntry?: InegiExternalCatalogEntry | null;
      label?: string;
    }): Promise<ExternalUrlProbeResult> => {
      probeAbortRef.current?.abort();
      const controller = new AbortController();
      probeAbortRef.current = controller;

      setIsProbingExternal(true);
      try {
        const res = await probeExternalVectorUrl({
          url: params.url,
          expectedFormat: params.format,
          selectedSeriesId,
          catalogEntry: params.catalogEntry,
          label: params.label,
          signal: controller.signal,
        });
        setProbeResults([res]);
        return res;
      } finally {
        setIsProbingExternal(false);
      }
    },
    [selectedSeriesId]
  );

  const runSelectedCatalogProbe = useCallback(async (): Promise<
    ExternalUrlProbeResult[]
  > => {
    if (matchingCatalogEntriesForSelection.length === 0) {
      setProbeResults([]);
      return [];
    }
    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;

    setIsProbingExternal(true);
    try {
      const results: ExternalUrlProbeResult[] = [];
      for (const entry of matchingCatalogEntriesForSelection) {
        const res = await probeExternalVectorUrl({
          url: entry.url,
          expectedFormat: entry.format,
          selectedSeriesId,
          catalogEntry: entry,
          label: entry.entityName || entry.label,
          signal: controller.signal,
        });
        results.push(res);
      }
      setProbeResults(results);
      return results;
    } finally {
      setIsProbingExternal(false);
    }
  }, [matchingCatalogEntriesForSelection, selectedSeriesId]);

  // Statistics for original categories (also drives legend & filter options)
  const originalStats = useMemo(() => {
    if (!activeDataset) return null;
    return computeInegiStatistics({
      dataset: activeDataset,
      mode: 'original',
      homologationRules,
      studyAreaTotalHectares: studyArea.metrics?.areaHectares ?? null,
    });
  }, [activeDataset, homologationRules, studyArea.metrics?.areaHectares]);

  const stats = useMemo(() => {
    if (!activeDataset) return null;
    if (categoryViewMode === 'original') return originalStats;
    return computeInegiStatistics({
      dataset: activeDataset,
      mode: 'generalized',
      homologationRules,
      studyAreaTotalHectares: studyArea.metrics?.areaHectares ?? null,
    });
  }, [
    activeDataset,
    categoryViewMode,
    originalStats,
    homologationRules,
    studyArea.metrics?.areaHectares,
  ]);

  const availableOriginalCategories = useMemo<OriginalCategoryOption[]>(() => {
    if (!originalStats) return [];
    return originalStats.categories.map((c) => ({
      key: c.key,
      code: c.code,
      name: c.name,
      condition: c.condition,
      polygonCount: c.polygonCount,
      areaHectares: c.areaHectares,
      color: c.color,
    }));
  }, [originalStats]);

  // Whenever activeDataset changes, select all original categories by default
  useEffect(() => {
    if (!originalStats) {
      setActiveOriginalCategoryKeys([]);
      return;
    }
    setActiveOriginalCategoryKeys(originalStats.categories.map((c) => c.key));
  }, [activeDataset?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleOriginalCategoryKey = useCallback((key: string) => {
    setActiveOriginalCategoryKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }, []);

  const selectAllOriginalCategories = useCallback(() => {
    setActiveOriginalCategoryKeys(
      availableOriginalCategories.map((c) => c.key)
    );
  }, [availableOriginalCategories]);

  const clearOriginalCategories = useCallback(() => {
    setActiveOriginalCategoryKeys([]);
  }, []);

  const visibleFeatures = useMemo<InegiVectorFeature[]>(() => {
    if (!activeDataset) return [];
    const allowedSet = new Set(activeOriginalCategoryKeys);
    return activeDataset.features.filter((f) => {
      const key = `${f.properties.originalCode}::${f.properties.originalName}`;
      if (!allowedSet.has(key)) return false;
      if (
        conditionFilter !== 'Todas' &&
        f.properties.condition !== conditionFilter
      ) {
        return false;
      }
      return true;
    });
  }, [activeDataset, activeOriginalCategoryKeys, conditionFilter]);

  const flyToDatasetExtent = useCallback(
    (dataset: InegiVectorDataset) => {
      if (dataset.features.length === 0) return;
      try {
        const fc = turf.featureCollection(dataset.features);
        const [west, south, east, north] = turf.bbox(fc);
        const span = Math.max(0.05, east - west, north - south);
        const zoom = Math.max(5, Math.min(13, Math.round(9 - Math.log2(span))));
        dispatchMapCommand({
          type: 'fly-to',
          center: [(south + north) / 2, (west + east) / 2],
          zoom,
        });
      } catch {
        // Ignore bbox failures
      }
    },
    [dispatchMapCommand]
  );

  const cancelVectorLoad = useCallback(() => {
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    setIsLoadingVector(false);
    setVectorLoadingStatus(null);
  }, []);

  const loadArcGisVectorForActiveStudyArea = useCallback(async () => {
    if (!studyArea.feature) {
      const msg =
        'Defina primero un área de estudio en el módulo 1 para consultar solo los polígonos INEGI que intersectan el AOI.';
      setVectorError(msg);
      setVectorErrorInfo({
        category: 'query-error',
        categoryLabel: getRestErrorCategoryLabel('query-error'),
        message: msg,
      });
      return;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setIsLoadingVector(true);
    setVectorLoadingStatus('Conectando con el servicio vectorial...');
    setVectorError(null);
    setVectorErrorInfo(null);
    setSelectedFeature(null);

    try {
      const ds = await fetchArcGisInegiVector({
        seriesId: selectedSeriesId,
        studyAreaFeature: studyArea.feature,
        studyAreaName: studyArea.name,
        clipToStudyArea,
        externalCatalogFallbacks: matchingCatalogEntriesForSelection,
        missingCatalogEntityNames,
        signal: controller.signal,
        onProgress: (msg) => setVectorLoadingStatus(msg),
      });
      setRawDataset(ds);
      setActiveDataset(ds);
      setLayerVisibility('inegi-usv-layer', true);
      setIsResultsOpen(true);
      flyToDatasetExtent(ds);
      void refreshCacheStats();
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      if (err instanceof InegiArcGisRestError) {
        setVectorError(err.message);
        setVectorErrorInfo({
          category: err.category,
          categoryLabel: err.categoryLabel,
          message: err.message,
          attemptedSources: availableArcGisSources.map((s) => s.name),
        });
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'No fue posible recuperar los polígonos vectoriales de INEGI para el área de estudio.';
        setVectorError(msg);
        setVectorErrorInfo({
          category: 'service-unavailable',
          categoryLabel: getRestErrorCategoryLabel('service-unavailable'),
          message: msg,
          attemptedSources: availableArcGisSources.map((s) => s.name),
        });
      }
    } finally {
      setIsLoadingVector(false);
      setVectorLoadingStatus(null);
    }
  }, [
    studyArea.feature,
    studyArea.name,
    selectedSeriesId,
    matchingCatalogEntriesForSelection,
    missingCatalogEntityNames,
    availableArcGisSources,
    clipToStudyArea,
    setLayerVisibility,
    setIsResultsOpen,
    flyToDatasetExtent,
    refreshCacheStats,
  ]);

  const importLocalVector = useCallback(
    async (file: File) => {
      setIsLoadingVector(true);
      setVectorLoadingStatus(`Importando ${file.name}...`);
      setVectorError(null);
      setVectorErrorInfo(null);
      setSelectedFeature(null);

      try {
        const ds = await importInegiVectorFile({
          file,
          seriesId: selectedSeriesId,
          clipToStudyArea: clipToStudyArea && Boolean(studyArea.feature),
          studyAreaFeature: studyArea.feature,
          studyAreaName: studyArea.name,
        });
        setRawDataset(ds);
        setActiveDataset(ds);
        setLayerVisibility('inegi-usv-layer', true);
        setIsResultsOpen(true);
        flyToDatasetExtent(ds);
      } catch (err) {
        setVectorError(
          err instanceof Error
            ? err.message
            : 'Error al importar el archivo vectorial de vegetación.'
        );
      } finally {
        setIsLoadingVector(false);
        setVectorLoadingStatus(null);
      }
    },
    [
      selectedSeriesId,
      clipToStudyArea,
      studyArea.feature,
      studyArea.name,
      setLayerVisibility,
      setIsResultsOpen,
      flyToDatasetExtent,
    ]
  );

  const loadExternalVector = useCallback(
    async (params: {
      url: string;
      format: InegiExternalVectorFormat;
      scopeLabel: string;
      catalogEntry?: InegiExternalCatalogEntry | null;
      bypassCache?: boolean;
    }) => {
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingVector(true);
      setVectorLoadingStatus('Conectando con archivo vectorial externo...');
      setVectorError(null);
      setVectorErrorInfo(null);
      setSelectedFeature(null);

      try {
        const ds = await fetchExternalInegiVector({
          url: params.url,
          format: params.format,
          seriesId: selectedSeriesId,
          scopeLabel: params.scopeLabel,
          clipToStudyArea: clipToStudyArea && Boolean(studyArea.feature),
          studyAreaFeature: studyArea.feature,
          studyAreaName: studyArea.name,
          catalogEntry: params.catalogEntry,
          bypassCache: params.bypassCache,
          signal: controller.signal,
          onProgress: (msg) => setVectorLoadingStatus(msg),
        });
        setRawDataset(ds);
        setActiveDataset(ds);
        setLayerVisibility('inegi-usv-layer', true);
        setIsResultsOpen(true);
        flyToDatasetExtent(ds);
        void refreshCacheStats();
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        const msg =
          err instanceof Error
            ? err.message
            : 'No fue posible cargar la capa vectorial externa.';
        setVectorError(msg);
        setVectorErrorInfo({
          category: /cors/i.test(msg)
            ? 'cors-restriction'
            : /html|formato|json|shp/i.test(msg)
              ? 'unsupported-format'
              : /no devolvió polígonos|ningún polígono/i.test(msg)
                ? 'no-polygons'
                : 'service-unavailable',
          categoryLabel: /cors/i.test(msg)
            ? getRestErrorCategoryLabel('cors-restriction')
            : /html|formato|json|shp/i.test(msg)
              ? getRestErrorCategoryLabel('unsupported-format')
              : /no devolvió polígonos|ningún polígono/i.test(msg)
                ? getRestErrorCategoryLabel('no-polygons')
                : getRestErrorCategoryLabel('service-unavailable'),
          message: msg,
        });
      } finally {
        setIsLoadingVector(false);
        setVectorLoadingStatus(null);
      }
    },
    [
      selectedSeriesId,
      clipToStudyArea,
      studyArea.feature,
      studyArea.name,
      setLayerVisibility,
      setIsResultsOpen,
      flyToDatasetExtent,
      refreshCacheStats,
    ]
  );

  const loadMultiEntityCatalogVectors = useCallback(
    async (options?: {
      entries?: InegiExternalCatalogEntry[];
      bypassCache?: boolean;
    }) => {
      const targetEntries =
        options?.entries ?? matchingCatalogEntriesForSelection;
      if (targetEntries.length === 0) {
        const missingNote =
          missingCatalogEntityNames.length > 0
            ? ` Entidades sin archivo configurado para Serie ${selectedSeriesId}: ${missingCatalogEntityNames.join(
                ', '
              )}.`
            : '';
        const msg = `No hay fuentes configuradas en el catálogo JSON para la Serie ${selectedSeriesId}.${missingNote}`;
        setVectorError(msg);
        setVectorErrorInfo({
          category: 'source-not-configured',
          categoryLabel: getRestErrorCategoryLabel('source-not-configured'),
          message: msg,
        });
        return;
      }

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingVector(true);
      setVectorLoadingStatus(
        `Recuperando ${targetEntries.length} fuente(s) del catálogo para Serie ${selectedSeriesId}...`
      );
      setVectorError(null);
      setVectorErrorInfo(null);
      setSelectedFeature(null);

      try {
        const ds = await fetchMultiEntityExternalInegiVectors({
          entries: targetEntries,
          seriesId: selectedSeriesId,
          clipToStudyArea: clipToStudyArea && Boolean(studyArea.feature),
          studyAreaFeature: studyArea.feature,
          studyAreaName: studyArea.name,
          missingEntityNames: missingCatalogEntityNames,
          bypassCache: options?.bypassCache,
          signal: controller.signal,
          onProgress: (msg) => setVectorLoadingStatus(msg),
        });
        setRawDataset(ds);
        setActiveDataset(ds);
        setLayerVisibility('inegi-usv-layer', true);
        setIsResultsOpen(true);
        flyToDatasetExtent(ds);
        void refreshCacheStats();
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        const msg =
          err instanceof Error
            ? err.message
            : 'No fue posible cargar las capas multientidad desde el catálogo externo.';
        setVectorError(msg);
        setVectorErrorInfo({
          category: 'service-unavailable',
          categoryLabel: getRestErrorCategoryLabel('service-unavailable'),
          message: msg,
        });
      } finally {
        setIsLoadingVector(false);
        setVectorLoadingStatus(null);
      }
    },
    [
      matchingCatalogEntriesForSelection,
      missingCatalogEntityNames,
      selectedSeriesId,
      clipToStudyArea,
      studyArea.feature,
      studyArea.name,
      setLayerVisibility,
      setIsResultsOpen,
      flyToDatasetExtent,
      refreshCacheStats,
    ]
  );

  const applyClipToActiveStudyArea = useCallback(() => {
    if (!rawDataset) {
      setVectorError('Cargue primero una capa vectorial INEGI para recortarla.');
      return;
    }
    if (!studyArea.feature) {
      setVectorError(
        'Defina primero un área de estudio en el módulo 1 para recortar la vegetación.'
      );
      return;
    }
    setVectorError(null);
    const clipAudit = clipInegiFeaturesToStudyAreaWithAudit(
      rawDataset.features,
      studyArea.feature
    );
    const deduped = deduplicateVectorPolygons(clipAudit.clippedFeatures);
    const clipped = deduped.uniqueFeatures;
    if (clipped.length === 0) {
      setVectorError(
        'Ningún polígono de la capa cargada intersecta el área de estudio actual.'
      );
      return;
    }
    const topologyQc = computeAoiTopologyQualityReport({
      aoiFeature: studyArea.feature,
      processedFeatures: clipped,
      originalFeatures: rawDataset.originalFeaturesBeforeClip ?? rawDataset.features,
      clippedToStudyArea: true,
      audit: {
        invalidGeometryCount: rawDataset.topologyQc?.invalidGeometryCount ?? 0,
        repairedGeometryCount:
          (rawDataset.topologyQc?.repairedGeometryCount ?? 0) +
          clipAudit.componentRecoveryCount,
        discardedInvalidCount: rawDataset.topologyQc?.discardedInvalidCount ?? 0,
        duplicatePolygonCount:
          (rawDataset.topologyQc?.duplicatePolygonCount ?? 0) +
          deduped.duplicateCount,
        outsideAoiCount: clipAudit.outsideAoiCount,
        unresolvedConflictAreaHectares:
          rawDataset.topologyQc?.unresolvedConflictAreaHectares ?? 0,
        repairLog: [
          ...(rawDataset.topologyQc?.repairLog ?? []),
          ...clipAudit.repairRecords,
          ...deduped.repairRecords,
        ],
      },
    });
    setSelectedFeature(null);
    setActiveDataset({
      ...rawDataset,
      id: `clip-${Date.now()}`,
      features: clipped,
      clippedToStudyArea: true,
      studyAreaName: studyArea.name,
      scopeLabel: `Recortado a: ${studyArea.name}`,
      loadedAt: new Date().toISOString(),
      originalFeaturesBeforeClip:
        rawDataset.originalFeaturesBeforeClip ?? rawDataset.features,
      topologyQc,
    });
    setIsResultsOpen(true);
  }, [rawDataset, studyArea.feature, studyArea.name, setIsResultsOpen]);

  const clearVectorDataset = useCallback(() => {
    setRawDataset(null);
    setActiveDataset(null);
    setSelectedFeature(null);
    setVectorError(null);
    setVectorErrorInfo(null);
    setTopologyDiagnostics(DEFAULT_TOPOLOGY_DIAGNOSTICS_STATE);
  }, []);

  const loadCatalogManifest = useCallback(async (manifestUrl: string) => {
    setIsLoadingCatalog(true);
    setCatalogError(null);
    try {
      const entries = await fetchExternalCatalogManifest(manifestUrl);
      setExternalCatalog(entries);
      setCatalogSourceLabel(manifestUrl.trim());
    } catch (err) {
      setCatalogError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el manifiesto del catálogo externo.'
      );
    } finally {
      setIsLoadingCatalog(false);
    }
  }, []);

  const importCatalogJsonText = useCallback(
    (
      jsonText: string,
      sourceLabel: string
    ): { ok: boolean; count: number; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as unknown;
        const entries = parseExternalCatalogPayload(parsed, {
          allowEmpty: false,
        });
        setExternalCatalog(entries);
        setCatalogSourceLabel(sourceLabel);
        setCatalogError(null);
        return { ok: true, count: entries.length };
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo leer el archivo JSON del catálogo.';
        setCatalogError(msg);
        return { ok: false, count: 0, error: msg };
      }
    },
    []
  );

  const updateHomologationRule = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<
          HomologationRule,
          'originalCode' | 'originalName' | 'generalizedGroupId' | 'seriesEquivalenceNote'
        >
      >
    ) => {
      setHomologationRules((prev) =>
        prev.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule))
      );
    },
    []
  );

  const addHomologationRule = useCallback(
    (rule: {
      originalCode: string;
      originalName: string;
      generalizedGroupId: InegiGeneralizedGroupId;
      seriesEquivalenceNote: string;
    }) => {
      const newRule: HomologationRule = {
        id: `custom-${Date.now()}`,
        originalCode: rule.originalCode.trim().toUpperCase(),
        originalName: rule.originalName.trim(),
        generalizedGroupId: rule.generalizedGroupId,
        seriesEquivalenceNote: rule.seriesEquivalenceNote.trim(),
        isCustom: true,
      };
      setHomologationRules((prev) => [newRule, ...prev]);
    },
    []
  );

  const deleteHomologationRule = useCallback((id: string) => {
    setHomologationRules((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const resetHomologationRules = useCallback(() => {
    setHomologationRules(DEFAULT_HOMOLOGATION_RULES);
  }, []);

  const importHomologationRulesJson = useCallback(
    (jsonText: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          return {
            ok: false,
            error: 'El archivo JSON debe contener una lista no vacía de reglas.',
          };
        }
        const sanitized: HomologationRule[] = [];
        for (let i = 0; i < parsed.length; i++) {
          const item = parsed[i] as Record<string, unknown>;
          if (
            typeof item.originalCode === 'string' &&
            typeof item.originalName === 'string' &&
            typeof item.generalizedGroupId === 'string'
          ) {
            sanitized.push({
              id: typeof item.id === 'string' ? item.id : `imp-${i}`,
              originalCode: item.originalCode.trim().toUpperCase(),
              originalName: item.originalName.trim(),
              generalizedGroupId:
                item.generalizedGroupId as InegiGeneralizedGroupId,
              seriesEquivalenceNote:
                typeof item.seriesEquivalenceNote === 'string'
                  ? item.seriesEquivalenceNote
                  : '',
              isCustom: true,
            });
          }
        }
        if (sanitized.length === 0) {
          return {
            ok: false,
            error:
              'Ninguna regla contenía los campos requeridos (originalCode, originalName, generalizedGroupId).',
          };
        }
        setHomologationRules(sanitized);
        return { ok: true };
      } catch {
        return { ok: false, error: 'JSON inválido en la tabla de homologación.' };
      }
    },
    []
  );

  void INEGI_SERIES_MAP;

  const value = useMemo<MexicoVegetationContextValue>(
    () => ({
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
      selectedEntityClave,
      setSelectedEntityClave,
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
      refreshCacheStats,
      clearExternalCache,
      availableArcGisSources,
      rawDataset,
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
      selectedFeature,
      setSelectedFeature,
      stats,
      topologyDiagnostics,
      setTopologyDiagnosticsEnabled,
      toggleTopologyDiagnosticLayer,
      homologationRules,
      updateHomologationRule,
      addHomologationRule,
      deleteHomologationRule,
      resetHomologationRules,
      importHomologationRulesJson,
    }),
    [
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
      selectedEntityClave,
      setSelectedEntityClave,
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
      refreshCacheStats,
      clearExternalCache,
      availableArcGisSources,
      rawDataset,
      activeDataset,
      isLoadingVector,
      vectorLoadingStatus,
      vectorError,
      vectorErrorInfo,
      clipToStudyArea,
      loadArcGisVectorForActiveStudyArea,
      cancelVectorLoad,
      importLocalVector,
      loadExternalVector,
      loadMultiEntityCatalogVectors,
      applyClipToActiveStudyArea,
      clearVectorDataset,
      categoryViewMode,
      availableOriginalCategories,
      activeOriginalCategoryKeys,
      toggleOriginalCategoryKey,
      selectAllOriginalCategories,
      clearOriginalCategories,
      conditionFilter,
      visibleFeatures,
      selectedFeature,
      stats,
      topologyDiagnostics,
      setTopologyDiagnosticsEnabled,
      toggleTopologyDiagnosticLayer,
      homologationRules,
      updateHomologationRule,
      addHomologationRule,
      deleteHomologationRule,
      resetHomologationRules,
      importHomologationRulesJson,
    ]
  );

  return (
    <MexicoVegetationContext.Provider value={value}>
      {children}
    </MexicoVegetationContext.Provider>
  );
}

export function useMexicoVegetation(): MexicoVegetationContextValue {
  const ctx = useContext(MexicoVegetationContext);
  if (!ctx) {
    throw new Error(
      'useMexicoVegetation must be used within a MexicoVegetationProvider'
    );
  }
  return ctx;
}
