import { useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Info,
  Layers,
  Map as MapIcon,
  MinusCircle,
} from 'lucide-react';
import { useExport, type CsvExportKind } from '../../context/ExportContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useMexicoVegetation } from '../../context/MexicoVegetationContext';

type ExportPanelTab = 'map' | 'data' | 'charts' | 'report';

const CARTOGRAPHIC_ELEMENTS_CHECKLIST = [
  'Título editable',
  'Nombre del área de estudio',
  'Fecha o periodo analizado',
  'Leyenda temática',
  'Escala gráfica geodésica',
  'Flecha del norte',
  'Retícula y coordenadas WGS84',
  'Fuente de información',
  'Resolución espacial o escala',
  'Sistema de referencia (CRS)',
  'Autor opcional',
  'Fecha de elaboración',
];

const CSV_DATASET_LABELS: Array<{
  kind: CsvExportKind;
  title: string;
  moduleTag: string;
}> = [
  {
    kind: 'territorial',
    title: 'Estadísticas territoriales por clase',
    moduleTag: 'Módulo 5',
  },
  {
    kind: 'change-summary',
    title: 'Balance de cambios (persistencia, pérdida, ganancia, tasa)',
    moduleTag: 'Módulo 6',
  },
  {
    kind: 'transition-matrix',
    title: 'Matriz completa de transición (N × N)',
    moduleTag: 'Módulo 6',
  },
  {
    kind: 'spectral-stats',
    title: 'Resumen estadístico de índice espectral',
    moduleTag: 'Módulo 7',
  },
  {
    kind: 'spectral-zonal',
    title: 'Estadísticas zonales por tipo de vegetación',
    moduleTag: 'Módulo 7',
  },
  {
    kind: 'landscape-metrics',
    title: 'Métricas de ecología del paisaje (14 indicadores)',
    moduleTag: 'Módulo 8',
  },
  {
    kind: 'landscape-patches',
    title: 'Tabla detallada por parche (área, borde, núcleo, ENN)',
    moduleTag: 'Módulo 8',
  },
];

export function ExportResultsPanel() {
  const [activeTab, setActiveTab] = useState<ExportPanelTab>('map');
  const { studyArea } = useGeoCover();
  const { activeDataset: inegiDataset, visibleFeatures: inegiVisibleFeatures } =
    useMexicoVegetation();

  const {
    activeMapChoice,
    mapConfig,
    verifiedDims,
    previewUrl,
    previewMeta,
    progress,
    generateMapPreview,
    exportMap,
    exportScientificReport,
    reportSectionStatuses,
    rasterInventory,
    hasInegiWmsOnly,
    chartInventory,
    availableCsvKinds,
    hasAnyTabularData,
    availableAoiReportSnapshots,
    hasValidAoiReportData,
    openAoiReportModal,
    exportCategoricalGeoTiff,
    exportSpectralGeoTiff,
    exportStudyAreaGeoJson,
    exportStudyAreaKml,
    exportInegiGeoJson,
    exportCsvDataset,
    exportSessionXlsx,
    exportChart,
  } = useExport();

  const readyReportSections = reportSectionStatuses.filter(
    (s) => s.available
  ).length;

  return (
    <div className="space-y-4">
      {/* 4-Tab Bar */}
      <div
        className="grid grid-cols-4 gap-1 bg-[#E5ECE7] p-1"
        role="tablist"
        aria-label="Secciones de exportación científica"
      >
        {(
          [
            ['map', 'Mapa', MapIcon],
            ['data', 'Datos', Database],
            ['charts', 'Gráficas', BarChart3],
            ['report', 'Informe', FileText],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-medium transition-colors ${
              activeTab === id
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: CARTOGRAPHIC MAP PREVIEW & VERIFIED OUTPUT */}
      {activeTab === 'map' && (
        <div className="space-y-3.5">
          {/* Verified Output Spec Card */}
          <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#17231B]">
                Resolución de salida verificable
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[#1B4332]">
                {verifiedDims.dpi} dpi
              </span>
            </div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
              {verifiedDims.widthPx} × {verifiedDims.heightPx} px
            </div>
            <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#4B5D51]">
              {verifiedDims.widthMm} × {verifiedDims.heightMm} mm ·{' '}
              {mapConfig.paperSize === 'a4' ? 'A4' : 'Carta'} ·{' '}
              {mapConfig.orientation === 'landscape' ? 'Horizontal' : 'Vertical'}
            </div>
            <p className="mt-1.5 truncate text-[11px] text-[#4B5D51]">
              Capa activa: {activeMapChoice.label}
            </p>
          </div>

          {/* Preview Canvas Box */}
          <div className="border border-[#D6DFD8] bg-white p-2">
            {previewUrl ? (
              <div className="space-y-2">
                <img
                  src={previewUrl}
                  alt="Vista previa de la composición cartográfica GeoCOVER"
                  className="w-full border border-[#E5ECE7] bg-[#F4F6F4] object-contain"
                />
                {previewMeta && (
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#6C7D72]">
                    <span className="truncate">{previewMeta.layerLabel}</span>
                    <span className="shrink-0 tabular-nums">
                      {previewMeta.dims.widthPx}×{previewMeta.dims.heightPx} px
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center bg-[#FAFBF9] px-4 py-8 text-center">
                <MapIcon className="h-6 w-6 text-[#9EB0A3]" />
                <p className="mt-2 text-xs font-medium text-[#17231B]">
                  Sin vista previa generada
                </p>
                <p className="mt-1 text-[11px] leading-snug text-[#6C7D72]">
                  Genere una vista previa para verificar la composición
                  cartográfica antes de descargar a 150 o 300 dpi.
                </p>
                <button
                  type="button"
                  disabled={progress.active}
                  onClick={generateMapPreview}
                  className="mt-3 flex items-center gap-1.5 border border-[#1B4332] bg-white px-3 py-1.5 text-xs font-medium text-[#1B4332] hover:bg-[#E6F0EA] disabled:opacity-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>Generar vista previa</span>
                </button>
              </div>
            )}
          </div>

          {/* Direct Download Row */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={progress.active}
              onClick={() => exportMap('png')}
              className="flex items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-2 text-xs font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Descargar PNG</span>
            </button>
            <button
              type="button"
              disabled={progress.active}
              onClick={() => exportMap('pdf')}
              className="flex items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-2 text-xs font-medium text-[#1B4332] hover:bg-[#1B4332] hover:text-white disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Descargar PDF</span>
            </button>
          </div>

          {/* 12 Included Cartographic Elements Checklist */}
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3">
            <h4 className="text-[11px] font-semibold text-[#17231B]">
              Elementos cartográficos incluidos (12/12)
            </h4>
            <ul className="mt-2 grid grid-cols-1 gap-1 text-[11px] text-[#4B5D51]">
              {CARTOGRAPHIC_ELEMENTS_CHECKLIST.map((item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3 w-3 shrink-0 text-[#1B4332]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 border-t border-[#E5ECE7] pt-2 text-[10px] leading-snug text-[#6C7D72]">
              Los PNG incluyen metadatos físicos pHYs con la densidad exacta
              (150 o 300 dpi) para verificación directa en QGIS o edición
              editorial.
            </p>
          </div>
        </div>
      )}

      {/* TAB 2: SCIENTIFIC DATA EXPORTS */}
      {activeTab === 'data' && (
        <div className="space-y-4">
          {/* Vector Exports */}
          <section className="space-y-2">
            <h4 className="font-display text-xs font-semibold text-[#17231B]">
              Archivos vectoriales (EPSG:4326)
            </h4>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!studyArea.feature}
                onClick={exportStudyAreaGeoJson}
                className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-2 text-xs font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                <span>AOI GeoJSON</span>
              </button>
              <button
                type="button"
                disabled={!studyArea.feature}
                onClick={exportStudyAreaKml}
                className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-2 text-xs font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                <span>AOI KML</span>
              </button>
            </div>

            {inegiDataset && inegiVisibleFeatures.length > 0 && (
              <button
                type="button"
                onClick={exportInegiGeoJson}
                className="flex w-full items-center justify-between gap-2 border border-[#D6DFD8] bg-white px-2.5 py-2 text-left text-xs font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4]"
              >
                <span className="truncate">
                  INEGI USyV {inegiDataset.seriesId} ({inegiVisibleFeatures.length} pol.)
                </span>
                <span className="shrink-0 font-mono text-[10px] text-[#1B4332]">
                  GeoJSON
                </span>
              </button>
            )}
          </section>

          {/* Raster GeoTIFF Exports (Categorical + Spectral) */}
          <section className="space-y-2 border-t border-[#E5ECE7] pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="font-display text-xs font-semibold text-[#17231B]">
                Rásteres GeoTIFF (códigos, NoData y CRS)
              </h4>
              <span className="font-mono text-[10px] text-[#6C7D72]">
                {rasterInventory.length} disp.
              </span>
            </div>

            {hasInegiWmsOnly && (
              <div className="flex items-start gap-1.5 border border-[#E2C8A5] bg-[#FAF7F2] p-2 text-[10px] leading-snug text-[#6E4518]">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  El servicio WMS oficial de INEGI permite visualización
                  cartográfica pero no descarga directa de geometrías. Para
                  exportar vectores INEGI, cargue un archivo FlatGeobuf, GeoJSON
                  o Shapefile ZIP en el Módulo 2.
                </span>
              </div>
            )}

            {rasterInventory.length === 0 ? (
              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] text-[#6C7D72]">
                No hay rásteres categóricos ni índices espectrales en memoria.
                Cargue capas en los Módulos 3, 4 o 7 para habilitar la descarga
                GeoTIFF preservando códigos originales, NoData y EPSG:4326.
              </div>
            ) : (
              <div className="space-y-2">
                {rasterInventory.map((item) => (
                  <div
                    key={`${item.kind}-${item.id}`}
                    className="border border-[#D6DFD8] bg-white p-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[#17231B]">
                          {item.label}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#4B5D51]">
                          {item.formatNote}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#6C7D72]">
                          NoData: {item.nodataValue} · {item.crs} ·{' '}
                          {item.resolutionNote}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!item.canDownload}
                        onClick={() =>
                          item.kind === 'categorical'
                            ? exportCategoricalGeoTiff(item.id)
                            : exportSpectralGeoTiff(item.id)
                        }
                        className="flex shrink-0 items-center gap-1 border border-[#1B4332] bg-[#E6F0EA] px-2 py-1 text-[11px] font-medium text-[#1B4332] hover:bg-[#1B4332] hover:text-white disabled:opacity-40"
                      >
                        <Layers className="h-3 w-3" />
                        <span>.tif</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Tabular Exports (XLSX + CSV) */}
          <section className="space-y-2 border-t border-[#E5ECE7] pt-3">
            <h4 className="font-display text-xs font-semibold text-[#17231B]">
              Tablas científicas (XLSX y CSV)
            </h4>

            <button
              type="button"
              disabled={!hasAnyTabularData || progress.active}
              onClick={exportSessionXlsx}
              className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Descargar libro multi-hoja (.xlsx)</span>
            </button>

            <div className="space-y-1.5">
              {CSV_DATASET_LABELS.map((ds) => {
                const enabled = availableCsvKinds[ds.kind];
                return (
                  <div
                    key={ds.kind}
                    className={`flex items-center justify-between gap-2 border px-2.5 py-2 ${
                      enabled
                        ? 'border-[#D6DFD8] bg-white'
                        : 'border-[#EDF1EE] bg-[#FAFBF9]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div
                        className={`truncate text-[11px] font-medium ${
                          enabled ? 'text-[#17231B]' : 'text-[#8C9B91]'
                        }`}
                      >
                        {ds.title}
                      </div>
                      <div className="text-[10px] text-[#6C7D72]">
                        {ds.moduleTag} · {enabled ? 'Disponible' : 'Sin calcular'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => exportCsvDataset(ds.kind)}
                      className="shrink-0 border border-[#D6DFD8] bg-white px-2 py-1 font-mono text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332] hover:bg-[#E6F0EA] disabled:cursor-not-allowed disabled:border-[#EDF1EE] disabled:text-[#A8B6AD]"
                    >
                      CSV
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: STANDALONE CHARTS (SVG + 300 DPI PNG) */}
      {activeTab === 'charts' && (
        <div className="space-y-3">
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[11px] leading-snug text-[#4B5D51]">
            Las gráficas se generan directamente desde las matrices y series
            reales calculadas, listas para publicación en formato vectorial{' '}
            <strong className="text-[#17231B]">SVG</strong> o imagen{' '}
            <strong className="text-[#17231B]">PNG a 300 dpi</strong>.
          </div>

          <div className="space-y-2">
            {chartInventory.map((chart) => (
              <div
                key={chart.id}
                className={`border p-3 ${
                  chart.available
                    ? 'border-[#D6DFD8] bg-white'
                    : 'border-[#EDF1EE] bg-[#FAFBF9]'
                }`}
              >
                <div className="text-xs font-semibold text-[#17231B]">
                  {chart.title}
                </div>
                <div className="mt-0.5 text-[11px] text-[#6C7D72]">
                  {chart.available
                    ? chart.subtitle
                    : chart.unavailableReason || chart.subtitle}
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!chart.available || progress.active}
                    onClick={() => exportChart(chart.id, 'svg')}
                    className="flex items-center justify-center gap-1 border border-[#D6DFD8] bg-white py-1.5 font-mono text-[11px] font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    <span>SVG</span>
                  </button>
                  <button
                    type="button"
                    disabled={!chart.available || progress.active}
                    onClick={() => exportChart(chart.id, 'png')}
                    className="flex items-center justify-center gap-1 border border-[#1B4332] bg-[#E6F0EA] py-1.5 font-mono text-[11px] font-medium text-[#1B4332] hover:bg-[#1B4332] hover:text-white disabled:cursor-not-allowed disabled:border-[#D6DFD8] disabled:bg-white disabled:text-[#8C9B91] disabled:opacity-45"
                  >
                    <ImageIcon className="h-3 w-3" />
                    <span>PNG 300 dpi</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: SCIENTIFIC AOI PDF REPORT + 11-SECTION SESSION REPORT */}
      {activeTab === 'report' && (
        <div className="space-y-3.5">
          {/* Dedicated Scientific & Cartographic AOI PDF Report Card */}
          <div className="border border-[#1B4332]/40 bg-[#F2F7F4] p-3 space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-[#1B4332]">
                Informe científico y cartográfico del AOI
              </span>
              <span className="font-mono text-[10px] font-semibold text-[#1B4332]">
                {availableAoiReportSnapshots.length} módulo(s)
              </span>
            </div>
            <p className="text-[11px] leading-snug text-[#4B5D51]">
              Incluye portada académica, ficha completa del AOI, mapa temático
              recortado (150/300/600 dpi) con mapa de localización nacional,
              gráficas vectoriales, tabla multipágina de superficies,
              interpretación determinista, metodología y fuentes.
            </p>
            <button
              type="button"
              disabled={!hasValidAoiReportData || progress.active}
              onClick={() => openAoiReportModal()}
              className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:bg-[#C6D2C9] disabled:text-[#5B6B60]"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Generar informe PDF del AOI</span>
            </button>
            {!hasValidAoiReportData && (
              <p className="text-[10px] leading-snug text-[#6C7D72]">
                Requiere resultados espaciales válidos del AOI (polígonos
                vectoriales del Módulo 2 o estadísticas calculadas del Módulo 5).
              </p>
            )}
          </div>

          <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-[#17231B]">
                Informe integral de sesión (11 secciones)
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#1B4332]">
                {readyReportSections} / 11
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#4B5D51]">
              Cada sección incluye únicamente métricas, tablas y gráficas
              calculadas en esta sesión. Las secciones sin resultados se
              indicarán como no disponibles o se omitirán según su selección.
            </p>
          </div>

          <ol className="space-y-1.5">
            {reportSectionStatuses.map((sec) => (
              <li
                key={sec.number}
                className={`flex items-start gap-2 border px-2.5 py-2 ${
                  sec.available
                    ? 'border-[#D6DFD8] bg-white'
                    : 'border-[#EDF1EE] bg-[#FAFBF9]'
                }`}
              >
                {sec.available ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B4332]" />
                ) : (
                  <MinusCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9EB0A3]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-1">
                    <span
                      className={`text-[11px] font-semibold ${
                        sec.available ? 'text-[#17231B]' : 'text-[#6C7D72]'
                      }`}
                    >
                      {sec.number}. {sec.title}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-[#6C7D72]">
                    {sec.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <button
            type="button"
            disabled={progress.active}
            onClick={exportScientificReport}
            className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2.5 text-xs font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Generar y descargar informe PDF</span>
          </button>
        </div>
      )}
    </div>
  );
}
