import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DYNAMIC_WORLD_CLASSES } from '../config/dynamicWorld';
import { INEGI_SERIES_MAP } from '../config/inegiCatalog';
import { SPECTRAL_INDEX_MAP } from '../config/spectralIndices';
import {
  composeCartographicMapCanvasBlob,
  composeCartographicMapPdfBlob,
  computeVerifiedOutputDimensions,
  type CartographicDataBundle,
} from '../services/cartographicExport';
import {
  buildAnnualEvolutionChartSvg,
  buildCompositionChartSvg,
  buildPatchDistributionChartSvg,
  buildSpectralHistogramChartSvg,
  buildSpectralProfileChartSvg,
  rasterizeSvgToDpiPngBlob,
} from '../services/chartExport';
import { generateScientificReportPdfBlob } from '../services/scientificReport';
import {
  buildInegiAoiReportSnapshot,
  buildRasterStatsAoiReportSnapshot,
} from '../services/aoiReportSnapshot';
import { RASTER_NODATA } from '../services/analysisService';
import type { SnapshotClassDef } from '../types/analysis';
import type {
  AoiReportModuleId,
  AoiReportSnapshot,
} from '../types/aoiReport';
import type {
  CartographicLayoutConfig,
  ExportableChartItem,
  ExportableRasterItem,
  ExportProgressState,
  MapExportFormat,
  MapLayerChoice,
  ScientificReportConfig,
  VerifiedOutputDimensions,
} from '../types/export';
import {
  serializeStudyAreaToGeoJson,
  serializeStudyAreaToKml,
} from '../utils/geometry';
import {
  createFloat32GeoTiffBlob,
  createUint16GeoTiffBlob,
} from '../utils/geotiffWriter';
import {
  createXlsxWorkbookBlob,
  type XlsxWorksheetSpec,
} from '../utils/xlsxWriter';
import {
  formatThematicCodeCell,
  isOfficialThematicCode,
} from '../utils/thematicCode';
import { useAnalysis } from './AnalysisContext';
import { useDynamicWorld } from './DynamicWorldContext';
import { useGeoCover } from './GeoCoverContext';
import { useLandscape } from './LandscapeContext';
import { useMexicoVegetation } from './MexicoVegetationContext';
import { useSpectral } from './SpectralContext';

export interface ReportSectionStatusItem {
  number: number;
  title: string;
  available: boolean;
  detail: string;
}

export type CsvExportKind =
  | 'territorial'
  | 'change-summary'
  | 'transition-matrix'
  | 'spectral-stats'
  | 'spectral-zonal'
  | 'landscape-metrics'
  | 'landscape-patches';

interface ExportContextValue {
  mapLayerChoices: MapLayerChoice[];
  activeMapChoice: MapLayerChoice;
  mapConfig: CartographicLayoutConfig;
  updateMapConfig: (patch: Partial<CartographicLayoutConfig>) => void;
  verifiedDims: VerifiedOutputDimensions;

  reportConfig: ScientificReportConfig;
  updateReportConfig: (patch: Partial<ScientificReportConfig>) => void;
  reportSectionStatuses: ReportSectionStatusItem[];

  // Live preview state (revoked cleanly on replace/unmount)
  previewUrl: string | null;
  previewMeta: {
    dims: VerifiedOutputDimensions;
    layerLabel: string;
    generatedAt: string;
  } | null;

  // Progress & cancellation
  progress: ExportProgressState;
  errorMessage: string | null;
  successMessage: string | null;
  clearMessages: () => void;
  cancelActiveExport: () => void;

  // Map & report actions
  generateMapPreview: () => Promise<void>;
  exportMap: (format: MapExportFormat) => Promise<void>;
  exportScientificReport: () => Promise<void>;

  // Data export inventories & actions
  rasterInventory: ExportableRasterItem[];
  hasInegiWmsOnly: boolean;
  chartInventory: ExportableChartItem[];
  availableCsvKinds: Record<CsvExportKind, boolean>;
  hasAnyTabularData: boolean;

  // Dedicated Scientific & Cartographic AOI PDF Report modal
  availableAoiReportSnapshots: AoiReportSnapshot[];
  hasValidAoiReportData: boolean;
  isAoiReportModalOpen: boolean;
  aoiReportPreferredModule: AoiReportModuleId | null;
  openAoiReportModal: (preferredModule?: AoiReportModuleId) => void;
  closeAoiReportModal: () => void;

  exportCategoricalGeoTiff: (snapshotId: string) => void;
  exportSpectralGeoTiff: (layerId: string) => void;
  exportStudyAreaGeoJson: () => void;
  exportStudyAreaKml: () => void;
  exportInegiGeoJson: () => void;
  exportCsvDataset: (kind: CsvExportKind) => void;
  exportSessionXlsx: () => Promise<void>;
  exportChart: (chartId: string, format: 'svg' | 'png') => Promise<void>;
}

const ExportContext = createContext<ExportContextValue | null>(null);

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16) || 27,
      Number.parseInt(clean.slice(2, 4), 16) || 67,
      Number.parseInt(clean.slice(4, 6), 16) || 50,
    ];
  }
  return [27, 67, 50];
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 4000);
}

function csvEscape(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildCsvBlob(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): Blob {
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ];
  return new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8',
  });
}

function formatTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function ExportProvider({ children }: { children: React.ReactNode }) {
  const { studyArea } = useGeoCover();
  const {
    activeDataset: inegiDataset,
    visibleFeatures: inegiVisibleFeatures,
    categoryViewMode: inegiViewMode,
    homologationRules: inegiHomologationRules,
    selectedSeriesId: inegiSelectedSeries,
    wmsEnabled: inegiWmsEnabled,
    stats: inegiStats,
  } = useMexicoVegetation();
  const {
    activeOverlay: dwOverlay,
    activeFrame: dwActiveFrame,
    resolvedPeriod: dwResolvedPeriod,
    displayLayer: dwDisplayLayer,
  } = useDynamicWorld();
  const {
    snapshots,
    individualStats,
    changeResult,
    changeMapMode,
    thematicChangeOverlay,
    annualEvolution,
    annualEvolutionClasses,
  } = useAnalysis();
  const {
    spectralLayers,
    activeLayer: spectralLayer,
    activeOverlay: spectralOverlay,
    activeStats: spectralStats,
    temporalProfile: spectralProfile,
    zonalStats: spectralZonal,
  } = useSpectral();
  const {
    activeResult: landscapeResult,
    activeOverlay: landscapeOverlay,
    mapMode: landscapeMapMode,
    comparisonResult: landscapeComparison,
  } = useLandscape();

  // Build real selectable map layers based strictly on loaded session products
  const mapLayerChoices = useMemo<MapLayerChoice[]>(() => {
    const list: MapLayerChoice[] = [];

    if (landscapeResult && landscapeOverlay) {
      const modeNameMap: Record<string, string> = {
        patches: 'Parches de hábitat',
        edges: `Zonas de borde (${landscapeResult.edgeDistanceM} m)`,
        core: `Áreas núcleo (${landscapeResult.edgeDistanceM} m)`,
        isolation: 'Aislamiento espacial (ENN)',
      };
      list.push({
        id: 'landscape-ecology',
        kind: 'landscape-ecology',
        label: `Ecología del paisaje — ${modeNameMap[landscapeMapMode] ?? landscapeMapMode}`,
        sourceAttribution: `${landscapeResult.productLabel} (${landscapeResult.snapshotLabel})`,
        resolutionOrScale: `~${landscapeResult.cellWidthM.toFixed(1)} × ${landscapeResult.cellHeightM.toFixed(1)} m (${landscapeResult.connectivity}-vecinos)`,
        periodLabel: landscapeResult.dateLabel,
      });
    }

    if (spectralLayer && spectralOverlay) {
      const def = SPECTRAL_INDEX_MAP[spectralLayer.indexId];
      const bandsText = def.requiredBands.map((b) => b.band).join(', ');
      list.push({
        id: `spectral:${spectralLayer.id}`,
        kind: 'spectral-index',
        label: `Índice espectral ${spectralLayer.indexId} — ${spectralLayer.dateLabel}`,
        sourceAttribution: spectralLayer.collectionLabel,
        resolutionOrScale: `${spectralLayer.effectiveResolutionM} m nativos (${bandsText})`,
        periodLabel: spectralLayer.dateLabel,
        refId: spectralLayer.id,
      });
    }

    if (changeResult && thematicChangeOverlay) {
      const modeNames: Record<string, string> = {
        swipe: 'Comparación T1–T2',
        'sync-dual': 'Comparación T1–T2',
        persistence: 'Permanencia vs cambio',
        loss: 'Pérdida de cobertura',
        gain: 'Ganancia de cobertura',
        transitions: 'Transiciones dominantes',
      };
      list.push({
        id: 'change-analysis',
        kind: 'change-analysis',
        label: `Análisis de cambios — ${modeNames[changeMapMode] ?? changeMapMode} (${changeResult.t1Label} → ${changeResult.t2Label})`,
        sourceAttribution: `${changeResult.t1Label} vs ${changeResult.t2Label}`,
        resolutionOrScale: `Cuadrícula común alineada (${changeResult.gridWidth}×${changeResult.gridHeight} px)`,
        periodLabel: `${changeResult.t1Label} → ${changeResult.t2Label}`,
      });
    }

    if (dwOverlay && dwActiveFrame) {
      const dwModeLabel =
        dwDisplayLayer === 'classification'
          ? 'Clasificación (9 clases)'
          : dwDisplayLayer === 'confidence'
            ? 'Confianza del modelo'
            : 'Observaciones válidas';
      list.push({
        id: 'dynamic-world',
        kind: 'dynamic-world',
        label: `Dynamic World V1 — ${dwModeLabel} (${dwActiveFrame.label})`,
        sourceAttribution: 'Google Earth Engine · GOOGLE/DYNAMICWORLD/V1',
        resolutionOrScale: '10 m (Sentinel-2)',
        periodLabel: dwActiveFrame.label || dwResolvedPeriod.label,
      });
    }

    if (inegiDataset && inegiVisibleFeatures.length > 0) {
      const seriesMeta = INEGI_SERIES_MAP[inegiDataset.seriesId];
      list.push({
        id: 'inegi-vector',
        kind: 'inegi-vector',
        label: `INEGI USyV ${seriesMeta?.label ?? inegiDataset.seriesId} (${inegiViewMode === 'original' ? 'Categorías originales' : 'Vista generalizada'})`,
        sourceAttribution: `INEGI — Carta de Uso del Suelo y Vegetación ${seriesMeta?.label ?? ''}`,
        resolutionOrScale: 'Escala 1:250 000',
        periodLabel: seriesMeta?.referenceYear ?? 'Serie INEGI',
      });
    }

    for (const snap of snapshots) {
      list.push({
        id: `snap:${snap.id}`,
        kind: 'raster-snapshot',
        label: `Cobertura: ${snap.label}`,
        sourceAttribution: snap.productLabel,
        resolutionOrScale: snap.resolutionLabel || '10 m',
        periodLabel: snap.dateLabel || (snap.year ? String(snap.year) : 'Periodo cargado'),
        refId: snap.id,
      });
    }

    list.push({
      id: 'study-area-only',
      kind: 'study-area-only',
      label: 'Mapa base de ubicación — Área de estudio (WGS84)',
      sourceAttribution: studyArea.sourceAttribution || 'Delimitación en GeoCOVER',
      resolutionOrScale: 'Escala automática según extensión del área',
      periodLabel: formatTodayIso(),
    });

    return list;
  }, [
    landscapeResult,
    landscapeOverlay,
    landscapeMapMode,
    spectralLayer,
    spectralOverlay,
    changeResult,
    thematicChangeOverlay,
    changeMapMode,
    dwOverlay,
    dwActiveFrame,
    dwDisplayLayer,
    dwResolvedPeriod.label,
    inegiDataset,
    inegiVisibleFeatures.length,
    inegiViewMode,
    snapshots,
    studyArea.sourceAttribution,
  ]);

  const [mapConfig, setMapConfig] = useState<CartographicLayoutConfig>({
    title: 'Cartografía temática de cobertura terrestre',
    studyAreaName: studyArea.name || 'Área de estudio sin definir',
    periodLabel: formatTodayIso(),
    author: '',
    elaborationDate: formatTodayIso(),
    paperSize: 'a4',
    orientation: 'landscape',
    dpi: 300,
    sourceOverride: '',
    resolutionOverride: '',
    crsLabel: 'EPSG:4326 (WGS 84)',
    selectedLayerId: 'study-area-only',
  });

  const [reportConfig, setReportConfig] = useState<ScientificReportConfig>({
    title: 'Informe técnico de vegetación, uso del suelo y dinámica territorial',
    author: '',
    paperSize: 'a4',
    omitUnavailableSections: false,
    includeMapDpi: 150,
    selectedLayerId: 'study-area-only',
  });

  // Auto-sync study area name when studyArea changes
  useEffect(() => {
    setMapConfig((prev) => ({
      ...prev,
      studyAreaName: studyArea.name || 'Área de estudio sin definir',
    }));
  }, [studyArea.name]);

  // Keep selectedLayerId pointing to a valid layer; auto-upgrade from study-area-only when real thematic layers appear
  useEffect(() => {
    const firstThematic = mapLayerChoices.find((c) => c.id !== 'study-area-only');
    setMapConfig((prev) => {
      const exists = mapLayerChoices.some((c) => c.id === prev.selectedLayerId);
      if (!exists || (prev.selectedLayerId === 'study-area-only' && firstThematic)) {
        const next = firstThematic ?? mapLayerChoices[0];
        return {
          ...prev,
          selectedLayerId: next.id,
          periodLabel: next.periodLabel,
        };
      }
      return prev;
    });
    setReportConfig((prev) => {
      const exists = mapLayerChoices.some((c) => c.id === prev.selectedLayerId);
      if (!exists || (prev.selectedLayerId === 'study-area-only' && firstThematic)) {
        const next = firstThematic ?? mapLayerChoices[0];
        return {
          ...prev,
          selectedLayerId: next.id,
        };
      }
      return prev;
    });
  }, [mapLayerChoices]);

  const activeMapChoice = useMemo<MapLayerChoice>(() => {
    return (
      mapLayerChoices.find((c) => c.id === mapConfig.selectedLayerId) ??
      mapLayerChoices[mapLayerChoices.length - 1]
    );
  }, [mapLayerChoices, mapConfig.selectedLayerId]);

  const verifiedDims = useMemo<VerifiedOutputDimensions>(
    () =>
      computeVerifiedOutputDimensions(
        mapConfig.paperSize,
        mapConfig.orientation,
        mapConfig.dpi
      ),
    [mapConfig.paperSize, mapConfig.orientation, mapConfig.dpi]
  );

  const updateMapConfig = useCallback(
    (patch: Partial<CartographicLayoutConfig>) => {
      setMapConfig((prev) => {
        const next = { ...prev, ...patch };
        if (patch.selectedLayerId && patch.selectedLayerId !== prev.selectedLayerId) {
          const found = mapLayerChoices.find(
            (c) => c.id === patch.selectedLayerId
          );
          if (found) {
            next.periodLabel = found.periodLabel;
          }
        }
        return next;
      });
    },
    [mapLayerChoices]
  );

  const updateReportConfig = useCallback(
    (patch: Partial<ScientificReportConfig>) => {
      setReportConfig((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  // Preview object URL with explicit cleanup on replace & unmount
  const previewUrlRef = useRef<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    dims: VerifiedOutputDimensions;
    layerLabel: string;
    generatedAt: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const setManagedPreviewBlob = useCallback(
    (blob: Blob, dims: VerifiedOutputDimensions, layerLabel: string) => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(blob);
      previewUrlRef.current = nextUrl;
      setPreviewUrl(nextUrl);
      setPreviewMeta({
        dims,
        layerLabel,
        generatedAt: new Date().toLocaleTimeString('es-MX', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      });
    },
    []
  );

  // Progress, abort controller & user-facing feedback
  const abortRef = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<ExportProgressState>({
    active: false,
    taskLabel: '',
    stage: '',
    percent: 0,
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const clearMessages = useCallback(() => {
    setErrorMessage(null);
    setSuccessMessage(null);
  }, []);

  const cancelActiveExport = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  // Build CORS-safe data bundle for map composition
  const cartographicBundle = useMemo<CartographicDataBundle>(() => {
    const dwLegendItems = DYNAMIC_WORLD_CLASSES.map((c) => ({
      color: c.color,
      label: `${c.code} · ${c.nameEs}`,
    }));
    return {
      studyAreaFeature: studyArea.feature,
      snapshots,
      inegiDataset,
      inegiVisibleFeatures,
      inegiViewMode,
      inegiHomologationRules,
      dwOverlay,
      dwLegendItems,
      changeResult,
      changeMapMode,
      changeOverlay: thematicChangeOverlay
        ? {
            dataUrl: thematicChangeOverlay.dataUrl,
            bounds: thematicChangeOverlay.bounds,
          }
        : null,
      spectralLayer,
      spectralOverlay,
      landscapeResult,
      landscapeMapMode,
      landscapeOverlay,
    };
  }, [
    studyArea.feature,
    snapshots,
    inegiDataset,
    inegiVisibleFeatures,
    inegiViewMode,
    inegiHomologationRules,
    dwOverlay,
    changeResult,
    changeMapMode,
    thematicChangeOverlay,
    spectralLayer,
    spectralOverlay,
    landscapeResult,
    landscapeMapMode,
    landscapeOverlay,
  ]);

  const startTask = useCallback((taskLabel: string) => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setErrorMessage(null);
    setSuccessMessage(null);
    setProgress({
      active: true,
      taskLabel,
      stage: 'Preparando exportación…',
      percent: 4,
    });
    return controller;
  }, []);

  const finishTask = useCallback(() => {
    abortRef.current = null;
    setProgress({ active: false, taskLabel: '', stage: '', percent: 0 });
  }, []);

  const generateMapPreview = useCallback(async () => {
    if (!studyArea.feature && activeMapChoice.id === 'study-area-only') {
      setErrorMessage(
        'Defina primero un área de estudio o cargue una capa temática para generar la vista previa del mapa.'
      );
      return;
    }
    const controller = startTask('Vista previa cartográfica');
    try {
      const previewConfig: CartographicLayoutConfig = {
        ...mapConfig,
        dpi: 150,
      };
      const { blob, dims } = await composeCartographicMapCanvasBlob({
        config: previewConfig,
        choice: activeMapChoice,
        bundle: cartographicBundle,
        signal: controller.signal,
        onProgress: (stage, percent) =>
          setProgress((p) => ({ ...p, stage, percent })),
      });
      setManagedPreviewBlob(blob, dims, activeMapChoice.label);
      setSuccessMessage(
        `Vista previa generada (${dims.widthPx} × ${dims.heightPx} px a 150 dpi).`
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('Vista previa cancelada por el usuario.');
      } else {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'No fue posible generar la vista previa cartográfica.'
        );
      }
    } finally {
      finishTask();
    }
  }, [
    studyArea.feature,
    activeMapChoice,
    startTask,
    mapConfig,
    cartographicBundle,
    setManagedPreviewBlob,
    finishTask,
  ]);

  const exportMap = useCallback(
    async (format: MapExportFormat) => {
      if (!studyArea.feature && activeMapChoice.id === 'study-area-only') {
        setErrorMessage(
          'Defina un área de estudio o cargue una capa temática antes de exportar el mapa.'
        );
        return;
      }
      const label =
        format === 'png'
          ? `Exportando mapa PNG (${mapConfig.dpi} dpi)`
          : `Exportando mapa PDF (${mapConfig.dpi} dpi)`;
      const controller = startTask(label);
      const baseName = sanitizeFilename(
        `${mapConfig.title}_${mapConfig.studyAreaName}`,
        'mapa_geocover'
      );

      try {
        if (format === 'png') {
          const { blob, dims } = await composeCartographicMapCanvasBlob({
            config: mapConfig,
            choice: activeMapChoice,
            bundle: cartographicBundle,
            signal: controller.signal,
            onProgress: (stage, percent) =>
              setProgress((p) => ({ ...p, stage, percent })),
          });
          setManagedPreviewBlob(blob, dims, activeMapChoice.label);
          triggerBlobDownload(
            blob,
            `${baseName}_${mapConfig.paperSize}_${mapConfig.orientation}_${dims.dpi}dpi.png`
          );
          setSuccessMessage(
            `Mapa PNG exportado con resolución verificable: ${dims.widthPx} × ${dims.heightPx} px (${dims.dpi} dpi, ${dims.widthMm} × ${dims.heightMm} mm).`
          );
        } else {
          const { blob, dims } = await composeCartographicMapPdfBlob({
            config: mapConfig,
            choice: activeMapChoice,
            bundle: cartographicBundle,
            signal: controller.signal,
            onProgress: (stage, percent) =>
              setProgress((p) => ({ ...p, stage, percent })),
          });
          triggerBlobDownload(
            blob,
            `${baseName}_${mapConfig.paperSize}_${mapConfig.orientation}_${dims.dpi}dpi.pdf`
          );
          setSuccessMessage(
            `Mapa PDF exportado (${mapConfig.paperSize.toUpperCase()} ${mapConfig.orientation === 'landscape' ? 'horizontal' : 'vertical'}, ${dims.dpi} dpi, ${dims.widthPx} × ${dims.heightPx} px).`
          );
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          setErrorMessage('Exportación cartográfica cancelada por el usuario.');
        } else {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Error durante la exportación cartográfica.'
          );
        }
      } finally {
        finishTask();
      }
    },
    [
      studyArea.feature,
      activeMapChoice,
      mapConfig,
      startTask,
      cartographicBundle,
      setManagedPreviewBlob,
      finishTask,
    ]
  );

  // Report section statuses (strictly real computed results)
  const reportSectionStatuses = useMemo<ReportSectionStatusItem[]>(() => {
    const hasArea = Boolean(studyArea.feature && studyArea.metrics);
    const hasThematicLayer = mapLayerChoices.some(
      (c) => c.id !== 'study-area-only'
    );
    const hasTemporal =
      annualEvolution.length >= 2 || spectralProfile.length >= 2;

    return [
      {
        number: 1,
        title: 'Descripción del área de estudio',
        available: hasArea,
        detail: hasArea
          ? `${studyArea.name} (${studyArea.metrics!.areaHectares.toFixed(1)} ha)`
          : 'Sin polígono definido',
      },
      {
        number: 2,
        title: 'Fuentes y metodología',
        available: true,
        detail: 'Documentación automática de motores y fuentes activas',
      },
      {
        number: 3,
        title: 'Cartografía temática',
        available: hasArea || hasThematicLayer,
        detail: activeMapChoice.label,
      },
      {
        number: 4,
        title: 'Composición del territorio',
        available: Boolean(individualStats),
        detail: individualStats
          ? `${individualStats.categories.length} categorías · ${individualStats.sourceLabel}`
          : 'Ejecute el módulo 5 (Estadísticas territoriales)',
      },
      {
        number: 5,
        title: 'Tablas estadísticas',
        available: Boolean(individualStats || changeResult),
        detail:
          individualStats && changeResult
            ? 'Tabla de composición y tasas de cambio'
            : individualStats
              ? 'Tabla cuantitativa de composición'
              : changeResult
                ? 'Tabla de cambios por clase'
                : 'Sin tablas calculadas',
      },
      {
        number: 6,
        title: 'Gráficas temporales',
        available: hasTemporal,
        detail:
          annualEvolution.length >= 2
            ? `Serie multianual (${annualEvolution.length} años)`
            : spectralProfile.length >= 2
              ? `Perfil temporal espectral (${spectralProfile.length} fechas)`
              : 'Cargue ≥2 periodos en Cambios o Índices espectrales',
      },
      {
        number: 7,
        title: 'Matriz de transición',
        available: Boolean(changeResult),
        detail: changeResult
          ? `${changeResult.t1Label} → ${changeResult.t2Label}`
          : 'Ejecute el módulo 6 (Análisis de cambios)',
      },
      {
        number: 8,
        title: 'Resultados de índices espectrales',
        available: Boolean(spectralLayer && spectralStats),
        detail:
          spectralLayer && spectralStats
            ? `${spectralLayer.indexId} (${spectralLayer.dateLabel})`
            : 'Calcule un índice en el módulo 7',
      },
      {
        number: 9,
        title: 'Indicadores de fragmentación',
        available: Boolean(landscapeResult),
        detail: landscapeResult
          ? `${landscapeResult.metrics.patchCount} parches · borde ${landscapeResult.edgeDistanceM} m`
          : 'Ejecute el módulo 8 (Ecología del paisaje)',
      },
      {
        number: 10,
        title: 'Limitaciones e incertidumbre',
        available: true,
        detail: 'Declaraciones metodológicas, NoData y conectividad estructural',
      },
      {
        number: 11,
        title: 'Referencias y metadatos',
        available: true,
        detail: 'Citas bibliográficas oficiales y registro reproducible de sesión',
      },
    ];
  }, [
    studyArea,
    mapLayerChoices,
    annualEvolution.length,
    spectralProfile.length,
    activeMapChoice.label,
    individualStats,
    changeResult,
    spectralLayer,
    spectralStats,
    landscapeResult,
  ]);

  const evolutionClassDefs = useMemo<SnapshotClassDef[]>(
    () =>
      annualEvolutionClasses.map((c) => ({
        code: c.code,
        nameEs: c.nameEs,
        color: c.color,
        rgb: hexToRgbTuple(c.color),
      })),
    [annualEvolutionClasses]
  );

  const exportScientificReport = useCallback(async () => {
    const controller = startTask('Generando informe científico PDF');
    const reportMapChoice =
      mapLayerChoices.find((c) => c.id === reportConfig.selectedLayerId) ??
      activeMapChoice;

    try {
      const pdfBlob = await generateScientificReportPdfBlob({
        reportConfig: {
          ...reportConfig,
          author: reportConfig.author || mapConfig.author,
        },
        data: {
          studyArea,
          individualStats,
          changeResult,
          annualEvolution,
          evolutionClasses: evolutionClassDefs,
          spectralLayer,
          spectralStats,
          spectralProfile,
          spectralZonal,
          landscapeResult,
          landscapeComparison,
          mapChoice: reportMapChoice,
          mapConfig: {
            ...mapConfig,
            dpi: reportConfig.includeMapDpi,
            orientation: 'landscape',
            selectedLayerId: reportMapChoice.id,
          },
          mapBundle: cartographicBundle,
        },
        signal: controller.signal,
        onProgress: (stage, percent) =>
          setProgress((p) => ({ ...p, stage, percent })),
      });

      const baseName = sanitizeFilename(
        `informe_geocover_${studyArea.name || 'sesion'}`,
        'informe_geocover'
      );
      triggerBlobDownload(pdfBlob, `${baseName}_${formatTodayIso()}.pdf`);
      setSuccessMessage(
        'Informe científico PDF (11 secciones) generado y descargado correctamente.'
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('Generación del informe PDF cancelada por el usuario.');
      } else {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'No fue posible generar el informe científico PDF.'
        );
      }
    } finally {
      finishTask();
    }
  }, [
    startTask,
    mapLayerChoices,
    reportConfig,
    activeMapChoice,
    evolutionClassDefs,
    mapConfig,
    studyArea,
    individualStats,
    changeResult,
    annualEvolution,
    spectralLayer,
    spectralStats,
    spectralProfile,
    spectralZonal,
    landscapeResult,
    landscapeComparison,
    cartographicBundle,
    finishTask,
  ]);

  // Downloadable raster inventory honoring source capabilities & permissions
  const rasterInventory = useMemo<ExportableRasterItem[]>(() => {
    const items: ExportableRasterItem[] = [];

    for (const snap of snapshots) {
      items.push({
        id: snap.id,
        kind: 'categorical',
        label: snap.label,
        formatNote: `GeoTIFF Uint16 (${snap.width}×${snap.height} px · códigos originales)`,
        resolutionNote: snap.resolutionLabel || '10 m',
        nodataValue: RASTER_NODATA,
        crs: 'EPSG:4326 (WGS 84)',
        canDownload: snap.values.length > 0,
      });
    }

    for (const layer of spectralLayers) {
      items.push({
        id: layer.id,
        kind: 'spectral',
        label: `${layer.indexId} · ${layer.dateLabel}`,
        formatNote: `GeoTIFF Float32 (${layer.width}×${layer.height} px · índice continuo)`,
        resolutionNote: `${layer.effectiveResolutionM} m nativos`,
        nodataValue: -9999,
        crs: 'EPSG:4326 (WGS 84)',
        canDownload: layer.values.length > 0,
      });
    }

    return items;
  }, [snapshots, spectralLayers]);

  const hasInegiWmsOnly = Boolean(
    inegiWmsEnabled && (!inegiDataset || inegiDataset.features.length === 0)
  );

  // Downloadable standalone charts (SVG + 300 dpi PNG)
  const chartInventory = useMemo<ExportableChartItem[]>(() => {
    return [
      {
        id: 'composition',
        title: 'Composición de la cobertura terrestre',
        subtitle: individualStats
          ? `${individualStats.categories.length} categorías · ${individualStats.sourceLabel}`
          : 'Requiere estadísticas en Módulo 5',
        available: Boolean(individualStats && individualStats.categories.length > 0),
        unavailableReason: 'Sin estadísticas territoriales calculadas.',
      },
      {
        id: 'annual-evolution',
        title: 'Evolución multianual de coberturas',
        subtitle:
          annualEvolution.length >= 2
            ? `${annualEvolution.length} años comparables`
            : 'Requiere ≥2 años del mismo producto',
        available: annualEvolution.length >= 2,
        unavailableReason:
          'Cargue al menos dos años del mismo producto en Cobertura mundial o Dynamic World.',
      },
      {
        id: 'spectral-histogram',
        title: 'Histograma de distribución espectral',
        subtitle:
          spectralLayer && spectralStats
            ? `${spectralLayer.indexId} · ${spectralLayer.dateLabel}`
            : 'Requiere índice espectral en Módulo 7',
        available: Boolean(
          spectralLayer && spectralStats && spectralStats.histogram.length > 0
        ),
        unavailableReason: 'Calcule o importe un índice en el Módulo 7.',
      },
      {
        id: 'spectral-profile',
        title: 'Perfil temporal de índice espectral',
        subtitle:
          spectralLayer && spectralProfile.length >= 2
            ? `${spectralLayer.indexId} · ${spectralProfile.length} fechas`
            : 'Requiere ≥2 fechas del mismo índice',
        available: Boolean(spectralLayer && spectralProfile.length >= 2),
        unavailableReason:
          'Calcule al menos 2 fechas o el perfil estacional en el Módulo 7.',
      },
      {
        id: 'patch-distribution',
        title: 'Distribución de tamaño de parches (Ecología del paisaje)',
        subtitle: landscapeResult
          ? `${landscapeResult.metrics.patchCount} parches · ${landscapeResult.habitatLabels.join(', ')}`
          : 'Requiere análisis en Módulo 8',
        available: Boolean(
          landscapeResult && landscapeResult.metrics.patchCount > 0
        ),
        unavailableReason: 'Ejecute el análisis de fragmentación en el Módulo 8.',
      },
    ];
  }, [
    individualStats,
    annualEvolution.length,
    spectralLayer,
    spectralStats,
    spectralProfile.length,
    landscapeResult,
  ]);

  const availableCsvKinds = useMemo<Record<CsvExportKind, boolean>>(
    () => ({
      territorial: Boolean(individualStats),
      'change-summary': Boolean(changeResult),
      'transition-matrix': Boolean(changeResult),
      'spectral-stats': Boolean(spectralLayer && spectralStats),
      'spectral-zonal': Boolean(spectralZonal && spectralZonal.rows.length > 0),
      'landscape-metrics': Boolean(landscapeResult),
      'landscape-patches': Boolean(
        landscapeResult && landscapeResult.patches.length > 0
      ),
    }),
    [
      individualStats,
      changeResult,
      spectralLayer,
      spectralStats,
      spectralZonal,
      landscapeResult,
    ]
  );

  const hasAnyTabularData = useMemo(
    () =>
      Boolean(
        studyArea.metrics ||
          inegiStats ||
          individualStats ||
          changeResult ||
          spectralStats ||
          landscapeResult
      ),
    [
      studyArea.metrics,
      inegiStats,
      individualStats,
      changeResult,
      spectralStats,
      landscapeResult,
    ]
  );

  // Direct data export handlers
  const exportCategoricalGeoTiff = useCallback(
    (snapshotId: string) => {
      const snap = snapshots.find((s) => s.id === snapshotId);
      if (!snap) {
        setErrorMessage(
          'El ráster categórico seleccionado ya no está disponible en memoria.'
        );
        return;
      }
      try {
        const blob = createUint16GeoTiffBlob({
          values: snap.values,
          width: snap.width,
          height: snap.height,
          bbox: snap.bbox,
          nodata: RASTER_NODATA,
        });
        const name = sanitizeFilename(snap.label, 'cobertura_categorica');
        triggerBlobDownload(blob, `${name}_EPSG4326_uint16.tif`);
        setSuccessMessage(
          `GeoTIFF categórico descargado (${snap.width}×${snap.height} px, códigos originales, NoData=${RASTER_NODATA}, EPSG:4326).`
        );
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Error al generar el archivo GeoTIFF categórico.'
        );
      }
    },
    [snapshots]
  );

  const exportSpectralGeoTiff = useCallback(
    (layerId: string) => {
      const layer = spectralLayers.find((l) => l.id === layerId);
      if (!layer) {
        setErrorMessage('La capa espectral seleccionada no está disponible.');
        return;
      }
      try {
        const blob = createFloat32GeoTiffBlob({
          values: layer.values,
          width: layer.width,
          height: layer.height,
          bbox: layer.bbox,
          nodata: -9999,
        });
        const name = sanitizeFilename(
          `${layer.indexId}_${layer.dateLabel}`,
          'indice_espectral'
        );
        triggerBlobDownload(blob, `${name}_EPSG4326_float32.tif`);
        setSuccessMessage(
          `GeoTIFF de índice espectral descargado (${layer.indexId}, Float32, NoData=-9999, EPSG:4326).`
        );
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Error al generar el GeoTIFF espectral.'
        );
      }
    },
    [spectralLayers]
  );

  const exportStudyAreaGeoJson = useCallback(() => {
    if (!studyArea.feature) {
      setErrorMessage('No hay un área de estudio definida para exportar.');
      return;
    }
    const content = serializeStudyAreaToGeoJson(studyArea);
    const name = sanitizeFilename(studyArea.name, 'area_de_estudio');
    triggerBlobDownload(
      new Blob([content], { type: 'application/geo+json;charset=utf-8' }),
      `${name}_EPSG4326.geojson`
    );
    setSuccessMessage(
      'Área de estudio exportada en formato GeoJSON (EPSG:4326).'
    );
  }, [studyArea]);

  const exportStudyAreaKml = useCallback(() => {
    if (!studyArea.feature) {
      setErrorMessage('No hay un área de estudio definida para exportar.');
      return;
    }
    const content = serializeStudyAreaToKml(studyArea);
    const name = sanitizeFilename(studyArea.name, 'area_de_estudio');
    triggerBlobDownload(
      new Blob([content], {
        type: 'application/vnd.google-earth.kml+xml;charset=utf-8',
      }),
      `${name}.kml`
    );
    setSuccessMessage('Área de estudio exportada en formato KML.');
  }, [studyArea]);

  const exportInegiGeoJson = useCallback(() => {
    if (!inegiDataset || inegiVisibleFeatures.length === 0) {
      setErrorMessage(
        `No hay polígonos vectoriales de INEGI USyV cargados en memoria (la serie ${inegiSelectedSeries} en modo WMS es solo de consulta visual).`
      );
      return;
    }
    const fc = {
      type: 'FeatureCollection',
      name: `INEGI_USyV_${inegiDataset.seriesId}`,
      metadata: {
        source: inegiDataset.label,
        series: inegiDataset.seriesId,
        crs: 'EPSG:4326 (WGS 84)',
        exportedAt: new Date().toISOString(),
        generator: 'GeoCOVER',
        ...(inegiStats?.thematicCodeNote
          ? { thematicCodeNote: inegiStats.thematicCodeNote }
          : {}),
      },
      features: inegiVisibleFeatures.map((f) => {
        const hasValidCode = isOfficialThematicCode(f.properties.originalCode);
        return {
          type: 'Feature',
          properties: {
            ...(f.properties.rawAttributes ?? {}),
            ...(hasValidCode ? { clave: f.properties.originalCode } : {}),
            descripcion: f.properties.originalName,
            condicion: f.properties.condition,
            fase_sucesional: f.properties.successionPhase,
            serie: f.properties.seriesId,
            anio_referencia: f.properties.referenceYear,
            superficie_ha: Number(f.properties.areaHectares.toFixed(4)),
            fuente: f.properties.sourceLabel,
          },
          geometry: f.geometry,
        };
      }),
    };
    const name = sanitizeFilename(
      `inegi_usyv_${inegiDataset.seriesId}_${studyArea.name || 'recorte'}`,
      'inegi_usyv'
    );
    triggerBlobDownload(
      new Blob([JSON.stringify(fc, null, 2)], {
        type: 'application/geo+json;charset=utf-8',
      }),
      `${name}_EPSG4326.geojson`
    );
    setSuccessMessage(
      `Polígonos INEGI USyV exportados en GeoJSON (${inegiVisibleFeatures.length} polígonos).`
    );
  }, [
    inegiDataset,
    inegiVisibleFeatures,
    inegiSelectedSeries,
    inegiStats,
    studyArea.name,
  ]);

  const exportCsvDataset = useCallback(
    (kind: CsvExportKind) => {
      const aoiTag = sanitizeFilename(studyArea.name, 'geocover');
      if (kind === 'territorial' && individualStats) {
        const blob = buildCsvBlob(
          [
            'codigo',
            'categoria',
            'superficie_ha',
            'superficie_km2',
            'pct_area_total',
            'pct_area_valida',
            'fuente',
            'periodo',
          ],
          individualStats.categories.map((c) => [
            c.code,
            c.nameEs,
            c.areaHectares.toFixed(4),
            c.areaSqKm.toFixed(6),
            c.pctOfTotalAoi.toFixed(4),
            c.pctOfValidArea.toFixed(4),
            individualStats.sourceLabel,
            individualStats.dateLabel,
          ])
        );
        triggerBlobDownload(blob, `estadisticas_territoriales_${aoiTag}.csv`);
        setSuccessMessage('Tabla CSV de estadísticas territoriales descargada.');
        return;
      }

      if (kind === 'change-summary' && changeResult) {
        const blob = buildCsvBlob(
          [
            'codigo',
            'categoria',
            'area_t1_ha',
            'area_t2_ha',
            'persistencia_ha',
            'perdida_bruta_ha',
            'ganancia_bruta_ha',
            'cambio_neto_ha',
            'cambio_total_ha',
            'tasa_anual_pct',
          ],
          changeResult.categoryMetrics.map((m) => [
            m.code,
            m.nameEs,
            m.areaT1Ha.toFixed(4),
            m.areaT2Ha.toFixed(4),
            m.persistenceHa.toFixed(4),
            m.grossLossHa.toFixed(4),
            m.grossGainHa.toFixed(4),
            m.netChangeHa.toFixed(4),
            m.totalChangeHa.toFixed(4),
            m.annualRatePct !== null ? m.annualRatePct.toFixed(4) : '',
          ])
        );
        triggerBlobDownload(blob, `cambios_cobertura_${aoiTag}.csv`);
        setSuccessMessage('Tabla CSV de cambios temporales descargada.');
        return;
      }

      if (kind === 'transition-matrix' && changeResult) {
        const headers = [
          'T1_fila \\ T2_columna (ha)',
          ...changeResult.classes.map((c) => `${c.code}_${c.nameEs}`),
        ];
        const rows = changeResult.classes.map((rCls, rIdx) => [
          `${rCls.code}_${rCls.nameEs}`,
          ...changeResult.classes.map((_, cIdx) =>
            (changeResult.matrixHa[rIdx]?.[cIdx] ?? 0).toFixed(4)
          ),
        ]);
        const blob = buildCsvBlob(headers, rows);
        triggerBlobDownload(blob, `matriz_transicion_${aoiTag}.csv`);
        setSuccessMessage('Matriz de transición CSV descargada.');
        return;
      }

      if (kind === 'spectral-stats' && spectralLayer && spectralStats) {
        const blob = buildCsvBlob(
          [
            'indice',
            'periodo',
            'resolucion_nativa_m',
            'coleccion',
            'pixeles_validos',
            'area_valida_ha',
            'area_sin_datos_ha',
            'minimo',
            'p10',
            'media',
            'mediana',
            'p90',
            'maximo',
            'desviacion_estandar',
          ],
          [
            [
              spectralLayer.indexId,
              spectralLayer.dateLabel,
              spectralLayer.effectiveResolutionM,
              spectralLayer.collectionLabel,
              spectralStats.validPixelCount,
              spectralStats.validAreaHa.toFixed(4),
              spectralStats.nodataAreaHa.toFixed(4),
              spectralStats.min.toFixed(5),
              spectralStats.p10.toFixed(5),
              spectralStats.mean.toFixed(5),
              spectralStats.median.toFixed(5),
              spectralStats.p90.toFixed(5),
              spectralStats.max.toFixed(5),
              spectralStats.stdDev.toFixed(5),
            ],
          ]
        );
        triggerBlobDownload(
          blob,
          `indice_${spectralLayer.indexId.toLowerCase()}_${aoiTag}.csv`
        );
        setSuccessMessage(
          `Estadísticas CSV de ${spectralLayer.indexId} descargadas.`
        );
        return;
      }

      if (kind === 'spectral-zonal' && spectralZonal) {
        const blob = buildCsvBlob(
          [
            'categoria_vegetacion',
            'indice',
            'pixeles_validos',
            'area_valida_ha',
            'minimo',
            'media',
            'mediana',
            'maximo',
            'desviacion_estandar',
          ],
          spectralZonal.rows.map((r) => [
            r.categoryName,
            spectralZonal.indexId,
            r.pixelCount,
            r.validAreaHa.toFixed(4),
            r.min.toFixed(5),
            r.mean.toFixed(5),
            r.median.toFixed(5),
            r.max.toFixed(5),
            r.stdDev.toFixed(5),
          ])
        );
        triggerBlobDownload(
          blob,
          `zonal_${spectralZonal.indexId.toLowerCase()}_${aoiTag}.csv`
        );
        setSuccessMessage('Tabla zonal espectral CSV descargada.');
        return;
      }

      if (kind === 'landscape-metrics' && landscapeResult) {
        const m = landscapeResult.metrics;
        const habitatSummary = landscapeResult.habitatLabels.join(', ');
        const blob = buildCsvBlob(
          ['metrica', 'valor', 'unidad', 'observacion'],
          [
            ['Superficie total del hábitat (CA)', m.habitatAreaHa.toFixed(4), 'ha', habitatSummary],
            ['Porcentaje del paisaje (PLAND)', m.plandPct.toFixed(4), '%', 'Sobre paisaje válido'],
            ['Número de parches (NP)', m.patchCount, 'parches', `Conectividad ${landscapeResult.connectivity}-vecinos`],
            ['Densidad de parches (PD)', m.patchDensityPer100Ha.toFixed(4), 'parches/100 ha', 'Paisaje válido'],
            ['Tamaño medio de parche (AREA_MN)', m.meanPatchAreaHa.toFixed(4), 'ha', ''],
            ['Tamaño máximo de parche (AREA_MAX)', m.maxPatchAreaHa.toFixed(4), 'ha', ''],
            ['Índice del parche mayor (LPI)', m.largestPatchIndexPct.toFixed(4), '%', ''],
            ['Perímetro total de parches (TE)', m.totalPerimeterM.toFixed(2), 'm', ''],
            ['Densidad de bordes (ED)', m.edgeDensityMPerHa.toFixed(4), 'm/ha', ''],
            ['Área núcleo total (TCA)', m.totalCoreAreaHa.toFixed(4), 'ha', `Efecto borde ${m.edgeDistanceM} m`],
            ['Porcentaje de área núcleo (CPLAND)', m.corePctOfHabitat.toFixed(4), '% del hábitat', ''],
            ['Distancia media al vecino más cercano (ENN_MN)', m.ennMeanM !== null ? m.ennMeanM.toFixed(2) : '', 'm', 'Borde-a-borde'],
            ['Índice de diversidad de Shannon (SHDI)', m.shannonDiversity.toFixed(5), 'nats', 'Paisaje completo'],
            ['Índice de diversidad de Simpson (SIDI)', m.simpsonDiversity.toFixed(5), '0–1', 'Paisaje completo'],
            ['Cohesión de parches (COHESION)', m.cohesionIndex.toFixed(4), '0–100', 'Conectividad estructural'],
            ['Tamaño efectivo de malla (MESH)', m.effectiveMeshSizeHa.toFixed(4), 'ha', 'Conectividad estructural'],
            ['Conectancia estructural (CONNECT)', m.structuralConnectancePct.toFixed(4), '%', `Umbral ${m.connectanceThresholdM} m`],
          ]
        );
        triggerBlobDownload(blob, `ecologia_paisaje_metricas_${aoiTag}.csv`);
        setSuccessMessage('Métricas CSV de ecología del paisaje descargadas.');
        return;
      }

      if (kind === 'landscape-patches' && landscapeResult) {
        const blob = buildCsvBlob(
          [
            'patch_id',
            'area_ha',
            'perimetro_m',
            'area_nucleo_ha',
            'area_borde_ha',
            'enn_m',
            'centroid_lat',
            'centroid_lng',
          ],
          landscapeResult.patches.map((p) => [
            p.id,
            p.areaHa.toFixed(4),
            p.perimeterM.toFixed(2),
            p.coreAreaHa.toFixed(4),
            p.edgeAreaHa.toFixed(4),
            p.ennM !== null ? p.ennM.toFixed(2) : '',
            p.centroidLat.toFixed(6),
            p.centroidLng.toFixed(6),
          ])
        );
        triggerBlobDownload(blob, `ecologia_paisaje_parches_${aoiTag}.csv`);
        setSuccessMessage(
          `Tabla CSV de parches descargada (${landscapeResult.patches.length} parches).`
        );
        return;
      }

      setErrorMessage('No hay datos calculados para el conjunto CSV seleccionado.');
    },
    [
      studyArea.name,
      individualStats,
      changeResult,
      spectralLayer,
      spectralStats,
      spectralZonal,
      landscapeResult,
    ]
  );

  const exportSessionXlsx = useCallback(async () => {
    if (!hasAnyTabularData) {
      setErrorMessage(
        'No existen resultados tabulares calculados todavía para generar el libro XLSX.'
      );
      return;
    }
    const controller = startTask('Generando libro Excel (.xlsx)');
    try {
      const sheets: XlsxWorksheetSpec[] = [];

      // Sheet 1: Metadatos de sesión
      sheets.push({
        name: 'Metadatos',
        headers: ['Parámetro', 'Valor'],
        rows: [
          ['Aplicación', 'GeoCOVER — Vegetación, uso del suelo y dinámica de la cobertura terrestre'],
          ['Fecha de exportación', new Date().toISOString()],
          ['Área de estudio', studyArea.name || 'Sin definir'],
          ['Sistema de referencia', 'EPSG:4326 (WGS 84)'],
          ['Superficie geodésica (ha)', studyArea.metrics ? Number(studyArea.metrics.areaHectares.toFixed(4)) : 'N/D'],
          ['Superficie geodésica (km²)', studyArea.metrics ? Number(studyArea.metrics.areaSqKm.toFixed(6)) : 'N/D'],
          ['Perímetro (km)', studyArea.metrics ? Number(studyArea.metrics.perimeterKm.toFixed(4)) : 'N/D'],
          ['Centroide Lat', studyArea.metrics ? Number(studyArea.metrics.centroid[0].toFixed(6)) : 'N/D'],
          ['Centroide Lng', studyArea.metrics ? Number(studyArea.metrics.centroid[1].toFixed(6)) : 'N/D'],
          ['Autor', mapConfig.author || 'No especificado'],
          ...(inegiStats?.thematicCodeNote
            ? [['Nota sobre claves temáticas (INEGI)', inegiStats.thematicCodeNote]]
            : []),
        ],
      });

      if (inegiStats && inegiStats.categories.length > 0) {
        const includeClave = inegiStats.hasThematicCodes;
        sheets.push({
          name: 'INEGI_USyV',
          headers: [
            ...(includeClave ? ['Clave'] : []),
            'Categoría',
            'Condición',
            'Fase sucesional',
            'Polígonos',
            'Superficie (ha)',
            'Superficie (km²)',
            'Porcentaje (%)',
            'Serie INEGI',
            'Año de referencia',
          ],
          rows: inegiStats.categories.map((c) => [
            ...(includeClave ? [formatThematicCodeCell(c.code)] : []),
            c.name,
            c.condition,
            c.successionPhase,
            c.polygonCount,
            Number(c.areaHectares.toFixed(4)),
            Number(c.areaSqKm.toFixed(6)),
            Number(c.percentage.toFixed(4)),
            `Serie ${inegiStats.seriesId}`,
            inegiStats.referenceYear,
          ]),
        });
      }

      if (individualStats) {
        sheets.push({
          name: 'Composicion',
          headers: [
            'Código',
            'Categoría',
            'Superficie (ha)',
            'Superficie (km²)',
            '% Total',
            '% Válido',
            'Fuente',
            'Periodo',
          ],
          rows: individualStats.categories.map((c) => [
            c.code,
            c.nameEs,
            Number(c.areaHectares.toFixed(4)),
            Number(c.areaSqKm.toFixed(6)),
            Number(c.pctOfTotalAoi.toFixed(4)),
            Number(c.pctOfValidArea.toFixed(4)),
            individualStats.sourceLabel,
            individualStats.dateLabel,
          ]),
        });
      }

      if (changeResult) {
        sheets.push({
          name: 'Cambios_T1_T2',
          headers: [
            'Código',
            'Categoría',
            'T1 (ha)',
            'T2 (ha)',
            'Persistencia (ha)',
            'Pérdida bruta (ha)',
            'Ganancia bruta (ha)',
            'Cambio neto (ha)',
            'Cambio total (ha)',
            'Tasa anual (%)',
          ],
          rows: changeResult.categoryMetrics.map((m) => [
            m.code,
            m.nameEs,
            Number(m.areaT1Ha.toFixed(4)),
            Number(m.areaT2Ha.toFixed(4)),
            Number(m.persistenceHa.toFixed(4)),
            Number(m.grossLossHa.toFixed(4)),
            Number(m.grossGainHa.toFixed(4)),
            Number(m.netChangeHa.toFixed(4)),
            Number(m.totalChangeHa.toFixed(4)),
            m.annualRatePct !== null ? Number(m.annualRatePct.toFixed(4)) : null,
          ]),
        });

        sheets.push({
          name: 'Matriz_Transicion',
          headers: [
            'T1 \\ T2 (ha)',
            ...changeResult.classes.map((c) => `${c.code} ${c.nameEs}`),
          ],
          rows: changeResult.classes.map((rCls, rIdx) => [
            `${rCls.code} ${rCls.nameEs}`,
            ...changeResult.classes.map((_, cIdx) =>
              Number((changeResult.matrixHa[rIdx]?.[cIdx] ?? 0).toFixed(4))
            ),
          ]),
        });
      }

      if (spectralLayer && spectralStats) {
        const def = SPECTRAL_INDEX_MAP[spectralLayer.indexId];
        sheets.push({
          name: 'Indices_Espectrales',
          headers: ['Parámetro', 'Valor'],
          rows: [
            ['Índice', spectralLayer.indexId],
            ['Nombre', def.nameEs],
            ['Fórmula', def.formula],
            ['Periodo', spectralLayer.dateLabel],
            ['Colección / Fuente', spectralLayer.collectionLabel],
            ['Resolución nativa (m)', spectralLayer.effectiveResolutionM],
            ['Píxeles válidos', spectralStats.validPixelCount],
            ['Área válida (ha)', Number(spectralStats.validAreaHa.toFixed(4))],
            ['Área sin datos (ha)', Number(spectralStats.nodataAreaHa.toFixed(4))],
            ['Mínimo', Number(spectralStats.min.toFixed(5))],
            ['Percentil 10', Number(spectralStats.p10.toFixed(5))],
            ['Media', Number(spectralStats.mean.toFixed(5))],
            ['Mediana', Number(spectralStats.median.toFixed(5))],
            ['Percentil 90', Number(spectralStats.p90.toFixed(5))],
            ['Máximo', Number(spectralStats.max.toFixed(5))],
            ['Desviación estándar', Number(spectralStats.stdDev.toFixed(5))],
          ],
        });
      }

      if (spectralZonal && spectralZonal.rows.length > 0) {
        sheets.push({
          name: 'Zonal_Espectral',
          headers: [
            'Categoría',
            'Píxeles válidos',
            'Área válida (ha)',
            'Mínimo',
            'Media',
            'Mediana',
            'Máximo',
            'DE',
          ],
          rows: spectralZonal.rows.map((r) => [
            r.categoryName,
            r.pixelCount,
            Number(r.validAreaHa.toFixed(4)),
            Number(r.min.toFixed(5)),
            Number(r.mean.toFixed(5)),
            Number(r.median.toFixed(5)),
            Number(r.max.toFixed(5)),
            Number(r.stdDev.toFixed(5)),
          ]),
        });
      }

      if (landscapeResult) {
        const m = landscapeResult.metrics;
        sheets.push({
          name: 'Ecologia_Paisaje',
          headers: ['Métrica', 'Valor', 'Unidad'],
          rows: [
            ['Superficie total del hábitat (CA)', Number(m.habitatAreaHa.toFixed(4)), 'ha'],
            ['Porcentaje del paisaje (PLAND)', Number(m.plandPct.toFixed(4)), '%'],
            ['Número de parches (NP)', m.patchCount, 'parches'],
            ['Densidad de parches (PD)', Number(m.patchDensityPer100Ha.toFixed(4)), 'parches/100 ha'],
            ['Tamaño medio de parche (AREA_MN)', Number(m.meanPatchAreaHa.toFixed(4)), 'ha'],
            ['Tamaño máximo de parche (AREA_MAX)', Number(m.maxPatchAreaHa.toFixed(4)), 'ha'],
            ['Índice del parche mayor (LPI)', Number(m.largestPatchIndexPct.toFixed(4)), '%'],
            ['Perímetro total de parches (TE)', Number(m.totalPerimeterM.toFixed(2)), 'm'],
            ['Densidad de bordes (ED)', Number(m.edgeDensityMPerHa.toFixed(4)), 'm/ha'],
            ['Área núcleo total (TCA)', Number(m.totalCoreAreaHa.toFixed(4)), 'ha'],
            ['Distancia media vecino cercano (ENN_MN)', m.ennMeanM !== null ? Number(m.ennMeanM.toFixed(2)) : null, 'm'],
            ['Diversidad de Shannon (SHDI)', Number(m.shannonDiversity.toFixed(5)), 'nats'],
            ['Diversidad de Simpson (SIDI)', Number(m.simpsonDiversity.toFixed(5)), '0–1'],
            ['Cohesión estructural (COHESION)', Number(m.cohesionIndex.toFixed(4)), '0–100'],
            ['Tamaño efectivo de malla (MESH)', Number(m.effectiveMeshSizeHa.toFixed(4)), 'ha'],
            ['Conectancia estructural (CONNECT)', Number(m.structuralConnectancePct.toFixed(4)), '%'],
          ],
        });

        sheets.push({
          name: 'Parches',
          headers: [
            'ID',
            'Área (ha)',
            'Perímetro (m)',
            'Área núcleo (ha)',
            'Área borde (ha)',
            'ENN (m)',
            'Lat',
            'Lng',
          ],
          rows: landscapeResult.patches.slice(0, 5000).map((p) => [
            p.id,
            Number(p.areaHa.toFixed(4)),
            Number(p.perimeterM.toFixed(2)),
            Number(p.coreAreaHa.toFixed(4)),
            Number(p.edgeAreaHa.toFixed(4)),
            p.ennM !== null ? Number(p.ennM.toFixed(2)) : null,
            Number(p.centroidLat.toFixed(6)),
            Number(p.centroidLng.toFixed(6)),
          ]),
        });
      }

      if (controller.signal.aborted) {
        const e = new Error('Cancelado');
        e.name = 'AbortError';
        throw e;
      }
      setProgress((p) => ({
        ...p,
        stage: `Empaquetando ${sheets.length} hojas OOXML (.xlsx)…`,
        percent: 70,
      }));
      const blob = await createXlsxWorkbookBlob(sheets);
      const aoiTag = sanitizeFilename(studyArea.name, 'geocover');
      triggerBlobDownload(
        blob,
        `resultados_geocover_${aoiTag}_${formatTodayIso()}.xlsx`
      );
      setSuccessMessage(
        `Libro Excel (.xlsx) descargado con ${sheets.length} hojas de resultados reales.`
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMessage('Generación de XLSX cancelada.');
      } else {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'No fue posible generar el archivo XLSX.'
        );
      }
    } finally {
      finishTask();
    }
  }, [
    hasAnyTabularData,
    startTask,
    studyArea,
    mapConfig.author,
    inegiStats,
    individualStats,
    changeResult,
    spectralLayer,
    spectralStats,
    spectralZonal,
    landscapeResult,
    finishTask,
  ]);

  const exportChart = useCallback(
    async (chartId: string, format: 'svg' | 'png') => {
      let svgText: string | null = null;
      let baseName = 'grafica_geocover';

      if (chartId === 'composition' && individualStats) {
        svgText = buildCompositionChartSvg(individualStats);
        baseName = 'grafica_composicion_territorial';
      } else if (chartId === 'annual-evolution' && annualEvolution.length >= 2) {
        svgText = buildAnnualEvolutionChartSvg(
          annualEvolution,
          evolutionClassDefs
        );
        baseName = 'grafica_evolucion_anual';
      } else if (
        chartId === 'spectral-histogram' &&
        spectralLayer &&
        spectralStats
      ) {
        svgText = buildSpectralHistogramChartSvg(spectralLayer, spectralStats);
        baseName = `grafica_histograma_${spectralLayer.indexId.toLowerCase()}`;
      } else if (
        chartId === 'spectral-profile' &&
        spectralLayer &&
        spectralProfile.length >= 2
      ) {
        svgText = buildSpectralProfileChartSvg(
          spectralLayer.indexId,
          spectralProfile
        );
        baseName = `grafica_perfil_${spectralLayer.indexId.toLowerCase()}`;
      } else if (chartId === 'patch-distribution' && landscapeResult) {
        svgText = buildPatchDistributionChartSvg(landscapeResult);
        baseName = 'grafica_distribucion_parches';
      }

      if (!svgText) {
        setErrorMessage(
          'Esta gráfica aún no cuenta con datos calculados en la sesión actual.'
        );
        return;
      }

      const aoiTag = sanitizeFilename(studyArea.name, 'geocover');

      if (format === 'svg') {
        const blob = new Blob([svgText], {
          type: 'image/svg+xml;charset=utf-8',
        });
        triggerBlobDownload(blob, `${baseName}_${aoiTag}.svg`);
        setSuccessMessage('Gráfica vectorial SVG descargada.');
        return;
      }

      const controller = startTask('Renderizando gráfica PNG (300 dpi)');
      try {
        setProgress((p) => ({
          ...p,
          stage: 'Rasterizando SVG a 300 dpi…',
          percent: 60,
        }));
        const pngResult = await rasterizeSvgToDpiPngBlob(svgText, 300, 3);
        if (controller.signal.aborted) {
          const e = new Error('Cancelado');
          e.name = 'AbortError';
          throw e;
        }
        triggerBlobDownload(
          pngResult.blob,
          `${baseName}_${aoiTag}_300dpi.png`
        );
        setSuccessMessage(
          `Gráfica PNG (${pngResult.width}×${pngResult.height} px a 300 dpi) descargada correctamente.`
        );
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          setErrorMessage('Exportación de gráfica cancelada.');
        } else {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Error al exportar la gráfica en formato PNG.'
          );
        }
      } finally {
        finishTask();
      }
    },
    [
      individualStats,
      annualEvolution,
      evolutionClassDefs,
      spectralLayer,
      spectralStats,
      spectralProfile,
      landscapeResult,
      studyArea.name,
      startTask,
      finishTask,
    ]
  );

  // Dedicated AOI Scientific & Cartographic PDF Report snapshots (extensible across modules)
  const availableAoiReportSnapshots = useMemo<AoiReportSnapshot[]>(() => {
    const list: AoiReportSnapshot[] = [];

    if (studyArea.feature && inegiDataset && inegiVisibleFeatures.length > 0) {
      const inegiSnap = buildInegiAoiReportSnapshot({
        studyArea,
        dataset: inegiDataset,
        features: inegiVisibleFeatures,
        categoryViewMode: inegiViewMode,
        homologationRules: inegiHomologationRules,
      });
      if (inegiSnap) list.push(inegiSnap);
    }

    if (
      studyArea.feature &&
      individualStats &&
      individualStats.categories.length > 0
    ) {
      const matchedRaster =
        snapshots.find((s) => s.label === individualStats.sourceLabel) ??
        snapshots[0];
      const rasterSnap = buildRasterStatsAoiReportSnapshot({
        studyArea,
        stats: individualStats,
        rasterSnapshot: matchedRaster,
      });
      if (rasterSnap) list.push(rasterSnap);
    }

    return list;
  }, [
    studyArea,
    inegiDataset,
    inegiVisibleFeatures,
    inegiViewMode,
    inegiHomologationRules,
    individualStats,
    snapshots,
  ]);

  const hasValidAoiReportData = availableAoiReportSnapshots.length > 0;
  const [isAoiReportModalOpen, setIsAoiReportModalOpen] = useState(false);
  const [aoiReportPreferredModule, setAoiReportPreferredModule] =
    useState<AoiReportModuleId | null>(null);

  const openAoiReportModal = useCallback(
    (preferredModule?: AoiReportModuleId) => {
      if (availableAoiReportSnapshots.length === 0) return;
      setAoiReportPreferredModule(preferredModule ?? null);
      setIsAoiReportModalOpen(true);
    },
    [availableAoiReportSnapshots.length]
  );

  const closeAoiReportModal = useCallback(() => {
    setIsAoiReportModalOpen(false);
  }, []);

  const value: ExportContextValue = {
    mapLayerChoices,
    activeMapChoice,
    mapConfig,
    updateMapConfig,
    verifiedDims,
    reportConfig,
    updateReportConfig,
    reportSectionStatuses,
    previewUrl,
    previewMeta,
    progress,
    errorMessage,
    successMessage,
    clearMessages,
    cancelActiveExport,
    generateMapPreview,
    exportMap,
    exportScientificReport,
    rasterInventory,
    hasInegiWmsOnly,
    chartInventory,
    availableCsvKinds,
    hasAnyTabularData,
    availableAoiReportSnapshots,
    hasValidAoiReportData,
    isAoiReportModalOpen,
    aoiReportPreferredModule,
    openAoiReportModal,
    closeAoiReportModal,
    exportCategoricalGeoTiff,
    exportSpectralGeoTiff,
    exportStudyAreaGeoJson,
    exportStudyAreaKml,
    exportInegiGeoJson,
    exportCsvDataset,
    exportSessionXlsx,
    exportChart,
  };

  return (
    <ExportContext.Provider value={value}>{children}</ExportContext.Provider>
  );
}

export function useExport() {
  const ctx = useContext(ExportContext);
  if (!ctx) {
    throw new Error('useExport debe usarse dentro de <ExportProvider>');
  }
  return ctx;
}
