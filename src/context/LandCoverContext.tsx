import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ESA_WORLDCOVER_CLASSES,
  ESRI_S2_CLASSES,
} from '../config/landcoverClasses';
import {
  computeEsriAreaStatistics,
  fetchEsriServiceMetadata,
  identifyEsriPoint,
} from '../services/esriLandCover';
import {
  identifyIntersectingWorldCoverTiles,
  identifyWorldCoverPoint,
  loadWorldCoverForStudyArea,
} from '../services/esaWorldCover';
import {
  computeLocalGeoTiffStatistics,
  identifyLocalGeoTiffPoint,
  loadLocalCategoricalGeoTiff,
} from '../services/localGeoTiff';
import type {
  CategoricalRasterBuffer,
  EsriServiceMetadata,
  EsriYearCatalogItem,
  LandCoverClassDef,
  LandCoverPointQueryResult,
  LandCoverSourceId,
  LandCoverSourceId as SourceId,
  LandCoverStatsResult,
  RenderedRasterOverlay,
  WorldCoverTileInfo,
  WorldCoverYear,
} from '../types/landcover';
import { renderCategoricalBufferToOverlay } from '../utils/rasterRender';
import { useGeoCover } from './GeoCoverContext';

interface LandCoverContextValue {
  // Active source & year selection
  activeSource: LandCoverSourceId;
  setActiveSource: (source: LandCoverSourceId) => void;

  // Source 1: Esri Sentinel-2 10m Land Cover
  esriMetadata: EsriServiceMetadata | null;
  esriMetadataLoading: boolean;
  esriMetadataError: string | null;
  reloadEsriMetadata: () => Promise<void>;
  esriSelectedYear: number | null;
  setEsriSelectedYear: (year: number) => void;
  activeEsriYearItem: EsriYearCatalogItem | null;

  // Source 2: ESA WorldCover COG
  worldCoverYear: WorldCoverYear;
  setWorldCoverYear: (year: WorldCoverYear) => void;
  worldCoverTiles: WorldCoverTileInfo[];
  worldCoverBuffer: CategoricalRasterBuffer | null;
  worldCoverLoading: boolean;
  worldCoverError: string | null;
  loadWorldCoverForActiveStudyArea: () => Promise<void>;

  // Source 3: Local GeoTIFF alternative
  localBuffer: CategoricalRasterBuffer | null;
  localSchemeLabel: string | null;
  localNativeDims: { width: number; height: number } | null;
  localLoading: boolean;
  localError: string | null;
  importLocalGeoTiff: (file: File) => Promise<void>;
  clearLocalGeoTiff: () => void;

  // Active legend & class filtering
  activeClasses: LandCoverClassDef[];
  selectedClassCodes: number[];
  toggleClassCode: (code: number) => void;
  selectAllClasses: () => void;
  clearSelectedClasses: () => void;

  // Rendered client-side overlay (for ESA WorldCover COG & Local GeoTIFF)
  activeRasterOverlay: RenderedRasterOverlay | null;

  // Point category identification
  pointQueryResult: LandCoverPointQueryResult | null;
  isQueryingPoint: boolean;
  pointQueryError: string | null;
  queryPointCategory: (lat: number, lng: number) => Promise<void>;
  clearPointQuery: () => void;

  // Categorical surface statistics
  statsResult: LandCoverStatsResult | null;
  isComputingStats: boolean;
  statsError: string | null;
  computeAreaStatistics: () => Promise<void>;
}

const LandCoverContext = createContext<LandCoverContextValue | null>(null);

export function LandCoverProvider({ children }: { children: React.ReactNode }) {
  const {
    activeModuleId,
    studyArea,
    setLayerVisibility,
    setIsResultsOpen,
    dispatchMapCommand,
  } = useGeoCover();

  const [activeSource, setActiveSourceState] = useState<SourceId>('esri-s2');

  // Source 1: Esri Sentinel-2 10m
  const [esriMetadata, setEsriMetadata] = useState<EsriServiceMetadata | null>(
    null
  );
  const [esriMetadataLoading, setEsriMetadataLoading] = useState(false);
  const [esriMetadataError, setEsriMetadataError] = useState<string | null>(
    null
  );
  const [esriSelectedYear, setEsriSelectedYearState] = useState<number | null>(
    null
  );
  const [esriSelectedCodes, setEsriSelectedCodes] = useState<number[]>(() =>
    ESRI_S2_CLASSES.map((c) => c.code)
  );

  // Source 2: ESA WorldCover COG
  const [worldCoverYear, setWorldCoverYearState] =
    useState<WorldCoverYear>(2021);
  const [worldCoverTiles, setWorldCoverTiles] = useState<WorldCoverTileInfo[]>(
    []
  );
  const [worldCoverBuffer, setWorldCoverBuffer] =
    useState<CategoricalRasterBuffer | null>(null);
  const [worldCoverLoading, setWorldCoverLoading] = useState(false);
  const [worldCoverError, setWorldCoverError] = useState<string | null>(null);
  const [worldCoverSelectedCodes, setWorldCoverSelectedCodes] = useState<
    number[]
  >(() => ESA_WORLDCOVER_CLASSES.map((c) => c.code));

  // Source 3: Local GeoTIFF
  const [localBuffer, setLocalBuffer] =
    useState<CategoricalRasterBuffer | null>(null);
  const [localSchemeLabel, setLocalSchemeLabel] = useState<string | null>(null);
  const [localNativeDims, setLocalNativeDims] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSelectedCodes, setLocalSelectedCodes] = useState<number[]>([]);

  // Shared analysis results
  const [pointQueryResult, setPointQueryResult] =
    useState<LandCoverPointQueryResult | null>(null);
  const [isQueryingPoint, setIsQueryingPoint] = useState(false);
  const [pointQueryError, setPointQueryError] = useState<string | null>(null);

  const [statsResult, setStatsResult] = useState<LandCoverStatsResult | null>(
    null
  );
  const [isComputingStats, setIsComputingStats] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const esriAbortRef = useRef<AbortController | null>(null);
  const cogAbortRef = useRef<AbortController | null>(null);
  const statsAbortRef = useRef<AbortController | null>(null);
  const pointAbortRef = useRef<AbortController | null>(null);

  const reloadEsriMetadata = useCallback(async () => {
    esriAbortRef.current?.abort();
    const controller = new AbortController();
    esriAbortRef.current = controller;

    setEsriMetadataLoading(true);
    setEsriMetadataError(null);

    try {
      const meta = await fetchEsriServiceMetadata(controller.signal);
      setEsriMetadata(meta);
      setEsriSelectedYearState((prev) => {
        if (prev && meta.availableYears.some((y) => y.year === prev)) {
          return prev;
        }
        return meta.availableYears[meta.availableYears.length - 1]?.year ?? null;
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setEsriMetadataError(
        err instanceof Error
          ? err.message
          : 'No fue posible consultar los metadatos del servicio Esri Sentinel-2.'
      );
    } finally {
      setEsriMetadataLoading(false);
    }
  }, []);

  // Load Esri metadata automatically on first entry into Module 3
  useEffect(() => {
    if (
      activeModuleId === 'global-landcover' &&
      !esriMetadata &&
      !esriMetadataLoading &&
      !esriMetadataError
    ) {
      void reloadEsriMetadata();
    }
  }, [
    activeModuleId,
    esriMetadata,
    esriMetadataLoading,
    esriMetadataError,
    reloadEsriMetadata,
  ]);

  // Automatically identify intersecting ESA WorldCover 3x3 tiles when AOI or year changes
  useEffect(() => {
    if (!studyArea.feature) {
      setWorldCoverTiles([]);
      return;
    }
    const tiles = identifyIntersectingWorldCoverTiles(
      studyArea.feature,
      worldCoverYear
    );
    setWorldCoverTiles(tiles);
  }, [studyArea.feature, worldCoverYear]);

  // Invalidate stale WorldCover COG buffer when study area or year changes
  useEffect(() => {
    setWorldCoverBuffer(null);
    setWorldCoverError(null);
  }, [studyArea.updatedAt, worldCoverYear]);

  const setActiveSource = useCallback((source: LandCoverSourceId) => {
    setActiveSourceState(source);
    setStatsError(null);
    setPointQueryError(null);
  }, []);

  const setEsriSelectedYear = useCallback((year: number) => {
    setEsriSelectedYearState(year);
    setStatsError(null);
  }, []);

  const setWorldCoverYear = useCallback((year: WorldCoverYear) => {
    setWorldCoverYearState(year);
    setWorldCoverError(null);
    setStatsError(null);
  }, []);

  const activeEsriYearItem = useMemo<EsriYearCatalogItem | null>(() => {
    if (!esriMetadata || !esriSelectedYear) return null;
    return (
      esriMetadata.availableYears.find((y) => y.year === esriSelectedYear) ??
      null
    );
  }, [esriMetadata, esriSelectedYear]);

  const activeClasses = useMemo<LandCoverClassDef[]>(() => {
    if (activeSource === 'esri-s2') return ESRI_S2_CLASSES;
    if (activeSource === 'esa-worldcover') return ESA_WORLDCOVER_CLASSES;
    return localBuffer?.classes ?? [];
  }, [activeSource, localBuffer]);

  const selectedClassCodes = useMemo<number[]>(() => {
    if (activeSource === 'esri-s2') return esriSelectedCodes;
    if (activeSource === 'esa-worldcover') return worldCoverSelectedCodes;
    return localSelectedCodes;
  }, [
    activeSource,
    esriSelectedCodes,
    worldCoverSelectedCodes,
    localSelectedCodes,
  ]);

  const toggleClassCode = useCallback(
    (code: number) => {
      const updater = (prev: number[]) =>
        prev.includes(code)
          ? prev.filter((c) => c !== code)
          : [...prev, code];

      if (activeSource === 'esri-s2') {
        setEsriSelectedCodes(updater);
      } else if (activeSource === 'esa-worldcover') {
        setWorldCoverSelectedCodes(updater);
      } else {
        setLocalSelectedCodes(updater);
      }
    },
    [activeSource]
  );

  const selectAllClasses = useCallback(() => {
    if (activeSource === 'esri-s2') {
      setEsriSelectedCodes(ESRI_S2_CLASSES.map((c) => c.code));
    } else if (activeSource === 'esa-worldcover') {
      setWorldCoverSelectedCodes(ESA_WORLDCOVER_CLASSES.map((c) => c.code));
    } else if (localBuffer) {
      setLocalSelectedCodes(localBuffer.classes.map((c) => c.code));
    }
  }, [activeSource, localBuffer]);

  const clearSelectedClasses = useCallback(() => {
    if (activeSource === 'esri-s2') {
      setEsriSelectedCodes([]);
    } else if (activeSource === 'esa-worldcover') {
      setWorldCoverSelectedCodes([]);
    } else {
      setLocalSelectedCodes([]);
    }
  }, [activeSource]);

  // Re-render client-side canvas overlay instantaneously when class filters or buffer change
  const activeRasterOverlay = useMemo<RenderedRasterOverlay | null>(() => {
    if (activeSource === 'esa-worldcover' && worldCoverBuffer) {
      return renderCategoricalBufferToOverlay(
        worldCoverBuffer,
        worldCoverSelectedCodes
      );
    }
    if (activeSource === 'local-geotiff' && localBuffer) {
      return renderCategoricalBufferToOverlay(localBuffer, localSelectedCodes);
    }
    return null;
  }, [
    activeSource,
    worldCoverBuffer,
    worldCoverSelectedCodes,
    localBuffer,
    localSelectedCodes,
  ]);

  const loadWorldCoverForActiveStudyArea = useCallback(async () => {
    if (!studyArea.feature || !studyArea.metrics) {
      setWorldCoverError(
        'Defina primero un área de estudio en el módulo 1 para identificar y leer únicamente los mosaicos COG que la intersectan.'
      );
      return;
    }

    cogAbortRef.current?.abort();
    const controller = new AbortController();
    cogAbortRef.current = controller;

    setWorldCoverLoading(true);
    setWorldCoverError(null);
    setStatsError(null);

    try {
      const { buffer, stats, tiles } = await loadWorldCoverForStudyArea({
        feature: studyArea.feature,
        studyAreaName: studyArea.name,
        year: worldCoverYear,
        totalGeodeticHa: studyArea.metrics.areaHectares,
        totalGeodeticSqKm: studyArea.metrics.areaSqKm,
        signal: controller.signal,
      });

      setWorldCoverTiles(tiles);
      setWorldCoverBuffer(buffer);
      setStatsResult(stats);
      setLayerVisibility('global-lc-layer', true);
      setIsResultsOpen(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setWorldCoverError(
        err instanceof Error
          ? err.message
          : 'No fue posible recuperar la ventana COG de ESA WorldCover.'
      );
    } finally {
      setWorldCoverLoading(false);
    }
  }, [
    studyArea.feature,
    studyArea.metrics,
    studyArea.name,
    worldCoverYear,
    setLayerVisibility,
    setIsResultsOpen,
  ]);

  const importLocalGeoTiff = useCallback(
    async (file: File) => {
      setLocalLoading(true);
      setLocalError(null);
      setStatsError(null);

      try {
        const { buffer, schemeLabel, nativeWidth, nativeHeight } =
          await loadLocalCategoricalGeoTiff(file);

        setLocalBuffer(buffer);
        setLocalSchemeLabel(schemeLabel);
        setLocalNativeDims({ width: nativeWidth, height: nativeHeight });
        setLocalSelectedCodes(buffer.classes.map((c) => c.code));
        setActiveSourceState('local-geotiff');
        setLayerVisibility('global-lc-layer', true);

        const stats = computeLocalGeoTiffStatistics({
          buffer,
          studyAreaFeature: studyArea.feature,
          studyAreaName: studyArea.name,
          studyAreaHa: studyArea.metrics?.areaHectares ?? null,
          studyAreaSqKm: studyArea.metrics?.areaSqKm ?? null,
        });
        setStatsResult(stats);
        setIsResultsOpen(true);

        const [west, south, east, north] = buffer.bbox;
        dispatchMapCommand({
          type: 'fly-to',
          center: [(south + north) / 2, (west + east) / 2],
          zoom: Math.max(6, Math.min(12, Math.round(9 - Math.log2(Math.max(0.05, east - west))))),
        });
      } catch (err) {
        setLocalError(
          err instanceof Error
            ? err.message
            : 'Error al leer el archivo GeoTIFF local.'
        );
      } finally {
        setLocalLoading(false);
      }
    },
    [
      studyArea.feature,
      studyArea.name,
      studyArea.metrics,
      setLayerVisibility,
      setIsResultsOpen,
      dispatchMapCommand,
    ]
  );

  const clearLocalGeoTiff = useCallback(() => {
    setLocalBuffer(null);
    setLocalSchemeLabel(null);
    setLocalNativeDims(null);
    setLocalSelectedCodes([]);
    setLocalError(null);
    if (statsResult?.source === 'local-geotiff') {
      setStatsResult(null);
    }
  }, [statsResult?.source]);

  const queryPointCategory = useCallback(
    async (lat: number, lng: number) => {
      pointAbortRef.current?.abort();
      const controller = new AbortController();
      pointAbortRef.current = controller;

      setIsQueryingPoint(true);
      setPointQueryError(null);
      setIsResultsOpen(true);

      try {
        if (activeSource === 'esri-s2') {
          if (!esriMetadata || !activeEsriYearItem) {
            throw new Error(
              'Los metadatos de Esri Sentinel-2 aún no están disponibles. Recargue el servicio o seleccione otra fuente.'
            );
          }
          const res = await identifyEsriPoint({
            lat,
            lng,
            yearItem: activeEsriYearItem,
            attribution: esriMetadata.copyrightText,
            signal: controller.signal,
          });
          setPointQueryResult(res);
          return;
        }

        if (activeSource === 'esa-worldcover') {
          const res = await identifyWorldCoverPoint({
            lat,
            lng,
            year: worldCoverYear,
            signal: controller.signal,
          });
          setPointQueryResult(res);
          return;
        }

        if (activeSource === 'local-geotiff') {
          if (!localBuffer) {
            throw new Error(
              'Primero importe un archivo GeoTIFF categórico local para consultar categorías puntuales.'
            );
          }
          const res = identifyLocalGeoTiffPoint(localBuffer, lat, lng);
          setPointQueryResult(res);
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setPointQueryError(
          err instanceof Error
            ? err.message
            : 'No se pudo identificar la categoría de cobertura terrestre en ese punto.'
        );
      } finally {
        setIsQueryingPoint(false);
      }
    },
    [
      activeSource,
      esriMetadata,
      activeEsriYearItem,
      worldCoverYear,
      localBuffer,
      setIsResultsOpen,
    ]
  );

  const clearPointQuery = useCallback(() => {
    setPointQueryResult(null);
    setPointQueryError(null);
  }, []);

  const computeAreaStatistics = useCallback(async () => {
    statsAbortRef.current?.abort();
    const controller = new AbortController();
    statsAbortRef.current = controller;

    setStatsError(null);

    if (activeSource === 'esa-worldcover') {
      await loadWorldCoverForActiveStudyArea();
      return;
    }

    if (activeSource === 'local-geotiff') {
      if (!localBuffer) {
        setStatsError('Importe primero un archivo GeoTIFF categórico local.');
        return;
      }
      setIsComputingStats(true);
      try {
        const stats = computeLocalGeoTiffStatistics({
          buffer: localBuffer,
          studyAreaFeature: studyArea.feature,
          studyAreaName: studyArea.name,
          studyAreaHa: studyArea.metrics?.areaHectares ?? null,
          studyAreaSqKm: studyArea.metrics?.areaSqKm ?? null,
        });
        setStatsResult(stats);
        setIsResultsOpen(true);
      } catch (err) {
        setStatsError(
          err instanceof Error
            ? err.message
            : 'No fue posible calcular estadísticas desde el GeoTIFF local.'
        );
      } finally {
        setIsComputingStats(false);
      }
      return;
    }

    // Esri Sentinel-2 10m ImageServer computeStatisticsHistograms
    if (!studyArea.feature || !studyArea.metrics) {
      setStatsError(
        'Defina primero un área de estudio en el módulo 1 para calcular superficies categóricas.'
      );
      return;
    }

    if (!esriMetadata || !activeEsriYearItem) {
      setStatsError(
        'Los metadatos de Esri Sentinel-2 aún no están disponibles. Recargue los metadatos o utilice ESA WorldCover / GeoTIFF local.'
      );
      return;
    }

    if (!esriMetadata.supportsStatistics) {
      setStatsError(
        'El servicio informó que no admite cálculo estadístico en este momento.'
      );
      return;
    }

    setIsComputingStats(true);
    try {
      const stats = await computeEsriAreaStatistics({
        feature: studyArea.feature,
        bbox: studyArea.metrics.bbox,
        studyAreaName: studyArea.name,
        totalGeodeticHa: studyArea.metrics.areaHectares,
        totalGeodeticSqKm: studyArea.metrics.areaSqKm,
        yearItem: activeEsriYearItem,
        attribution: esriMetadata.copyrightText,
        signal: controller.signal,
      });
      setStatsResult(stats);
      setLayerVisibility('global-lc-layer', true);
      setIsResultsOpen(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setStatsError(
        err instanceof Error
          ? err.message
          : 'Error al calcular estadísticas categóricas desde el ImageServer de Esri.'
      );
    } finally {
      setIsComputingStats(false);
    }
  }, [
    activeSource,
    loadWorldCoverForActiveStudyArea,
    localBuffer,
    studyArea.feature,
    studyArea.metrics,
    studyArea.name,
    esriMetadata,
    activeEsriYearItem,
    setLayerVisibility,
    setIsResultsOpen,
  ]);

  const value = useMemo<LandCoverContextValue>(
    () => ({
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
      activeRasterOverlay,
      pointQueryResult,
      isQueryingPoint,
      pointQueryError,
      queryPointCategory,
      clearPointQuery,
      statsResult,
      isComputingStats,
      statsError,
      computeAreaStatistics,
    }),
    [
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
      activeRasterOverlay,
      pointQueryResult,
      isQueryingPoint,
      pointQueryError,
      queryPointCategory,
      clearPointQuery,
      statsResult,
      isComputingStats,
      statsError,
      computeAreaStatistics,
    ]
  );

  return (
    <LandCoverContext.Provider value={value}>
      {children}
    </LandCoverContext.Provider>
  );
}

export function useLandCover(): LandCoverContextValue {
  const ctx = useContext(LandCoverContext);
  if (!ctx) {
    throw new Error('useLandCover must be used within a LandCoverProvider');
  }
  return ctx;
}
