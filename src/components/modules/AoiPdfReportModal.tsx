import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Info,
  Loader2,
  Map as MapIcon,
  X,
} from 'lucide-react';
import { useExport } from '../../context/ExportContext';
import { generateAoiScientificPdfReport } from '../../services/aoiReportPdf';
import {
  buildAoiReportFilename,
  formatReportInteger,
  formatReportNumber,
} from '../../services/aoiReportSnapshot';
import {
  DEFAULT_AOI_REPORT_CONFIG,
  type AoiReportChartSelection,
  type AoiReportConfig,
  type AoiReportDpi,
  type AoiReportGenerationResult,
  type AoiReportMapMode,
  type AoiReportOrientation,
  type AoiReportPaperSize,
  type AoiReportSnapshot,
} from '../../types/aoiReport';

export function AoiPdfReportModal() {
  const {
    isAoiReportModalOpen,
    aoiReportPreferredModule,
    availableAoiReportSnapshots,
    closeAoiReportModal,
  } = useExport();

  // Frozen immutable snapshots captured when modal opens (guarantees Section 13 consistency)
  const [frozenSnapshots, setFrozenSnapshots] = useState<AoiReportSnapshot[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>('');
  const [config, setConfig] = useState<AoiReportConfig>(DEFAULT_AOI_REPORT_CONFIG);

  // Generation progress, cancellation & preview state
  const abortRef = useRef<AbortController | null>(null);
  const previewPdfUrlRef = useRef<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedResult, setGeneratedResult] =
    useState<AoiReportGenerationResult | null>(null);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewSignature, setPreviewSignature] = useState<string>('');

  const revokePreviewUrl = () => {
    if (previewPdfUrlRef.current) {
      URL.revokeObjectURL(previewPdfUrlRef.current);
      previewPdfUrlRef.current = null;
    }
    setPreviewPdfUrl(null);
  };

  // Capture immutable snapshots when modal opens
  useEffect(() => {
    if (!isAoiReportModalOpen) {
      abortRef.current?.abort();
      abortRef.current = null;
      revokePreviewUrl();
      setGeneratedResult(null);
      setErrorMsg(null);
      setIsGenerating(false);
      return;
    }

    const captured = availableAoiReportSnapshots;
    setFrozenSnapshots(captured);

    const preferred =
      captured.find((s) => s.moduleId === aoiReportPreferredModule) ??
      captured[0] ??
      null;

    if (preferred) {
      setSelectedSnapshotId(preferred.snapshotId);
      setConfig((prev) => ({
        ...DEFAULT_AOI_REPORT_CONFIG,
        author: prev.author,
        institution: prev.institution,
        studyAreaName: preferred.studyAreaName,
        title: `Informe de vegetación y uso del suelo — ${preferred.seriesOrVersionLabel}`,
      }));
    }
    setErrorMsg(null);
    setGeneratedResult(null);
    revokePreviewUrl();
    // Intentionally freeze strictly on modal open transition
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAoiReportModalOpen]);

  // Cleanup URL on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (previewPdfUrlRef.current) {
        URL.revokeObjectURL(previewPdfUrlRef.current);
      }
    };
  }, []);

  const activeSnapshot = useMemo<AoiReportSnapshot | null>(
    () =>
      frozenSnapshots.find((s) => s.snapshotId === selectedSnapshotId) ??
      frozenSnapshots[0] ??
      null,
    [frozenSnapshots, selectedSnapshotId]
  );

  const currentSignature = useMemo(
    () => JSON.stringify({ id: activeSnapshot?.snapshotId, config }),
    [activeSnapshot?.snapshotId, config]
  );

  const expectedFilename = useMemo(() => {
    if (!activeSnapshot) return 'GeoCOVER_AOI_Informe.pdf';
    return buildAoiReportFilename(
      config.studyAreaName.trim() || activeSnapshot.studyAreaName,
      activeSnapshot.datasetFilenameTag
    );
  }, [activeSnapshot, config.studyAreaName]);

  if (!isAoiReportModalOpen) return null;

  const updateConfig = (patch: Partial<AoiReportConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  };

  const handleCancel = () => {
    if (isGenerating && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setIsGenerating(false);
      setProgressStage('');
      setProgressPct(0);
      setErrorMsg('Generación del informe cancelada por el usuario.');
      return;
    }
    closeAoiReportModal();
  };

  const runGeneration = async (downloadImmediately: boolean) => {
    if (!activeSnapshot) {
      setErrorMsg(
        'No existen resultados espaciales válidos en memoria para generar el informe cuantitativo.'
      );
      return;
    }

    // Reuse already-generated preview PDF if nothing changed
    if (
      downloadImmediately &&
      generatedResult &&
      previewSignature === currentSignature
    ) {
      triggerDownloadBlob(generatedResult.pdfBlob, generatedResult.filename);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsGenerating(true);
    setErrorMsg(null);
    setProgressStage('Iniciando composición del informe PDF…');
    setProgressPct(3);

    try {
      const result = await generateAoiScientificPdfReport({
        snapshot: activeSnapshot,
        config,
        signal: controller.signal,
        onProgress: (stage, percent) => {
          setProgressStage(stage);
          setProgressPct(percent);
        },
      });

      revokePreviewUrl();
      const nextUrl = URL.createObjectURL(result.pdfBlob);
      previewPdfUrlRef.current = nextUrl;
      setPreviewPdfUrl(nextUrl);
      setGeneratedResult(result);
      setPreviewSignature(currentSignature);

      if (downloadImmediately) {
        triggerDownloadBlob(result.pdfBlob, result.filename);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMsg('Exportación cancelada por el usuario.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Ocurrió un error al generar el informe científico PDF.'
        );
      }
    } finally {
      abortRef.current = null;
      setIsGenerating(false);
    }
  };

  const isPreviewStale =
    Boolean(generatedResult) && previewSignature !== currentSignature;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="aoi-pdf-modal-title"
      className="fixed inset-0 z-[2000] flex items-center justify-center bg-[#17231B]/55 p-3 sm:p-5"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col border border-[#1B4332] bg-white shadow-xl">
        {/* Modal Header */}
        <header className="flex items-center justify-between gap-3 border-b border-[#D6DFD8] bg-[#FAFBF9] px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 shrink-0 text-[#1B4332]" />
              <h2
                id="aoi-pdf-modal-title"
                className="font-display truncate text-sm font-semibold text-[#17231B]"
              >
                Generar informe científico y cartográfico PDF del AOI
              </h2>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-[#4B5D51]">
              Documento nativo multipágina (texto y tablas seleccionables, gráficas
              vectoriales y cartografía recortada al AOI).
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Cerrar ventana de configuración de informe PDF"
            className="flex h-7 w-7 shrink-0 items-center justify-center border border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332] hover:text-[#17231B]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Modal Body: 2-column Configuration + Preview */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          {/* Left Column: Configuration Form */}
          <div className="space-y-3.5 border-b border-[#D6DFD8] p-4 lg:col-span-5 lg:border-r lg:border-b-0">
            {!activeSnapshot ? (
              <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-3 text-xs text-[#7A3519]">
                No se encontraron resultados vectoriales o cuantitativos válidos
                para generar el informe. Consulte primero los polígonos en el
                Módulo 2 o calcule estadísticas en el Módulo 5.
              </div>
            ) : (
              <>
                {/* Dataset selector when multiple modules have valid AOI results */}
                {frozenSnapshots.length > 1 && (
                  <div>
                    <label
                      htmlFor="aoi-pdf-dataset"
                      className="block text-[11px] font-medium text-[#4B5D51]"
                    >
                      Resultados del análisis a documentar
                    </label>
                    <select
                      id="aoi-pdf-dataset"
                      value={activeSnapshot.snapshotId}
                      disabled={isGenerating}
                      onChange={(e) => {
                        const next = frozenSnapshots.find(
                          (s) => s.snapshotId === e.target.value
                        );
                        setSelectedSnapshotId(e.target.value);
                        if (next) {
                          updateConfig({
                            studyAreaName: next.studyAreaName,
                            title: `Informe de vegetación y uso del suelo — ${next.seriesOrVersionLabel}`,
                          });
                        }
                      }}
                      className="mt-1 w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
                    >
                      {frozenSnapshots.map((s) => (
                        <option key={s.snapshotId} value={s.snapshotId}>
                          {s.moduleLabel} — {s.seriesOrVersionLabel} ({s.categoryCount}{' '}
                          cat.)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Frozen Snapshot Verification Strip */}
                <div className="border border-[#C9DBD0] bg-[#F2F7F4] p-2.5 text-[11px] text-[#17231B] space-y-1">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="truncate">{activeSnapshot.moduleLabel}</span>
                    <span className="shrink-0 font-mono text-[10px] text-[#1B4332]">
                      {activeSnapshot.seriesOrVersionLabel}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[#4B5D51]">
                    <span>
                      AOI: {formatReportNumber(activeSnapshot.aoiAreaHectares, 2)} ha
                    </span>
                    <span>
                      {formatReportInteger(activeSnapshot.categoryCount)} categorías
                    </span>
                    {activeSnapshot.polygonCount !== null && (
                      <span>
                        {formatReportInteger(activeSnapshot.polygonCount)} polígonos
                      </span>
                    )}
                    <span>
                      Válido: {formatReportNumber(activeSnapshot.validCoveragePct, 1)}%
                    </span>
                  </div>
                  {activeSnapshot.overlap.hasOverlap && (
                    <p className="text-[10px] text-[#7A3519]">
                      Superposición detectada (+
                      {formatReportNumber(
                        activeSnapshot.overlap.excessAreaHectares,
                        2
                      )}{' '}
                      ha); se reportará explícitamente sin ajuste artificial.
                    </p>
                  )}
                </div>

                {/* Title & Study Area Name */}
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="aoi-pdf-title"
                      className="block text-[11px] font-medium text-[#4B5D51]"
                    >
                      Título del informe
                    </label>
                    <input
                      id="aoi-pdf-title"
                      type="text"
                      value={config.title}
                      disabled={isGenerating}
                      onChange={(e) => updateConfig({ title: e.target.value })}
                      className="mt-1 w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="aoi-pdf-study-area"
                      className="block text-[11px] font-medium text-[#4B5D51]"
                    >
                      Nombre del área de estudio
                    </label>
                    <input
                      id="aoi-pdf-study-area"
                      type="text"
                      value={config.studyAreaName}
                      disabled={isGenerating}
                      onChange={(e) =>
                        updateConfig({ studyAreaName: e.target.value })
                      }
                      className="mt-1 w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor="aoi-pdf-author"
                        className="block text-[11px] font-medium text-[#4B5D51]"
                      >
                        Autor / responsable
                      </label>
                      <input
                        id="aoi-pdf-author"
                        type="text"
                        placeholder="Opcional"
                        value={config.author}
                        disabled={isGenerating}
                        onChange={(e) => updateConfig({ author: e.target.value })}
                        className="mt-1 w-full border border-[#C6D2C9] bg-white px-2 py-1.5 text-xs text-[#17231B] placeholder:text-[#9EB0A3] focus:border-[#1B4332] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="aoi-pdf-institution"
                        className="block text-[11px] font-medium text-[#4B5D51]"
                      >
                        Institución
                      </label>
                      <input
                        id="aoi-pdf-institution"
                        type="text"
                        placeholder="Opcional"
                        value={config.institution}
                        disabled={isGenerating}
                        onChange={(e) =>
                          updateConfig({ institution: e.target.value })
                        }
                        className="mt-1 w-full border border-[#C6D2C9] bg-white px-2 py-1.5 text-xs text-[#17231B] placeholder:text-[#9EB0A3] focus:border-[#1B4332] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Paper Size, Orientation & Map DPI */}
                <div className="space-y-2.5 border-t border-[#E5ECE7] pt-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <span className="block text-[11px] font-medium text-[#4B5D51]">
                        Tamaño de papel
                      </span>
                      <div className="mt-1 grid grid-cols-3 gap-1">
                        {(
                          [
                            ['a4', 'A4'],
                            ['letter', 'Carta'],
                            ['a3', 'A3'],
                          ] as Array<[AoiReportPaperSize, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => updateConfig({ paperSize: id })}
                            className={`border py-1 text-[11px] font-medium transition-colors ${
                              config.paperSize === id
                                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                                : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] font-medium text-[#4B5D51]">
                        Orientación
                      </span>
                      <div className="mt-1 grid grid-cols-2 gap-1">
                        {(
                          [
                            ['portrait', 'Vertical'],
                            ['landscape', 'Horizontal'],
                          ] as Array<[AoiReportOrientation, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => updateConfig({ orientation: id })}
                            className={`border py-1 text-[11px] font-medium transition-colors ${
                              config.orientation === id
                                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                                : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <span className="block text-[11px] font-medium text-[#4B5D51]">
                        Resolución del mapa
                      </span>
                      <div className="mt-1 grid grid-cols-3 gap-1">
                        {([150, 300, 600] as AoiReportDpi[]).map((d) => (
                          <button
                            key={d}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => updateConfig({ dpi: d })}
                            className={`border py-1 font-mono text-[11px] font-medium transition-colors ${
                              config.dpi === d
                                ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                                : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] font-medium text-[#4B5D51]">
                        Gráficas incluidas
                      </span>
                      <div className="mt-1 grid grid-cols-3 gap-1">
                        {(
                          [
                            ['donut', 'Dona'],
                            ['bar', 'Barras'],
                            ['both', 'Ambas'],
                          ] as Array<[AoiReportChartSelection, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            disabled={isGenerating}
                            onClick={() => updateConfig({ chartSelection: id })}
                            className={`border py-1 text-[11px] font-medium transition-colors ${
                              config.chartSelection === id
                                ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                                : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Thematic Map Mode Selector (Modalities A, B [default], C) */}
                <div className="space-y-1.5 border-t border-[#E5ECE7] pt-3">
                  <span className="block text-[11px] font-medium text-[#4B5D51]">
                    Modalidad del mapa temático principal
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    {(
                      [
                        [
                          'boundaries-toponymy',
                          'B · Límites geográficos y toponimia (Recomendada)',
                          'Fondo limpio, límites oficiales INEGI y localidades/rasgos geográficos en proyección métrica.',
                        ],
                        [
                          'white-background',
                          'A · Fondo blanco cartográfico',
                          'Polígonos temáticos recortados al AOI, cuadrícula, escala gráfica y norte sin capas externas.',
                        ],
                        [
                          'full-basemap',
                          'C · Mapa base completo (OpenFreeMap)',
                          'Mapa base abierto sin clave API (OpenFreeMap / MapLibre) con respaldo local automático.',
                        ],
                      ] as Array<[AoiReportMapMode, string, string]>
                    ).map(([modeId, label, desc]) => {
                      const active =
                        (config.mapMode ?? 'boundaries-toponymy') === modeId;
                      return (
                        <button
                          key={modeId}
                          type="button"
                          disabled={isGenerating}
                          onClick={() => updateConfig({ mapMode: modeId })}
                          className={`border px-2.5 py-1.5 text-left transition-colors ${
                            active
                              ? 'border-[#1B4332] bg-[#E6F0EA] text-[#17231B]'
                              : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold">
                            {label}
                          </div>
                          <div className="mt-0.5 text-[10px] leading-snug text-[#4B5D51]">
                            {desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Administrative Boundary Controls (Municipal & State — INEGI Marco Geoestadístico) */}
                <div className="space-y-2 border-t border-[#E5ECE7] pt-3 text-[11px] text-[#17231B]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#4B5D51]">
                      Límites administrativos (INEGI Marco Geoestadístico)
                    </span>
                    {((config.municipalBoundaryColor ?? '#8C969C') !== '#8C969C' ||
                      (config.municipalBoundaryWidthPt ?? 0.6) !== 0.6 ||
                      (config.municipalBoundaryOpacity ?? 1.0) !== 1.0 ||
                      (config.stateBoundaryColor ?? '#475A60') !== '#475A60' ||
                      (config.stateBoundaryWidthPt ?? 1.2) !== 1.2 ||
                      (config.stateBoundaryOpacity ?? 1.0) !== 1.0) && (
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() =>
                          updateConfig({
                            municipalBoundaryColor: '#8C969C',
                            municipalBoundaryWidthPt: 0.6,
                            municipalBoundaryOpacity: 1.0,
                            stateBoundaryColor: '#475A60',
                            stateBoundaryWidthPt: 1.2,
                            stateBoundaryOpacity: 1.0,
                          })
                        }
                        className="text-[10px] font-medium text-[#1B4332] underline underline-offset-2 hover:text-[#2D6A4F]"
                      >
                        Restablecer
                      </button>
                    )}
                  </div>

                  {(config.mapMode ?? 'boundaries-toponymy') === 'white-background' && (
                    <p className="border border-[#E5ECE7] bg-[#FAFBF9] px-2 py-1 text-[10px] text-[#4B5D51]">
                      En la Modalidad A (fondo blanco) los límites administrativos se omiten; seleccione Modalidad B o C para mostrarlos.
                    </p>
                  )}

                  {/* Municipal boundaries card */}
                  <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-2 font-medium text-[#17231B]">
                        <input
                          type="checkbox"
                          checked={Boolean(config.includeMunicipalBoundaries ?? true)}
                          disabled={isGenerating}
                          onChange={(e) =>
                            updateConfig({
                              includeMunicipalBoundaries: e.target.checked,
                            })
                          }
                          className="h-3.5 w-3.5 accent-[#1B4332]"
                        />
                        <span>Mostrar límites municipales</span>
                      </label>
                      <span
                        aria-hidden="true"
                        className="inline-block w-7 shrink-0"
                        style={{
                          borderTopStyle: 'solid',
                          borderTopColor: config.municipalBoundaryColor ?? '#8C969C',
                          borderTopWidth: `${Math.max(1, (config.municipalBoundaryWidthPt ?? 0.6) * 1.4)}px`,
                          opacity: config.municipalBoundaryOpacity ?? 1.0,
                        }}
                      />
                    </div>

                    {Boolean(config.includeMunicipalBoundaries ?? true) && (
                      <div className="grid grid-cols-12 items-center gap-2 pt-1 text-[10px] text-[#4B5D51]">
                        <label className="col-span-3 flex items-center gap-1.5">
                          <input
                            type="color"
                            aria-label="Color de límites municipales"
                            value={config.municipalBoundaryColor ?? '#8C969C'}
                            disabled={isGenerating}
                            onChange={(e) =>
                              updateConfig({
                                municipalBoundaryColor: e.target.value.toUpperCase(),
                              })
                            }
                            className="h-5 w-6 cursor-pointer border border-[#C6D2C9] bg-white p-0.5"
                          />
                          <span className="font-mono text-[9.5px] text-[#17231B]">
                            {(config.municipalBoundaryColor ?? '#8C969C').toUpperCase()}
                          </span>
                        </label>
                        <label className="col-span-5 flex flex-col gap-0.5">
                          <span className="flex justify-between">
                            <span>Grosor</span>
                            <span className="font-mono text-[#17231B]">
                              {(config.municipalBoundaryWidthPt ?? 0.6).toFixed(2)} pt
                            </span>
                          </span>
                          <input
                            type="range"
                            aria-label="Grosor de límites municipales en puntos"
                            min={0.2}
                            max={2.5}
                            step={0.05}
                            value={config.municipalBoundaryWidthPt ?? 0.6}
                            disabled={isGenerating}
                            onChange={(e) =>
                              updateConfig({
                                municipalBoundaryWidthPt: Number(e.target.value),
                              })
                            }
                            className="h-1.5 w-full accent-[#1B4332]"
                          />
                        </label>
                        <label className="col-span-4 flex flex-col gap-0.5">
                          <span className="flex justify-between">
                            <span>Opacidad</span>
                            <span className="font-mono text-[#17231B]">
                              {Math.round((config.municipalBoundaryOpacity ?? 1.0) * 100)}%
                            </span>
                          </span>
                          <input
                            type="range"
                            aria-label="Opacidad de límites municipales"
                            min={10}
                            max={100}
                            step={5}
                            value={Math.round(
                              (config.municipalBoundaryOpacity ?? 1.0) * 100
                            )}
                            disabled={isGenerating}
                            onChange={(e) =>
                              updateConfig({
                                municipalBoundaryOpacity: Number(e.target.value) / 100,
                              })
                            }
                            className="h-1.5 w-full accent-[#1B4332]"
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  {/* State boundaries card */}
                  <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-2 font-medium text-[#17231B]">
                        <input
                          type="checkbox"
                          checked={Boolean(config.includeStateBoundaries ?? true)}
                          disabled={isGenerating}
                          onChange={(e) =>
                            updateConfig({
                              includeStateBoundaries: e.target.checked,
                            })
                          }
                          className="h-3.5 w-3.5 accent-[#1B4332]"
                        />
                        <span>Mostrar límites estatales</span>
                      </label>
                      <span
                        aria-hidden="true"
                        className="inline-block w-7 shrink-0"
                        style={{
                          borderTopStyle: 'solid',
                          borderTopColor: config.stateBoundaryColor ?? '#475A60',
                          borderTopWidth: `${Math.max(1.2, (config.stateBoundaryWidthPt ?? 1.2) * 1.4)}px`,
                          opacity: config.stateBoundaryOpacity ?? 1.0,
                        }}
                      />
                    </div>

                    {Boolean(config.includeStateBoundaries ?? true) && (
                      <div className="grid grid-cols-12 items-center gap-2 pt-1 text-[10px] text-[#4B5D51]">
                        <label className="col-span-3 flex items-center gap-1.5">
                          <input
                            type="color"
                            aria-label="Color de límites estatales"
                            value={config.stateBoundaryColor ?? '#475A60'}
                            disabled={isGenerating}
                            onChange={(e) =>
                              updateConfig({
                                stateBoundaryColor: e.target.value.toUpperCase(),
                              })
                            }
                            className="h-5 w-6 cursor-pointer border border-[#C6D2C9] bg-white p-0.5"
                          />
                          <span className="font-mono text-[9.5px] text-[#17231B]">
                            {(config.stateBoundaryColor ?? '#475A60').toUpperCase()}
                          </span>
                        </label>
                        <label className="col-span-5 flex flex-col gap-0.5">
                          <span className="flex justify-between">
                            <span>Grosor</span>
                            <span className="font-mono text-[#17231B]">
                              {(config.stateBoundaryWidthPt ?? 1.2).toFixed(2)} pt
                            </span>
                          </span>
                          <input
                            type="range"
                            aria-label="Grosor de límites estatales en puntos"
                            min={0.3}
                            max={3.5}
                            step={0.1}
                            value={config.stateBoundaryWidthPt ?? 1.2}
                            disabled={isGenerating}
                            onChange={(e) =>
                              updateConfig({
                                stateBoundaryWidthPt: Number(e.target.value),
                              })
                            }
                            className="h-1.5 w-full accent-[#1B4332]"
                          />
                        </label>
                        <label className="col-span-4 flex flex-col gap-0.5">
                          <span className="flex justify-between">
                            <span>Opacidad</span>
                            <span className="font-mono text-[#17231B]">
                              {Math.round((config.stateBoundaryOpacity ?? 1.0) * 100)}%
                            </span>
                          </span>
                          <input
                            type="range"
                            aria-label="Opacidad de límites estatales"
                            min={10}
                            max={100}
                            step={5}
                            value={Math.round(
                              (config.stateBoundaryOpacity ?? 1.0) * 100
                            )}
                            disabled={isGenerating}
                            onChange={(e) =>
                              updateConfig({
                                stateBoundaryOpacity: Number(e.target.value) / 100,
                              })
                            }
                            className="h-1.5 w-full accent-[#1B4332]"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {/* Optional Sections Checkboxes */}
                <div className="space-y-1.5 border-t border-[#E5ECE7] pt-3 text-[11px] text-[#17231B]">
                  <span className="block text-[11px] font-medium text-[#4B5D51]">
                    Elementos cartográficos y secciones del informe
                  </span>
                  {(
                    [
                      [
                        'includeGeographicLabels',
                        'Incluir localidades y rasgos geográficos de referencia',
                      ],
                      [
                        'includeLocatorMap',
                        'Incluir mapa de ubicación en México',
                      ],
                      [
                        'includeMethodology',
                        'Incluir sección de metodología y rigor científico',
                      ],
                      [
                        'includeInterpretation',
                        'Incluir interpretación automática determinista',
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2 py-0.5"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(config[key] ?? true)}
                        disabled={isGenerating}
                        onChange={(e) =>
                          updateConfig({ [key]: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-[#1B4332]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                {/* Auto Filename Preview */}
                <div className="border border-[#E5ECE7] bg-[#FAFBF9] px-2.5 py-2 text-[10px] text-[#4B5D51]">
                  <span className="font-semibold text-[#17231B]">
                    Archivo de salida:{' '}
                  </span>
                  <span className="break-all font-mono">{expectedFilename}</span>
                </div>
              </>
            )}
          </div>

          {/* Right Column: Live Progress & Cartographic/PDF Preview */}
          <div className="flex flex-col bg-[#F4F6F4] p-4 lg:col-span-7">
            {/* Progress Bar */}
            {isGenerating && (
              <div className="mb-3 border border-[#1B4332] bg-[#E6F0EA] p-3">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#1B4332]">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Generando informe científico PDF…</span>
                  </span>
                  <span className="font-mono tabular-nums">{progressPct}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full bg-[#C9DBD0]">
                  <div
                    className="h-full bg-[#1B4332] transition-all duration-150"
                    style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-[#2D5240]">
                  {progressStage}
                </p>
              </div>
            )}

            {/* Error Alert */}
            {errorMsg && (
              <div className="mb-3 flex items-start gap-2 border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-xs text-[#7A3519]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Generated Preview */}
            {generatedResult && previewPdfUrl ? (
              <div className="flex min-h-0 flex-1 flex-col space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border border-[#C9DBD0] bg-white px-3 py-2 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold text-[#1B4332]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      PDF generado ({generatedResult.pageCount}{' '}
                      {generatedResult.pageCount === 1 ? 'página' : 'páginas'} ·{' '}
                      {(generatedResult.pdfBlob.size / 1024).toFixed(0)} KB)
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-[#4B5D51]">
                    {generatedResult.mapAssets.renderFormat === 'pdf-vector'
                      ? `Vectorial nativo · ${generatedResult.mapAssets.thematicRepresentativeScale}`
                      : `Mapa: ${generatedResult.mapAssets.thematicMapWidthPx}×${generatedResult.mapAssets.thematicMapHeightPx} px (${generatedResult.mapAssets.effectiveDpi} DPI)`}
                  </span>
                </div>

                {isPreviewStale && (
                  <div className="flex items-center gap-1.5 border border-[#E2C8A5] bg-[#FAF7F2] px-2.5 py-1.5 text-[11px] text-[#6E4518]">
                    <Info className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Modificó parámetros de configuración. Pulse «Vista previa»
                      para actualizarla o «Descargar PDF» para regenerar con los
                      cambios.
                    </span>
                  </div>
                )}

                {generatedResult.mapAssets.basemapFallbackReason && (
                  <div className="flex items-start gap-1.5 border border-[#E2C8A5] bg-[#FAF7F2] px-2.5 py-1.5 text-[10px] leading-snug text-[#6E4518]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {generatedResult.mapAssets.basemapFallbackReason}
                    </span>
                  </div>
                )}

                {generatedResult.mapAssets.administrativeBoundaryWarning && (
                  <div className="flex items-start gap-1.5 border border-[#D8B4A0] bg-[#FAF3EE] px-2.5 py-1.5 text-[10px] leading-snug text-[#7A3519]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {generatedResult.mapAssets.administrativeBoundaryWarning}
                    </span>
                  </div>
                )}

                {(generatedResult.mapAssets.municipalBoundariesIncluded ||
                  generatedResult.mapAssets.stateBoundariesIncluded) && (
                  <div className="flex items-center justify-between gap-2 border border-[#D6DFD8] bg-[#FAFBF9] px-2.5 py-1 text-[10px] text-[#4B5D51]">
                    <span>
                      Límites administrativos INEGI dibujados en el mapa:{' '}
                      <strong className="text-[#17231B]">
                        {generatedResult.mapAssets.municipalBoundariesIncluded
                          ? `${generatedResult.mapAssets.municipalBoundaryCount} municipales`
                          : 'municipales ocultos'}
                      </strong>
                      {' · '}
                      <strong className="text-[#17231B]">
                        {generatedResult.mapAssets.stateBoundariesIncluded
                          ? `${generatedResult.mapAssets.stateBoundaryCount} estatales`
                          : 'estatales ocultos'}
                      </strong>
                    </span>
                  </div>
                )}

                {/* Thematic Map Thumbnail + Native PDF Preview Iframe */}
                <div className="min-h-[340px] flex-1 border border-[#D6DFD8] bg-white">
                  <iframe
                    src={previewPdfUrl}
                    title="Vista previa del informe científico PDF del AOI"
                    className="h-full min-h-[340px] w-full"
                  />
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center border border-[#D6DFD8] bg-white p-6 text-center">
                <MapIcon className="h-8 w-8 text-[#9EB0A3]" />
                <h3 className="mt-2.5 text-xs font-semibold text-[#17231B]">
                  Vista previa del informe científico PDF
                </h3>
                <p className="mt-1 max-w-md text-[11px] leading-relaxed text-[#4B5D51]">
                  Configure el título, formato, resolución cartográfica (150, 300
                  o 600 DPI) y secciones a la izquierda. Pulse{' '}
                  <strong>«Vista previa»</strong> para inspeccionar el PDF
                  generado antes de descargarlo, o pulse{' '}
                  <strong>«Descargar PDF»</strong> directamente.
                </p>
                <div className="mt-4 grid w-full max-w-md grid-cols-2 gap-2 text-left text-[10px] text-[#4B5D51]">
                  <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                    <div className="font-semibold text-[#17231B]">
                      Contenido nativo PDF
                    </div>
                    <p className="mt-0.5">
                      Texto buscable, tabla multipágina con encabezados repetidos y
                      gráficas vectoriales.
                    </p>
                  </div>
                  <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                    <div className="font-semibold text-[#17231B]">
                      Resiliencia CORS
                    </div>
                    <p className="mt-0.5">
                      Si el mapa base externo falla por CORS o red, se genera
                      automáticamente con las geometrías vectoriales del AOI.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer Actions */}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D6DFD8] bg-[#FAFBF9] px-4 py-3">
          <div className="text-[10px] text-[#6C7D72]">
            {config.paperSize.toUpperCase()} ·{' '}
            {config.orientation === 'portrait' ? 'Vertical' : 'Horizontal'} ·{' '}
            {config.dpi} DPI · Datos congelados al abrir
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="border border-[#C6D2C9] bg-white px-3 py-1.5 text-xs font-medium text-[#4B5D51] hover:border-[#17231B] hover:text-[#17231B]"
            >
              {isGenerating ? 'Cancelar generación' : 'Cancelar'}
            </button>

            <button
              type="button"
              disabled={!activeSnapshot || isGenerating}
              onClick={() => void runGeneration(false)}
              className="inline-flex items-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-3 py-1.5 text-xs font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Vista previa</span>
            </button>

            <button
              type="button"
              disabled={!activeSnapshot || isGenerating}
              onClick={() => void runGeneration(true)}
              className="inline-flex items-center gap-1.5 bg-[#1B4332] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Descargar PDF</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function triggerDownloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
