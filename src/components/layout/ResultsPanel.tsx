import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Crosshair,
  Download,
  Focus,
  Map as MapIcon,
  Pencil,
  Pentagon,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { GEOCOVER_MODULES } from '../../config/modules';
import { useGeoCover } from '../../context/GeoCoverContext';
import { formatCoordinatePair, formatMetricNumber } from '../../utils/coordinates';
import {
  serializeStudyAreaToGeoJson,
  serializeStudyAreaToKml,
} from '../../utils/geometry';
import { ChangeAnalysisResults } from '../modules/ChangeAnalysisResults';
import { DynamicWorldResults } from '../modules/DynamicWorldResults';
import { ExportResultsPanel } from '../modules/ExportResultsPanel';
import { GlobalLandCoverResults } from '../modules/GlobalLandCoverResults';
import { LandscapeEcologyResults } from '../modules/LandscapeEcologyResults';
import { MexicoVegetationResults } from '../modules/MexicoVegetationResults';
import { PendingModuleNotice } from '../modules/PendingModuleNotice';
import { SpectralIndicesResults } from '../modules/SpectralIndicesResults';
import { TerritorialStatsResults } from '../modules/TerritorialStatsResults';

function triggerTextFileDownload(
  content: string,
  filename: string,
  mimeType: string
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ResultsPanel() {
  const {
    activeModuleId,
    isResultsOpen,
    studyArea,
    clearStudyArea,
    startEditingStudyArea,
    finishEditingStudyArea,
    cancelEditingStudyArea,
    interactionMode,
    mapView,
    setInteractionMode,
    dispatchMapCommand,
  } = useGeoCover();

  if (!isResultsOpen) {
    return null;
  }

  const activeModule =
    GEOCOVER_MODULES.find((m) => m.id === activeModuleId) ?? GEOCOVER_MODULES[0];

  const isEditing = interactionMode === 'edit-geometry';

  const safeBaseFilename = (studyArea.name || 'area_de_estudio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'area_de_estudio';

  const handleExportGeoJson = () => {
    if (!studyArea.feature) return;
    const content = serializeStudyAreaToGeoJson(studyArea);
    triggerTextFileDownload(
      content,
      `${safeBaseFilename}.geojson`,
      'application/geo+json;charset=utf-8'
    );
  };

  const handleExportKml = () => {
    if (!studyArea.feature) return;
    const content = serializeStudyAreaToKml(studyArea);
    triggerTextFileDownload(
      content,
      `${safeBaseFilename}.kml`,
      'application/vnd.google-earth.kml+xml;charset=utf-8'
    );
  };

  const sourceLabelMap: Record<string, string> = {
    'draw-polygon': 'Polígono trazado en visor',
    'draw-bbox': 'Rectángulo trazado en visor',
    'circular-buffer': studyArea.bufferRadiusKm
      ? `Buffer circular geodésico (${studyArea.bufferRadiusKm} km)`
      : 'Buffer circular geodésico',
    'geojson-upload': 'Archivo GeoJSON importado',
    'kml-upload': 'Archivo KML importado',
    'shapefile-upload': 'Shapefile ZIP importado',
    'verified-boundary': 'Unidad territorial verificada',
    'remote-geojson': 'Servicio GeoJSON / WFS verificado',
  };

  const sourceLabel = studyArea.source
    ? sourceLabelMap[studyArea.source] ?? 'Geometría definida'
    : '—';

  return (
    <aside
      aria-label="Panel de resultados"
      className="absolute inset-y-0 right-0 z-20 flex h-full w-80 max-w-[88vw] shrink-0 flex-col border-l border-[#D6DFD8] bg-white shadow-lg lg:static lg:max-w-none lg:shadow-none"
    >
      {/* Results Header */}
      <div className="shrink-0 border-b border-[#D6DFD8] bg-[#F4F6F4] px-4 py-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-xs font-semibold text-[#17231B]">
            Panel de resultados
          </h2>
          <span className="text-[11px] text-[#6C7D72]">
            {activeModule.status === 'active' ? 'Activo' : 'Pendiente'}
          </span>
        </div>
        <p className="mt-0.5 truncate text-xs font-medium text-[#1B4332]">
          {activeModule.order}. {activeModule.title}
        </p>
      </div>

      {/* Results Body */}
      <div className="gis-scroll min-h-0 flex-1 overflow-y-auto p-4">
        {activeModule.id === 'study-area' ? (
          studyArea.feature && studyArea.metrics ? (
            <div className="space-y-4">
              {/* AOI Identity */}
              <div>
                <p className="text-[11px] font-semibold text-[#4B5D51]">
                  Área de estudio activa
                </p>
                <p className="mt-0.5 font-display text-sm font-semibold leading-snug text-[#17231B]">
                  {studyArea.name}
                </p>
                <p className="mt-0.5 text-[11px] text-[#6C7D72]">
                  {sourceLabel}
                </p>
                {studyArea.sourceAttribution && (
                  <p className="mt-0.5 text-[10px] text-[#6C7D72]">
                    Fuente: {studyArea.sourceAttribution}
                  </p>
                )}
              </div>

              {/* Validation & CRS Diagnostic */}
              {studyArea.validation && (
                <div
                  className={`border p-2.5 text-[11px] ${
                    studyArea.validation.isValid
                      ? 'border-[#C9DBD0] bg-[#F2F7F4] text-[#1B4332]'
                      : 'border-[#E2C8A5] bg-[#FAF7F2] text-[#6E4518]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    {studyArea.validation.isValid ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {studyArea.validation.isValid
                        ? 'Geometría válida'
                        : `Advertencia topológica (${studyArea.validation.selfIntersectionCount} cruce(s))`}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-[#4B5D51]">
                    CRS: {studyArea.validation.crsDetected}
                  </div>
                  {studyArea.validation.warnings.map((warn) => (
                    <p key={warn} className="mt-1 leading-snug text-[#6E4518]">
                      {warn}
                    </p>
                  ))}
                </div>
              )}

              {/* Primary Real Geodetic Metrics (Turf.js) */}
              <div className="grid grid-cols-1 gap-3 border-y border-[#E5ECE7] py-3.5">
                <div>
                  <div className="text-[11px] text-[#6C7D72]">
                    Superficie geodésica
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-semibold tabular-nums text-[#17231B]">
                      {formatMetricNumber(studyArea.metrics.areaHectares, 2)}
                    </span>
                    <span className="font-mono text-xs text-[#6C7D72]">ha</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
                      {formatMetricNumber(studyArea.metrics.areaSqKm, 3)}
                    </span>
                    <span className="font-mono text-[11px] text-[#4B5D51]">
                      km²
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[#EDF1EE] pt-3">
                  <div>
                    <div className="text-[11px] text-[#6C7D72]">Perímetro</div>
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="font-mono text-base font-semibold tabular-nums text-[#17231B]">
                        {studyArea.metrics.perimeterKm < 1
                          ? formatMetricNumber(
                              studyArea.metrics.perimeterKm * 1000,
                              1
                            )
                          : formatMetricNumber(studyArea.metrics.perimeterKm, 2)}
                      </span>
                      <span className="font-mono text-[11px] text-[#6C7D72]">
                        {studyArea.metrics.perimeterKm < 1 ? 'm' : 'km'}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-[#6C7D72]">
                      Amplitud (N–S / E–O)
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-medium tabular-nums text-[#17231B]">
                      {formatMetricNumber(studyArea.metrics.spanNorthSouthKm, 1)}{' '}
                      ×{' '}
                      {formatMetricNumber(studyArea.metrics.spanEastWestKm, 1)}{' '}
                      <span className="text-[10px] text-[#6C7D72]">km</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Detailed Spatial Metadata */}
              <div>
                <h3 className="text-[11px] font-semibold text-[#4B5D51]">
                  Centroide y coordenadas extremas
                </h3>
                <dl className="mt-2 space-y-2 text-xs">
                  <div className="flex items-baseline justify-between gap-2 border-b border-[#EDF1EE] pb-1.5">
                    <dt className="text-[#6C7D72]">Centroide</dt>
                    <dd className="text-right font-mono text-[11px] tabular-nums text-[#17231B]">
                      {formatCoordinatePair(
                        studyArea.metrics.centroid[0],
                        studyArea.metrics.centroid[1],
                        mapView.coordFormat
                      )}
                    </dd>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 border-b border-[#EDF1EE] pb-1.5">
                    <dt className="text-[#6C7D72]">Geometría</dt>
                    <dd className="font-mono text-[11px] tabular-nums text-[#17231B]">
                      {studyArea.metrics.geometryType} ·{' '}
                      {studyArea.metrics.vertexCount} vért.
                    </dd>
                  </div>

                  <div className="pt-0.5">
                    <dt className="text-[#6C7D72]">
                      Coordenadas extremas (WGS84)
                    </dt>
                    <dd className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[11px] tabular-nums text-[#17231B]">
                      <div className="border border-[#EDF1EE] bg-[#FAFBF9] px-2 py-1">
                        <span className="text-[#6C7D72]">N </span>
                        {studyArea.metrics.bbox[3].toFixed(5)}°
                      </div>
                      <div className="border border-[#EDF1EE] bg-[#FAFBF9] px-2 py-1">
                        <span className="text-[#6C7D72]">S </span>
                        {studyArea.metrics.bbox[1].toFixed(5)}°
                      </div>
                      <div className="border border-[#EDF1EE] bg-[#FAFBF9] px-2 py-1">
                        <span className="text-[#6C7D72]">O </span>
                        {studyArea.metrics.bbox[0].toFixed(5)}°
                      </div>
                      <div className="border border-[#EDF1EE] bg-[#FAFBF9] px-2 py-1">
                        <span className="text-[#6C7D72]">E </span>
                        {studyArea.metrics.bbox[2].toFixed(5)}°
                      </div>
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Edit, Center, Export (GeoJSON + KML), Delete Actions */}
              <div className="space-y-2 border-t border-[#E5ECE7] pt-3.5">
                {isEditing ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={finishEditingStudyArea}
                      className="flex items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Guardar</span>
                    </button>
                    <button
                      type="button"
                      onClick={cancelEditingStudyArea}
                      className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-2 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#F4F6F4] whitespace-nowrap"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Descartar</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => dispatchMapCommand({ type: 'fit-study-area' })}
                      className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] whitespace-nowrap"
                    >
                      <Focus className="h-3.5 w-3.5" />
                      <span>Centrar</span>
                    </button>

                    <button
                      type="button"
                      onClick={startEditingStudyArea}
                      className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] whitespace-nowrap"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Editar</span>
                    </button>
                  </div>
                )}

                <div>
                  <p className="mb-1.5 text-[11px] font-semibold text-[#4B5D51]">
                    Exportar área de estudio
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleExportGeoJson}
                      className="flex items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>GeoJSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportKml}
                      className="flex items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-2 text-xs font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>KML</span>
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={clearStudyArea}
                  className="flex w-full items-center justify-center gap-1.5 border border-[#E5ECE7] bg-[#FAFBF9] px-2.5 py-1.5 text-xs font-medium text-[#7A3519] transition-colors hover:border-[#D8B4A0] hover:bg-[#FAF3EE]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Eliminar geometría</span>
                </button>
              </div>
            </div>
          ) : (
            /* Honest Empty State */
            <div className="space-y-4">
              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#17231B]">
                  <MapIcon
                    className="h-4 w-4 text-[#1B4332]"
                    aria-hidden="true"
                  />
                  <span>Sin área de estudio definida</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#4B5D51]">
                  Localice un sitio para crear un buffer circular geodésico,
                  dibuje un polígono o rectángulo, importe GeoJSON/KML/Shapefile
                  ZIP o seleccione una unidad territorial verificada.
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setInteractionMode('pick-point')}
                  className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F]"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>Marcar punto en el mapa (para buffer)</span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setInteractionMode('draw-polygon')}
                    className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-2 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] whitespace-nowrap"
                  >
                    <Pentagon className="h-3.5 w-3.5" />
                    <span>Polígono</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInteractionMode('draw-bbox')}
                    className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-2 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] whitespace-nowrap"
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>Rectángulo</span>
                  </button>
                </div>
              </div>

              <div className="border-t border-[#E5ECE7] pt-3.5 text-[11px] leading-relaxed text-[#6C7D72]">
                <p>
                  Todas las superficies y distancias se calculan mediante
                  fórmulas geodésicas sobre el elipsoide WGS84 (nunca usando
                  grados como unidades métricas) y el área de estudio permanece
                  activa al cambiar de módulo.
                </p>
              </div>
            </div>
          )
        ) : activeModule.id === 'mexico-vegetation' ? (
          <MexicoVegetationResults />
        ) : activeModule.id === 'global-landcover' ? (
          <GlobalLandCoverResults />
        ) : activeModule.id === 'dynamic-world' ? (
          <DynamicWorldResults />
        ) : activeModule.id === 'territorial-stats' ? (
          <TerritorialStatsResults />
        ) : activeModule.id === 'change-analysis' ? (
          <ChangeAnalysisResults />
        ) : activeModule.id === 'spectral-indices' ? (
          <SpectralIndicesResults />
        ) : activeModule.id === 'landscape-ecology' ? (
          <LandscapeEcologyResults />
        ) : activeModule.id === 'export-results' ? (
          <ExportResultsPanel />
        ) : (
          <PendingModuleNotice module={activeModule} />
        )}
      </div>
    </aside>
  );
}
