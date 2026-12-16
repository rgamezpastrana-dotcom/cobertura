import { useState } from 'react';
import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  Check,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import { BASEMAPS } from '../../config/basemaps';
import { useGeoCover } from '../../context/GeoCoverContext';
import type { BasemapId } from '../../types/geospatial';

interface MapControlsOverlayProps {
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

const ZOOM_PRESETS = [
  { label: 'Global', zoom: 3 },
  { label: 'Nacional', zoom: 5 },
  { label: 'Regional', zoom: 8 },
  { label: 'Cuenca / Municipio', zoom: 11 },
  { label: 'Parcela / Detalle', zoom: 14 },
];

const MAX_EDITABLE_VERTICES = 200;

export function MapControlsOverlay({
  isFullscreen,
  onToggleFullscreen,
}: MapControlsOverlayProps) {
  const {
    basemapId,
    setBasemapId,
    basemapOpacity,
    setBasemapOpacity,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
    mapView,
    studyArea,
    setStudyAreaGeometry,
    interactionMode,
    draftVertexCount,
    triggerFinishDraw,
    triggerUndoDraw,
    finishEditingStudyArea,
    cancelEditingStudyArea,
    cancelDraw,
    dispatchMapCommand,
  } = useGeoCover();

  const [isLayerMenuOpen, setIsLayerMenuOpen] = useState(false);
  const [isZoomMenuOpen, setIsZoomMenuOpen] = useState(false);

  const canZoomIn = mapView.zoom < mapView.maxZoom;
  const canZoomOut = mapView.zoom > mapView.minZoom;

  const isTooComplexForDirectEdit =
    interactionMode === 'edit-geometry' &&
    Boolean(studyArea.metrics && studyArea.metrics.vertexCount > MAX_EDITABLE_VERTICES);

  const handleSimplifyForEditing = () => {
    if (!studyArea.feature || !studyArea.metrics) return;
    const bbox = studyArea.metrics.bbox;
    const diagDeg = Math.hypot(bbox[2] - bbox[0], bbox[3] - bbox[1]);
    let tolerance = Math.max(diagDeg * 0.004, 0.0002);
    let simplified = studyArea.feature;

    for (let attempt = 0; attempt < 6; attempt++) {
      const candidate = turf.simplify(studyArea.feature, {
        tolerance,
        highQuality: true,
        mutate: false,
      }) as Feature<Polygon | MultiPolygon>;
      const count = turf.coordAll(candidate).length;
      simplified = candidate;
      if (count <= MAX_EDITABLE_VERTICES) break;
      tolerance *= 1.8;
    }

    setStudyAreaGeometry(simplified, {
      name: `${studyArea.name} (simplificado)`,
      source: studyArea.source ?? 'draw-polygon',
      crsDetected: studyArea.validation?.crsDetected ?? 'EPSG:4326 (WGS84)',
      wasReprojected: studyArea.validation?.wasReprojected ?? false,
      sourceAttribution: studyArea.sourceAttribution,
      autoCenter: false,
      keepEditMode: true,
    });
  };

  return (
    <>
      {/* Top-left: Zoom & Navigation Toolbar */}
      <div className="pointer-events-auto absolute top-3 left-3 z-[400] flex flex-col gap-1.5">
        <div
          className="flex flex-col border border-[#D6DFD8] bg-white shadow-xs"
          role="group"
          aria-label="Controles de zoom del mapa"
        >
          <button
            type="button"
            onClick={() => dispatchMapCommand({ type: 'zoom-in' })}
            disabled={!canZoomIn}
            title="Acercar (Zoom +)"
            aria-label="Acercar"
            className="flex h-9 w-9 items-center justify-center border-b border-[#E5ECE7] text-[#17231B] transition-colors hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1B4332]"
          >
            <Plus className="h-4 w-4" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setIsZoomMenuOpen((v) => !v)}
              title="Seleccionar nivel de zoom"
              aria-label={`Nivel de zoom actual ${mapView.zoom}`}
              aria-expanded={isZoomMenuOpen}
              className="flex h-8 w-9 items-center justify-center border-b border-[#E5ECE7] bg-[#F8FAF8] font-mono text-[11px] font-semibold tabular-nums text-[#1B4332] transition-colors hover:bg-[#E6F0EA]"
            >
              {mapView.zoom}
            </button>

            {isZoomMenuOpen && (
              <div className="absolute top-0 left-11 w-48 border border-[#D6DFD8] bg-white p-2 shadow-md">
                <div className="mb-1.5 flex items-center justify-between border-b border-[#EDF1EE] pb-1">
                  <span className="text-[11px] font-semibold text-[#17231B]">
                    Nivel de zoom
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#4B5D51]">
                    Z{mapView.zoom} / {mapView.maxZoom}
                  </span>
                </div>
                <div className="mb-2 px-0.5">
                  <input
                    type="range"
                    min={mapView.minZoom}
                    max={mapView.maxZoom}
                    step={1}
                    value={mapView.zoom}
                    onChange={(e) =>
                      dispatchMapCommand({
                        type: 'set-zoom',
                        zoom: Number(e.target.value),
                      })
                    }
                    aria-label="Deslizador de nivel de zoom"
                    className="gis-slider w-full"
                  />
                </div>
                <div className="flex flex-col gap-0.5">
                  {ZOOM_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        dispatchMapCommand({
                          type: 'set-zoom',
                          zoom: Math.min(preset.zoom, mapView.maxZoom),
                        });
                        setIsZoomMenuOpen(false);
                      }}
                      className="flex items-center justify-between px-2 py-1 text-left text-xs text-[#4B5D51] transition-colors hover:bg-[#F2F7F4] hover:text-[#1B4332]"
                    >
                      <span>{preset.label}</span>
                      <span className="font-mono text-[11px] tabular-nums text-[#6C7D72]">
                        Z{preset.zoom}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => dispatchMapCommand({ type: 'zoom-out' })}
            disabled={!canZoomOut}
            title="Alejar (Zoom −)"
            aria-label="Alejar"
            className="flex h-9 w-9 items-center justify-center text-[#17231B] transition-colors hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1B4332]"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col border border-[#D6DFD8] bg-white shadow-xs">
          <button
            type="button"
            onClick={() => dispatchMapCommand({ type: 'reset-view' })}
            title="Restablecer vista a México"
            aria-label="Restablecer vista inicial"
            className="flex h-9 w-9 items-center justify-center text-[#17231B] transition-colors hover:bg-[#F2F7F4] hover:text-[#1B4332] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1B4332]"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          {studyArea.feature && (
            <button
              type="button"
              onClick={() => dispatchMapCommand({ type: 'fit-study-area' })}
              title="Encuadrar área de estudio"
              aria-label="Encuadrar área de estudio"
              className="flex h-9 w-9 items-center justify-center border-t border-[#E5ECE7] text-[#1B4332] transition-colors hover:bg-[#E6F0EA] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1B4332]"
            >
              <Focus className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Top-center: Active Interaction Banner (Draw / Pick Point / Edit Geometry) */}
      {interactionMode !== 'pan' && (
        <div className="pointer-events-auto absolute top-3 left-1/2 z-[400] flex max-w-[calc(100%-8rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 border border-[#1B4332] bg-white px-3.5 py-2 text-xs shadow-md">
          {interactionMode === 'pick-point' && (
            <>
              <span className="font-medium text-[#17231B]">
                Seleccionar sitio: haga clic sobre el mapa para fijar el punto de referencia
              </span>
              <button
                type="button"
                onClick={cancelDraw}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#E8ECE9] hover:text-[#17231B] whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                Cancelar
              </button>
            </>
          )}

          {interactionMode === 'query-landcover' && (
            <>
              <span className="font-medium text-[#17231B]">
                Consulta puntual de cobertura: haga clic en el mapa para leer el valor categórico original
              </span>
              <button
                type="button"
                onClick={cancelDraw}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#E8ECE9] hover:text-[#17231B] whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                Finalizar
              </button>
            </>
          )}

          {interactionMode === 'query-dynamic-world' && (
            <>
              <span className="font-medium text-[#17231B]">
                Inspección Dynamic World: haga clic sobre el ráster para ver clase, confianza, observaciones y probabilidades
              </span>
              <button
                type="button"
                onClick={cancelDraw}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#E8ECE9] hover:text-[#17231B] whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                Finalizar
              </button>
            </>
          )}

          {interactionMode === 'draw-polygon' && (
            <>
              <span className="font-medium text-[#17231B]">
                Dibujar polígono: clic para añadir vértices ({draftVertexCount})
              </span>
              {draftVertexCount > 0 && (
                <button
                  type="button"
                  onClick={triggerUndoDraw}
                  className="flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#F4F6F4] hover:text-[#17231B] whitespace-nowrap"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Deshacer
                </button>
              )}
              {draftVertexCount >= 3 && (
                <button
                  type="button"
                  onClick={triggerFinishDraw}
                  className="flex items-center gap-1 bg-[#1B4332] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
                >
                  <Check className="h-3.5 w-3.5" />
                  Finalizar
                </button>
              )}
              <button
                type="button"
                onClick={cancelDraw}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#E8ECE9] hover:text-[#17231B] whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                Cancelar
              </button>
            </>
          )}

          {interactionMode === 'draw-bbox' && (
            <>
              <span className="font-medium text-[#17231B]">
                {draftVertexCount === 0
                  ? 'Trazar rectángulo: haga clic en la primera esquina'
                  : 'Haga clic en la esquina opuesta para cerrar el rectángulo'}
              </span>
              <button
                type="button"
                onClick={cancelDraw}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#E8ECE9] hover:text-[#17231B] whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                Cancelar
              </button>
            </>
          )}

          {interactionMode === 'edit-geometry' && (
            <>
              {isTooComplexForDirectEdit ? (
                <>
                  <span className="font-medium text-[#5E3F20]">
                    Polígono con {studyArea.metrics?.vertexCount} vértices (máx.{' '}
                    {MAX_EDITABLE_VERTICES} para edición directa).
                  </span>
                  <button
                    type="button"
                    onClick={handleSimplifyForEditing}
                    className="bg-[#1B4332] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
                  >
                    Simplificar y editar
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditingStudyArea}
                    className="border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] hover:bg-[#E8ECE9] whitespace-nowrap"
                  >
                    Cerrar
                  </button>
                </>
              ) : (
                <>
                  <span className="font-medium text-[#17231B]">
                    Edición activa: arrastre vértices, clic en «+» para insertar, clic derecho para quitar
                  </span>
                  <button
                    type="button"
                    onClick={finishEditingStudyArea}
                    className="flex items-center gap-1 bg-[#1B4332] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditingStudyArea}
                    className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#E8ECE9] hover:text-[#17231B] whitespace-nowrap"
                  >
                    <X className="h-3.5 w-3.5" />
                    Descartar
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Top-right: Layer Control & Fullscreen */}
      <div className="pointer-events-auto absolute top-3 right-3 z-[400] flex items-start gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setIsLayerMenuOpen((v) => !v)}
            aria-expanded={isLayerMenuOpen}
            aria-label="Abrir control de capas y transparencia"
            className={`flex h-9 items-center gap-2 border px-3 text-xs font-medium shadow-xs transition-colors whitespace-nowrap ${
              isLayerMenuOpen
                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                : 'border-[#D6DFD8] bg-white text-[#17231B] hover:bg-[#F2F7F4] hover:text-[#1B4332]'
            }`}
          >
            <Layers className="h-4 w-4" />
            <span>Capas</span>
          </button>

          {isLayerMenuOpen && (
            <div className="gis-scroll absolute top-11 right-0 max-h-[70vh] w-80 overflow-y-auto border border-[#D6DFD8] bg-white p-3.5 shadow-lg">
              <div className="mb-3 flex items-center justify-between border-b border-[#EDF1EE] pb-2">
                <h3 className="font-display text-xs font-semibold text-[#17231B]">
                  Control de capas y transparencia
                </h3>
                <button
                  type="button"
                  onClick={() => setIsLayerMenuOpen(false)}
                  aria-label="Cerrar control de capas"
                  className="p-1 text-[#6C7D72] hover:text-[#17231B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Basemaps Section */}
              <div className="mb-4">
                <p className="mb-2 text-[11px] font-semibold text-[#4B5D51]">
                  Mapa base autorizado
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {BASEMAPS.map((bm) => {
                    const selected = basemapId === bm.id;
                    return (
                      <button
                        key={bm.id}
                        type="button"
                        onClick={() => setBasemapId(bm.id as BasemapId)}
                        className={`border px-2 py-2 text-left transition-colors ${
                          selected
                            ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                            : 'border-[#D6DFD8] bg-[#FAFBF9] text-[#4B5D51] hover:border-[#9EB0A3] hover:text-[#17231B]'
                        }`}
                      >
                        <div className="text-xs font-semibold leading-tight">
                          {bm.name}
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-[#6C7D72]">
                          {bm.provider}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Basemap Opacity */}
                <div className="mt-3 border-t border-[#EDF1EE] pt-2.5">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-[#4B5D51]">Opacidad del mapa base</span>
                    <span className="font-mono tabular-nums text-[#17231B]">
                      {Math.round(basemapOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={basemapOpacity}
                    onChange={(e) => setBasemapOpacity(Number(e.target.value))}
                    aria-label="Opacidad del mapa base"
                    className="gis-slider w-full"
                  />
                </div>
              </div>

              {/* Overlay Layers Section */}
              <div className="border-t border-[#D6DFD8] pt-3">
                <p className="mb-2 text-[11px] font-semibold text-[#4B5D51]">
                  Capas superpuestas
                </p>
                <div className="space-y-2.5">
                  {layers.map((layer) => {
                    const isPending = layer.status === 'pending';
                    return (
                      <div
                        key={layer.id}
                        className={`border border-[#E5ECE7] p-2.5 ${
                          isPending ? 'bg-[#F8FAF8]' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-medium leading-snug ${
                                isPending ? 'text-[#6C7D72]' : 'text-[#17231B]'
                              }`}
                            >
                              {layer.name}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#6C7D72]">
                              {isPending
                                ? 'Pendiente de configuración'
                                : layer.provider}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => toggleLayerVisibility(layer.id)}
                            title={
                              isPending
                                ? 'Capa pendiente de configuración'
                                : layer.visible
                                  ? 'Ocultar capa'
                                  : 'Mostrar capa'
                            }
                            aria-label={
                              layer.visible
                                ? `Ocultar ${layer.name}`
                                : `Mostrar ${layer.name}`
                            }
                            className={`flex h-7 w-7 shrink-0 items-center justify-center border transition-colors ${
                              isPending
                                ? 'cursor-not-allowed border-[#E5ECE7] text-[#B0BEB4]'
                                : layer.visible
                                  ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                                  : 'border-[#D6DFD8] bg-white text-[#6C7D72] hover:text-[#17231B]'
                            }`}
                          >
                            {layer.visible ? (
                              <Eye className="h-3.5 w-3.5" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>

                        {!isPending && layer.visible && (
                          <div className="mt-2 flex items-center gap-2">
                            <span className="text-[10px] text-[#6C7D72]">
                              Opacidad
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.05}
                              value={layer.opacity}
                              onChange={(e) =>
                                setLayerOpacity(layer.id, Number(e.target.value))
                              }
                              aria-label={`Opacidad de ${layer.name}`}
                              className="gis-slider flex-1"
                            />
                            <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#4B5D51]">
                              {Math.round(layer.opacity * 100)}%
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          aria-label={
            isFullscreen ? 'Salir de pantalla completa' : 'Ver mapa en pantalla completa'
          }
          className="flex h-9 w-9 items-center justify-center border border-[#D6DFD8] bg-white text-[#17231B] shadow-xs transition-colors hover:bg-[#F2F7F4] hover:text-[#1B4332] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1B4332]"
        >
          {isFullscreen ? (
            <Minimize2 className="h-4 w-4" />
          ) : (
            <Maximize2 className="h-4 w-4" />
          )}
        </button>
      </div>
    </>
  );
}
