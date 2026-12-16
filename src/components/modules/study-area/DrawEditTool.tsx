import {
  Check,
  Focus,
  MapPin,
  Pencil,
  Pentagon,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { REGION_PRESETS } from '../../../config/regions';
import { useGeoCover } from '../../../context/GeoCoverContext';

export function DrawEditTool() {
  const {
    studyArea,
    clearStudyArea,
    interactionMode,
    setInteractionMode,
    startEditingStudyArea,
    finishEditingStudyArea,
    cancelEditingStudyArea,
    dispatchMapCommand,
  } = useGeoCover();

  const isEditing = interactionMode === 'edit-geometry';

  return (
    <div className="space-y-4">
      <div>
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Digitalización directa sobre el mapa
        </h4>
        <p className="mt-1 text-[11px] leading-relaxed text-[#6C7D72]">
          Trace polígonos libres o rectángulos en WGS84. Al cerrar la geometría,
          la vista se centrará automáticamente y se calcularán las métricas geodésicas.
        </p>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() =>
              setInteractionMode(
                interactionMode === 'draw-polygon' ? 'pan' : 'draw-polygon'
              )
            }
            className={`flex items-center justify-center gap-1.5 border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              interactionMode === 'draw-polygon'
                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332]'
            }`}
          >
            <Pentagon className="h-3.5 w-3.5 shrink-0" />
            <span>Polígono</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setInteractionMode(
                interactionMode === 'draw-bbox' ? 'pan' : 'draw-bbox'
              )
            }
            className={`flex items-center justify-center gap-1.5 border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              interactionMode === 'draw-bbox'
                ? 'border-[#1B4332] bg-[#1B4332] text-white'
                : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332]'
            }`}
          >
            <Square className="h-3.5 w-3.5 shrink-0" />
            <span>Rectángulo</span>
          </button>
        </div>
      </div>

      {/* Edit & Delete Active Geometry */}
      <div className="border-t border-[#E5ECE7] pt-3">
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Edición y gestión de geometría activa
        </h4>

        {studyArea.feature ? (
          <div className="mt-2 space-y-2">
            {isEditing ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={finishEditingStudyArea}
                  className="flex items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Guardar</span>
                </button>
                <button
                  type="button"
                  onClick={cancelEditingStudyArea}
                  className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-2 text-xs font-medium text-[#4B5D51] transition-colors hover:bg-[#F4F6F4] hover:text-[#17231B] whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Descartar</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={startEditingStudyArea}
                  className="flex items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-3 py-2 text-xs font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white whitespace-nowrap"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Editar vértices</span>
                </button>

                <button
                  type="button"
                  onClick={clearStudyArea}
                  className="flex items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-2 text-xs font-medium text-[#7A3519] transition-colors hover:border-[#D8B4A0] hover:bg-[#FAF3EE] whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Eliminar</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => dispatchMapCommand({ type: 'fit-study-area' })}
              className="flex w-full items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-1.5 text-xs font-medium text-[#4B5D51] transition-colors hover:border-[#1B4332] hover:text-[#1B4332]"
            >
              <Focus className="h-3.5 w-3.5" />
              <span>Centrar vista en el área de estudio</span>
            </button>
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] text-[#6C7D72]">
            Aún no hay una geometría activa para editar o eliminar.
          </p>
        )}
      </div>

      {/* Quick Geographic Navigation */}
      <div className="border-t border-[#E5ECE7] pt-3">
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-[11px] font-semibold text-[#4B5D51]">
            Navegación geográfica rápida
          </h4>
          <span className="text-[10px] text-[#6C7D72]">Solo encuadre</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {REGION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                dispatchMapCommand({
                  type: 'fly-to',
                  center: preset.center,
                  zoom: preset.zoom,
                })
              }
              className="group border border-[#E5ECE7] bg-[#FAFBF9] px-2.5 py-1.5 text-left transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4]"
            >
              <div className="flex items-center gap-1 text-[11px] font-medium text-[#17231B] group-hover:text-[#1B4332]">
                <MapPin className="h-3 w-3 shrink-0 text-[#6C7D72] group-hover:text-[#1B4332]" />
                <span className="truncate">{preset.name}</span>
              </div>
              <div className="mt-0.5 truncate text-[10px] text-[#6C7D72]">
                {preset.subtitle}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
