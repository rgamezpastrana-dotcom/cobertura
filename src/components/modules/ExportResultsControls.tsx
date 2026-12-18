import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import { useExport } from '../../context/ExportContext';
import { PAPER_SPECS } from '../../services/cartographicExport';
import type { ExportDpi, PageOrientation, PaperSize } from '../../types/export';

export function ExportResultsControls() {
  const {
    mapLayerChoices,
    activeMapChoice,
    mapConfig,
    updateMapConfig,
    verifiedDims,
    reportConfig,
    updateReportConfig,
    progress,
    errorMessage,
    successMessage,
    clearMessages,
    cancelActiveExport,
    generateMapPreview,
    exportMap,
    exportScientificReport,
    exportSessionXlsx,
    hasAnyTabularData,
    hasValidAoiReportData,
    openAoiReportModal,
  } = useExport();

  return (
    <div className="space-y-4">
      {/* Progress & Cancellation Banner */}
      {progress.active && (
        <div className="border border-[#1B4332] bg-[#E6F0EA] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1B4332]">
              {progress.taskLabel}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#1B4332]">
              {progress.percent}%
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full bg-[#C9DBD0]">
            <div
              className="h-full bg-[#1B4332] transition-all duration-150"
              style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="truncate text-[11px] text-[#2D5240]">
              {progress.stage}
            </span>
            <button
              type="button"
              onClick={cancelActiveExport}
              className="flex shrink-0 items-center gap-1 border border-[#1B4332] bg-white px-2 py-0.5 text-[11px] font-medium text-[#1B4332] hover:bg-[#1B4332] hover:text-white"
            >
              <X className="h-3 w-3" />
              <span>Cancelar</span>
            </button>
          </div>
        </div>
      )}

      {/* Error / Success Messages */}
      {errorMessage && (
        <div className="flex items-start justify-between gap-2 border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearMessages}
            aria-label="Cerrar alerta"
            className="shrink-0 text-[#7A3519] hover:text-[#17231B]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {successMessage && (
        <div className="flex items-start justify-between gap-2 border border-[#C9DBD0] bg-[#F2F7F4] p-2.5 text-[11px] text-[#1B4332]">
          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearMessages}
            aria-label="Cerrar mensaje"
            className="shrink-0 text-[#1B4332] hover:text-[#17231B]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Dedicated Scientific & Cartographic AOI PDF Report */}
      <section className="space-y-2 border border-[#1B4332]/40 bg-[#F2F7F4] p-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-[#1B4332]">
            Informe científico y cartográfico del AOI (PDF)
          </h3>
          <p className="mt-0.5 text-[11px] leading-snug text-[#4B5D51]">
            Genera un PDF académico con caracterización del AOI, mapa temático
            recortado (150/300/600 dpi), gráficas vectoriales, tabla completa de
            superficies, interpretación y metodología.
          </p>
        </div>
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
            Ejecute un análisis espacial válido (ej. consulta vectorial INEGI
            USyV en Módulo 2 o estadísticas territoriales en Módulo 5) para
            habilitar el informe PDF del AOI.
          </p>
        )}
      </section>

      {/* Section 1: Cartographic Map Layout Configuration */}
      <section className="space-y-3 border border-[#D6DFD8] bg-[#FAFBF9] p-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-[#17231B]">
            Composición cartográfica (PNG / PDF)
          </h3>
          <p className="mt-0.5 text-[11px] text-[#6C7D72]">
            Renderizado independiente sin CORS con retícula WGS84, escala gráfica
            geodésica, norte, leyenda y metadatos.
          </p>
        </div>

        {/* Thematic Layer Selector */}
        <div>
          <label
            htmlFor="export-map-layer"
            className="block text-[11px] font-medium text-[#4B5D51]"
          >
            Capa temática a cartografiar
          </label>
          <select
            id="export-map-layer"
            value={mapConfig.selectedLayerId}
            onChange={(e) =>
              updateMapConfig({ selectedLayerId: e.target.value })
            }
            disabled={progress.active}
            className="mt-1 w-full border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          >
            {mapLayerChoices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.label}
              </option>
            ))}
          </select>
        </div>

        {/* Editable Title */}
        <div>
          <label
            htmlFor="export-map-title"
            className="block text-[11px] font-medium text-[#4B5D51]"
          >
            Título del mapa
          </label>
          <input
            id="export-map-title"
            type="text"
            value={mapConfig.title}
            onChange={(e) => updateMapConfig({ title: e.target.value })}
            disabled={progress.active}
            className="mt-1 w-full border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          />
        </div>

        {/* Study Area Name + Period */}
        <div className="grid grid-cols-1 gap-2">
          <div>
            <label
              htmlFor="export-study-area"
              className="block text-[11px] font-medium text-[#4B5D51]"
            >
              Nombre del área de estudio
            </label>
            <input
              id="export-study-area"
              type="text"
              value={mapConfig.studyAreaName}
              onChange={(e) =>
                updateMapConfig({ studyAreaName: e.target.value })
              }
              disabled={progress.active}
              className="mt-1 w-full border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="export-period"
                className="block text-[11px] font-medium text-[#4B5D51]"
              >
                Fecha / periodo
              </label>
              <input
                id="export-period"
                type="text"
                value={mapConfig.periodLabel}
                onChange={(e) =>
                  updateMapConfig({ periodLabel: e.target.value })
                }
                disabled={progress.active}
                className="mt-1 w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="export-elab-date"
                className="block text-[11px] font-medium text-[#4B5D51]"
              >
                Elaboración
              </label>
              <input
                id="export-elab-date"
                type="date"
                value={mapConfig.elaborationDate}
                onChange={(e) =>
                  updateMapConfig({ elaborationDate: e.target.value })
                }
                disabled={progress.active}
                className="mt-1 w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="export-author"
              className="block text-[11px] font-medium text-[#4B5D51]"
            >
              Autor / institución (opcional)
            </label>
            <input
              id="export-author"
              type="text"
              placeholder="Ej. Laboratorio de Ecología Espacial"
              value={mapConfig.author}
              onChange={(e) => updateMapConfig({ author: e.target.value })}
              disabled={progress.active}
              className="mt-1 w-full border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] placeholder:text-[#9EB0A3] focus:border-[#1B4332] focus:outline-none"
            />
          </div>
        </div>

        {/* Paper Size, Orientation & DPI */}
        <div className="space-y-2 border-t border-[#E5ECE7] pt-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="block text-[11px] font-medium text-[#4B5D51]">
                Tamaño de hoja
              </span>
              <div className="mt-1 grid grid-cols-2 gap-1">
                {(['a4', 'letter'] as PaperSize[]).map((size) => (
                  <button
                    key={size}
                    type="button"
                    disabled={progress.active}
                    onClick={() => updateMapConfig({ paperSize: size })}
                    className={`border py-1 text-[11px] font-medium transition-colors ${
                      mapConfig.paperSize === size
                        ? 'border-[#1B4332] bg-[#1B4332] text-white'
                        : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                    }`}
                  >
                    {size === 'a4' ? 'A4' : 'Carta'}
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
                    ['landscape', 'Horiz.'],
                    ['portrait', 'Vert.'],
                  ] as Array<[PageOrientation, string]>
                ).map(([orient, lbl]) => (
                  <button
                    key={orient}
                    type="button"
                    disabled={progress.active}
                    onClick={() => updateMapConfig({ orientation: orient })}
                    className={`border py-1 text-[11px] font-medium transition-colors ${
                      mapConfig.orientation === orient
                        ? 'border-[#1B4332] bg-[#1B4332] text-white'
                        : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-medium text-[#4B5D51]">
              Resolución de salida verificable
            </span>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              {([150, 300] as ExportDpi[]).map((dpiVal) => (
                <button
                  key={dpiVal}
                  type="button"
                  disabled={progress.active}
                  onClick={() => updateMapConfig({ dpi: dpiVal })}
                  className={`border py-1.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                    mapConfig.dpi === dpiVal
                      ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                      : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:border-[#1B4332]'
                  }`}
                >
                  {dpiVal} dpi {dpiVal === 300 ? '(publicación)' : '(borrador)'}
                </button>
              ))}
            </div>
            <div className="mt-1.5 border border-[#E5ECE7] bg-white px-2 py-1.5 font-mono text-[10px] tabular-nums text-[#4B5D51]">
              <div>
                Salida exacta:{' '}
                <strong className="text-[#17231B]">
                  {verifiedDims.widthPx} × {verifiedDims.heightPx} px
                </strong>{' '}
                @ {verifiedDims.dpi} dpi
              </div>
              <div>
                Formato: {PAPER_SPECS[mapConfig.paperSize].label} ·{' '}
                {verifiedDims.widthMm} × {verifiedDims.heightMm} mm
              </div>
            </div>
          </div>
        </div>

        {/* Optional Source / Scale Overrides */}
        <details className="border-t border-[#E5ECE7] pt-2 text-[11px]">
          <summary className="cursor-pointer font-medium text-[#4B5D51] hover:text-[#1B4332]">
            Metadatos cartográficos (fuente, escala y CRS)
          </summary>
          <div className="mt-2 space-y-2">
            <div>
              <label
                htmlFor="export-source-override"
                className="block text-[10px] text-[#6C7D72]"
              >
                Fuente de información
              </label>
              <input
                id="export-source-override"
                type="text"
                placeholder={activeMapChoice.sourceAttribution}
                value={mapConfig.sourceOverride}
                onChange={(e) =>
                  updateMapConfig({ sourceOverride: e.target.value })
                }
                className="mt-0.5 w-full border border-[#D6DFD8] bg-white px-2 py-1 text-[11px] text-[#17231B]"
              />
            </div>
            <div>
              <label
                htmlFor="export-res-override"
                className="block text-[10px] text-[#6C7D72]"
              >
                Resolución espacial o escala cartográfica
              </label>
              <input
                id="export-res-override"
                type="text"
                placeholder={activeMapChoice.resolutionOrScale}
                value={mapConfig.resolutionOverride}
                onChange={(e) =>
                  updateMapConfig({ resolutionOverride: e.target.value })
                }
                className="mt-0.5 w-full border border-[#D6DFD8] bg-white px-2 py-1 text-[11px] text-[#17231B]"
              />
            </div>
            <div>
              <label
                htmlFor="export-crs-label"
                className="block text-[10px] text-[#6C7D72]"
              >
                Sistema de referencia
              </label>
              <input
                id="export-crs-label"
                type="text"
                value={mapConfig.crsLabel}
                onChange={(e) => updateMapConfig({ crsLabel: e.target.value })}
                className="mt-0.5 w-full border border-[#D6DFD8] bg-white px-2 py-1 font-mono text-[11px] text-[#17231B]"
              />
            </div>
          </div>
        </details>

        {/* Map Action Buttons */}
        <div className="space-y-1.5 pt-1">
          <button
            type="button"
            disabled={progress.active}
            onClick={generateMapPreview}
            className="flex w-full items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-1.5 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:opacity-50"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Actualizar vista previa</span>
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={progress.active}
              onClick={() => exportMap('png')}
              className="flex items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>PNG {mapConfig.dpi} dpi</span>
            </button>

            <button
              type="button"
              disabled={progress.active}
              onClick={() => exportMap('pdf')}
              className="flex items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-2 text-xs font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PDF {mapConfig.dpi} dpi</span>
            </button>
          </div>
        </div>
      </section>

      {/* Section 2: Automatic 11-Section Scientific PDF Report */}
      <section className="space-y-2.5 border border-[#D6DFD8] bg-[#FAFBF9] p-3">
        <div>
          <h3 className="font-display text-xs font-semibold text-[#17231B]">
            Informe científico automático (PDF)
          </h3>
          <p className="mt-0.5 text-[11px] text-[#6C7D72]">
            Compila las 11 secciones metodológicas usando exclusivamente
            resultados reales calculados en la sesión.
          </p>
        </div>

        <div>
          <label
            htmlFor="report-title"
            className="block text-[11px] font-medium text-[#4B5D51]"
          >
            Título del informe
          </label>
          <input
            id="report-title"
            type="text"
            value={reportConfig.title}
            onChange={(e) => updateReportConfig({ title: e.target.value })}
            disabled={progress.active}
            className="mt-1 w-full border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="block text-[11px] font-medium text-[#4B5D51]">
              Tamaño PDF
            </span>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {(['a4', 'letter'] as PaperSize[]).map((size) => (
                <button
                  key={size}
                  type="button"
                  disabled={progress.active}
                  onClick={() => updateReportConfig({ paperSize: size })}
                  className={`border py-1 text-[11px] font-medium ${
                    reportConfig.paperSize === size
                      ? 'border-[#1B4332] bg-[#1B4332] text-white'
                      : 'border-[#D6DFD8] bg-white text-[#4B5D51]'
                  }`}
                >
                  {size === 'a4' ? 'A4' : 'Carta'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-medium text-[#4B5D51]">
              DPI del mapa
            </span>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {([150, 300] as ExportDpi[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={progress.active}
                  onClick={() => updateReportConfig({ includeMapDpi: d })}
                  className={`border py-1 font-mono text-[11px] font-medium ${
                    reportConfig.includeMapDpi === d
                      ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                      : 'border-[#D6DFD8] bg-white text-[#4B5D51]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="flex cursor-pointer items-start gap-2 text-[11px] text-[#4B5D51]">
          <input
            type="checkbox"
            checked={reportConfig.omitUnavailableSections}
            onChange={(e) =>
              updateReportConfig({ omitUnavailableSections: e.target.checked })
            }
            disabled={progress.active}
            className="mt-0.5 accent-[#1B4332]"
          />
          <span>
            Omitir secciones sin datos (si se desmarca, se indicarán
            explícitamente como no disponibles)
          </span>
        </label>

        <button
          type="button"
          disabled={progress.active}
          onClick={exportScientificReport}
          className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
        >
          <FileText className="h-3.5 w-3.5" />
          <span>Generar informe científico PDF</span>
        </button>

        <button
          type="button"
          disabled={progress.active || !hasAnyTabularData}
          onClick={exportSessionXlsx}
          className="flex w-full items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-1.5 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          <span>Descargar libro completo (.xlsx)</span>
        </button>
      </section>
    </div>
  );
}
