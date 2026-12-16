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
  INEGI_SERIES_MAP,
  MEXICAN_ENTITIES,
} from '../config/inegiCatalog';
import {
  clipInegiFeaturesToStudyArea,
  computeInegiStatistics,
  fetchExternalCatalogManifest,
  fetchExternalInegiVector,
  identifyIntersectingMexicanEntities,
  importInegiVectorFile,
} from '../services/inegiVegetation';
import type {
  HomologationRule,
  InegiAnalysisStats,
  InegiCondition,
  InegiExternalCatalogEntry,
  InegiGeneralizedGroupId,
  InegiSeriesId,
  InegiVectorDataset,
  InegiVectorFeature,
  MexicanEntityMeta,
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

  // Spatial organization: intersecting Mexican entities + selected entity partition
  intersectingEntities: MexicanEntityMeta[];
  selectedEntityClave: string;
  setSelectedEntityClave: (clave: string) => void;

  // External repository / catalog manifest
  externalCatalog: InegiExternalCatalogEntry[];
  isLoadingCatalog: boolean;
  catalogError: string | null;
  loadCatalogManifest: (manifestUrl: string) => Promise<void>;

  // Vector dataset (from external FlatGeobuf/GeoJSON or direct local GeoJSON/Shapefile ZIP)
  rawDataset: InegiVectorDataset | null; // Unclipped source copy when available
  activeDataset: InegiVectorDataset | null; // Current working dataset (clipped or full)
  isLoadingVector: boolean;
  vectorError: string | null;
  clipToStudyArea: boolean;
  setClipToStudyArea: (clip: boolean) => void;
  importLocalVector: (file: File) => Promise<void>;
  loadExternalVector: (params: {
    url: string;
    format: 'fgb' | 'geojson';
    scopeLabel: string;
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
  const [selectedEntityClave, setSelectedEntityClave] = useState<string>('09');

  const [externalCatalog, setExternalCatalog] = useState<
    InegiExternalCatalogEntry[]
  >([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [rawDataset, setRawDataset] = useState<InegiVectorDataset | null>(null);
  const [activeDataset, setActiveDataset] =
    useState<InegiVectorDataset | null>(null);
  const [isLoadingVector, setIsLoadingVector] = useState(false);
  const [vectorError, setVectorError] = useState<string | null>(null);
  const [clipToStudyArea, setClipToStudyArea] = useState(true);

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

  const [homologationRules, setHomologationRules] = useState<HomologationRule[]>(
    () => loadStoredHomologationRules()
  );

  const fetchAbortRef = useRef<AbortController | null>(null);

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

  // Keep selected entity synced to the first intersecting entity when AOI changes
  useEffect(() => {
    if (intersectingEntities.length > 0) {
      setSelectedEntityClave((prev) =>
        intersectingEntities.some((e) => e.clave === prev)
          ? prev
          : intersectingEntities[0].clave
      );
    }
  }, [intersectingEntities]);

  const setSelectedSeriesId = useCallback(
    (id: InegiSeriesId) => {
      setSelectedSeriesIdState(id);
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

  const importLocalVector = useCallback(
    async (file: File) => {
      setIsLoadingVector(true);
      setVectorError(null);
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
      format: 'fgb' | 'geojson';
      scopeLabel: string;
    }) => {
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingVector(true);
      setVectorError(null);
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
          signal: controller.signal,
        });
        setRawDataset(ds);
        setActiveDataset(ds);
        setLayerVisibility('inegi-usv-layer', true);
        setIsResultsOpen(true);
        flyToDatasetExtent(ds);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setVectorError(
          err instanceof Error
            ? err.message
            : 'No fue posible cargar la capa vectorial externa.'
        );
      } finally {
        setIsLoadingVector(false);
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
    const clipped = clipInegiFeaturesToStudyArea(
      rawDataset.features,
      studyArea.feature
    );
    if (clipped.length === 0) {
      setVectorError(
        'Ningún polígono de la capa cargada intersecta el área de estudio actual.'
      );
      return;
    }
    setSelectedFeature(null);
    setActiveDataset({
      ...rawDataset,
      id: `clip-${Date.now()}`,
      features: clipped,
      clippedToStudyArea: true,
      studyAreaName: studyArea.name,
      scopeLabel: `Recortado a: ${studyArea.name}`,
      loadedAt: new Date().toISOString(),
    });
    setIsResultsOpen(true);
  }, [rawDataset, studyArea.feature, studyArea.name, setIsResultsOpen]);

  const clearVectorDataset = useCallback(() => {
    setRawDataset(null);
    setActiveDataset(null);
    setSelectedFeature(null);
    setVectorError(null);
  }, []);

  const loadCatalogManifest = useCallback(async (manifestUrl: string) => {
    setIsLoadingCatalog(true);
    setCatalogError(null);
    try {
      const entries = await fetchExternalCatalogManifest(manifestUrl);
      setExternalCatalog(entries);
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

  // Silence unused import warning cleanly while keeping entity lookup handy
  void INEGI_SERIES_MAP;
  void MEXICAN_ENTITIES;

  const value = useMemo<MexicoVegetationContextValue>(
    () => ({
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
      rawDataset,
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
      selectedFeature,
      setSelectedFeature,
      stats,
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
      selectedEntityClave,
      externalCatalog,
      isLoadingCatalog,
      catalogError,
      loadCatalogManifest,
      rawDataset,
      activeDataset,
      isLoadingVector,
      vectorError,
      clipToStudyArea,
      importLocalVector,
      loadExternalVector,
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
