import { useState } from 'react';
import {
  AlertTriangle,
  Download,
  GitCompare,
  Loader2,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandCover } from '../../context/LandCoverContext';
import {
  exportChangeMetricsCsv,
  exportTransitionMatrixCsv,
} from '../../services/analysisService';
import { formatMetricNumber } from '../../utils/coordinates';
import { SankeyDiagram } from './SankeyDiagram';

type ResultTab = 'summary' | 'matrix' | 'sankey' | 'evolution';

function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ChangeAnalysisResults() {
  const { studyArea } = useGeoCover();
  const { esriMetadata } = useLandCover();
  const {
    changeResult,
    annualEvolution,
    annualEvolutionClasses,
    evolutionProductLabel,
    fetchEsriMultiYearSeries,
    isLoadingSnapshot,
    snapshotProgressText,
  } = useAnalysis();

  const [tab, setTab] = useState<ResultTab>('summary');
  const [evolutionMetric, setEvolutionMetric] = useState<'ha' | 'pct'>('ha');

  const availableEsriYears = (esriMetadata?.availableYears ?? []).map(
    (y) => y.year
  );

  if (!changeResult && annualEvolution.length < 2) {
    return (
      <div className="space-y-3">
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#17231B]">
            <GitCompare className="h-4 w-4 text-[#1B4332]" />
            <span>Sin análisis multitemporal activo</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#4B5D51]">
            Seleccione dos años de Esri Sentinel-2, el par ESA WorldCover
            2020/2021 o dos capas categóricas cargadas en el panel izquierdo para
            calcular la matriz de transición, persistencia, pérdida/ganancia
            bruta, tasas anuales y diagrama Sankey en Web Worker.
          </p>
        </div>

        <div className="border border-[#D6DFD8] bg-white p-3 text-[11px] leading-relaxed text-[#4B5D51]">
          <p className="font-semibold text-[#1B4332]">
            Protocolo científico aplicado
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[10px]">
            <li>Cuadrícula común alineada con misma extensión espacial.</li>
            <li>Remuestreo exclusivo por vecino más cercano (datos categóricos).</li>
            <li>Áreas geodésicas por fila de latitud WGS84.</li>
            <li>Comparación estricta en intersección de píxeles válidos con reporte de área excluida.</li>
          </ul>
        </div>
      </div>
    );
  }

  // Transform annualEvolution points for Recharts LineChart
  const chartSeriesData = annualEvolution.map((pt) => {
    const row: Record<string, number | string> = { year: pt.label };
    annualEvolutionClasses.forEach((cls) => {
      row[`c_${cls.code}`] =
        evolutionMetric === 'ha'
          ? pt.byClassHa[cls.code] ?? 0
          : pt.byClassPct[cls.code] ?? 0;
    });
    return row;
  });

  const nonPersistenceFlows = changeResult
    ? changeResult.flows
        .filter((f) => !f.isPersistence && f.areaHa > 0)
        .sort((a, b) => b.areaHa - a.areaHa)
    : [];

  return (
    <div className="space-y-3.5 text-xs">
      {/* Section Tabs */}
      <div
        className="grid grid-cols-4 gap-0.5 border border-[#D6DFD8] bg-[#F4F6F4] p-0.5 text-[10px]"
        role="tablist"
        aria-label="Secciones de resultados de análisis de cambios"
      >
        {(
          [
            { id: 'summary', label: 'Resumen' },
            { id: 'matrix', label: 'Matriz' },
            { id: 'sankey', label: 'Sankey' },
            { id: 'evolution', label: 'Evolución' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`py-1.5 font-medium transition-colors ${
              tab === item.id
                ? 'bg-white text-[#1B4332] shadow-2xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: SUMMARY & METRICS */}
      {tab === 'summary' && changeResult && (
        <div className="space-y-3.5">
          <div>
            <p className="font-display text-xs font-semibold text-[#17231B]">
              {changeResult.t1Label} → {changeResult.t2Label}
            </p>
            <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#6C7D72]">
              Malla común: {changeResult.gridWidth} × {changeResult.gridHeight}{' '}
              px · Vecino más cercano
              {changeResult.yearsElapsed
                ? ` · Δt = ${changeResult.yearsElapsed} año(s)`
                : ''}
            </p>
          </div>

          {/* Persistence vs Change KPIs */}
          <div className="grid grid-cols-2 gap-2">
            <div className="border border-[#C9DBD0] bg-[#F2F7F4] p-2.5">
              <div className="text-[10px] text-[#4B5D51]">Persistencia</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
                {changeResult.persistencePct.toFixed(1)}%
              </div>
              <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
                {formatMetricNumber(changeResult.totalPersistenceHa, 2)} ha
              </div>
            </div>

            <div className="border border-[#E5C6C0] bg-[#FDF6F5] p-2.5">
              <div className="text-[10px] text-[#6E342C]">Área con cambio</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#9B2218]">
                {changeResult.changedPct.toFixed(1)}%
              </div>
              <div className="font-mono text-[10px] tabular-nums text-[#6E342C]">
                {formatMetricNumber(changeResult.totalChangedHa, 2)} ha
              </div>
            </div>
          </div>

          {/* Explicit Valid Intersection & Excluded Area Report */}
          <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 text-[10px]">
            <div className="font-semibold text-[#17231B]">
              Intersección válida y área excluida
            </div>
            <dl className="mt-1.5 space-y-1 font-mono tabular-nums">
              <div className="flex justify-between">
                <dt className="font-sans text-[#4B5D51]">
                  Intersección válida (T1 ∩ T2)
                </dt>
                <dd className="font-semibold text-[#1B4332]">
                  {formatMetricNumber(changeResult.validIntersectionAreaHa, 2)}{' '}
                  ha
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="font-sans text-[#4B5D51]">
                  Área excluida (NoData / fuera)
                </dt>
                <dd className="font-semibold text-[#7A542E]">
                  {formatMetricNumber(changeResult.excludedAreaHa, 2)} ha (
                  {changeResult.excludedPctOfAoi.toFixed(1)}%)
                </dd>
              </div>
              {(changeResult.excludedOnlyT1InvalidHa > 0 ||
                changeResult.excludedOnlyT2InvalidHa > 0) && (
                <div className="flex justify-between text-[9px] text-[#6C7D72]">
                  <dt className="font-sans">Solo T1 inv. / Solo T2 inv.</dt>
                  <dd>
                    {formatMetricNumber(changeResult.excludedOnlyT1InvalidHa, 1)}{' '}
                    / {formatMetricNumber(changeResult.excludedOnlyT2InvalidHa, 1)}{' '}
                    ha
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {/* Per-Category Change Metrics Table */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold text-[#17231B]">
                Métricas por categoría (ha)
              </h3>
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    exportChangeMetricsCsv(changeResult),
                    `geocover_cambios_metricas.csv`
                  )
                }
                className="flex items-center gap-1 border border-[#1B4332] bg-[#1B4332] px-2 py-1 text-[10px] font-medium text-white hover:bg-[#2D6A4F]"
              >
                <Download className="h-3 w-3" />
                <span>CSV</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-[#D6DFD8]">
              <table className="w-full border-collapse text-left text-[10px]">
                <thead className="bg-[#F4F6F4] text-[#4B5D51]">
                  <tr className="border-b border-[#D6DFD8]">
                    <th className="px-1.5 py-1.5 font-semibold">Clase</th>
                    <th className="px-1 py-1.5 text-right font-semibold">
                      Pers.
                    </th>
                    <th className="px-1 py-1.5 text-right font-semibold">
                      Pérd.
                    </th>
                    <th className="px-1 py-1.5 text-right font-semibold">
                      Gan.
                    </th>
                    <th className="px-1 py-1.5 text-right font-semibold">
                      Neto
                    </th>
                    <th className="px-1 py-1.5 text-right font-semibold">
                      Tot.
                    </th>
                    <th className="px-1 py-1.5 text-right font-semibold">
                      %/año
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1EE] font-mono tabular-nums">
                  {changeResult.categoryMetrics.map((m) => (
                    <tr key={m.code} className="hover:bg-[#FAFBF9]">
                      <td className="px-1.5 py-1.5 font-sans">
                        <div className="flex items-center gap-1">
                          <span
                            className="h-2.5 w-2.5 shrink-0 border border-[#17231B]/25"
                            style={{ backgroundColor: m.color }}
                          />
                          <span className="max-w-[78px] truncate text-[#17231B]">
                            {m.nameEs}
                          </span>
                        </div>
                      </td>
                      <td className="px-1 py-1.5 text-right text-[#4B5D51]">
                        {formatMetricNumber(m.persistenceHa, 1)}
                      </td>
                      <td className="px-1 py-1.5 text-right text-[#9B2218]">
                        {formatMetricNumber(m.grossLossHa, 1)}
                      </td>
                      <td className="px-1 py-1.5 text-right text-[#1B4332]">
                        {formatMetricNumber(m.grossGainHa, 1)}
                      </td>
                      <td
                        className={`px-1 py-1.5 text-right font-semibold ${
                          m.netChangeHa > 0
                            ? 'text-[#1B4332]'
                            : m.netChangeHa < 0
                              ? 'text-[#9B2218]'
                              : 'text-[#6C7D72]'
                        }`}
                      >
                        {m.netChangeHa > 0 ? '+' : ''}
                        {formatMetricNumber(m.netChangeHa, 1)}
                      </td>
                      <td className="px-1 py-1.5 text-right text-[#4B5D51]">
                        {formatMetricNumber(m.totalChangeHa, 1)}
                      </td>
                      <td className="px-1 py-1.5 text-right text-[#17231B]">
                        {m.annualRatePct !== null
                          ? `${m.annualRatePct > 0 ? '+' : ''}${m.annualRatePct.toFixed(2)}%`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mandatory Methodological & Anti-Deforestation Warnings */}
          <div className="space-y-1.5">
            {changeResult.warnings.map((w, idx) => (
              <div
                key={idx}
                className="flex items-start gap-1.5 border border-[#E2C8A5] bg-[#FAF7F2] p-2 text-[10px] leading-relaxed text-[#6E4518]"
              >
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: COMPLETE N×N TRANSITION MATRIX */}
      {tab === 'matrix' && changeResult && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[11px] font-semibold text-[#17231B]">
                Matriz de transición completa (ha)
              </h3>
              <p className="text-[10px] text-[#6C7D72]">
                Filas: origen T1 · Columnas: destino T2 · Diagonal: persistencia
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  exportTransitionMatrixCsv(changeResult),
                  'geocover_matriz_transicion.csv'
                )
              }
              className="flex shrink-0 items-center gap-1 border border-[#1B4332] bg-[#1B4332] px-2 py-1 text-[10px] font-medium text-white hover:bg-[#2D6A4F]"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>
          </div>

          <div className="overflow-x-auto border border-[#D6DFD8]">
            <table className="w-full border-collapse text-[9.5px]">
              <thead className="bg-[#F4F6F4] text-[#4B5D51]">
                <tr className="border-b border-[#D6DFD8]">
                  <th className="sticky left-0 z-10 bg-[#F4F6F4] px-1.5 py-1.5 text-left font-semibold">
                    T1 \ T2
                  </th>
                  {changeResult.classes.map((cls) => (
                    <th
                      key={cls.code}
                      title={cls.nameEs}
                      className="px-1.5 py-1.5 text-right font-semibold whitespace-nowrap"
                    >
                      <span
                        className="mr-1 inline-block h-2 w-2 border border-[#17231B]/30"
                        style={{ backgroundColor: cls.color }}
                      />
                      {cls.nameEs.slice(0, 7)}
                    </th>
                  ))}
                  <th className="px-1.5 py-1.5 text-right font-semibold">
                    Tot. T1
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF1EE] font-mono tabular-nums">
                {changeResult.classes.map((rowCls, rIdx) => {
                  const rowVals = changeResult.matrixHa[rIdx];
                  const rowSum = rowVals.reduce((acc, v) => acc + v, 0);
                  return (
                    <tr key={rowCls.code}>
                      <td
                        title={rowCls.nameEs}
                        className="sticky left-0 z-10 border-r border-[#EDF1EE] bg-white px-1.5 py-1 font-sans font-medium text-[#17231B] whitespace-nowrap"
                      >
                        <span
                          className="mr-1 inline-block h-2 w-2 border border-[#17231B]/30"
                          style={{ backgroundColor: rowCls.color }}
                        />
                        {rowCls.nameEs.slice(0, 10)}
                      </td>
                      {rowVals.map((val, cIdx) => {
                        const isDiag = rIdx === cIdx;
                        return (
                          <td
                            key={cIdx}
                            className={`px-1.5 py-1 text-right ${
                              isDiag
                                ? 'bg-[#E6F0EA] font-semibold text-[#1B4332]'
                                : val > 0
                                  ? 'text-[#17231B]'
                                  : 'text-[#B0BEB4]'
                            }`}
                          >
                            {val > 0 ? formatMetricNumber(val, 1) : '0'}
                          </td>
                        );
                      })}
                      <td className="bg-[#FAFBF9] px-1.5 py-1 text-right font-semibold text-[#17231B]">
                        {formatMetricNumber(rowSum, 1)}
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t border-[#D6DFD8] bg-[#FAFBF9] font-semibold text-[#17231B]">
                  <td className="sticky left-0 z-10 border-r border-[#EDF1EE] bg-[#FAFBF9] px-1.5 py-1 font-sans">
                    Tot. T2
                  </td>
                  {changeResult.classes.map((_, cIdx) => {
                    const colSum = changeResult.matrixHa.reduce(
                      (acc, row) => acc + row[cIdx],
                      0
                    );
                    return (
                      <td key={cIdx} className="px-1.5 py-1 text-right">
                        {formatMetricNumber(colSum, 1)}
                      </td>
                    );
                  })}
                  <td className="px-1.5 py-1 text-right text-[#1B4332]">
                    {formatMetricNumber(changeResult.validIntersectionAreaHa, 1)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SANKEY DIAGRAM & TOP TRANSITIONS */}
      {tab === 'sankey' && changeResult && (
        <div className="space-y-3">
          <SankeyDiagram
            classes={changeResult.classes}
            flows={changeResult.flows}
            t1Label={changeResult.t1Label}
            t2Label={changeResult.t2Label}
          />

          <div className="space-y-1.5">
            <h4 className="text-[11px] font-semibold text-[#17231B]">
              Principales transiciones registradas
            </h4>
            {nonPersistenceFlows.length === 0 ? (
              <p className="text-[11px] text-[#6C7D72]">
                No se detectaron transiciones fuera de la diagonal de persistencia.
              </p>
            ) : (
              <div className="divide-y divide-[#EDF1EE] border border-[#D6DFD8] bg-white">
                {nonPersistenceFlows.slice(0, 10).map((f) => (
                  <div
                    key={`${f.fromCode}-${f.toCode}`}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 text-[10px]"
                  >
                    <div className="flex min-w-0 items-center gap-1">
                      <span
                        className="h-2 w-2 shrink-0"
                        style={{ backgroundColor: f.fromColor }}
                      />
                      <span className="truncate text-[#17231B]">
                        {f.fromName}
                      </span>
                      <span className="text-[#6C7D72]">→</span>
                      <span
                        className="h-2 w-2 shrink-0"
                        style={{ backgroundColor: f.toColor }}
                      />
                      <span className="truncate text-[#17231B]">{f.toName}</span>
                    </div>
                    <span className="shrink-0 font-mono tabular-nums text-[#1B4332]">
                      {formatMetricNumber(f.areaHa, 1)} ha (
                      {f.pctOfValidIntersection.toFixed(1)}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ANNUAL EVOLUTION CHART */}
      {tab === 'evolution' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[11px] font-semibold text-[#17231B]">
                Evolución anual por categoría
              </h3>
              {evolutionProductLabel && (
                <p className="text-[10px] text-[#6C7D72]">
                  {evolutionProductLabel} ({annualEvolution.length} años)
                </p>
              )}
            </div>

            <div className="flex border border-[#D6DFD8] bg-[#F4F6F4] p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setEvolutionMetric('ha')}
                className={`px-1.5 py-0.5 font-medium ${
                  evolutionMetric === 'ha'
                    ? 'bg-white text-[#1B4332]'
                    : 'text-[#4B5D51]'
                }`}
              >
                ha
              </button>
              <button
                type="button"
                onClick={() => setEvolutionMetric('pct')}
                className={`px-1.5 py-0.5 font-medium ${
                  evolutionMetric === 'pct'
                    ? 'bg-white text-[#1B4332]'
                    : 'text-[#4B5D51]'
                }`}
              >
                %
              </button>
            </div>
          </div>

          {studyArea.feature && availableEsriYears.length >= 2 && (
            <button
              type="button"
              disabled={isLoadingSnapshot}
              onClick={() => void fetchEsriMultiYearSeries(availableEsriYears)}
              className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-2 text-[11px] font-semibold text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white disabled:opacity-50"
            >
              {isLoadingSnapshot ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <TrendingUp className="h-3.5 w-3.5" />
              )}
              <span>
                Cargar serie completa Esri ({availableEsriYears[0]}–
                {availableEsriYears[availableEsriYears.length - 1]})
              </span>
            </button>
          )}

          {snapshotProgressText && (
            <p className="font-mono text-[10px] text-[#1B4332]">
              {snapshotProgressText}
            </p>
          )}

          {chartSeriesData.length >= 2 ? (
            <div className="border border-[#D6DFD8] bg-white p-2">
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={chartSeriesData}
                    margin={{ top: 8, right: 8, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5ECE7" />
                    <XAxis
                      dataKey="year"
                      tick={{ fontSize: 10, fill: '#4B5D51' }}
                    />
                    <YAxis
                      width={42}
                      tick={{ fontSize: 9, fill: '#4B5D51' }}
                      tickFormatter={(v) =>
                        evolutionMetric === 'pct'
                          ? `${v}%`
                          : v >= 1000
                            ? `${(v / 1000).toFixed(1)}k`
                            : String(v)
                      }
                    />
                    <Tooltip
                      formatter={(value, name) => {
                        const num =
                          typeof value === 'number'
                            ? value
                            : Number(value ?? 0);
                        return [
                          evolutionMetric === 'ha'
                            ? `${formatMetricNumber(num, 2)} ha`
                            : `${num.toFixed(2)}%`,
                          String(name),
                        ];
                      }}
                      contentStyle={{
                        fontSize: '10px',
                        borderColor: '#D6DFD8',
                        borderRadius: 0,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '9px' }} />
                    {annualEvolutionClasses.map((cls) => (
                      <Line
                        key={cls.code}
                        type="monotone"
                        dataKey={`c_${cls.code}`}
                        name={cls.nameEs}
                        stroke={cls.color}
                        strokeWidth={2}
                        dot={{ r: 2.5 }}
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] text-[#4B5D51]">
              Se requieren al menos dos años del mismo producto para graficar la
              evolución anual por categoría. Pulse el botón superior para cargar
              la serie completa de Esri Sentinel-2 sobre su área de estudio.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
