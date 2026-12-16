import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Download,
  GitCompare,
  Grid2x2,
  List,
  MapPin,
} from 'lucide-react';
import {
  LANDSCAPE_METRIC_DOCS,
  STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER,
} from '../../config/landscapeMetrics';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandscape } from '../../context/LandscapeContext';
import {
  exportLandscapePatchesCsv,
  exportLandscapeSummaryCsv,
} from '../../services/landscapeEcology';
import { formatMetricNumber } from '../../utils/coordinates';

type LandscapeTabId =
  | 'metrics'
  | 'patches'
  | 'distribution'
  | 'compare'
  | 'formulas';

function triggerCsvDownload(csv: string, filename: string) {
  const blob = new Blob(['\uFEFF' + csv], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function LandscapeEcologyResults() {
  const { dispatchMapCommand } = useGeoCover();
  const {
    activeResult,
    activeOverlay,
    mapMode,
    comparisonResult,
    displayComparePeriod,
    setDisplayComparePeriod,
  } = useLandscape();

  const [tab, setTab] = useState<LandscapeTabId>('metrics');
  const [distChartMetric, setDistChartMetric] = useState<'count' | 'area'>(
    'count'
  );

  if (!activeResult) {
    return (
      <div className="space-y-4 text-xs">
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3.5">
          <div className="flex items-center gap-2 font-semibold text-[#17231B]">
            <Grid2x2 className="h-4 w-4 text-[#1B4332]" />
            <span>Sin análisis de fragmentación activo</span>
          </div>
          <p className="mt-2 leading-relaxed text-[#4B5D51]">
            Seleccione una capa categórica real, defina una o varias categorías
            de hábitat focal, elija conectividad de 4 u 8 vecinos y una
            distancia de efecto de borde (10 a 500 m) para calcular las 14
            métricas estructurales en un Web Worker.
          </p>
        </div>

        <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-3 text-[11px] leading-snug text-[#6E4518]">
          {STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER}
        </div>
      </div>
    );
  }

  const m = activeResult.metrics;
  const safeSlug = activeResult.snapshotLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const handleDownloadSummaryCsv = () => {
    const csv = exportLandscapeSummaryCsv(activeResult, comparisonResult);
    triggerCsvDownload(
      csv,
      `geocover_ecologia_paisaje_${safeSlug || 'metricas'}.csv`
    );
  };

  const handleDownloadPatchesCsv = () => {
    const csv = exportLandscapePatchesCsv(activeResult);
    triggerCsvDownload(
      csv,
      `geocover_parches_${safeSlug || 'inventario'}.csv`
    );
  };

  const compareChartData = comparisonResult
    ? [
        {
          name: 'PLAND (%)',
          T1: Number(comparisonResult.t1.metrics.plandPct.toFixed(2)),
          T2: Number(comparisonResult.t2.metrics.plandPct.toFixed(2)),
        },
        {
          name: 'LPI (%)',
          T1: Number(
            comparisonResult.t1.metrics.largestPatchIndexPct.toFixed(2)
          ),
          T2: Number(
            comparisonResult.t2.metrics.largestPatchIndexPct.toFixed(2)
          ),
        },
        {
          name: 'Núcleo (%)',
          T1: Number(comparisonResult.t1.metrics.corePctOfHabitat.toFixed(2)),
          T2: Number(comparisonResult.t2.metrics.corePctOfHabitat.toFixed(2)),
        },
        {
          name: 'COHESION (%)',
          T1: Number(comparisonResult.t1.metrics.cohesionIndex.toFixed(2)),
          T2: Number(comparisonResult.t2.metrics.cohesionIndex.toFixed(2)),
        },
      ]
    : [];

  return (
    <div className="space-y-3.5 text-xs">
      {/* Header Identity & CSV Downloads */}
      <div className="space-y-2 border-b border-[#EDF1EE] pb-3">
        <div>
          <div className="font-display text-sm font-semibold leading-snug text-[#17231B]">
            {activeResult.snapshotLabel}
          </div>
          <div className="mt-0.5 text-[11px] text-[#4B5D51]">
            Hábitat:{' '}
            <span className="font-medium text-[#17231B]">
              {activeResult.habitatLabels.join(', ')}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#6C7D72]">
            {activeResult.connectivity}-vecinos · Borde {activeResult.edgeDistanceM} m ·
            Celda ~{activeResult.cellWidthM.toFixed(1)}×
            {activeResult.cellHeightM.toFixed(1)} m ({activeResult.gridWidth}×
            {activeResult.gridHeight} px)
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={handleDownloadSummaryCsv}
            className="flex items-center justify-center gap-1 bg-[#1B4332] px-2 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV métricas</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPatchesCsv}
            className="flex items-center justify-center gap-1 border border-[#1B4332] bg-[#E6F0EA] px-2 py-1.5 text-[11px] font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV parches ({m.patchCount})</span>
          </button>
        </div>
      </div>

      {/* Dynamic Cartographic Legend matching active mapMode */}
      <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 text-[10px]">
        <div className="font-semibold text-[#17231B]">
          Leyenda del mapa activo:{' '}
          {mapMode === 'patches'
            ? 'Parches de hábitat'
            : mapMode === 'edges'
              ? `Zonas de borde (${activeResult.edgeDistanceM} m)`
              : mapMode === 'core'
                ? `Áreas núcleo (> ${activeResult.edgeDistanceM} m)`
                : 'Aislamiento espacial (ENN)'}
        </div>

        {mapMode === 'patches' && (
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[#4B5D51]">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 bg-[#1B4332]" />
              Parche mayor (#1)
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 bg-[#40916C]" />
              Otros parches
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 border border-[#C6D1C9] bg-[#E5ECE7]" />
              Matriz no-hábitat
            </span>
          </div>
        )}

        {mapMode === 'edges' && (
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[#4B5D51]">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 bg-[#C45B2C]" />
              Borde (≤ {activeResult.edgeDistanceM} m)
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 bg-[#2D6A4F]" />
              Interior / núcleo
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 border border-[#C6D1C9] bg-[#EAEFEB]" />
              Matriz
            </span>
          </div>
        )}

        {mapMode === 'core' && (
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[#4B5D51]">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 bg-[#0F5132]" />
              Área núcleo
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 bg-[#D9A05B]" />
              Franja de borde
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 border border-[#C6D1C9] bg-[#EDF1EE]" />
              Matriz
            </span>
          </div>
        )}

        {mapMode === 'isolation' && (
          <div className="mt-1.5">
            {activeOverlay &&
            activeOverlay.ennMinM !== null &&
            activeOverlay.ennMaxM !== null ? (
              <>
                <div
                  className="h-2.5 w-full border border-[#C6D1C9]"
                  style={{
                    background:
                      'linear-gradient(to right, #1B7837 0%, #A6D96A 35%, #F4C430 65%, #E66101 85%, #99000D 100%)',
                  }}
                />
                <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#4B5D51]">
                  <span>{activeOverlay.ennMinM.toFixed(0)} m (próximo)</span>
                  <span>{activeOverlay.ennMaxM.toFixed(0)} m (aislado)</span>
                </div>
              </>
            ) : (
              <div className="text-[#6C7D72]">
                Aislamiento ENN no aplicable (NP ≤ 1 parche detectado).
              </div>
            )}
          </div>
        )}
      </div>

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Secciones de resultados de ecología del paisaje"
        className="grid grid-cols-5 gap-0.5 bg-[#E5ECE7] p-0.5"
      >
        {(
          [
            { id: 'metrics', label: 'Métricas', icon: Grid2x2 },
            { id: 'patches', label: 'Parches', icon: List },
            { id: 'distribution', label: 'Tamaños', icon: BarChart3 },
            { id: 'compare', label: 'T1–T2', icon: GitCompare },
            { id: 'formulas', label: 'Fórmulas', icon: BookOpen },
          ] as Array<{
            id: LandscapeTabId;
            label: string;
            icon: typeof Grid2x2;
          }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-medium transition-colors ${
                active
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: ALL 14 LANDSCAPE METRICS */}
      {tab === 'metrics' && (
        <div className="space-y-3">
          {activeResult.warnings.length > 0 && (
            <div className="space-y-1 border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] text-[#6E4518]">
              {activeResult.warnings.map((w) => (
                <p key={w} className="flex items-start gap-1.5 leading-snug">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{w}</span>
                </p>
              ))}
            </div>
          )}

          {/* Group A: Habitat Area & Patch Structure */}
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold text-[#17231B]">
              Composición y estructura de parches
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Superficie hábitat (CA)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
                  {formatMetricNumber(m.habitatAreaHa, 2)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    ha
                  </span>
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  {m.habitatAreaSqKm.toFixed(3)} km²
                </div>
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Ocupación (PLAND)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
                  {m.plandPct.toFixed(2)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    %
                  </span>
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  Paisaje: {formatMetricNumber(m.validLandscapeAreaHa, 1)} ha
                </div>
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Número de parches (NP)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {m.patchCount.toLocaleString('es-MX')}
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  PD: {m.patchDensityPer100Ha.toFixed(2)} / 100 ha
                </div>
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Índice parche mayor (LPI)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {m.largestPatchIndexPct.toFixed(2)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    %
                  </span>
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  Máx: {formatMetricNumber(m.maxPatchAreaHa, 2)} ha
                </div>
              </div>

              <div className="col-span-2 border border-[#E5ECE7] bg-white p-2">
                <div className="flex items-baseline justify-between text-[10px] text-[#6C7D72]">
                  <span>Tamaño de parche (AREA_MN / mediana / DE)</span>
                  <span className="font-mono text-[#17231B]">ha</span>
                </div>
                <div className="mt-1 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                  <div>
                    <span className="text-[9px] text-[#6C7D72]">Media </span>
                    <strong className="text-[#17231B]">
                      {formatMetricNumber(m.meanPatchAreaHa, 2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#6C7D72]">Med. </span>
                    <strong className="text-[#17231B]">
                      {formatMetricNumber(m.medianPatchAreaHa, 2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#6C7D72]">DE </span>
                    <strong className="text-[#17231B]">
                      {formatMetricNumber(m.stdPatchAreaHa, 2)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Group B: Edges & Core Area */}
          <div className="space-y-1.5 border-t border-[#EDF1EE] pt-2.5">
            <h3 className="text-[11px] font-semibold text-[#17231B]">
              Bordes y área núcleo (efecto borde {m.edgeDistanceM} m)
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Perímetro total (TE)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {formatMetricNumber(m.totalPerimeterKm, 2)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    km
                  </span>
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  Medio: {formatMetricNumber(m.meanPatchPerimeterM, 0)} m/parche
                </div>
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Densidad de bordes (ED)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {formatMetricNumber(m.edgeDensityMPerHa, 1)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    m/ha
                  </span>
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  Zona borde: {formatMetricNumber(m.totalEdgeZoneAreaHa, 1)} ha
                </div>
              </div>

              <div className="col-span-2 border border-[#C9DBD0] bg-[#F2F7F4] p-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-[10px] font-medium text-[#1B4332]">
                    Área núcleo total (TCA · borde {m.edgeDistanceM} m)
                  </span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
                    {formatMetricNumber(m.totalCoreAreaHa, 2)} ha
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] tabular-nums text-[#4B5D51]">
                  <span>{m.corePctOfHabitat.toFixed(1)}% del hábitat</span>
                  <span>·</span>
                  <span>
                    {m.patchesWithCoreCount} de {m.patchCount} parches con núcleo
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Group C: Isolation (ENN) & Structural Connectivity */}
          <div className="space-y-1.5 border-t border-[#EDF1EE] pt-2.5">
            <h3 className="text-[11px] font-semibold text-[#17231B]">
              Aislamiento y conectividad estructural
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="col-span-2 border border-[#E5ECE7] bg-white p-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-[10px] text-[#6C7D72]">
                    Distancia al vecino más cercano (ENN_MN)
                  </span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                    {m.ennMeanM !== null
                      ? `${formatMetricNumber(m.ennMeanM, 1)} m`
                      : 'No aplica (NP ≤ 1)'}
                  </span>
                </div>
                {m.ennMeanM !== null && (
                  <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-[10px] tabular-nums text-[#6C7D72]">
                    <span>Mediana: {m.ennMedianM?.toFixed(1)} m</span>
                    <span>
                      Rango: {m.ennMinM?.toFixed(0)}–{m.ennMaxM?.toFixed(0)} m
                    </span>
                  </div>
                )}
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Cohesión (COHESION)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
                  {m.cohesionIndex.toFixed(2)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    %
                  </span>
                </div>
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Malla efectiva (MESH)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {formatMetricNumber(m.effectiveMeshSizeHa, 2)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    ha
                  </span>
                </div>
              </div>

              <div className="col-span-2 border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-[10px] text-[#6C7D72]">
                    Conectividad estructural (CONNECT ≤{' '}
                    {m.connectanceThresholdM} m)
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#17231B]">
                    {m.structuralConnectancePct.toFixed(2)} %
                  </span>
                </div>
              </div>
            </div>

            {/* Mandatory Structural vs Functional Connectivity Clarification */}
            <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2 text-[10px] leading-snug text-[#6E4518]">
              {STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER}
            </div>
          </div>

          {/* Group D: Full Landscape Diversity (Shannon & Simpson) */}
          <div className="space-y-1.5 border-t border-[#EDF1EE] pt-2.5">
            <div className="flex items-baseline justify-between">
              <h3 className="text-[11px] font-semibold text-[#17231B]">
                Diversidad del paisaje completo
              </h3>
              <span className="font-mono text-[10px] text-[#6C7D72]">
                {m.classCountPresent} clases válidas
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Shannon (SHDI)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {m.shannonDiversity.toFixed(4)}{' '}
                  <span className="text-[10px] font-normal text-[#6C7D72]">
                    nats
                  </span>
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  Equitatividad SHEI: {m.shannonEvenness.toFixed(3)}
                </div>
              </div>

              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">
                  Simpson (SIDI)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                  {m.simpsonDiversity.toFixed(4)}
                </div>
                <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                  Equitatividad SIEI: {m.simpsonEvenness.toFixed(3)}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INDIVIDUAL PATCHES INVENTORY */}
      {tab === 'patches' && (
        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Parches ordenados por área (top {Math.min(50, activeResult.patches.length)} de{' '}
              {m.patchCount})
            </span>
          </div>
          <p className="text-[10px] text-[#6C7D72]">
            Haga clic en un parche para centrar el visor en su centroide.
          </p>

          <div className="gis-scroll max-h-96 overflow-auto border border-[#E5ECE7]">
            <table className="w-full border-collapse text-left font-mono text-[10px]">
              <thead className="sticky top-0 bg-[#F4F6F4] text-[#4B5D51]">
                <tr>
                  <th className="px-1.5 py-1.5">ID</th>
                  <th className="px-1.5 py-1.5 text-right">Área ha</th>
                  <th className="px-1.5 py-1.5 text-right">Núcleo</th>
                  <th className="px-1.5 py-1.5 text-right">ENN m</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1EE] tabular-nums">
                {activeResult.patches.slice(0, 50).map((p) => (
                  <tr
                    key={p.id}
                    onClick={() =>
                      dispatchMapCommand({
                        type: 'fly-to',
                        center: [p.centroidLat, p.centroidLng],
                        zoom: 13,
                      })
                    }
                    className="cursor-pointer hover:bg-[#E6F0EA]"
                  >
                    <td className="px-1.5 py-1.5 font-semibold text-[#1B4332]">
                      <span className="inline-flex items-center gap-0.5">
                        <MapPin className="h-2.5 w-2.5" />#{p.id}
                      </span>
                    </td>
                    <td className="px-1.5 py-1.5 text-right text-[#17231B]">
                      {p.areaHa.toFixed(2)}
                    </td>
                    <td className="px-1.5 py-1.5 text-right text-[#4B5D51]">
                      {p.coreAreaHa.toFixed(2)}
                    </td>
                    <td className="px-1.5 py-1.5 text-right text-[#6C7D72]">
                      {p.ennM !== null ? p.ennM.toFixed(0) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PATCH SIZE DISTRIBUTION CHART */}
      {tab === 'distribution' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Distribución del tamaño de parches
            </span>
            <div className="grid grid-cols-2 gap-0.5 bg-[#E5ECE7] p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setDistChartMetric('count')}
                className={`px-1.5 py-0.5 font-medium ${
                  distChartMetric === 'count'
                    ? 'bg-white text-[#1B4332]'
                    : 'text-[#4B5D51]'
                }`}
              >
                Parches
              </button>
              <button
                type="button"
                onClick={() => setDistChartMetric('area')}
                className={`px-1.5 py-0.5 font-medium ${
                  distChartMetric === 'area'
                    ? 'bg-white text-[#1B4332]'
                    : 'text-[#4B5D51]'
                }`}
              >
                % Área
              </button>
            </div>
          </div>

          <div className="h-48 w-full border border-[#E5ECE7] bg-white p-1.5">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={activeResult.sizeDistribution}
                margin={{ top: 8, right: 6, left: -14, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="2 2" stroke="#EDF1EE" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 9, fill: '#4B5D51' }}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: '#4B5D51' }}
                  tickFormatter={(v) =>
                    distChartMetric === 'area' ? `${Number(v).toFixed(0)}%` : String(v)
                  }
                />
                <Tooltip
                  formatter={(value) => {
                    const num =
                      typeof value === 'number' ? value : Number(value ?? 0);
                    return distChartMetric === 'area'
                      ? [`${num.toFixed(2)}% del hábitat`, 'Superficie']
                      : [`${num} parches`, 'Conteo'];
                  }}
                  contentStyle={{
                    fontSize: '11px',
                    border: '1px solid #D6DFD8',
                    borderRadius: 0,
                  }}
                />
                <Bar
                  dataKey={
                    distChartMetric === 'count'
                      ? 'patchCount'
                      : 'pctOfHabitatArea'
                  }
                  fill={distChartMetric === 'count' ? '#2D6A4F' : '#1B4332'}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto border border-[#E5ECE7]">
            <table className="w-full border-collapse text-left font-mono text-[10px]">
              <thead className="bg-[#F4F6F4] text-[#4B5D51]">
                <tr>
                  <th className="px-2 py-1 font-sans font-semibold">Clase</th>
                  <th className="px-2 py-1 text-right">Parches</th>
                  <th className="px-2 py-1 text-right">ha</th>
                  <th className="px-2 py-1 text-right">% háb.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1EE] tabular-nums">
                {activeResult.sizeDistribution.map((b) => (
                  <tr key={b.id}>
                    <td className="px-2 py-1 font-sans text-[#17231B]">
                      {b.label}
                    </td>
                    <td className="px-2 py-1 text-right text-[#17231B]">
                      {b.patchCount}
                    </td>
                    <td className="px-2 py-1 text-right text-[#4B5D51]">
                      {b.totalAreaHa.toFixed(1)}
                    </td>
                    <td className="px-2 py-1 text-right font-semibold text-[#1B4332]">
                      {b.pctOfHabitatArea.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: TWO-PERIOD COMPARISON */}
      {tab === 'compare' && (
        <div className="space-y-3">
          {!comparisonResult ? (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] leading-snug text-[#4B5D51]">
              Cargue dos periodos (por ejemplo, «Par Esri 2017 vs 2024» o «ESA
              WC 2020 vs 2021» en el panel izquierdo) y pulse «Comparar T1 vs
              T2» para cuantificar la evolución de todas las métricas de
              fragmentación.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-[#17231B]">
                  {comparisonResult.t1.dateLabel} → {comparisonResult.t2.dateLabel}
                </div>
                <div className="grid grid-cols-2 gap-0.5 bg-[#E5ECE7] p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setDisplayComparePeriod('t1')}
                    className={`px-1.5 py-0.5 font-medium ${
                      displayComparePeriod === 't1'
                        ? 'bg-white text-[#1B4332]'
                        : 'text-[#4B5D51]'
                    }`}
                  >
                    Ver T1
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayComparePeriod('t2')}
                    className={`px-1.5 py-0.5 font-medium ${
                      displayComparePeriod === 't2'
                        ? 'bg-white text-[#1B4332]'
                        : 'text-[#4B5D51]'
                    }`}
                  >
                    Ver T2
                  </button>
                </div>
              </div>

              {comparisonResult.warnings.length > 0 && (
                <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2 text-[10px] text-[#6E4518]">
                  {comparisonResult.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              )}

              {/* Comparative Structural Chart */}
              <div className="h-44 w-full border border-[#E5ECE7] bg-white p-1.5">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={compareChartData}
                    margin={{ top: 6, right: 6, left: -16, bottom: 2 }}
                  >
                    <CartesianGrid strokeDasharray="2 2" stroke="#EDF1EE" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 9, fill: '#4B5D51' }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 9, fill: '#4B5D51' }}
                    />
                    <Tooltip
                      formatter={(value, name) => {
                        const num =
                          typeof value === 'number'
                            ? value
                            : Number(value ?? 0);
                        return [`${num.toFixed(2)}%`, String(name)];
                      }}
                      contentStyle={{
                        fontSize: '11px',
                        border: '1px solid #D6DFD8',
                        borderRadius: 0,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '10px' }} />
                    <Bar
                      dataKey="T1"
                      name={comparisonResult.t1.dateLabel}
                      fill="#74A57F"
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="T2"
                      name={comparisonResult.t2.dateLabel}
                      fill="#1B4332"
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Full T1 vs T2 Delta Table */}
              <div className="overflow-x-auto border border-[#E5ECE7]">
                <table className="w-full border-collapse text-left font-mono text-[10px]">
                  <thead className="bg-[#F4F6F4] text-[#4B5D51]">
                    <tr>
                      <th className="px-1.5 py-1 font-sans font-semibold">
                        Métrica
                      </th>
                      <th className="px-1.5 py-1 text-right">T1</th>
                      <th className="px-1.5 py-1 text-right">T2</th>
                      <th className="px-1.5 py-1 text-right">Δ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF1EE] tabular-nums">
                    {comparisonResult.rows.map((row) => (
                      <tr key={row.metricId}>
                        <td className="px-1.5 py-1 font-sans text-[#17231B]">
                          <span className="font-mono font-semibold text-[#1B4332]">
                            {row.code}
                          </span>{' '}
                          <span className="text-[9px] text-[#6C7D72]">
                            ({row.units})
                          </span>
                        </td>
                        <td className="px-1.5 py-1 text-right text-[#4B5D51]">
                          {row.t1Value !== null ? row.t1Value.toFixed(2) : '—'}
                        </td>
                        <td className="px-1.5 py-1 text-right text-[#17231B]">
                          {row.t2Value !== null ? row.t2Value.toFixed(2) : '—'}
                        </td>
                        <td
                          className={`px-1.5 py-1 text-right font-semibold ${
                            row.absDelta === null
                              ? 'text-[#6C7D72]'
                              : row.absDelta > 0
                                ? 'text-[#1B4332]'
                                : row.absDelta < 0
                                  ? 'text-[#8C3B22]'
                                  : 'text-[#4B5D51]'
                          }`}
                        >
                          {row.absDelta !== null
                            ? `${row.absDelta >= 0 ? '+' : ''}${row.absDelta.toFixed(2)}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: FORMULAS, CONVENTIONS & UNITS DOCUMENTATION */}
      {tab === 'formulas' && (
        <div className="space-y-2.5">
          <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] leading-snug text-[#6E4518]">
            {STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER}
          </div>

          <div className="space-y-2">
            {LANDSCAPE_METRIC_DOCS.map((doc) => (
              <div
                key={doc.id}
                className="border border-[#E5ECE7] bg-white p-2.5 space-y-1"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold text-[#17231B]">
                    <span className="font-mono text-[#1B4332]">{doc.code}</span>{' '}
                    · {doc.nameEs}
                  </span>
                </div>
                <div className="text-[10px] text-[#6C7D72]">
                  {doc.level} · Unidades:{' '}
                  <span className="font-mono text-[#17231B]">{doc.units}</span>
                </div>
                <div className="border border-[#EDF1EE] bg-[#FAFBF9] px-2 py-1 font-mono text-[10px] text-[#1B4332]">
                  {doc.formula}
                </div>
                <p className="text-[10px] leading-snug text-[#4B5D51]">
                  {doc.convention}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
