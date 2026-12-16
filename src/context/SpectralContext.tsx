import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getMonthDateRange, MONTHS_ES } from '../config/dynamicWorld';
import { SPECTRAL_SEASONS } from '../config/spectralIndices';
import { generateSentinel2SpectralGeeScript } from '../services/spectralGeeScript';
import {
  checkSentinel2StacAvailability,
  computeSpectralAreaStats,
  computeSpectralDateComparison,
  computeSpectralZonalStatsFromInegi,
  computeSpectralZonalStatsFromRaster,
  fetchSentinel2StacComposite,
  inspectSpectralPoint,
  loadLocalSpectralGeoTiff,
  querySpectralGeeBackendAvailability,
  renderSpectralLayerOverlay,
  requestSpectralGeeBackendComposite,
} from '../services/spectralIndices';
import type {
  SingleDateSpectralIndexId,
  SpectralAreaStats,
  SpectralAvailabilityInfo,
  SpectralComparisonResult,
  SpectralCompositeReducer,
  SpectralIndexId,
  SpectralPointQuery,
  SpectralQueryConfig,
  SpectralRasterLayer,
  SpectralRenderedOverlay,
  SpectralSeasonId,
  SpectralSourceMode,
  SpectralTemporalMode,
  SpectralTemporalProfilePoint,
  SpectralZonalStatsResult,
} from '../types/spectral';
import { createFloat32GeoTiffBlob } from '../utils/geotiffWriter';
import { useAnalysis } from './AnalysisContext';
import { useGeoCover } from './GeoCoverContext';
import { useMexicoVegetation } from './MexicoVegetationContext';

export interface SpectralZonalSourceOption {
  id: string;
  label: string;
  kind: 'inegi-vector' | 'raster-snapshot';
}

interface SpectralContextValue {
  // Source & GEE authorized backend config (ephemeral in-memory token only)
  sourceMode: SpectralSourceMode;
  setSourceMode: (mode: SpectralSourceMode) => void;
  geeBackendUrl: string;
  setGeeBackendUrl: (url: string) => void;
  geeSessionToken: string;
  setGeeSessionToken: (token: string) => void;

  // Query configuration
  query: SpectralQueryConfig;
  setIndexId: (id: SpectralIndexId) => void;
  setTemporalMode: (mode: SpectralTemporalMode) => void;
  setYear: (year: number) => void;
  setMonth: (month: number) => void;
  setSeason: (season: SpectralSeasonId) => void;
  setDateRange: (startDate: string, endDate: string) => void;
  setPrePeriod: (p: { label: string; startDate: string; endDate: string }) => void;
  setPostPeriod: (p: { label: string; startDate: string; endDate: string }) => void;
  setCompositeReducer: (r: SpectralCompositeReducer) => void;
  setCloudScoreThreshold: (v: number) => void;
  setMaxSceneCloudPct: (v: number) => void;
  resolvedPeriod: { label: string; startDate: string; endDate: string };

  // Availability & processing actions
  availability: SpectralAvailabilityInfo | null;
  isCheckingAvailability: boolean;
  isProcessing: boolean;
  progressText: string | null;
  errorMessage: string | null;
  checkAvailability: () => Promise<void>;
  computeComposite: () => Promise<void>;
  buildSeasonalTemporalProfile: () => Promise<void>;
  importLocalRaster: (params: {
    file: File;
    mode: 'single-index' | 'multiband-s2';
    convertDn: boolean;
    periodLabel?: string;
    periodStart?: string;
    periodEnd?: string;
  }) => Promise<void>;

  // Loaded spectral layers & active selection
  spectralLayers: SpectralRasterLayer[];
  activeLayerId: string | null;
  setActiveLayerId: (id: string | null) => void;
  activeLayer: SpectralRasterLayer | null;
  removeSpectralLayer: (id: string) => void;

  // Derived stats, map overlay, point query
  activeStats: SpectralAreaStats | null;
  activeOverlay: SpectralRenderedOverlay | null;
  pointQuery: SpectralPointQuery | null;
  inspectPointAt: (lat: number, lng: number) => void;
  clearPointQuery: () => void;

  // Temporal profile across loaded layers of the active index
  temporalProfile: SpectralTemporalProfilePoint[];

  // Two-date comparison (including dNBR = NBR_pre - NBR_post)
  comparePreId: string | null;
  setComparePreId: (id: string | null) => void;
  comparePostId: string | null;
  setComparePostId: (id: string | null) => void;
  comparisonResult: SpectralComparisonResult | null;
  runTwoDateComparison: () => void;

  // Zonal statistics by vegetation type (INEGI USyV or active categorical raster)
  zonalSourceOptions: SpectralZonalSourceOption[];
  selectedZonalSourceId: string | null;
  setSelectedZonalSourceId: (id: string | null) => void;
  zonalStats: SpectralZonalStatsResult | null;

  // Downloads & GEE Script
  downloadActiveGeoTiff: () => void;
  geeScript: string;
}

const SpectralContext = createContext<SpectralContextValue | null>(null);

const INITIAL_QUERY: SpectralQueryConfig = {
  indexId: 'NDVI',
  temporalMode: 'seasonal',
  year: 2024,
  month: 3,
  season: 'dry-mx',
  startDate: '2024-01-01',
  endDate: '2024-04-30',
  prePeriod: {
    label: 'Pre-evento (Ene–Feb 2024)',
    startDate: '2024-01-01',
    endDate: '2024-02-29',
  },
  postPeriod: {
    label: 'Post-evento (May–Jun 2024)',
    startDate: '2024-05-01',
    endDate: '2024-06-30',
  },
  compositeReducer: 'median',
  cloudScoreThreshold: 0.65,
  maxSceneCloudPct: 35,
};

export function SpectralProvider({ children }: { children: React.ReactNode }) {
  const { studyArea, setLayerVisibility, setIsResultsOpen, dispatchMapCommand } =
    useGeoCover();
  const { activeDataset: inegiDataset } = useMexicoVegetation();
  const { snapshots: categoricalSnapshots } = useAnalysis();

  const [sourceMode, setSourceMode] = useState<SpectralSourceMode>('stac-cog');
  const [geeBackendUrl, setGeeBackendUrl] = useState('');
  const [geeSessionToken, setGeeSessionToken] = useState('');

  const [query, setQuery] = useState<SpectralQueryConfig>(INITIAL_QUERY);

  const [availability, setAvailability] =
    useState<SpectralAvailabilityInfo | null>(null);
  const [isCheckingAvailability, setIsCheckingAvailability] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [spectralLayers, setSpectralLayers] = useState<SpectralRasterLayer[]>([]);
  const [activeLayerId, setActiveLayerId] = useState<string | null>(null);
  const [pointQuery, setPointQuery] = useState<SpectralPointQuery | null>(null);

  const [comparePreId, setComparePreId] = useState<string | null>(null);
  const [comparePostId, setComparePostId] = useState<string | null>(null);
  const [comparisonResult, setComparisonResult] =
    useState<SpectralComparisonResult | null>(null);

  const [selectedZonalSourceId, setSelectedZonalSourceId] = useState<
    string | null
  >(null);

  const abortRef = useRef<AbortController | null>(null);

  // Clear AOI-derived STAC/GEE layers when study area changes
  useEffect(() => {
    setAvailability(null);
    setPointQuery(null);
    setComparisonResult(null);
    setErrorMessage(null);
  }, [studyArea.updatedAt]);

  const resolvedPeriod = useMemo(() => {
    if (query.temporalMode === 'monthly') {
      const range = getMonthDateRange(query.year, query.month);
      const m = MONTHS_ES.find((item) => item.value === query.month);
      return { label: `${m?.label ?? query.month} ${query.year}`, ...range };
    }
    if (query.temporalMode === 'seasonal') {
      const s =
        SPECTRAL_SEASONS.find((item) => item.id === query.season) ??
        SPECTRAL_SEASONS[0];
      return { label: `${s.label} ${query.year}`, ...s.getRange(query.year) };
    }
    if (query.temporalMode === 'annual') {
      return {
        label: `Anual ${query.year}`,
        startDate: `${query.year}-01-01`,
        endDate: `${query.year}-12-31`,
      };
    }
    if (query.temporalMode === 'comparison') {
      return {
        label: `${query.prePeriod.label} vs ${query.postPeriod.label}`,
        startDate: query.prePeriod.startDate,
        endDate: query.postPeriod.endDate,
      };
    }
    return {
      label: `${query.startDate} a ${query.endDate}`,
      startDate: query.startDate,
      endDate: query.endDate,
    };
  }, [query]);

  const setIndexId = useCallback((indexId: SpectralIndexId) => {
    setQuery((prev) => ({
      ...prev,
      indexId,
      temporalMode: indexId === 'dNBR' ? 'comparison' : prev.temporalMode,
    }));
    setErrorMessage(null);
  }, []);

  const setTemporalMode = useCallback((temporalMode: SpectralTemporalMode) => {
    setQuery((prev) => ({ ...prev, temporalMode }));
  }, []);

  const setYear = useCallback((year: number) => {
    setQuery((prev) => ({ ...prev, year }));
  }, []);

  const setMonth = useCallback((month: number) => {
    setQuery((prev) => ({ ...prev, month }));
  }, []);

  const setSeason = useCallback((season: SpectralSeasonId) => {
    setQuery((prev) => ({ ...prev, season }));
  }, []);

  const setDateRange = useCallback((startDate: string, endDate: string) => {
    setQuery((prev) => ({ ...prev, startDate, endDate }));
  }, []);

  const setPrePeriod = useCallback(
    (prePeriod: { label: string; startDate: string; endDate: string }) => {
      setQuery((prev) => ({ ...prev, prePeriod }));
    },
    []
  );

  const setPostPeriod = useCallback(
    (postPeriod: { label: string; startDate: string; endDate: string }) => {
      setQuery((prev) => ({ ...prev, postPeriod }));
    },
    []
  );

  const setCompositeReducer = useCallback(
    (compositeReducer: SpectralCompositeReducer) => {
      setQuery((prev) => ({ ...prev, compositeReducer }));
    },
    []
  );

  const setCloudScoreThreshold = useCallback((cloudScoreThreshold: number) => {
    setQuery((prev) => ({ ...prev, cloudScoreThreshold }));
  }, []);

  const setMaxSceneCloudPct = useCallback((maxSceneCloudPct: number) => {
    setQuery((prev) => ({ ...prev, maxSceneCloudPct }));
  }, []);

  const registerLayer = useCallback(
    (layer: SpectralRasterLayer, activate = true) => {
      setSpectralLayers((prev) => {
        const next = [...prev, layer];
        if (!comparePreId) {
          setComparePreId(layer.id);
        } else if (!comparePostId && layer.id !== comparePreId) {
          setComparePostId(layer.id);
        }
        return next;
      });
      if (activate) {
        setActiveLayerId(layer.id);
        setLayerVisibility('spectral-raster-layer', true);
        setIsResultsOpen(true);
        const [w, s, e, n] = layer.bbox;
        const span = Math.max(0.02, e - w, n - s);
        dispatchMapCommand({
          type: 'fly-to',
          center: [(s + n) / 2, (w + e) / 2],
          zoom: Math.max(6, Math.min(14, Math.round(9 - Math.log2(span)))),
        });
      }
    },
    [
      comparePreId,
      comparePostId,
      setLayerVisibility,
      setIsResultsOpen,
      dispatchMapCommand,
    ]
  );

  const activeLayer = useMemo(
    () =>
      spectralLayers.find((l) => l.id === activeLayerId) ??
      spectralLayers[spectralLayers.length - 1] ??
      null,
    [spectralLayers, activeLayerId]
  );

  const removeSpectralLayer = useCallback(
    (id: string) => {
      setSpectralLayers((prev) => {
        const next = prev.filter((l) => l.id !== id);
        if (activeLayerId === id) {
          setActiveLayerId(next[next.length - 1]?.id ?? null);
        }
        if (comparePreId === id) setComparePreId(next[0]?.id ?? null);
        if (comparePostId === id) setComparePostId(next[1]?.id ?? null);
        return next;
      });
    },
    [activeLayerId, comparePreId, comparePostId]
  );

  const activeStats = useMemo<SpectralAreaStats | null>(() => {
    if (!activeLayer) return null;
    return computeSpectralAreaStats(
      activeLayer,
      studyArea.metrics?.areaHectares ?? null
    );
  }, [activeLayer, studyArea.metrics?.areaHectares]);

  const activeOverlay = useMemo<SpectralRenderedOverlay | null>(() => {
    if (!activeLayer) return null;
    return renderSpectralLayerOverlay(activeLayer);
  }, [activeLayer]);

  // Temporal profile sorted chronologically across all loaded layers matching activeLayer.indexId
  const temporalProfile = useMemo<SpectralTemporalProfilePoint[]>(() => {
    const targetIdx = activeLayer?.indexId ?? query.indexId;
    const matching = spectralLayers
      .filter(
        (l) => l.indexId === targetIdx && l.sourceOrigin !== 'computed-diff'
      )
      .sort((a, b) =>
        (a.periodStart ?? a.loadedAt).localeCompare(b.periodStart ?? b.loadedAt)
      );

    return matching.map((layer) => {
      const st = computeSpectralAreaStats(
        layer,
        studyArea.metrics?.areaHectares ?? null
      );
      return {
        layerId: layer.id,
        dateKey: layer.periodStart ?? layer.dateLabel,
        label: layer.dateLabel,
        mean: Number(st.mean.toFixed(4)),
        median: Number(st.median.toFixed(4)),
        p10: Number(st.p10.toFixed(4)),
        p90: Number(st.p90.toFixed(4)),
        validAreaHa: Number(st.validAreaHa.toFixed(2)),
      };
    });
  }, [
    spectralLayers,
    activeLayer?.indexId,
    query.indexId,
    studyArea.metrics?.areaHectares,
  ]);

  const checkAvailability = useCallback(async () => {
    if (!studyArea.feature) {
      setErrorMessage(
        'Defina primero un área de estudio en el módulo 1 para consultar la disponibilidad de escenas Sentinel-2.'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsCheckingAvailability(true);
    setErrorMessage(null);

    const startDate =
      query.temporalMode === 'comparison'
        ? query.prePeriod.startDate
        : resolvedPeriod.startDate;
    const endDate =
      query.temporalMode === 'comparison'
        ? query.postPeriod.endDate
        : resolvedPeriod.endDate;

    try {
      if (sourceMode === 'gee-backend') {
        if (!geeBackendUrl.trim()) {
          throw new Error(
            'Configure la URL HTTPS de su backend autorizado de Google Earth Engine o cambie al acceso directo STAC COG.'
          );
        }
        const info = await querySpectralGeeBackendAvailability({
          backendUrl: geeBackendUrl,
          sessionToken: geeSessionToken,
          studyAreaFeature: studyArea.feature,
          startDate,
          endDate,
          periodLabel: resolvedPeriod.label,
          cloudScoreThreshold: query.cloudScoreThreshold,
          signal: controller.signal,
        });
        setAvailability(info);
      } else {
        const info = await checkSentinel2StacAvailability({
          feature: studyArea.feature,
          startDate,
          endDate,
          periodLabel: resolvedPeriod.label,
          maxCloudPct: query.maxSceneCloudPct,
          signal: controller.signal,
        });
        setAvailability(info);
      }
      setIsResultsOpen(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar la disponibilidad de escenas Sentinel-2.'
      );
    } finally {
      setIsCheckingAvailability(false);
    }
  }, [
    studyArea.feature,
    sourceMode,
    geeBackendUrl,
    geeSessionToken,
    query.temporalMode,
    query.prePeriod.startDate,
    query.postPeriod.endDate,
    query.cloudScoreThreshold,
    query.maxSceneCloudPct,
    resolvedPeriod,
    setIsResultsOpen,
  ]);

  const computeComposite = useCallback(async () => {
    if (!studyArea.feature) {
      setErrorMessage(
        'Defina primero un área de estudio en el módulo 1 para calcular el índice espectral.'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsProcessing(true);
    setErrorMessage(null);

    try {
      if (sourceMode === 'gee-backend') {
        if (!geeBackendUrl.trim()) {
          throw new Error(
            'Configure la URL HTTPS del backend autorizado de Google Earth Engine (COPERNICUS/S2_SR_HARMONIZED) o use Sentinel-2 L2A COG directo.'
          );
        }
        setProgressText(
          `Solicitando ${query.indexId} a backend GEE (COPERNICUS/S2_SR_HARMONIZED + Cloud Score+)…`
        );
        const layer = await requestSpectralGeeBackendComposite({
          backendUrl: geeBackendUrl,
          sessionToken: geeSessionToken,
          studyAreaFeature: studyArea.feature,
          indexId: query.indexId,
          startDate: resolvedPeriod.startDate,
          endDate: resolvedPeriod.endDate,
          preStartDate: query.prePeriod.startDate,
          preEndDate: query.prePeriod.endDate,
          postStartDate: query.postPeriod.startDate,
          postEndDate: query.postPeriod.endDate,
          periodLabel: resolvedPeriod.label,
          reducer: query.compositeReducer,
          cloudScoreThreshold: query.cloudScoreThreshold,
          signal: controller.signal,
        });
        registerLayer(layer, true);
        return;
      }

      // Direct Sentinel-2 L2A STAC COG mode
      if (query.indexId === 'dNBR' || query.temporalMode === 'comparison') {
        const baseIdx: SingleDateSpectralIndexId =
          query.indexId === 'dNBR' ? 'NBR' : query.indexId;

        setProgressText(
          `Calculando ${baseIdx} periodo anterior (${query.prePeriod.label})…`
        );
        const preLayer = await fetchSentinel2StacComposite({
          feature: studyArea.feature,
          indexId: baseIdx,
          startDate: query.prePeriod.startDate,
          endDate: query.prePeriod.endDate,
          periodLabel: query.prePeriod.label,
          reducer: query.compositeReducer,
          maxCloudPct: query.maxSceneCloudPct,
          onProgress: setProgressText,
          signal: controller.signal,
        });

        setProgressText(
          `Calculando ${baseIdx} periodo posterior (${query.postPeriod.label})…`
        );
        const postLayer = await fetchSentinel2StacComposite({
          feature: studyArea.feature,
          indexId: baseIdx,
          startDate: query.postPeriod.startDate,
          endDate: query.postPeriod.endDate,
          periodLabel: query.postPeriod.label,
          reducer: query.compositeReducer,
          maxCloudPct: query.maxSceneCloudPct,
          onProgress: setProgressText,
          signal: controller.signal,
        });

        registerLayer(preLayer, false);
        registerLayer(postLayer, false);
        setComparePreId(preLayer.id);
        setComparePostId(postLayer.id);

        const cmp = computeSpectralDateComparison(
          preLayer,
          postLayer,
          studyArea.metrics?.areaHectares ?? null
        );
        setComparisonResult(cmp);
        registerLayer(cmp.diffLayer, true);
        return;
      }

      const layer = await fetchSentinel2StacComposite({
        feature: studyArea.feature,
        indexId: query.indexId,
        startDate: resolvedPeriod.startDate,
        endDate: resolvedPeriod.endDate,
        periodLabel: resolvedPeriod.label,
        reducer: query.compositeReducer,
        maxCloudPct: query.maxSceneCloudPct,
        onProgress: setProgressText,
        signal: controller.signal,
      });
      registerLayer(layer, true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Error al calcular la composición del índice espectral.'
      );
    } finally {
      setIsProcessing(false);
      setProgressText(null);
    }
  }, [
    studyArea.feature,
    studyArea.metrics?.areaHectares,
    sourceMode,
    geeBackendUrl,
    geeSessionToken,
    query,
    resolvedPeriod,
    registerLayer,
  ]);

  const buildSeasonalTemporalProfile = useCallback(async () => {
    if (!studyArea.feature) {
      setErrorMessage(
        'Defina primero un área de estudio en el módulo 1 para construir el perfil temporal trimestral.'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsProcessing(true);
    setErrorMessage(null);

    const targetIndex: SingleDateSpectralIndexId =
      query.indexId === 'dNBR' ? 'NBR' : query.indexId;
    const yr = query.year;
    const quarters = [
      { label: `T1 ${yr} (Ene–Mar)`, start: `${yr}-01-01`, end: `${yr}-03-31` },
      { label: `T2 ${yr} (Abr–Jun)`, start: `${yr}-04-01`, end: `${yr}-06-30` },
      { label: `T3 ${yr} (Jul–Sep)`, start: `${yr}-07-01`, end: `${yr}-09-30` },
      { label: `T4 ${yr} (Oct–Dic)`, start: `${yr}-10-01`, end: `${yr}-12-31` },
    ];

    try {
      let lastLoaded: SpectralRasterLayer | null = null;
      for (let i = 0; i < quarters.length; i++) {
        const q = quarters[i];
        setProgressText(
          `Perfil temporal ${targetIndex}: ${q.label} (${i + 1}/4)…`
        );
        try {
          const layer = await fetchSentinel2StacComposite({
            feature: studyArea.feature,
            indexId: targetIndex,
            startDate: q.start,
            endDate: q.end,
            periodLabel: q.label,
            reducer: query.compositeReducer,
            maxCloudPct: Math.max(query.maxSceneCloudPct, 45),
            signal: controller.signal,
          });
          registerLayer(layer, false);
          lastLoaded = layer;
        } catch (innerErr) {
          if ((innerErr as Error).name === 'AbortError') throw innerErr;
          // Skip completely cloud-covered quarter honestly rather than inventing values
        }
      }

      if (!lastLoaded) {
        throw new Error(
          `No se encontraron escenas despejadas suficientes en los 4 trimestres de ${yr} para construir el perfil temporal.`
        );
      }

      setActiveLayerId(lastLoaded.id);
      setLayerVisibility('spectral-raster-layer', true);
      setIsResultsOpen(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Error al generar el perfil temporal trimestral.'
      );
    } finally {
      setIsProcessing(false);
      setProgressText(null);
    }
  }, [
    studyArea.feature,
    query.indexId,
    query.year,
    query.compositeReducer,
    query.maxSceneCloudPct,
    registerLayer,
    setLayerVisibility,
    setIsResultsOpen,
  ]);

  const importLocalRaster = useCallback(
    async (params: {
      file: File;
      mode: 'single-index' | 'multiband-s2';
      convertDn: boolean;
      periodLabel?: string;
      periodStart?: string;
      periodEnd?: string;
    }) => {
      setIsProcessing(true);
      setProgressText(`Leyendo GeoTIFF local (${params.file.name})…`);
      setErrorMessage(null);

      try {
        const layer = await loadLocalSpectralGeoTiff({
          source: params.file,
          indexId: query.indexId,
          label:
            params.periodLabel?.trim() ||
            `${query.indexId} · ${params.file.name.replace(/\.(tif|tiff)$/i, '')}`,
          periodStart: params.periodStart?.trim() || resolvedPeriod.startDate,
          periodEnd: params.periodEnd?.trim() || resolvedPeriod.endDate,
          mode: params.mode,
          convertDnToReflectanceFlag: params.convertDn,
          studyAreaFeature: studyArea.feature,
          clipToStudyArea: Boolean(studyArea.feature),
        });
        registerLayer(layer, true);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'No fue posible importar el GeoTIFF espectral local.'
        );
      } finally {
        setIsProcessing(false);
        setProgressText(null);
      }
    },
    [
      query.indexId,
      resolvedPeriod.startDate,
      resolvedPeriod.endDate,
      studyArea.feature,
      registerLayer,
    ]
  );

  const inspectPointAt = useCallback(
    (lat: number, lng: number) => {
      if (!activeLayer) return;
      const res = inspectSpectralPoint(activeLayer, lat, lng);
      setPointQuery(res);
      setIsResultsOpen(true);
    },
    [activeLayer, setIsResultsOpen]
  );

  const clearPointQuery = useCallback(() => {
    setPointQuery(null);
  }, []);

  const runTwoDateComparison = useCallback(() => {
    setErrorMessage(null);
    const pre = spectralLayers.find((l) => l.id === comparePreId) ?? null;
    const post = spectralLayers.find((l) => l.id === comparePostId) ?? null;
    if (!pre || !post) {
      setErrorMessage('Seleccione dos fechas/capas distintas para comparar.');
      return;
    }
    if (pre.id === post.id) {
      setErrorMessage('La fecha anterior y la posterior deben ser distintas.');
      return;
    }
    if (pre.indexId !== post.indexId) {
      setErrorMessage(
        `No se pueden restar índices distintos (${pre.indexId} vs ${post.indexId}). Seleccione dos fechas del mismo índice.`
      );
      return;
    }
    try {
      const cmp = computeSpectralDateComparison(
        pre,
        post,
        studyArea.metrics?.areaHectares ?? null
      );
      setComparisonResult(cmp);
      registerLayer(cmp.diffLayer, true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Error al calcular la diferencia entre fechas.'
      );
    }
  }, [
    spectralLayers,
    comparePreId,
    comparePostId,
    studyArea.metrics?.areaHectares,
    registerLayer,
  ]);

  // Zonal stats vegetation source options (Module 2 INEGI polygons + Modules 3–6 categorical rasters)
  const zonalSourceOptions = useMemo<SpectralZonalSourceOption[]>(() => {
    const opts: SpectralZonalSourceOption[] = [];
    if (inegiDataset && inegiDataset.features.length > 0) {
      opts.push({
        id: 'inegi::active',
        label: `INEGI USyV 1:250 000 (Serie ${inegiDataset.seriesId})`,
        kind: 'inegi-vector',
      });
    }
    for (const snap of categoricalSnapshots) {
      opts.push({
        id: `snap::${snap.id}`,
        label: snap.label,
        kind: 'raster-snapshot',
      });
    }
    return opts;
  }, [inegiDataset, categoricalSnapshots]);

  useEffect(() => {
    if (zonalSourceOptions.length === 0) {
      setSelectedZonalSourceId(null);
      return;
    }
    if (
      !selectedZonalSourceId ||
      !zonalSourceOptions.some((o) => o.id === selectedZonalSourceId)
    ) {
      setSelectedZonalSourceId(zonalSourceOptions[0].id);
    }
  }, [zonalSourceOptions, selectedZonalSourceId]);

  const zonalStats = useMemo<SpectralZonalStatsResult | null>(() => {
    if (!activeLayer || !selectedZonalSourceId) return null;
    if (selectedZonalSourceId === 'inegi::active' && inegiDataset) {
      return computeSpectralZonalStatsFromInegi(
        activeLayer,
        inegiDataset.features,
        `Serie ${inegiDataset.seriesId}`
      );
    }
    if (selectedZonalSourceId.startsWith('snap::')) {
      const snapId = selectedZonalSourceId.slice('snap::'.length);
      const snap = categoricalSnapshots.find((s) => s.id === snapId);
      if (snap) {
        return computeSpectralZonalStatsFromRaster(activeLayer, snap);
      }
    }
    return null;
  }, [activeLayer, selectedZonalSourceId, inegiDataset, categoricalSnapshots]);

  const downloadActiveGeoTiff = useCallback(() => {
    if (!activeLayer) return;
    const blob = createFloat32GeoTiffBlob({
      values: activeLayer.values,
      width: activeLayer.width,
      height: activeLayer.height,
      bbox: activeLayer.bbox,
      nodata: -9999,
    });
    const safeSlug = activeLayer.label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geocover_${safeSlug || activeLayer.indexId}_${activeLayer.effectiveResolutionM}m.tif`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [activeLayer]);

  const geeScript = useMemo(
    () =>
      generateSentinel2SpectralGeeScript({
        studyAreaFeature: studyArea.feature,
        studyAreaName: studyArea.name,
        query,
        startDate: resolvedPeriod.startDate,
        endDate: resolvedPeriod.endDate,
        periodLabel: resolvedPeriod.label,
      }),
    [studyArea.feature, studyArea.name, query, resolvedPeriod]
  );

  const value = useMemo<SpectralContextValue>(
    () => ({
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
      buildSeasonalTemporalProfile,
      importLocalRaster,
      spectralLayers,
      activeLayerId,
      setActiveLayerId,
      activeLayer,
      removeSpectralLayer,
      activeStats,
      activeOverlay,
      pointQuery,
      inspectPointAt,
      clearPointQuery,
      temporalProfile,
      comparePreId,
      setComparePreId,
      comparePostId,
      setComparePostId,
      comparisonResult,
      runTwoDateComparison,
      zonalSourceOptions,
      selectedZonalSourceId,
      setSelectedZonalSourceId,
      zonalStats,
      downloadActiveGeoTiff,
      geeScript,
    }),
    [
      sourceMode,
      geeBackendUrl,
      geeSessionToken,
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
      buildSeasonalTemporalProfile,
      importLocalRaster,
      spectralLayers,
      activeLayerId,
      activeLayer,
      removeSpectralLayer,
      activeStats,
      activeOverlay,
      pointQuery,
      inspectPointAt,
      clearPointQuery,
      temporalProfile,
      comparePreId,
      comparePostId,
      comparisonResult,
      runTwoDateComparison,
      zonalSourceOptions,
      selectedZonalSourceId,
      zonalStats,
      downloadActiveGeoTiff,
      geeScript,
    ]
  );

  return (
    <SpectralContext.Provider value={value}>
      {children}
    </SpectralContext.Provider>
  );
}

export function useSpectral(): SpectralContextValue {
  const ctx = useContext(SpectralContext);
  if (!ctx) {
    throw new Error('useSpectral must be used within a SpectralProvider');
  }
  return ctx;
}
