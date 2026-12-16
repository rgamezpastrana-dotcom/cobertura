import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DYNAMIC_WORLD_CLASSES } from '../config/dynamicWorld';
import {
  buildDefaultCrossProductMappings,
  computeAnnualEvolutionSeries,
  computeIndividualStatsFromInegi,
  computeIndividualStatsFromLandCoverStats,
  computeIndividualStatsFromRaster,
  RASTER_NODATA,
  renderChangeOverlayImage,
  runChangeAnalysisInWorker,
  type RenderedChangeOverlay,
} from '../services/analysisService';
import { loadWorldCoverForStudyArea } from '../services/esaWorldCover';
import { fetchEsriRawCategoricalSnapshot } from '../services/esriRawRaster';
import { loadLocalCategoricalGeoTiff } from '../services/localGeoTiff';
import type {
  AnnualEvolutionPoint,
  ChangeAnalysisResult,
  ChangeMapMode,
  CrossProductMappingRow,
  IndividualTerritorialStats,
  RasterSnapshot,
} from '../types/analysis';
import type { CategoricalRasterBuffer, WorldCoverYear } from '../types/landcover';
import { MASKED_PIXEL_VALUE } from '../utils/rasterRender';
import { useDynamicWorld } from './DynamicWorldContext';
import { useGeoCover } from './GeoCoverContext';
import { useLandCover } from './LandCoverContext';
import { useMexicoVegetation } from './MexicoVegetationContext';

export interface StatsSourceOption {
  id: string;
  label: string;
  productLabel: string;
  kind: 'snapshot' | 'inegi-vector' | 'landcover-stats';
}

interface AnalysisContextValue {
  // Available categorical raster snapshots across all modules + on-demand loaders
  snapshots: RasterSnapshot[];
  isLoadingSnapshot: boolean;
  snapshotProgressText: string | null;
  snapshotError: string | null;
  fetchEsriSnapshotForYear: (year: number) => Promise<RasterSnapshot | null>;
  fetchEsriComparisonPair: (year1: number, year2: number) => Promise<void>;
  fetchEsriMultiYearSeries: (years: number[]) => Promise<void>;
  fetchWorldCoverComparisonPair: () => Promise<void>;
  importGeoTiffSnapshot: (file: File, yearHint: number | null) => Promise<void>;
  removeCustomSnapshot: (id: string) => void;

  // Module 5: Individual Territorial Statistics
  statsSourceOptions: StatsSourceOption[];
  selectedStatsSourceId: string | null;
  setSelectedStatsSourceId: (id: string | null) => void;
  individualStats: IndividualTerritorialStats | null;

  // Module 6: Temporal Change Analysis
  t1SnapshotId: string | null;
  setT1SnapshotId: (id: string | null) => void;
  t2SnapshotId: string | null;
  setT2SnapshotId: (id: string | null) => void;
  t1Snapshot: RasterSnapshot | null;
  t2Snapshot: RasterSnapshot | null;
  requiresCrossProductHomologation: boolean;
  crossProductMappings: CrossProductMappingRow[];
  updateCrossProductMapping: (
    sourceProduct: CrossProductMappingRow['sourceProduct'],
    sourceCode: number,
    targetCode: number
  ) => void;
  resetCrossProductMappings: () => void;
  homologationConfirmed: boolean;
  setHomologationConfirmed: (confirmed: boolean) => void;

  changeResult: ChangeAnalysisResult | null;
  isRunningChangeWorker: boolean;
  changeError: string | null;
  runChangeAnalysis: () => Promise<void>;
  clearChangeResult: () => void;

  // Map visualization modes for Module 6
  changeMapMode: ChangeMapMode;
  setChangeMapMode: (mode: ChangeMapMode) => void;
  swipePosition: number;
  setSwipePosition: (pct: number) => void;
  focalClassCode: number | null;
  setFocalClassCode: (code: number | null) => void;

  // Rendered PNG overlays for GeoMap & SyncDualMapsOverlay
  t1Overlay: RenderedChangeOverlay | null;
  t2Overlay: RenderedChangeOverlay | null;
  thematicChangeOverlay: RenderedChangeOverlay | null;

  // Annual evolution multi-year series
  annualEvolution: AnnualEvolutionPoint[];
  annualEvolutionClasses: Array<{ code: number; nameEs: string; color: string }>;
  evolutionProductLabel: string | null;
}

const AnalysisContext = createContext<AnalysisContextValue | null>(null);

function extractYearFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function bufferToSnapshot(
  buf: CategoricalRasterBuffer,
  id: string,
  year: number | null
): RasterSnapshot {
  const values = new Uint16Array(buf.values.length);
  for (let i = 0; i < buf.values.length; i++) {
    const v = buf.values[i];
    values[i] = v === MASKED_PIXEL_VALUE ? RASTER_NODATA : v;
  }
  return {
    id,
    label: buf.label,
    productId:
      buf.source === 'esa-worldcover'
        ? 'esa-worldcover'
        : buf.source === 'esri-s2'
          ? 'esri-s2'
          : 'local-geotiff',
    productLabel:
      buf.source === 'esa-worldcover'
        ? 'ESA WorldCover 10m COG'
        : buf.source === 'esri-s2'
          ? 'Esri Sentinel-2 10m Land Cover'
          : 'GeoTIFF categórico local',
    year,
    dateLabel: year ? String(year) : buf.yearLabel,
    width: buf.width,
    height: buf.height,
    bbox: buf.bbox,
    values,
    classes: buf.classes.map((c) => ({
      code: c.code,
      nameEs: c.nameEs,
      color: c.color,
      rgb: c.rgb,
    })),
    resolutionLabel: buf.crsLabel,
    attribution: buf.attribution,
  };
}

export function AnalysisProvider({ children }: { children: React.ReactNode }) {
  const {
    activeModuleId,
    studyArea,
    setLayerVisibility,
    setIsResultsOpen,
    dispatchMapCommand,
  } = useGeoCover();
  const {
    esriMetadata,
    esriMetadataLoading,
    esriMetadataError,
    reloadEsriMetadata,
    worldCoverBuffer,
    worldCoverYear,
    localBuffer,
    statsResult: landCoverStatsResult,
  } = useLandCover();
  const { stats: inegiStats } = useMexicoVegetation();
  const { frames: dwFrames, query: dwQuery } = useDynamicWorld();

  // Cached raw categorical snapshots fetched in Module 5/6 (Esri raw U8 GeoTIFFs, ESA COG pair, local imports)
  const [fetchedSnapshots, setFetchedSnapshots] = useState<RasterSnapshot[]>([]);
  const [customSnapshots, setCustomSnapshots] = useState<RasterSnapshot[]>([]);
  const [isLoadingSnapshot, setIsLoadingSnapshot] = useState(false);
  const [snapshotProgressText, setSnapshotProgressText] = useState<string | null>(
    null
  );
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  // Module 5 state
  const [selectedStatsSourceId, setSelectedStatsSourceId] = useState<
    string | null
  >(null);

  // Module 6 state
  const [t1SnapshotId, setT1SnapshotIdState] = useState<string | null>(null);
  const [t2SnapshotId, setT2SnapshotIdState] = useState<string | null>(null);
  const [crossProductMappings, setCrossProductMappings] = useState<
    CrossProductMappingRow[]
  >([]);
  const [homologationConfirmed, setHomologationConfirmed] = useState(false);

  const [changeResult, setChangeResult] = useState<ChangeAnalysisResult | null>(
    null
  );
  const [isRunningChangeWorker, setIsRunningChangeWorker] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);

  const [changeMapMode, setChangeMapMode] = useState<ChangeMapMode>('swipe');
  const [swipePosition, setSwipePosition] = useState<number>(50);
  const [focalClassCode, setFocalClassCode] = useState<number | null>(null);

  const fetchAbortRef = useRef<AbortController | null>(null);

  // Ensure Esri metadata catalog (years 2017–2025) is loaded when entering Module 5 or 6
  useEffect(() => {
    if (
      (activeModuleId === 'territorial-stats' ||
        activeModuleId === 'change-analysis') &&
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

  // Clear AOI-dependent fetched snapshots & change results when the Study Area changes
  useEffect(() => {
    setFetchedSnapshots([]);
    setChangeResult(null);
    setChangeError(null);
    setSnapshotError(null);
  }, [studyArea.updatedAt]);

  // Convert active buffers from Modules 3 & 4 into standardized RasterSnapshots
  const bridgedSnapshots = useMemo<RasterSnapshot[]>(() => {
    const list: RasterSnapshot[] = [];

    if (worldCoverBuffer) {
      list.push(
        bufferToSnapshot(
          worldCoverBuffer,
          `lc-worldcover-${worldCoverYear}`,
          worldCoverYear
        )
      );
    }

    if (localBuffer) {
      list.push(
        bufferToSnapshot(
          localBuffer,
          `lc-local-${localBuffer.label}`,
          extractYearFromText(localBuffer.label)
        )
      );
    }

    for (const frame of dwFrames) {
      const len = frame.labelData.length;
      const values = new Uint16Array(len);
      values.fill(RASTER_NODATA);

      for (let i = 0; i < len; i++) {
        const cls = frame.labelData[i];
        if (cls === 255 || cls > 8) continue;
        if (
          frame.confidenceData &&
          Number.isFinite(frame.confidenceData[i]) &&
          frame.confidenceData[i] < dwQuery.minProbability
        ) {
          continue;
        }
        if (
          frame.validObsData &&
          frame.validObsData[i] < dwQuery.minValidObs
        ) {
          continue;
        }
        values[i] = cls;
      }

      const year =
        extractYearFromText(frame.periodStart) ??
        extractYearFromText(frame.label);

      list.push({
        id: `dw-frame-${frame.id}`,
        label: `Dynamic World · ${frame.label}`,
        productId: 'dynamic-world',
        productLabel: 'Dynamic World (GOOGLE/DYNAMICWORLD/V1)',
        year,
        dateLabel:
          frame.periodStart && frame.periodEnd
            ? `${frame.periodStart} a ${frame.periodEnd}`
            : frame.label,
        width: frame.width,
        height: frame.height,
        bbox: frame.bbox,
        values,
        classes: DYNAMIC_WORLD_CLASSES.map((c) => ({
          code: c.code,
          nameEs: c.nameEs,
          color: c.color,
          rgb: c.rgb,
        })),
        resolutionLabel: `10 m (${frame.width} × ${frame.height} px · filtros DW activos)`,
        attribution: 'Google / World Resources Institute — GOOGLE/DYNAMICWORLD/V1',
      });
    }

    return list;
  }, [
    worldCoverBuffer,
    worldCoverYear,
    localBuffer,
    dwFrames,
    dwQuery.minProbability,
    dwQuery.minValidObs,
  ]);

  const snapshots = useMemo<RasterSnapshot[]>(() => {
    const byId = new Map<string, RasterSnapshot>();
    for (const s of fetchedSnapshots) byId.set(s.id, s);
    for (const s of bridgedSnapshots) byId.set(s.id, s);
    for (const s of customSnapshots) byId.set(s.id, s);
    return Array.from(byId.values()).sort((a, b) => {
      if (a.productId !== b.productId) {
        return a.productId.localeCompare(b.productId);
      }
      return (a.year ?? 9999) - (b.year ?? 9999);
    });
  }, [fetchedSnapshots, bridgedSnapshots, customSnapshots]);

  // Build selectable source options for Module 5
  const statsSourceOptions = useMemo<StatsSourceOption[]>(() => {
    const opts: StatsSourceOption[] = [];
    for (const snap of snapshots) {
      opts.push({
        id: `snap::${snap.id}`,
        label: snap.label,
        productLabel: snap.productLabel,
        kind: 'snapshot',
      });
    }
    if (inegiStats) {
      opts.push({
        id: 'inegi::active',
        label: `INEGI USyV 1:250 000 (Serie ${inegiStats.seriesId})`,
        productLabel: 'Vegetación y uso del suelo de México (INEGI)',
        kind: 'inegi-vector',
      });
    }
    if (landCoverStatsResult) {
      opts.push({
        id: 'lcstats::active',
        label: `Cobertura mundial (${landCoverStatsResult.requestedYearLabel})`,
        productLabel:
          landCoverStatsResult.source === 'esri-s2'
            ? 'Esri Sentinel-2 10m (Histograma)'
            : landCoverStatsResult.source === 'esa-worldcover'
              ? 'ESA WorldCover COG'
              : 'GeoTIFF local',
        kind: 'landcover-stats',
      });
    }
    return opts;
  }, [snapshots, inegiStats, landCoverStatsResult]);

  // Keep selectedStatsSourceId pointed to a valid option automatically
  useEffect(() => {
    if (statsSourceOptions.length === 0) {
      setSelectedStatsSourceId(null);
      return;
    }
    if (
      !selectedStatsSourceId ||
      !statsSourceOptions.some((o) => o.id === selectedStatsSourceId)
    ) {
      setSelectedStatsSourceId(statsSourceOptions[0].id);
    }
  }, [statsSourceOptions, selectedStatsSourceId]);

  const individualStats = useMemo<IndividualTerritorialStats | null>(() => {
    if (!selectedStatsSourceId) return null;
    const totalAoiHa = studyArea.metrics?.areaHectares ?? null;

    if (selectedStatsSourceId === 'inegi::active' && inegiStats) {
      return computeIndividualStatsFromInegi(inegiStats, totalAoiHa);
    }
    if (selectedStatsSourceId === 'lcstats::active' && landCoverStatsResult) {
      return computeIndividualStatsFromLandCoverStats(
        landCoverStatsResult,
        totalAoiHa
      );
    }
    if (selectedStatsSourceId.startsWith('snap::')) {
      const snapId = selectedStatsSourceId.slice('snap::'.length);
      const snap = snapshots.find((s) => s.id === snapId);
      if (snap) {
        return computeIndividualStatsFromRaster(snap, totalAoiHa);
      }
    }
    return null;
  }, [
    selectedStatsSourceId,
    studyArea.metrics?.areaHectares,
    inegiStats,
    landCoverStatsResult,
    snapshots,
  ]);

  // Keep T1/T2 snapshot IDs valid when snapshots list changes
  useEffect(() => {
    if (t1SnapshotId && !snapshots.some((s) => s.id === t1SnapshotId)) {
      setT1SnapshotIdState(snapshots[0]?.id ?? null);
    }
    if (t2SnapshotId && !snapshots.some((s) => s.id === t2SnapshotId)) {
      setT2SnapshotIdState(snapshots[1]?.id ?? null);
    }
  }, [snapshots, t1SnapshotId, t2SnapshotId]);

  const t1Snapshot = useMemo(
    () => snapshots.find((s) => s.id === t1SnapshotId) ?? null,
    [snapshots, t1SnapshotId]
  );
  const t2Snapshot = useMemo(
    () => snapshots.find((s) => s.id === t2SnapshotId) ?? null,
    [snapshots, t2SnapshotId]
  );

  const requiresCrossProductHomologation = Boolean(
    t1Snapshot && t2Snapshot && t1Snapshot.productId !== t2Snapshot.productId
  );

  // Rebuild editable cross-product homologation table when T1/T2 products change
  useEffect(() => {
    if (t1Snapshot && t2Snapshot && t1Snapshot.productId !== t2Snapshot.productId) {
      setCrossProductMappings(
        buildDefaultCrossProductMappings(t1Snapshot, t2Snapshot)
      );
      setHomologationConfirmed(false);
    } else {
      setCrossProductMappings([]);
      setHomologationConfirmed(true);
    }
  }, [t1Snapshot?.id, t2Snapshot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const setT1SnapshotId = useCallback((id: string | null) => {
    setT1SnapshotIdState(id);
    setChangeError(null);
  }, []);

  const setT2SnapshotId = useCallback((id: string | null) => {
    setT2SnapshotIdState(id);
    setChangeError(null);
  }, []);

  const updateCrossProductMapping = useCallback(
    (
      sourceProduct: CrossProductMappingRow['sourceProduct'],
      sourceCode: number,
      targetCode: number
    ) => {
      setCrossProductMappings((prev) =>
        prev.map((row) =>
          row.sourceProduct === sourceProduct && row.sourceCode === sourceCode
            ? { ...row, targetCode }
            : row
        )
      );
    },
    []
  );

  const resetCrossProductMappings = useCallback(() => {
    if (!t1Snapshot || !t2Snapshot) return;
    setCrossProductMappings(
      buildDefaultCrossProductMappings(t1Snapshot, t2Snapshot)
    );
  }, [t1Snapshot, t2Snapshot]);

  const upsertFetchedSnapshot = useCallback((snap: RasterSnapshot) => {
    setFetchedSnapshots((prev) => {
      const idx = prev.findIndex((item) => item.id === snap.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = snap;
        return next;
      }
      return [...prev, snap];
    });
  }, []);

  const fetchEsriSnapshotForYear = useCallback(
    async (year: number): Promise<RasterSnapshot | null> => {
      if (!studyArea.feature) {
        setSnapshotError(
          'Defina primero un área de estudio en el módulo 1 para recuperar datos categóricos alineados.'
        );
        return null;
      }
      if (!esriMetadata) {
        setSnapshotError(
          'Los metadatos de Esri Sentinel-2 aún no están disponibles. Intente recargar.'
        );
        return null;
      }
      const yearItem = esriMetadata.availableYears.find((y) => y.year === year);
      if (!yearItem) {
        setSnapshotError(
          `El año ${year} no figura en el catálogo temporal del servicio Esri Sentinel-2.`
        );
        return null;
      }

      // Return cached snapshot if already fetched for current AOI
      const expectedId = `esri-s2-${yearItem.year}-${yearItem.objectId}`;
      const existing = fetchedSnapshots.find((s) => s.id === expectedId);
      if (existing) {
        setSelectedStatsSourceId(`snap::${existing.id}`);
        return existing;
      }

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingSnapshot(true);
      setSnapshotProgressText(`Descargando ráster categórico Esri ${year}…`);
      setSnapshotError(null);

      try {
        const snap = await fetchEsriRawCategoricalSnapshot({
          feature: studyArea.feature,
          yearItem,
          attribution: esriMetadata.copyrightText,
          signal: controller.signal,
        });
        upsertFetchedSnapshot(snap);
        setSelectedStatsSourceId(`snap::${snap.id}`);
        setIsResultsOpen(true);
        return snap;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return null;
        setSnapshotError(
          err instanceof Error
            ? err.message
            : `No se pudo obtener el ráster categórico de Esri para ${year}.`
        );
        return null;
      } finally {
        setIsLoadingSnapshot(false);
        setSnapshotProgressText(null);
      }
    },
    [
      studyArea.feature,
      esriMetadata,
      fetchedSnapshots,
      upsertFetchedSnapshot,
      setIsResultsOpen,
    ]
  );

  const executeChangeWorker = useCallback(
    async (
      snap1: RasterSnapshot,
      snap2: RasterSnapshot,
      mappings: CrossProductMappingRow[]
    ) => {
      setIsRunningChangeWorker(true);
      setChangeError(null);
      try {
        const res = await runChangeAnalysisInWorker({
          t1: snap1,
          t2: snap2,
          studyAreaFeature: studyArea.feature,
          totalAoiAreaHa: studyArea.metrics?.areaHectares ?? 0,
          crossProductMappings: mappings,
        });
        setChangeResult(res);
        setFocalClassCode(res.classes[0]?.code ?? null);
        setLayerVisibility('change-analysis-layer', true);
        setIsResultsOpen(true);
        dispatchMapCommand({ type: 'fit-study-area' });
      } catch (err) {
        setChangeError(
          err instanceof Error
            ? err.message
            : 'No fue posible ejecutar el análisis de cambios temporales.'
        );
      } finally {
        setIsRunningChangeWorker(false);
      }
    },
    [
      studyArea.feature,
      studyArea.metrics?.areaHectares,
      setLayerVisibility,
      setIsResultsOpen,
      dispatchMapCommand,
    ]
  );

  const fetchEsriComparisonPair = useCallback(
    async (year1: number, year2: number) => {
      if (!studyArea.feature) {
        setSnapshotError(
          'Defina primero un área de estudio en el módulo 1 para comparar dos años.'
        );
        return;
      }
      if (!esriMetadata) {
        setSnapshotError(
          'Esperando metadatos del servicio oficial Esri Sentinel-2 10m.'
        );
        return;
      }
      if (year1 === year2) {
        setSnapshotError('Seleccione dos años distintos para comparar T1 y T2.');
        return;
      }

      const item1 = esriMetadata.availableYears.find((y) => y.year === year1);
      const item2 = esriMetadata.availableYears.find((y) => y.year === year2);
      if (!item1 || !item2) {
        setSnapshotError('Uno de los años seleccionados no existe en el catálogo Esri.');
        return;
      }

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingSnapshot(true);
      setSnapshotError(null);
      setChangeError(null);

      try {
        const id1 = `esri-s2-${item1.year}-${item1.objectId}`;
        const id2 = `esri-s2-${item2.year}-${item2.objectId}`;

        let snap1 = fetchedSnapshots.find((s) => s.id === id1) ?? null;
        if (!snap1) {
          setSnapshotProgressText(`Leyendo GeoTIFF categórico Esri ${year1} (T1)…`);
          snap1 = await fetchEsriRawCategoricalSnapshot({
            feature: studyArea.feature,
            yearItem: item1,
            attribution: esriMetadata.copyrightText,
            signal: controller.signal,
          });
          upsertFetchedSnapshot(snap1);
        }

        let snap2 = fetchedSnapshots.find((s) => s.id === id2) ?? null;
        if (!snap2) {
          setSnapshotProgressText(`Leyendo GeoTIFF categórico Esri ${year2} (T2)…`);
          snap2 = await fetchEsriRawCategoricalSnapshot({
            feature: studyArea.feature,
            yearItem: item2,
            attribution: esriMetadata.copyrightText,
            signal: controller.signal,
          });
          upsertFetchedSnapshot(snap2);
        }

        setT1SnapshotIdState(snap1.id);
        setT2SnapshotIdState(snap2.id);
        setSnapshotProgressText('Ejecutando comparación en Web Worker…');

        await executeChangeWorker(snap1, snap2, []);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setSnapshotError(
          err instanceof Error
            ? err.message
            : 'Error al descargar el par multitemporal de Esri Sentinel-2.'
        );
      } finally {
        setIsLoadingSnapshot(false);
        setSnapshotProgressText(null);
      }
    },
    [
      studyArea.feature,
      esriMetadata,
      fetchedSnapshots,
      upsertFetchedSnapshot,
      executeChangeWorker,
    ]
  );

  const fetchEsriMultiYearSeries = useCallback(
    async (years: number[]) => {
      if (!studyArea.feature || !esriMetadata) {
        setSnapshotError(
          'Defina un área de estudio y verifique la disponibilidad de Esri Sentinel-2 para cargar la serie anual.'
        );
        return;
      }

      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      setIsLoadingSnapshot(true);
      setSnapshotError(null);

      try {
        const sortedYears = [...years].sort((a, b) => a - b);
        for (let i = 0; i < sortedYears.length; i++) {
          const yr = sortedYears[i];
          const item = esriMetadata.availableYears.find((y) => y.year === yr);
          if (!item) continue;
          const expectedId = `esri-s2-${item.year}-${item.objectId}`;
          if (fetchedSnapshots.some((s) => s.id === expectedId)) continue;

          setSnapshotProgressText(
            `Cargando serie anual Esri: ${yr} (${i + 1}/${sortedYears.length})…`
          );
          const snap = await fetchEsriRawCategoricalSnapshot({
            feature: studyArea.feature,
            yearItem: item,
            attribution: esriMetadata.copyrightText,
            signal: controller.signal,
          });
          upsertFetchedSnapshot(snap);
        }
        setIsResultsOpen(true);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setSnapshotError(
          err instanceof Error
            ? err.message
            : 'Error al cargar la serie multianual Esri Sentinel-2.'
        );
      } finally {
        setIsLoadingSnapshot(false);
        setSnapshotProgressText(null);
      }
    },
    [
      studyArea.feature,
      esriMetadata,
      fetchedSnapshots,
      upsertFetchedSnapshot,
      setIsResultsOpen,
    ]
  );

  const fetchWorldCoverComparisonPair = useCallback(async () => {
    if (!studyArea.feature || !studyArea.metrics) {
      setSnapshotError(
        'Defina primero un área de estudio en el módulo 1 para comparar ESA WorldCover 2020 (v100) y 2021 (v200).'
      );
      return;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    setIsLoadingSnapshot(true);
    setSnapshotError(null);
    setChangeError(null);

    try {
      const years: WorldCoverYear[] = [2020, 2021];
      const pair: RasterSnapshot[] = [];

      for (const yr of years) {
        const expectedId = `esa-wc-${yr}`;
        const existing = fetchedSnapshots.find((s) => s.id === expectedId);
        if (existing) {
          pair.push(existing);
          continue;
        }
        setSnapshotProgressText(
          `Leyendo ventana COG ESA WorldCover ${yr} vía HTTP Range…`
        );
        const { buffer } = await loadWorldCoverForStudyArea({
          feature: studyArea.feature,
          studyAreaName: studyArea.name,
          year: yr,
          totalGeodeticHa: studyArea.metrics.areaHectares,
          totalGeodeticSqKm: studyArea.metrics.areaSqKm,
          signal: controller.signal,
        });
        const snap = bufferToSnapshot(buffer, expectedId, yr);
        upsertFetchedSnapshot(snap);
        pair.push(snap);
      }

      if (pair.length === 2) {
        setT1SnapshotIdState(pair[0].id);
        setT2SnapshotIdState(pair[1].id);
        setSnapshotProgressText('Calculando matriz de transición en Web Worker…');
        await executeChangeWorker(pair[0], pair[1], []);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setSnapshotError(
        err instanceof Error
          ? err.message
          : 'No fue posible recuperar el par COG de ESA WorldCover 2020/2021.'
      );
    } finally {
      setIsLoadingSnapshot(false);
      setSnapshotProgressText(null);
    }
  }, [
    studyArea.feature,
    studyArea.metrics,
    studyArea.name,
    fetchedSnapshots,
    upsertFetchedSnapshot,
    executeChangeWorker,
  ]);

  const importGeoTiffSnapshot = useCallback(
    async (file: File, yearHint: number | null) => {
      setIsLoadingSnapshot(true);
      setSnapshotProgressText(`Leyendo GeoTIFF categórico (${file.name})…`);
      setSnapshotError(null);

      try {
        const { buffer } = await loadLocalCategoricalGeoTiff(file);
        const resolvedYear = yearHint ?? extractYearFromText(file.name);
        const id = `local-tif-${Date.now()}-${Math.round(Math.random() * 1000)}`;
        const snap = bufferToSnapshot(buffer, id, resolvedYear);
        snap.label = resolvedYear
          ? `${file.name.replace(/\.(tif|tiff)$/i, '')} (${resolvedYear})`
          : file.name.replace(/\.(tif|tiff)$/i, '');

        setCustomSnapshots((prev) => [...prev, snap]);
        setSelectedStatsSourceId(`snap::${snap.id}`);

        setT1SnapshotIdState((prevT1) => {
          if (!prevT1) return snap.id;
          setT2SnapshotIdState((prevT2) => prevT2 ?? snap.id);
          return prevT1;
        });

        setIsResultsOpen(true);
      } catch (err) {
        setSnapshotError(
          err instanceof Error
            ? err.message
            : 'No fue posible importar el archivo GeoTIFF categórico.'
        );
      } finally {
        setIsLoadingSnapshot(false);
        setSnapshotProgressText(null);
      }
    },
    [setIsResultsOpen]
  );

  const removeCustomSnapshot = useCallback((id: string) => {
    setCustomSnapshots((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const runChangeAnalysis = useCallback(async () => {
    if (!t1Snapshot || !t2Snapshot) {
      setChangeError(
        'Seleccione dos fechas o periodos distintos (T1 y T2) para ejecutar el análisis de cambios.'
      );
      return;
    }
    if (t1Snapshot.id === t2Snapshot.id) {
      setChangeError(
        'T1 y T2 apuntan al mismo ráster. Seleccione dos periodos distintos.'
      );
      return;
    }
    if (requiresCrossProductHomologation && !homologationConfirmed) {
      setChangeError(
        'Al comparar productos cartográficos diferentes es obligatorio revisar y confirmar la tabla de homologación categórica antes de ejecutar el cálculo.'
      );
      return;
    }

    await executeChangeWorker(t1Snapshot, t2Snapshot, crossProductMappings);
  }, [
    t1Snapshot,
    t2Snapshot,
    requiresCrossProductHomologation,
    homologationConfirmed,
    crossProductMappings,
    executeChangeWorker,
  ]);

  const clearChangeResult = useCallback(() => {
    setChangeResult(null);
    setChangeError(null);
  }, []);

  // Rendered PNG overlays for Leaflet single map, swipe slider, and dual synchronized maps
  const t1Overlay = useMemo<RenderedChangeOverlay | null>(() => {
    if (!changeResult) return null;
    return renderChangeOverlayImage(changeResult, 't1', null);
  }, [changeResult]);

  const t2Overlay = useMemo<RenderedChangeOverlay | null>(() => {
    if (!changeResult) return null;
    return renderChangeOverlayImage(changeResult, 't2', null);
  }, [changeResult]);

  const thematicChangeOverlay = useMemo<RenderedChangeOverlay | null>(() => {
    if (
      !changeResult ||
      changeMapMode === 'swipe' ||
      changeMapMode === 'sync-dual'
    ) {
      return null;
    }
    return renderChangeOverlayImage(changeResult, changeMapMode, focalClassCode);
  }, [changeResult, changeMapMode, focalClassCode]);

  // Annual evolution series grouped by dominant product (prefers same product as T1/T2 or Esri)
  const { annualEvolution, annualEvolutionClasses, evolutionProductLabel } =
    useMemo(() => {
      const targetProduct =
        t1Snapshot?.productId ??
        snapshots.find((s) => s.year !== null)?.productId ??
        null;

      if (!targetProduct) {
        return {
          annualEvolution: [] as AnnualEvolutionPoint[],
          annualEvolutionClasses: [] as Array<{
            code: number;
            nameEs: string;
            color: string;
          }>,
          evolutionProductLabel: null as string | null,
        };
      }

      const sameProductDated = snapshots.filter(
        (s) => s.productId === targetProduct && s.year !== null
      );
      if (sameProductDated.length === 0) {
        return {
          annualEvolution: [] as AnnualEvolutionPoint[],
          annualEvolutionClasses: [] as Array<{
            code: number;
            nameEs: string;
            color: string;
          }>,
          evolutionProductLabel: null as string | null,
        };
      }

      const series = computeAnnualEvolutionSeries(sameProductDated);
      const activeCodes = new Set<number>();
      series.forEach((pt) => {
        Object.entries(pt.byClassHa).forEach(([code, ha]) => {
          if (ha > 0) activeCodes.add(Number(code));
        });
      });

      const classList = sameProductDated[0].classes
        .filter((c) => activeCodes.has(c.code))
        .map((c) => ({ code: c.code, nameEs: c.nameEs, color: c.color }));

      return {
        annualEvolution: series,
        annualEvolutionClasses: classList,
        evolutionProductLabel: sameProductDated[0].productLabel,
      };
    }, [snapshots, t1Snapshot?.productId]);

  const value = useMemo<AnalysisContextValue>(
    () => ({
      snapshots,
      isLoadingSnapshot,
      snapshotProgressText,
      snapshotError,
      fetchEsriSnapshotForYear,
      fetchEsriComparisonPair,
      fetchEsriMultiYearSeries,
      fetchWorldCoverComparisonPair,
      importGeoTiffSnapshot,
      removeCustomSnapshot,
      statsSourceOptions,
      selectedStatsSourceId,
      setSelectedStatsSourceId,
      individualStats,
      t1SnapshotId,
      setT1SnapshotId,
      t2SnapshotId,
      setT2SnapshotId,
      t1Snapshot,
      t2Snapshot,
      requiresCrossProductHomologation,
      crossProductMappings,
      updateCrossProductMapping,
      resetCrossProductMappings,
      homologationConfirmed,
      setHomologationConfirmed,
      changeResult,
      isRunningChangeWorker,
      changeError,
      runChangeAnalysis,
      clearChangeResult,
      changeMapMode,
      setChangeMapMode,
      swipePosition,
      setSwipePosition,
      focalClassCode,
      setFocalClassCode,
      t1Overlay,
      t2Overlay,
      thematicChangeOverlay,
      annualEvolution,
      annualEvolutionClasses,
      evolutionProductLabel,
    }),
    [
      snapshots,
      isLoadingSnapshot,
      snapshotProgressText,
      snapshotError,
      fetchEsriSnapshotForYear,
      fetchEsriComparisonPair,
      fetchEsriMultiYearSeries,
      fetchWorldCoverComparisonPair,
      importGeoTiffSnapshot,
      removeCustomSnapshot,
      statsSourceOptions,
      selectedStatsSourceId,
      individualStats,
      t1SnapshotId,
      setT1SnapshotId,
      t2SnapshotId,
      setT2SnapshotId,
      t1Snapshot,
      t2Snapshot,
      requiresCrossProductHomologation,
      crossProductMappings,
      updateCrossProductMapping,
      resetCrossProductMappings,
      homologationConfirmed,
      changeResult,
      isRunningChangeWorker,
      changeError,
      runChangeAnalysis,
      clearChangeResult,
      changeMapMode,
      swipePosition,
      focalClassCode,
      t1Overlay,
      t2Overlay,
      thematicChangeOverlay,
      annualEvolution,
      annualEvolutionClasses,
      evolutionProductLabel,
    ]
  );

  return (
    <AnalysisContext.Provider value={value}>
      {children}
    </AnalysisContext.Provider>
  );
}

export function useAnalysis(): AnalysisContextValue {
  const ctx = useContext(AnalysisContext);
  if (!ctx) {
    throw new Error('useAnalysis must be used within an AnalysisProvider');
  }
  return ctx;
}
