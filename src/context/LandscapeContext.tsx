import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { INEGI_SERIES_MAP } from '../config/inegiCatalog';
import {
  buildLandscapePeriodComparison,
  rasterizeInegiFeaturesToSnapshot,
  renderLandscapeMapOverlay,
  runLandscapeEcologyInWorker,
} from '../services/landscapeEcology';
import type { RasterSnapshot } from '../types/analysis';
import type {
  ConnectivityRule,
  EdgeDistanceMeters,
  LandscapeAnalysisResult,
  LandscapeMapMode,
  LandscapePeriodComparison,
  LandscapeRenderedOverlay,
} from '../types/landscape';
import { useAnalysis } from './AnalysisContext';
import { useGeoCover } from './GeoCoverContext';
import { useMexicoVegetation } from './MexicoVegetationContext';

interface LandscapeContextValue {
  /** All categorical snapshots available (global rasters + rasterized INEGI when loaded) */
  availableSnapshots: RasterSnapshot[];
  selectedSnapshotId: string | null;
  setSelectedSnapshotId: (id: string | null) => void;
  selectedSnapshot: RasterSnapshot | null;

  /** Habitat selection (single or multiple categories) */
  selectedHabitatCodes: number[];
  toggleHabitatCode: (code: number) => void;
  setHabitatCodes: (codes: number[]) => void;

  /** Analysis configuration */
  connectivity: ConnectivityRule;
  setConnectivity: (rule: ConnectivityRule) => void;
  edgeDistanceM: EdgeDistanceMeters;
  setEdgeDistanceM: (m: EdgeDistanceMeters) => void;
  connectanceThresholdM: number;
  setConnectanceThresholdM: (m: number) => void;

  /** Map visualization mode (patches / edges / core / isolation) */
  mapMode: LandscapeMapMode;
  setMapMode: (mode: LandscapeMapMode) => void;

  /** Async Web Worker execution state */
  isRunning: boolean;
  progressStage: string | null;
  errorMessage: string | null;
  runSingleAnalysis: () => Promise<void>;
  cancelAnalysis: () => void;

  /** Active single-period result & rendered overlay */
  activeResult: LandscapeAnalysisResult | null;
  activeOverlay: LandscapeRenderedOverlay | null;

  /** Two-period comparison */
  compareT1SnapshotId: string | null;
  setCompareT1SnapshotId: (id: string | null) => void;
  compareT2SnapshotId: string | null;
  setCompareT2SnapshotId: (id: string | null) => void;
  comparisonResult: LandscapePeriodComparison | null;
  displayComparePeriod: 't1' | 't2';
  setDisplayComparePeriod: (p: 't1' | 't2') => void;
  runPeriodComparison: () => Promise<void>;
  clearComparison: () => void;
}

const LandscapeContext = createContext<LandscapeContextValue | null>(null);

function pickDefaultHabitatCodes(snapshot: RasterSnapshot): number[] {
  if (snapshot.productId === 'esri-s2') {
    if (snapshot.classes.some((c) => c.code === 2)) return [2]; // Trees
  }
  if (snapshot.productId === 'esa-worldcover') {
    if (snapshot.classes.some((c) => c.code === 10)) return [10]; // Tree cover
  }
  if (snapshot.productId === 'dynamic-world') {
    if (snapshot.classes.some((c) => c.code === 1)) return [1]; // Trees
  }
  // Fallback: first class containing Bosque / Selva / Árboles / Vegetación or first class
  const vegClass = snapshot.classes.find((c) =>
    /bosque|selva|árbol|arbol|manglar|matorral|vegetaci/i.test(c.nameEs)
  );
  if (vegClass) return [vegClass.code];
  return snapshot.classes.length > 0 ? [snapshot.classes[0].code] : [];
}

export function LandscapeProvider({ children }: { children: React.ReactNode }) {
  const { studyArea, setLayerVisibility, setIsResultsOpen } = useGeoCover();
  const { snapshots: rasterSnapshots } = useAnalysis();
  const { activeDataset: inegiDataset } = useMexicoVegetation();

  // Optional rasterized snapshot when active INEGI USyV polygons are loaded in Module 2
  const inegiRasterSnapshot = useMemo<RasterSnapshot | null>(() => {
    if (!inegiDataset || inegiDataset.features.length === 0) return null;
    const seriesMeta = INEGI_SERIES_MAP[inegiDataset.seriesId];
    const yearMatch = String(seriesMeta?.referenceYear ?? '2018').match(/\d{4}/);
    const numericYear = yearMatch ? Number.parseInt(yearMatch[0], 10) : 2018;
    return rasterizeInegiFeaturesToSnapshot({
      features: inegiDataset.features,
      seriesLabel: seriesMeta?.label ?? `Serie ${inegiDataset.seriesId}`,
      referenceYear: numericYear,
      studyAreaFeature: studyArea.feature,
    });
  }, [inegiDataset, studyArea.feature]);

  const availableSnapshots = useMemo<RasterSnapshot[]>(() => {
    return inegiRasterSnapshot
      ? [...rasterSnapshots, inegiRasterSnapshot]
      : rasterSnapshots;
  }, [rasterSnapshots, inegiRasterSnapshot]);

  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(
    null
  );
  const [selectedHabitatCodes, setSelectedHabitatCodes] = useState<number[]>(
    []
  );
  const [connectivity, setConnectivity] = useState<ConnectivityRule>(8);
  const [edgeDistanceM, setEdgeDistanceM] = useState<EdgeDistanceMeters>(100);
  const [connectanceThresholdM, setConnectanceThresholdM] =
    useState<number>(500);
  const [mapMode, setMapMode] = useState<LandscapeMapMode>('patches');

  const [isRunning, setIsRunning] = useState(false);
  const [progressStage, setProgressStage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [singleResult, setSingleResult] =
    useState<LandscapeAnalysisResult | null>(null);

  const [compareT1SnapshotId, setCompareT1SnapshotId] = useState<string | null>(
    null
  );
  const [compareT2SnapshotId, setCompareT2SnapshotId] = useState<string | null>(
    null
  );
  const [comparisonResult, setComparisonResult] =
    useState<LandscapePeriodComparison | null>(null);
  const [displayComparePeriod, setDisplayComparePeriod] = useState<'t1' | 't2'>(
    't2'
  );

  const abortRef = useRef<AbortController | null>(null);
  const lastProductRef = useRef<string | null>(null);

  // Reset results cleanly when study area changes
  useEffect(() => {
    abortRef.current?.abort();
    setSingleResult(null);
    setComparisonResult(null);
    setErrorMessage(null);
  }, [studyArea.updatedAt]);

  // Keep selectedSnapshotId and comparison defaults synchronized with available snapshots
  useEffect(() => {
    if (availableSnapshots.length === 0) {
      setSelectedSnapshotId(null);
      setCompareT1SnapshotId(null);
      setCompareT2SnapshotId(null);
      return;
    }

    if (
      !selectedSnapshotId ||
      !availableSnapshots.some((s) => s.id === selectedSnapshotId)
    ) {
      setSelectedSnapshotId(availableSnapshots[availableSnapshots.length - 1].id);
    }

    if (
      !compareT1SnapshotId ||
      !availableSnapshots.some((s) => s.id === compareT1SnapshotId)
    ) {
      setCompareT1SnapshotId(availableSnapshots[0].id);
    }

    if (
      !compareT2SnapshotId ||
      !availableSnapshots.some((s) => s.id === compareT2SnapshotId)
    ) {
      setCompareT2SnapshotId(
        availableSnapshots.length > 1
          ? availableSnapshots[availableSnapshots.length - 1].id
          : availableSnapshots[0].id
      );
    }
  }, [
    availableSnapshots,
    selectedSnapshotId,
    compareT1SnapshotId,
    compareT2SnapshotId,
  ]);

  const selectedSnapshot = useMemo(
    () =>
      availableSnapshots.find((s) => s.id === selectedSnapshotId) ??
      availableSnapshots[availableSnapshots.length - 1] ??
      null,
    [availableSnapshots, selectedSnapshotId]
  );

  // Auto-select default habitat codes when snapshot product/class schema changes
  useEffect(() => {
    if (!selectedSnapshot) {
      setSelectedHabitatCodes([]);
      lastProductRef.current = null;
      return;
    }
    const schemaKey = `${selectedSnapshot.productId}::${selectedSnapshot.classes.map((c) => c.code).join(',')}`;
    if (lastProductRef.current !== schemaKey) {
      lastProductRef.current = schemaKey;
      setSelectedHabitatCodes(pickDefaultHabitatCodes(selectedSnapshot));
    }
  }, [selectedSnapshot]);

  const toggleHabitatCode = useCallback((code: number) => {
    setSelectedHabitatCodes((prev) =>
      prev.includes(code)
        ? prev.filter((c) => c !== code)
        : [...prev, code].sort((a, b) => a - b)
    );
  }, []);

  const setHabitatCodes = useCallback((codes: number[]) => {
    setSelectedHabitatCodes([...codes].sort((a, b) => a - b));
  }, []);

  const cancelAnalysis = useCallback(() => {
    abortRef.current?.abort();
    setIsRunning(false);
    setProgressStage(null);
  }, []);

  const runSingleAnalysis = useCallback(async () => {
    if (!selectedSnapshot) {
      setErrorMessage(
        'Cargue primero una capa categórica de cobertura terrestre o vegetación para ejecutar el análisis de ecología del paisaje.'
      );
      return;
    }
    if (selectedHabitatCodes.length === 0) {
      setErrorMessage(
        'Seleccione al menos una categoría de cobertura que represente el hábitat de interés.'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setErrorMessage(null);
    setProgressStage('Iniciando Web Worker de ecología del paisaje…');

    try {
      const res = await runLandscapeEcologyInWorker({
        snapshot: selectedSnapshot,
        habitatCodes: selectedHabitatCodes,
        connectivity,
        edgeDistanceM,
        connectanceThresholdM,
        onProgress: setProgressStage,
        signal: controller.signal,
      });
      setSingleResult(res);
      setLayerVisibility('landscape-ecology-layer', true);
      setIsResultsOpen(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No se pudo completar el análisis de ecología del paisaje.'
      );
    } finally {
      setIsRunning(false);
      setProgressStage(null);
    }
  }, [
    selectedSnapshot,
    selectedHabitatCodes,
    connectivity,
    edgeDistanceM,
    connectanceThresholdM,
    setLayerVisibility,
    setIsResultsOpen,
  ]);

  const runPeriodComparison = useCallback(async () => {
    const snap1 = availableSnapshots.find((s) => s.id === compareT1SnapshotId);
    const snap2 = availableSnapshots.find((s) => s.id === compareT2SnapshotId);
    if (!snap1 || !snap2) {
      setErrorMessage('Seleccione dos periodos categóricos distintos para comparar.');
      return;
    }
    if (snap1.id === snap2.id) {
      setErrorMessage('Los periodos T1 y T2 deben corresponder a fechas distintas.');
      return;
    }
    if (selectedHabitatCodes.length === 0) {
      setErrorMessage(
        'Seleccione al menos una categoría de hábitat antes de comparar periodos.'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setErrorMessage(null);

    try {
      // Match habitat codes cleanly for both snapshots (if same product, identical codes; else fallback to default if none present)
      const codes1 = selectedHabitatCodes.filter((c) =>
        snap1.classes.some((cls) => cls.code === c)
      );
      const codes2 = selectedHabitatCodes.filter((c) =>
        snap2.classes.some((cls) => cls.code === c)
      );
      const effectiveCodes1 =
        codes1.length > 0 ? codes1 : pickDefaultHabitatCodes(snap1);
      const effectiveCodes2 =
        codes2.length > 0 ? codes2 : pickDefaultHabitatCodes(snap2);

      setProgressStage(`Analizando Periodo T1 (${snap1.dateLabel})…`);
      const res1 = await runLandscapeEcologyInWorker({
        snapshot: snap1,
        habitatCodes: effectiveCodes1,
        connectivity,
        edgeDistanceM,
        connectanceThresholdM,
        onProgress: (st) => setProgressStage(`T1 (${snap1.dateLabel}): ${st}`),
        signal: controller.signal,
      });

      setProgressStage(`Analizando Periodo T2 (${snap2.dateLabel})…`);
      const res2 = await runLandscapeEcologyInWorker({
        snapshot: snap2,
        habitatCodes: effectiveCodes2,
        connectivity,
        edgeDistanceM,
        connectanceThresholdM,
        onProgress: (st) => setProgressStage(`T2 (${snap2.dateLabel}): ${st}`),
        signal: controller.signal,
      });

      const cmp = buildLandscapePeriodComparison(res1, res2);
      setComparisonResult(cmp);
      setSingleResult(res2);
      setDisplayComparePeriod('t2');
      setLayerVisibility('landscape-ecology-layer', true);
      setIsResultsOpen(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No se pudo completar la comparación de ecología del paisaje entre dos periodos.'
      );
    } finally {
      setIsRunning(false);
      setProgressStage(null);
    }
  }, [
    availableSnapshots,
    compareT1SnapshotId,
    compareT2SnapshotId,
    selectedHabitatCodes,
    connectivity,
    edgeDistanceM,
    connectanceThresholdM,
    setLayerVisibility,
    setIsResultsOpen,
  ]);

  const clearComparison = useCallback(() => {
    setComparisonResult(null);
  }, []);

  // Determine which LandscapeAnalysisResult drives the live map overlay
  const activeResult = useMemo(() => {
    if (comparisonResult) {
      return displayComparePeriod === 't1'
        ? comparisonResult.t1
        : comparisonResult.t2;
    }
    return singleResult;
  }, [comparisonResult, displayComparePeriod, singleResult]);

  const activeOverlay = useMemo<LandscapeRenderedOverlay | null>(() => {
    if (!activeResult) return null;
    return renderLandscapeMapOverlay(activeResult, mapMode);
  }, [activeResult, mapMode]);

  const value = useMemo<LandscapeContextValue>(
    () => ({
      availableSnapshots,
      selectedSnapshotId,
      setSelectedSnapshotId,
      selectedSnapshot,
      selectedHabitatCodes,
      toggleHabitatCode,
      setHabitatCodes,
      connectivity,
      setConnectivity,
      edgeDistanceM,
      setEdgeDistanceM,
      connectanceThresholdM,
      setConnectanceThresholdM,
      mapMode,
      setMapMode,
      isRunning,
      progressStage,
      errorMessage,
      runSingleAnalysis,
      cancelAnalysis,
      activeResult,
      activeOverlay,
      compareT1SnapshotId,
      setCompareT1SnapshotId,
      compareT2SnapshotId,
      setCompareT2SnapshotId,
      comparisonResult,
      displayComparePeriod,
      setDisplayComparePeriod,
      runPeriodComparison,
      clearComparison,
    }),
    [
      availableSnapshots,
      selectedSnapshotId,
      selectedSnapshot,
      selectedHabitatCodes,
      toggleHabitatCode,
      setHabitatCodes,
      connectivity,
      edgeDistanceM,
      connectanceThresholdM,
      mapMode,
      isRunning,
      progressStage,
      errorMessage,
      runSingleAnalysis,
      cancelAnalysis,
      activeResult,
      activeOverlay,
      compareT1SnapshotId,
      compareT2SnapshotId,
      comparisonResult,
      displayComparePeriod,
      runPeriodComparison,
      clearComparison,
    ]
  );

  return (
    <LandscapeContext.Provider value={value}>
      {children}
    </LandscapeContext.Provider>
  );
}

export function useLandscape(): LandscapeContextValue {
  const ctx = useContext(LandscapeContext);
  if (!ctx) {
    throw new Error('useLandscape must be used within a LandscapeProvider');
  }
  return ctx;
}
