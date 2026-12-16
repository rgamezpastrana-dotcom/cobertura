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
  DYNAMIC_WORLD_CLASSES,
  DYNAMIC_WORLD_SEASONS,
  getMonthDateRange,
  MONTHS_ES,
} from '../config/dynamicWorld';
import {
  compareDynamicWorldPeriods,
  computeDynamicWorldFrameStats,
  inspectDynamicWorldPoint,
  loadDynamicWorldGeoTiff,
  parseDynamicWorldCsv,
  queryGeeBackendAvailability,
  renderDynamicWorldOverlay,
  requestGeeBackendComposite,
} from '../services/dynamicWorld';
import { generateDynamicWorldGeeScript } from '../services/dynamicWorldGeeScript';
import type {
  DynamicWorldArchitectureMode,
  DynamicWorldAvailabilityResult,
  DynamicWorldComparisonResult,
  DynamicWorldCompositeMethod,
  DynamicWorldCsvStatsRecord,
  DynamicWorldDisplayLayer,
  DynamicWorldFrameStats,
  DynamicWorldPointInspection,
  DynamicWorldRasterFrame,
  DynamicWorldRenderedOverlay,
  DynamicWorldSeasonId,
  DynamicWorldTemporalMode,
  DynamicWorldTemporalQuery,
} from '../types/dynamicWorld';
import { fetchWithTimeout, validateHttpUrl } from '../utils/http';
import { useGeoCover } from './GeoCoverContext';

interface DynamicWorldContextValue {
  // Architecture mode (Import vs Authorized Backend — zero credentials stored)
  architectureMode: DynamicWorldArchitectureMode;
  setArchitectureMode: (mode: DynamicWorldArchitectureMode) => void;
  backendUrl: string;
  setBackendUrl: (url: string) => void;
  /** Ephemeral session-only bearer token kept strictly in React memory (never persisted) */
  sessionToken: string;
  setSessionToken: (token: string) => void;

  // Temporal query & processing filters
  query: DynamicWorldTemporalQuery;
  setTemporalMode: (mode: DynamicWorldTemporalMode) => void;
  setYear: (year: number) => void;
  setMonth: (month: number) => void;
  setSeason: (season: DynamicWorldSeasonId) => void;
  setDateRange: (startDate: string, endDate: string) => void;
  setComparePeriodA: (p: { label: string; startDate: string; endDate: string }) => void;
  setComparePeriodB: (p: { label: string; startDate: string; endDate: string }) => void;
  setCompositeMethod: (method: DynamicWorldCompositeMethod) => void;
  setMinProbability: (val: number) => void;
  setMinValidObs: (val: number) => void;
  resolvedPeriod: { label: string; startDate: string; endDate: string };

  // Image availability verification
  availability: DynamicWorldAvailabilityResult | null;
  isCheckingAvailability: boolean;
  availabilityError: string | null;
  checkAvailability: () => Promise<void>;

  // Backend execution
  isRequestingBackend: boolean;
  backendError: string | null;
  runBackendComposite: () => Promise<void>;

  // Loaded GeoTIFF frames & CSV statistics (local or public HTTPS URL)
  frames: DynamicWorldRasterFrame[];
  activeFrameId: string | null;
  setActiveFrameId: (id: string | null) => void;
  activeFrame: DynamicWorldRasterFrame | null;
  csvRecords: DynamicWorldCsvStatsRecord[];
  activeCsvId: string | null;
  setActiveCsvId: (id: string | null) => void;
  activeCsv: DynamicWorldCsvStatsRecord | null;
  clipImportsToStudyArea: boolean;
  setClipImportsToStudyArea: (clip: boolean) => void;
  isImporting: boolean;
  importError: string | null;
  importLocalGeoTiff: (file: File, periodLabel?: string) => Promise<void>;
  importPublicGeoTiffUrl: (url: string, periodLabel?: string) => Promise<void>;
  importLocalCsv: (file: File, periodLabel?: string) => Promise<void>;
  importPublicCsvUrl: (url: string, periodLabel?: string) => Promise<void>;
  removeFrame: (id: string) => void;
  removeCsvRecord: (id: string) => void;

  // Display layer (classification / confidence / valid_obs) & class filter
  displayLayer: DynamicWorldDisplayLayer;
  setDisplayLayer: (layer: DynamicWorldDisplayLayer) => void;
  selectedClassCodes: number[];
  toggleClassCode: (code: number) => void;
  selectAllClasses: () => void;
  clearSelectedClasses: () => void;
  activeOverlay: DynamicWorldRenderedOverlay | null;

  // Live statistics & point pixel inspection
  activeFrameStats: DynamicWorldFrameStats | null;
  pointInspection: DynamicWorldPointInspection | null;
  inspectPointAt: (lat: number, lng: number) => void;
  clearPointInspection: () => void;

  // Two-period comparison (frames or CSV records)
  compareSlotAId: string | null;
  setCompareSlotAId: (id: string | null) => void;
  compareSlotBId: string | null;
  setCompareSlotBId: (id: string | null) => void;
  comparisonResult: DynamicWorldComparisonResult | null;

  // Temporal animation controls
  isAnimating: boolean;
  setIsAnimating: (playing: boolean) => void;
  animationIntervalMs: number;
  setAnimationIntervalMs: (ms: number) => void;

  // Standalone Google Earth Engine Code Editor script
  geeScript: string;
}

const DynamicWorldContext = createContext<DynamicWorldContextValue | null>(null);

const INITIAL_QUERY: DynamicWorldTemporalQuery = {
  mode: 'annual',
  year: 2024,
  month: 7,
  season: 'wet-mx',
  startDate: '2024-01-01',
  endDate: '2024-12-31',
  comparePeriodA: {
    label: '2020 Anual',
    startDate: '2020-01-01',
    endDate: '2020-12-31',
  },
  comparePeriodB: {
    label: '2024 Anual',
    startDate: '2024-01-01',
    endDate: '2024-12-31',
  },
  compositeMethod: 'label-mode',
  minProbability: 0.5,
  minValidObs: 3,
};

export function DynamicWorldProvider({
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

  const [architectureMode, setArchitectureMode] =
    useState<DynamicWorldArchitectureMode>('import');
  const [backendUrl, setBackendUrl] = useState('');
  // Strictly in-memory session token (never persisted to storage or repository)
  const [sessionToken, setSessionToken] = useState('');

  const [query, setQuery] = useState<DynamicWorldTemporalQuery>(INITIAL_QUERY);

  const [availability, setAvailability] =
    useState<DynamicWorldAvailabilityResult | null>(null);
  const [isCheckingAvailability, setIsCheckingAvailability] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(
    null
  );

  const [isRequestingBackend, setIsRequestingBackend] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  const [frames, setFrames] = useState<DynamicWorldRasterFrame[]>([]);
  const [activeFrameId, setActiveFrameId] = useState<string | null>(null);
  const [csvRecords, setCsvRecords] = useState<DynamicWorldCsvStatsRecord[]>(
    []
  );
  const [activeCsvId, setActiveCsvId] = useState<string | null>(null);

  const [clipImportsToStudyArea, setClipImportsToStudyArea] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [displayLayer, setDisplayLayer] =
    useState<DynamicWorldDisplayLayer>('classification');
  const [selectedClassCodes, setSelectedClassCodes] = useState<number[]>(() =>
    DYNAMIC_WORLD_CLASSES.map((c) => c.code)
  );

  const [pointInspection, setPointInspection] =
    useState<DynamicWorldPointInspection | null>(null);

  const [compareSlotAId, setCompareSlotAId] = useState<string | null>(null);
  const [compareSlotBId, setCompareSlotBId] = useState<string | null>(null);

  const [isAnimating, setIsAnimating] = useState(false);
  const [animationIntervalMs, setAnimationIntervalMs] = useState(1100);

  const abortRef = useRef<AbortController | null>(null);

  const resolvedPeriod = useMemo(() => {
    if (query.mode === 'monthly') {
      const range = getMonthDateRange(query.year, query.month);
      const monthMeta = MONTHS_ES.find((m) => m.value === query.month);
      return {
        label: `${monthMeta?.label ?? query.month} ${query.year}`,
        ...range,
      };
    }
    if (query.mode === 'seasonal') {
      const s =
        DYNAMIC_WORLD_SEASONS.find((item) => item.id === query.season) ??
        DYNAMIC_WORLD_SEASONS[0];
      const range = s.getRange(query.year);
      return {
        label: `${s.label} ${query.year}`,
        ...range,
      };
    }
    if (query.mode === 'annual') {
      return {
        label: `Anual ${query.year}`,
        startDate: `${query.year}-01-01`,
        endDate: `${query.year}-12-31`,
      };
    }
    if (query.mode === 'comparison') {
      return {
        label: `${query.comparePeriodA.label} vs ${query.comparePeriodB.label}`,
        startDate: query.comparePeriodA.startDate,
        endDate: query.comparePeriodB.endDate,
      };
    }
    return {
      label: `${query.startDate} a ${query.endDate}`,
      startDate: query.startDate,
      endDate: query.endDate,
    };
  }, [query]);

  const setTemporalMode = useCallback((mode: DynamicWorldTemporalMode) => {
    setQuery((prev) => ({ ...prev, mode }));
    setAvailabilityError(null);
  }, []);

  const setYear = useCallback((year: number) => {
    setQuery((prev) => ({ ...prev, year }));
  }, []);

  const setMonth = useCallback((month: number) => {
    setQuery((prev) => ({ ...prev, month }));
  }, []);

  const setSeason = useCallback((season: DynamicWorldSeasonId) => {
    setQuery((prev) => ({ ...prev, season }));
  }, []);

  const setDateRange = useCallback((startDate: string, endDate: string) => {
    setQuery((prev) => ({ ...prev, startDate, endDate }));
  }, []);

  const setComparePeriodA = useCallback(
    (p: { label: string; startDate: string; endDate: string }) => {
      setQuery((prev) => ({ ...prev, comparePeriodA: p }));
    },
    []
  );

  const setComparePeriodB = useCallback(
    (p: { label: string; startDate: string; endDate: string }) => {
      setQuery((prev) => ({ ...prev, comparePeriodB: p }));
    },
    []
  );

  const setCompositeMethod = useCallback(
    (compositeMethod: DynamicWorldCompositeMethod) => {
      setQuery((prev) => ({ ...prev, compositeMethod }));
    },
    []
  );

  const setMinProbability = useCallback((minProbability: number) => {
    setQuery((prev) => ({ ...prev, minProbability }));
  }, []);

  const setMinValidObs = useCallback((minValidObs: number) => {
    setQuery((prev) => ({ ...prev, minValidObs }));
  }, []);

  const activeFrame = useMemo(
    () => frames.find((f) => f.id === activeFrameId) ?? frames[0] ?? null,
    [frames, activeFrameId]
  );

  const activeCsv = useMemo(
    () => csvRecords.find((c) => c.id === activeCsvId) ?? csvRecords[0] ?? null,
    [csvRecords, activeCsvId]
  );

  // Stop animation cleanly if fewer than 2 frames exist
  useEffect(() => {
    if (frames.length < 2 && isAnimating) {
      setIsAnimating(false);
    }
  }, [frames.length, isAnimating]);

  // Temporal animation playback loop
  useEffect(() => {
    if (!isAnimating || frames.length < 2) return;
    const timer = window.setInterval(() => {
      setActiveFrameId((prevId) => {
        const idx = frames.findIndex((f) => f.id === prevId);
        const nextIdx = idx === -1 ? 0 : (idx + 1) % frames.length;
        return frames[nextIdx].id;
      });
    }, animationIntervalMs);
    return () => window.clearInterval(timer);
  }, [isAnimating, frames, animationIntervalMs]);

  const activeFrameStats = useMemo<DynamicWorldFrameStats | null>(() => {
    if (!activeFrame) return null;
    return computeDynamicWorldFrameStats({
      frame: activeFrame,
      minProbability: query.minProbability,
      minValidObs: query.minValidObs,
      compositeMethod: query.compositeMethod,
    });
  }, [
    activeFrame,
    query.minProbability,
    query.minValidObs,
    query.compositeMethod,
  ]);

  const activeOverlay = useMemo<DynamicWorldRenderedOverlay | null>(() => {
    if (!activeFrame) return null;
    return renderDynamicWorldOverlay({
      frame: activeFrame,
      displayLayer,
      selectedClassCodes,
      minProbability: query.minProbability,
      minValidObs: query.minValidObs,
      maxValidObs: activeFrameStats?.maxValidObs ?? 20,
    });
  }, [
    activeFrame,
    displayLayer,
    selectedClassCodes,
    query.minProbability,
    query.minValidObs,
    activeFrameStats?.maxValidObs,
  ]);

  const toggleClassCode = useCallback((code: number) => {
    setSelectedClassCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }, []);

  const selectAllClasses = useCallback(() => {
    setSelectedClassCodes(DYNAMIC_WORLD_CLASSES.map((c) => c.code));
  }, []);

  const clearSelectedClasses = useCallback(() => {
    setSelectedClassCodes([]);
  }, []);

  const registerFrame = useCallback(
    (frame: DynamicWorldRasterFrame) => {
      setFrames((prev) => {
        const next = [...prev, frame];
        if (next.length === 1) {
          setCompareSlotAId(frame.id);
        } else if (next.length === 2) {
          setCompareSlotBId(frame.id);
        }
        return next;
      });
      setActiveFrameId(frame.id);
      setLayerVisibility('dynamic-world-layer', true);
      setIsResultsOpen(true);

      const [west, south, east, north] = frame.bbox;
      const span = Math.max(0.02, east - west, north - south);
      dispatchMapCommand({
        type: 'fly-to',
        center: [(south + north) / 2, (west + east) / 2],
        zoom: Math.max(6, Math.min(13, Math.round(9 - Math.log2(span)))),
      });
    },
    [setLayerVisibility, setIsResultsOpen, dispatchMapCommand]
  );

  const registerCsvRecord = useCallback(
    (record: DynamicWorldCsvStatsRecord) => {
      setCsvRecords((prev) => {
        const next = [...prev, record];
        if (!compareSlotAId && frames.length === 0 && next.length === 1) {
          setCompareSlotAId(record.id);
        } else if (!compareSlotBId && frames.length === 0 && next.length === 2) {
          setCompareSlotBId(record.id);
        }
        return next;
      });
      setActiveCsvId(record.id);
      setIsResultsOpen(true);
    },
    [compareSlotAId, compareSlotBId, frames.length, setIsResultsOpen]
  );

  const importLocalGeoTiff = useCallback(
    async (file: File, periodLabel?: string) => {
      setIsImporting(true);
      setImportError(null);
      try {
        const frame = await loadDynamicWorldGeoTiff({
          source: file,
          label: periodLabel?.trim() || file.name.replace(/\.(tif|tiff)$/i, ''),
          periodStart: resolvedPeriod.startDate,
          periodEnd: resolvedPeriod.endDate,
          studyAreaFeature: studyArea.feature,
          clipToStudyArea: clipImportsToStudyArea && Boolean(studyArea.feature),
          sourceOrigin: 'local-file',
        });
        registerFrame(frame);
      } catch (err) {
        setImportError(
          err instanceof Error
            ? err.message
            : 'No fue posible leer el GeoTIFF de Dynamic World.'
        );
      } finally {
        setIsImporting(false);
      }
    },
    [
      resolvedPeriod.startDate,
      resolvedPeriod.endDate,
      studyArea.feature,
      clipImportsToStudyArea,
      registerFrame,
    ]
  );

  const importPublicGeoTiffUrl = useCallback(
    async (url: string, periodLabel?: string) => {
      setIsImporting(true);
      setImportError(null);
      try {
        const frame = await loadDynamicWorldGeoTiff({
          source: url,
          label: periodLabel?.trim() || resolvedPeriod.label,
          periodStart: resolvedPeriod.startDate,
          periodEnd: resolvedPeriod.endDate,
          studyAreaFeature: studyArea.feature,
          clipToStudyArea: clipImportsToStudyArea && Boolean(studyArea.feature),
          sourceOrigin: 'public-url',
        });
        registerFrame(frame);
      } catch (err) {
        setImportError(
          err instanceof Error
            ? err.message
            : 'No fue posible recuperar el GeoTIFF desde el servidor público. Verifique la URL y las cabeceras CORS.'
        );
      } finally {
        setIsImporting(false);
      }
    },
    [
      resolvedPeriod.label,
      resolvedPeriod.startDate,
      resolvedPeriod.endDate,
      studyArea.feature,
      clipImportsToStudyArea,
      registerFrame,
    ]
  );

  const importLocalCsv = useCallback(
    async (file: File, periodLabel?: string) => {
      setIsImporting(true);
      setImportError(null);
      try {
        const text = await file.text();
        const record = parseDynamicWorldCsv(
          text,
          periodLabel?.trim() || file.name.replace(/\.csv$/i, ''),
          file.name
        );
        registerCsvRecord(record);
      } catch (err) {
        setImportError(
          err instanceof Error
            ? err.message
            : 'No fue posible interpretar el archivo CSV de estadísticas.'
        );
      } finally {
        setIsImporting(false);
      }
    },
    [registerCsvRecord]
  );

  const importPublicCsvUrl = useCallback(
    async (url: string, periodLabel?: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsImporting(true);
      setImportError(null);
      try {
        const safeUrl = validateHttpUrl(url);
        const res = await fetchWithTimeout(
          safeUrl,
          { signal: controller.signal },
          {
            timeoutMs: 20_000,
            contextLabel: 'el archivo CSV público de Dynamic World',
          }
        );
        if (!res.ok) {
          throw new Error(
            `El servidor público respondió HTTP ${res.status} al descargar el CSV.`
          );
        }
        const text = await res.text();
        const record = parseDynamicWorldCsv(
          text,
          periodLabel?.trim() || resolvedPeriod.label,
          safeUrl
        );
        registerCsvRecord(record);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setImportError(
          err instanceof Error
            ? err.message
            : 'No fue posible recuperar el archivo CSV remoto.'
        );
      } finally {
        setIsImporting(false);
      }
    },
    [resolvedPeriod.label, registerCsvRecord]
  );

  const removeFrame = useCallback(
    (id: string) => {
      setFrames((prev) => {
        const next = prev.filter((f) => f.id !== id);
        if (activeFrameId === id) {
          setActiveFrameId(next[0]?.id ?? null);
        }
        if (compareSlotAId === id) setCompareSlotAId(next[0]?.id ?? null);
        if (compareSlotBId === id) setCompareSlotBId(next[1]?.id ?? null);
        return next;
      });
    },
    [activeFrameId, compareSlotAId, compareSlotBId]
  );

  const removeCsvRecord = useCallback(
    (id: string) => {
      setCsvRecords((prev) => {
        const next = prev.filter((c) => c.id !== id);
        if (activeCsvId === id) setActiveCsvId(next[0]?.id ?? null);
        if (compareSlotAId === id) setCompareSlotAId(null);
        if (compareSlotBId === id) setCompareSlotBId(null);
        return next;
      });
    },
    [activeCsvId, compareSlotAId, compareSlotBId]
  );

  const checkAvailability = useCallback(async () => {
    setAvailabilityError(null);

    if (architectureMode === 'backend' && backendUrl.trim()) {
      if (!studyArea.feature) {
        setAvailabilityError(
          'Defina primero un área de estudio en el módulo 1 para consultar la disponibilidad de imágenes en Earth Engine.'
        );
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsCheckingAvailability(true);
      try {
        const res = await queryGeeBackendAvailability({
          backendUrl,
          sessionToken,
          studyAreaFeature: studyArea.feature,
          startDate: resolvedPeriod.startDate,
          endDate: resolvedPeriod.endDate,
          periodLabel: resolvedPeriod.label,
          signal: controller.signal,
        });
        setAvailability(res);
        setIsResultsOpen(true);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setAvailabilityError(
          err instanceof Error
            ? err.message
            : 'No fue posible consultar la disponibilidad en el backend autorizado.'
        );
      } finally {
        setIsCheckingAvailability(false);
      }
      return;
    }

    // Honest local inspection when no GEE backend is configured (never fabricating scene counts)
    const matchingFrames = frames.filter(
      (f) =>
        f.periodStart === resolvedPeriod.startDate &&
        f.periodEnd === resolvedPeriod.endDate
    );
    const matchingCsv = csvRecords.find(
      (c) =>
        c.periodStart === resolvedPeriod.startDate &&
        c.periodEnd === resolvedPeriod.endDate
    );

    const knownScenes =
      matchingCsv?.sceneCount ?? matchingFrames[0]?.sceneCountMetadata ?? null;

    setAvailability({
      source: 'local-frames',
      periodLabel: resolvedPeriod.label,
      startDate: resolvedPeriod.startDate,
      endDate: resolvedPeriod.endDate,
      imageCount: knownScenes,
      firstImageDate: matchingCsv?.periodStart ?? null,
      lastImageDate: matchingCsv?.periodEnd ?? null,
      note:
        knownScenes !== null
          ? `Conteo real registrado en los metadatos importados de Earth Engine (${knownScenes} escenas).`
          : 'Sin backend de Google Earth Engine configurado: la consulta en vivo de GOOGLE/DYNAMICWORLD/V1 requiere conectar un backend autorizado o ejecutar el script independiente en GEE Code Editor (que imprime el conteo exacto de imágenes para este periodo).',
      checkedAt: new Date().toISOString(),
    });
    setIsResultsOpen(true);
  }, [
    architectureMode,
    backendUrl,
    sessionToken,
    studyArea.feature,
    resolvedPeriod,
    frames,
    csvRecords,
    setIsResultsOpen,
  ]);

  const runBackendComposite = useCallback(async () => {
    if (!backendUrl.trim()) {
      setBackendError(
        'Configure la URL HTTPS de un backend autorizado de Google Earth Engine o utilice la modalidad de importación GeoTIFF / CSV.'
      );
      return;
    }
    if (!studyArea.feature) {
      setBackendError(
        'Defina primero un área de estudio en el módulo 1 para solicitar composiciones a Earth Engine.'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRequestingBackend(true);
    setBackendError(null);

    try {
      const res = await requestGeeBackendComposite({
        backendUrl,
        sessionToken,
        studyAreaFeature: studyArea.feature,
        startDate: resolvedPeriod.startDate,
        endDate: resolvedPeriod.endDate,
        periodLabel: resolvedPeriod.label,
        compositeMethod: query.compositeMethod,
        minProbability: query.minProbability,
        minValidObs: query.minValidObs,
        signal: controller.signal,
      });

      if (res.geotiffUrl) {
        const frame = await loadDynamicWorldGeoTiff({
          source: res.geotiffUrl,
          label: resolvedPeriod.label,
          periodStart: resolvedPeriod.startDate,
          periodEnd: resolvedPeriod.endDate,
          studyAreaFeature: studyArea.feature,
          clipToStudyArea: true,
          sourceOrigin: 'gee-backend',
        });
        frame.sceneCountMetadata = res.sceneCount;
        registerFrame(frame);
      }

      if (res.csvText) {
        const rec = parseDynamicWorldCsv(
          res.csvText,
          resolvedPeriod.label,
          `${backendUrl.trim()} (GOOGLE/DYNAMICWORLD/V1)`
        );
        if (res.sceneCount !== null) rec.sceneCount = res.sceneCount;
        registerCsvRecord(rec);
      }

      if (!res.geotiffUrl && !res.csvText) {
        throw new Error(
          'El backend no devolvió ni geotiffUrl ni csvText en la respuesta.'
        );
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setBackendError(
        err instanceof Error
          ? err.message
          : 'Error al solicitar la composición al backend autorizado de Earth Engine.'
      );
    } finally {
      setIsRequestingBackend(false);
    }
  }, [
    backendUrl,
    sessionToken,
    studyArea.feature,
    resolvedPeriod,
    query.compositeMethod,
    query.minProbability,
    query.minValidObs,
    registerFrame,
    registerCsvRecord,
  ]);

  const inspectPointAt = useCallback(
    (lat: number, lng: number) => {
      if (!activeFrame) return;
      const result = inspectDynamicWorldPoint({
        frame: activeFrame,
        lat,
        lng,
        minProbability: query.minProbability,
        minValidObs: query.minValidObs,
      });
      setPointInspection(result);
      setIsResultsOpen(true);
    },
    [activeFrame, query.minProbability, query.minValidObs, setIsResultsOpen]
  );

  const clearPointInspection = useCallback(() => {
    setPointInspection(null);
  }, []);

  // Two-period comparison (supports comparing any two frames or CSV records)
  const comparisonResult = useMemo<DynamicWorldComparisonResult | null>(() => {
    if (!compareSlotAId || !compareSlotBId || compareSlotAId === compareSlotBId) {
      return null;
    }

    const resolveSlot = (slotId: string) => {
      const frame = frames.find((f) => f.id === slotId) ?? null;
      if (frame) {
        const st = computeDynamicWorldFrameStats({
          frame,
          minProbability: query.minProbability,
          minValidObs: query.minValidObs,
          compositeMethod: query.compositeMethod,
        });
        return {
          stats: {
            label: st.frameLabel,
            totalAreaHa: st.totalValidAreaHa,
            classes: st.classes,
          },
          frame,
        };
      }
      const csv = csvRecords.find((c) => c.id === slotId) ?? null;
      if (csv) {
        return {
          stats: {
            label: csv.label,
            totalAreaHa: csv.totalAreaHa,
            classes: csv.classes,
          },
          frame: null,
        };
      }
      return null;
    };

    const a = resolveSlot(compareSlotAId);
    const b = resolveSlot(compareSlotBId);
    if (!a || !b) return null;

    return compareDynamicWorldPeriods({
      statsA: a.stats,
      statsB: b.stats,
      frameA: a.frame,
      frameB: b.frame,
      minProbability: query.minProbability,
      minValidObs: query.minValidObs,
    });
  }, [
    compareSlotAId,
    compareSlotBId,
    frames,
    csvRecords,
    query.minProbability,
    query.minValidObs,
    query.compositeMethod,
  ]);

  const geeScript = useMemo(
    () =>
      generateDynamicWorldGeeScript({
        studyAreaFeature: studyArea.feature,
        studyAreaName: studyArea.name,
        query,
        startDate: resolvedPeriod.startDate,
        endDate: resolvedPeriod.endDate,
        periodLabel: resolvedPeriod.label,
      }),
    [studyArea.feature, studyArea.name, query, resolvedPeriod]
  );

  const value = useMemo<DynamicWorldContextValue>(
    () => ({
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
      availability,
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
      activeCsv,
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
      activeOverlay,
      activeFrameStats,
      pointInspection,
      inspectPointAt,
      clearPointInspection,
      compareSlotAId,
      setCompareSlotAId,
      compareSlotBId,
      setCompareSlotBId,
      comparisonResult,
      isAnimating,
      setIsAnimating,
      animationIntervalMs,
      setAnimationIntervalMs,
      geeScript,
    }),
    [
      architectureMode,
      backendUrl,
      sessionToken,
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
      availability,
      isCheckingAvailability,
      availabilityError,
      checkAvailability,
      isRequestingBackend,
      backendError,
      runBackendComposite,
      frames,
      activeFrameId,
      activeFrame,
      csvRecords,
      activeCsvId,
      activeCsv,
      clipImportsToStudyArea,
      isImporting,
      importError,
      importLocalGeoTiff,
      importPublicGeoTiffUrl,
      importLocalCsv,
      importPublicCsvUrl,
      removeFrame,
      removeCsvRecord,
      displayLayer,
      selectedClassCodes,
      toggleClassCode,
      selectAllClasses,
      clearSelectedClasses,
      activeOverlay,
      activeFrameStats,
      pointInspection,
      inspectPointAt,
      clearPointInspection,
      compareSlotAId,
      compareSlotBId,
      comparisonResult,
      isAnimating,
      animationIntervalMs,
      geeScript,
    ]
  );

  return (
    <DynamicWorldContext.Provider value={value}>
      {children}
    </DynamicWorldContext.Provider>
  );
}

export function useDynamicWorld(): DynamicWorldContextValue {
  const ctx = useContext(DynamicWorldContext);
  if (!ctx) {
    throw new Error(
      'useDynamicWorld must be used within a DynamicWorldProvider'
    );
  }
  return ctx;
}
