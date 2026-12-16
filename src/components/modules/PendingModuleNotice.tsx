import { Clock, Info } from 'lucide-react';
import { useGeoCover } from '../../context/GeoCoverContext';
import type { ModuleDefinition } from '../../types/geospatial';
import { formatMetricNumber } from '../../utils/coordinates';

interface PendingModuleNoticeProps {
  module: ModuleDefinition;
  compact?: boolean;
}

export function PendingModuleNotice({
  module,
  compact = false,
}: PendingModuleNoticeProps) {
  const { studyArea, layers, setActiveModuleId } = useGeoCover();
  const activeLayersCount = layers.filter(
    (l) => l.status === 'active' && l.visible
  ).length;

  if (compact) {
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-2 border border-[#E2D6C5] bg-[#FAF7F2] p-3">
          <Clock
            className="mt-0.5 h-4 w-4 shrink-0 text-[#7A542E]"
            aria-hidden="true"
          />
          <div>
            <p className="text-xs font-semibold text-[#5E3F20]">
              Módulo pendiente de configuración
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#6B543C]">
              En esta primera etapa se ha dispuesto la estructura modular y la
              conexión con el visor cartográfico. Los algoritmos e insumos
              temáticos de este módulo se integrarán en etapas posteriores.
            </p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[#4B5D51]">{module.summary}</p>

        {!studyArea.feature && (
          <button
            type="button"
            onClick={() => setActiveModuleId('study-area')}
            className="w-full border border-[#D6DFD8] bg-white px-3 py-2 text-xs font-medium text-[#1B4332] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4]"
          >
            Ir a 1. Área de estudio para definir polígono
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Explicit Pending Banner */}
      <div className="border border-[#E2D6C5] bg-[#FAF7F2] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#5E3F20]">
          <Clock className="h-4 w-4 shrink-0 text-[#7A542E]" aria-hidden="true" />
          <span>Pendiente de configuración</span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-[#6B543C]">
          Este módulo forma parte de la arquitectura de GeoCOVER, pero aún no se
          encuentra configurado para generar salidas analíticas en esta primera
          etapa.
        </p>
      </div>

      {/* Scientific Scope */}
      <div>
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Alcance del módulo
        </h4>
        <p className="mt-1.5 text-xs leading-relaxed text-[#17231B]">
          {module.summary}
        </p>
      </div>

      {/* Live Global State Link */}
      <div className="border-t border-[#E5ECE7] pt-4">
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Estado global vinculado
        </h4>
        <dl className="mt-2 space-y-2 text-xs">
          <div className="flex items-baseline justify-between gap-2 border-b border-[#EDF1EE] pb-1.5">
            <dt className="shrink-0 text-[#6C7D72]">Área de estudio</dt>
            <dd className="min-w-0 text-right font-medium text-[#17231B]">
              {studyArea.feature && studyArea.metrics ? (
                <div>
                  <div className="truncate text-xs font-semibold text-[#1B4332]">
                    {studyArea.name}
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-[#4B5D51]">
                    {formatMetricNumber(studyArea.metrics.areaHectares, 1)} ha ·{' '}
                    {formatMetricNumber(studyArea.metrics.areaSqKm, 2)} km²
                  </div>
                </div>
              ) : (
                <span className="text-[#6C7D72]">Sin definir</span>
              )}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2 border-b border-[#EDF1EE] pb-1.5">
            <dt className="text-[#6C7D72]">Capas activas en visor</dt>
            <dd className="font-mono font-medium tabular-nums text-[#17231B]">
              {activeLayersCount}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#6C7D72]">Motores previstos</dt>
            <dd className="text-right font-mono text-[11px] text-[#1B4332]">
              {module.engines.join(' · ')}
            </dd>
          </div>
        </dl>
      </div>

      {/* Planned Sources */}
      <div className="border-t border-[#E5ECE7] pt-4">
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Fuentes e insumos previstos
        </h4>
        <ul className="mt-2 space-y-1.5 text-xs text-[#4B5D51]">
          {module.plannedSources.map((src) => (
            <li key={src} className="leading-snug">
              — {src}
            </li>
          ))}
        </ul>
      </div>

      {/* Planned Outputs */}
      <div className="border-t border-[#E5ECE7] pt-4">
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Resultados planificados
        </h4>
        <ul className="mt-2 space-y-1.5 text-xs text-[#4B5D51]">
          {module.deliverables.map((item) => (
            <li key={item} className="leading-snug">
              — {item}
            </li>
          ))}
        </ul>
      </div>

      {/* Scientific Integrity Disclaimer */}
      <div className="flex items-start gap-2 border-t border-[#E5ECE7] pt-4 text-[11px] leading-relaxed text-[#6C7D72]">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4B5D51]" aria-hidden="true" />
        <p>
          Por rigor científico, no se presentan cifras, tablas ni gráficas
          simuladas en módulos no configurados.
        </p>
      </div>
    </div>
  );
}
