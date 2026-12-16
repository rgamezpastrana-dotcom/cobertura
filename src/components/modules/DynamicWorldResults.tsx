import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  Code2,
  Copy,
  Crosshair,
  Download,
  GitCompare,
  Info,
  Waves,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DYNAMIC_WORLD_CLASS_MAP,
  DYNAMIC_WORLD_COLLECTION_ID,
} from '../../config/dynamicWorld';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useDynamicWorld } from '../../context/DynamicWorldContext';
import { formatCoordinatePair, formatMetricNumber } from '../../utils/coordinates';

function triggerDownload(content: string, filename: string, mimeType: string) {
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

export function DynamicWorldResults() {
  const { mapView } = useGeoCover();
  const {
    query,
    resolvedPeriod,
    availability,
    frames,
    csvRecords,
    activeFrame,
    activeFrameStats,
    activeCsv,
    pointInspection,
    clearPointInspection,
    compareSlotAId,
    setCompareSlotAId,
    compareSlotBId,
    setCompareSlotBId,
    comparisonResult,
    geeScript,
  } = useDynamicWorld();

  const [tab, setTab] = useState<'analysis' | 'compare' | 'gee'>('analysis');
  const [copiedScript, setCopiedScript] = useState(false);

  const comparableOptions = [
    ...frames.map((f) => ({ id: f.id, label: `Ráster: ${f.label}` })),
    ...csvRecords.map((c) => ({ id: c.id, label: `CSV: ${c.label}` })),
  ];

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(geeScript);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 2000);
    } catch {
      // Clipboard blocked in sandboxed iframe — user can download .js
    }
  };

  const handleDownloadScript = () => {
    triggerDownload(
      geeScript,
      'geocover_dynamic_world_gee.js',
      'application/javascript;charset=utf-8'
    );
  };

  const handleExportStatsCsv = () => {
    const classes = activeFrameStats?.classes ?? activeCsv?.classes;
    if (!classes) return;
    const label = activeFrameStats?.frameLabel ?? activeCsv?.label ?? 'dynamic_world';
    const header = [
      'class_code',
      'band_name',
      'class_name_es',
      'pixel_count',
      'area_ha',
      'area_km2',
      'percentage',
      'mean_confidence',
    ].join(',');
    const rows = classes.map((c) =>
      [
        c.code,
        c.bandName,
        `"${c.nameEs}"`,
        c.pixelCount,
        c.areaHectares.toFixed(4),
        c.areaSqKm.toFixed(6),
        c.percentage.toFixed(4),
        c.meanConfidence !== null ? c.meanConfidence.toFixed(4) : '',
      ].join(',')
    );
    triggerDownload(
      `\uFEFF${[header, ...rows].join('\n')}`,
      `geocover_dw_${label.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.csv`,
      'text/csv;charset=utf-8'
    );
  };

  const displayStats = activeFrameStats
    ? {
        label: activeFrameStats.frameLabel,
        totalHa: activeFrameStats.totalValidAreaHa,
        totalSqKm: activeFrameStats.totalValidAreaSqKm,
        classes: activeFrameStats.classes,
        note: activeFrameStats.compositeMethodNote,
      }
    : activeCsv
      ? {
          label: activeCsv.label,
          totalHa: activeCsv.totalAreaHa,
          totalSqKm: activeCsv.totalAreaSqKm,
          classes: activeCsv.classes,
          note: `Estadísticas reales importadas desde CSV de Earth Engine (${activeCsv.sourceReference}).`,
        }
      : null;

  return (
    <div className="space-y-4">
      {/* Sub-tabs: Análisis | Comparar | Script GEE */}
      <div className="grid grid-cols-3 gap-1 bg-[#E5ECE7] p-1">
        <button
          type="button"
          onClick={() => setTab('analysis')}
          className={`flex items-center justify-center gap-1 px-1.5 py-1.5 text-[10px] font-medium transition-colors ${
            tab === 'analysis'
              ? 'bg-white text-[#1B4332] shadow-xs'
              : 'text-[#4B5D51] hover:text-[#17231B]'
          }`}
        >
          <BarChart3 className="h-3 w-3" />
          <span>Análisis</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('compare')}
          className={`flex items-center justify-center gap-1 px-1.5 py-1.5 text-[10px] font-medium transition-colors ${
            tab === 'compare'
              ? 'bg-white text-[#1B4332] shadow-xs'
              : 'text-[#4B5D51] hover:text-[#17231B]'
          }`}
        >
          <GitCompare className="h-3 w-3" />
          <span>Comparar</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('gee')}
          className={`flex items-center justify-center gap-1 px-1.5 py-1.5 text-[10px] font-medium transition-colors ${
            tab === 'gee'
              ? 'bg-white text-[#1B4332] shadow-xs'
              : 'text-[#4B5D51] hover:text-[#17231B]'
          }`}
        >
          <Code2 className="h-3 w-3" />
          <span>Script GEE</span>
        </button>
      </div>

      {/* TAB 1: ANALYSIS */}
      {tab === 'analysis' && (
        <div className="space-y-4">
          {/* Availability Verification Card */}
          {availability && (
            <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 text-[10px] space-y-1">
              <div className="flex items-center justify-between font-semibold text-[#17231B]">
                <span>Disponibilidad: {availability.periodLabel}</span>
                <span className="font-mono text-[#1B4332]">
                  {availability.imageCount !== null
                    ? `${availability.imageCount} escenas`
                    : 'Sin backend'}
                </span>
              </div>
              <p className="leading-snug text-[#4B5D51]">{availability.note}</p>
            </div>
          )}

          {/* Point Pixel Inspection Card (including 9 probabilities) */}
          {pointInspection && (
            <section className="border border-[#1B4332] bg-[#F2F7F4] p-2.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1B4332]">
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>Píxel inspeccionado ({pointInspection.frameLabel})</span>
                </div>
                <button
                  type="button"
                  onClick={clearPointInspection}
                  className="text-[#4B5D51] hover:text-[#17231B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className="h-4 w-4 shrink-0 border border-black/20"
                  style={{
                    backgroundColor: pointInspection.classDef?.color ?? '#CCCCCC',
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#17231B]">
                    {pointInspection.classDef
                      ? `${pointInspection.classDef.nameEs} (cód. ${pointInspection.classCode})`
                      : 'NoData / Enmascarado'}
                  </div>
                  {pointInspection.maskedReason && (
                    <div className="text-[10px] text-[#7A3519]">
                      {pointInspection.maskedReason}
                    </div>
                  )}
                </div>
              </div>

              <dl className="space-y-1 border-t border-[#C9DBD0] pt-1.5 text-[10px]">
                <div className="flex justify-between">
                  <dt className="text-[#4B5D51]">Coordenadas</dt>
                  <dd className="font-mono tabular-nums text-[#17231B]">
                    {formatCoordinatePair(
                      pointInspection.lat,
                      pointInspection.lng,
                      mapView.coordFormat
                    )}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#4B5D51]">Confianza del modelo</dt>
                  <dd className="font-mono tabular-nums text-[#17231B]">
                    {pointInspection.confidence !== null
                      ? `${(pointInspection.confidence * 100).toFixed(1)}%`
                      : 'No disponible en banda'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#4B5D51]">Observaciones válidas</dt>
                  <dd className="font-mono tabular-nums text-[#17231B]">
                    {pointInspection.validObs !== null
                      ? pointInspection.validObs
                      : 'No disponible en banda'}
                  </dd>
                </div>
              </dl>

              {pointInspection.probabilities && (
                <div className="border-t border-[#C9DBD0] pt-1.5 space-y-1">
                  <div className="text-[10px] font-semibold text-[#17231B]">
                    Distribución en las 9 bandas de probabilidad
                  </div>
                  {pointInspection.probabilities.map((p) => (
                    <div key={p.code} className="flex items-center gap-1.5 text-[10px]">
                      <span
                        className="h-2 w-2 shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="w-24 truncate text-[#4B5D51]">
                        {p.nameEs}
                      </span>
                      <div className="h-1.5 flex-1 bg-[#DCE6DF]">
                        <div
                          className="h-full"
                          style={{
                            width: `${Math.min(100, p.probability * 100)}%`,
                            backgroundColor: p.color,
                          }}
                        />
                      </div>
                      <span className="w-9 text-right font-mono tabular-nums text-[#17231B]">
                        {(p.probability * 100).toFixed(0)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Composition Stats or Honest Empty State */}
          {!displayStats ? (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#17231B]">
                <Waves className="h-4 w-4 text-[#1B4332]" />
                <span>Sin datos de Dynamic World cargados</span>
              </div>
              <p className="text-[11px] leading-relaxed text-[#4B5D51]">
                GeoCOVER no genera resultados simulados. Para analizar{' '}
                <code className="font-mono text-[10px]">
                  {DYNAMIC_WORLD_COLLECTION_ID}
                </code>{' '}
                en el periodo <strong>{resolvedPeriod.label}</strong>:
              </p>
              <ol className="list-decimal space-y-1 pl-4 text-[11px] text-[#4B5D51]">
                <li>
                  Abra la pestaña <strong>Script GEE</strong> y ejecute el
                  script independiente en Google Earth Engine Code Editor.
                </li>
                <li>
                  Importe el GeoTIFF y/o CSV exportado desde su equipo o desde
                  una URL pública HTTPS (o conecte un backend autorizado).
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setTab('gee')}
                className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2D6A4F]"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Ver script independiente de Earth Engine</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="truncate text-xs font-semibold text-[#17231B]">
                    {displayStats.label}
                  </div>
                  <button
                    type="button"
                    onClick={handleExportStatsCsv}
                    className="inline-flex shrink-0 items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-0.5 text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332]"
                  >
                    <Download className="h-3 w-3" />
                    <span>CSV</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[#E5ECE7] pt-2">
                  <div>
                    <div className="text-[10px] text-[#6C7D72]">
                      Superficie válida real
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                      {formatMetricNumber(displayStats.totalHa, 1)}{' '}
                      <span className="text-[10px] font-normal text-[#6C7D72]">
                        ha
                      </span>
                    </div>
                    <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
                      {formatMetricNumber(displayStats.totalSqKm, 2)} km²
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#6C7D72]">
                      Calidad / Máscara
                    </div>
                    {activeFrameStats ? (
                      <>
                        <div className="font-mono text-xs font-semibold tabular-nums text-[#17231B]">
                          Conf.{' '}
                          {activeFrameStats.meanConfidenceOverall !== null
                            ? `${(
                                activeFrameStats.meanConfidenceOverall * 100
                              ).toFixed(1)}%`
                            : 'N/D'}
                        </div>
                        <div className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
                          Enmascarados: {activeFrameStats.maskedByQualityPixels}{' '}
                          px · NoData: {activeFrameStats.originalNodataPixels}
                        </div>
                      </>
                    ) : (
                      <div className="text-[10px] text-[#4B5D51]">
                        CSV GEE ({activeCsv?.sceneCount ?? 'N/D'} escenas)
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Recharts Composition Chart */}
              {displayStats.classes.length > 0 && (
                <div className="border border-[#E5ECE7] bg-white p-2">
                  <div className="mb-1.5 text-[10px] font-semibold text-[#4B5D51]">
                    Distribución por clase Dynamic World (%)
                  </div>
                  <div
                    style={{
                      height: Math.max(
                        120,
                        displayStats.classes.length * 24 + 24
                      ),
                    }}
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={displayStats.classes}
                        layout="vertical"
                        margin={{ top: 2, right: 12, bottom: 2, left: 4 }}
                      >
                        <XAxis
                          type="number"
                          domain={[0, 100]}
                          tick={{ fontSize: 10, fill: '#6C7D72' }}
                          tickFormatter={(v) => `${v}%`}
                        />
                        <YAxis
                          type="category"
                          dataKey="nameEs"
                          width={88}
                          tick={{ fontSize: 10, fill: '#17231B' }}
                          tickFormatter={(v: string) =>
                            v.length > 13 ? `${v.slice(0, 12)}…` : v
                          }
                        />
                        <Tooltip
                          formatter={(value, _name, item) => {
                            const n =
                              typeof value === 'number'
                                ? value
                                : Number(value ?? 0);
                            const r = item.payload as {
                              areaHectares: number;
                              areaSqKm: number;
                            };
                            return [
                              `${n.toFixed(2)}% (${formatMetricNumber(
                                r.areaHectares,
                                1
                              )} ha · ${formatMetricNumber(r.areaSqKm, 2)} km²)`,
                              'Área real',
                            ];
                          }}
                          contentStyle={{
                            fontSize: '11px',
                            borderColor: '#D6DFD8',
                            borderRadius: 0,
                          }}
                        />
                        <Bar dataKey="percentage" barSize={13} isAnimationActive={false}>
                          {displayStats.classes.map((entry) => (
                            <Cell
                              key={entry.code}
                              fill={entry.color}
                              stroke="#17231B"
                              strokeOpacity={0.25}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Tabular Area Breakdown */}
              <div className="overflow-x-auto border border-[#E5ECE7]">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-[#D6DFD8] bg-[#F4F6F4] text-[10px] font-semibold text-[#4B5D51]">
                      <th className="px-2 py-1.5">Clase</th>
                      <th className="px-1.5 py-1.5 text-right">ha</th>
                      <th className="px-2 py-1.5 text-right">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF1EE] bg-white">
                    {displayStats.classes.map((row) => (
                      <tr key={row.code}>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2.5 w-2.5 shrink-0 border border-black/20"
                              style={{ backgroundColor: row.color }}
                            />
                            <span className="truncate font-medium text-[#17231B]">
                              {row.nameEs}
                            </span>
                          </div>
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-[#17231B]">
                          {formatMetricNumber(row.areaHectares, 1)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono font-medium tabular-nums text-[#1B4332]">
                          {row.percentage.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-[10px] leading-snug text-[#6C7D72]">
                {displayStats.note}
              </p>
            </div>
          )}

          {/* Methodological Documentation Block */}
          <section className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[10px] leading-snug text-[#4B5D51] space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#17231B]">
              <Info className="h-3.5 w-3.5 text-[#1B4332]" />
              <span>Documentación metodológica</span>
            </div>
            <p>
              <strong>Moda temporal (label):</strong> selecciona la clase más
              frecuente en la banda <code>label</code> durante el periodo.
            </p>
            <p>
              <strong>Mayor probabilidad media (9 bandas):</strong> promedia las
              9 bandas de probabilidad (<code>water</code> a{' '}
              <code>snow_and_ice</code>) y asigna la clase con probabilidad
              media máxima.
            </p>
            <p>
              <strong>Filtros y NoData:</strong> se preservan las máscaras
              originales de nubes/sombras; los píxeles con observaciones válidas
              &lt; {query.minValidObs} o confianza &lt;{' '}
              {(query.minProbability * 100).toFixed(0)}% se marcan como{' '}
              <code>NoData</code> y nunca se asignan a la clase 0 (Agua).
            </p>
            <p>
              <strong>Área real de píxeles:</strong> en GEE se calcula con{' '}
              <code>ee.Image.pixelArea()</code>; en navegador con el área
              geodésica exacta por banda de latitud WGS84.
            </p>
          </section>
        </div>
      )}

      {/* TAB 2: TWO-PERIOD COMPARISON */}
      {tab === 'compare' && (
        <div className="space-y-3">
          {comparableOptions.length < 2 ? (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] leading-snug text-[#4B5D51] space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-[#17231B]">
                <AlertTriangle className="h-3.5 w-3.5 text-[#8F5A1F]" />
                <span>Se requieren dos periodos cargados</span>
              </div>
              <p>
                Importe o genere al menos dos composiciones (GeoTIFF o CSV)
                correspondientes al Periodo A y Periodo B para cuantificar
                ganancias, pérdidas y transiciones entre fechas.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2 border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[10px]">
                <div>
                  <label className="block font-medium text-[#4B5D51]">
                    Periodo A (base)
                  </label>
                  <select
                    value={compareSlotAId ?? ''}
                    onChange={(e) => setCompareSlotAId(e.target.value)}
                    className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-2 py-1 text-[11px]"
                  >
                    {comparableOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#4B5D51]">
                    Periodo B (comparación)
                  </label>
                  <select
                    value={compareSlotBId ?? ''}
                    onChange={(e) => setCompareSlotBId(e.target.value)}
                    className="mt-0.5 w-full border border-[#C6D2C9] bg-white px-2 py-1 text-[11px]"
                  >
                    {comparableOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {comparisonResult && (
                <div className="space-y-3">
                  {/* Delta Bar Chart */}
                  <div className="border border-[#E5ECE7] bg-white p-2">
                    <div className="mb-1 text-[10px] font-semibold text-[#4B5D51]">
                      Cambio neto (ha): {comparisonResult.labelA} →{' '}
                      {comparisonResult.labelB}
                    </div>
                    <div
                      style={{
                        height: Math.max(
                          120,
                          comparisonResult.rows.length * 24 + 24
                        ),
                      }}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={comparisonResult.rows}
                          layout="vertical"
                          margin={{ top: 2, right: 12, bottom: 2, left: 4 }}
                        >
                          <XAxis
                            type="number"
                            tick={{ fontSize: 10, fill: '#6C7D72' }}
                          />
                          <YAxis
                            type="category"
                            dataKey="nameEs"
                            width={84}
                            tick={{ fontSize: 10, fill: '#17231B' }}
                            tickFormatter={(v: string) =>
                              v.length > 12 ? `${v.slice(0, 11)}…` : v
                            }
                          />
                          <ReferenceLine x={0} stroke="#6C7D72" />
                          <Tooltip
                            formatter={(value) => {
                              const n =
                                typeof value === 'number'
                                  ? value
                                  : Number(value ?? 0);
                              return [
                                `${n >= 0 ? '+' : ''}${formatMetricNumber(n, 2)} ha`,
                                'Δ Superficie',
                              ];
                            }}
                            contentStyle={{
                              fontSize: '11px',
                              borderColor: '#D6DFD8',
                              borderRadius: 0,
                            }}
                          />
                          <Bar dataKey="deltaHa" barSize={13} isAnimationActive={false}>
                            {comparisonResult.rows.map((r) => (
                              <Cell
                                key={r.code}
                                fill={r.deltaHa >= 0 ? '#2D6A4F' : '#B5534B'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Comparison Table */}
                  <div className="overflow-x-auto border border-[#E5ECE7]">
                    <table className="w-full border-collapse text-left text-[10px]">
                      <thead>
                        <tr className="border-b border-[#D6DFD8] bg-[#F4F6F4] font-semibold text-[#4B5D51]">
                          <th className="px-1.5 py-1.5">Clase</th>
                          <th className="px-1 py-1.5 text-right">A (ha)</th>
                          <th className="px-1 py-1.5 text-right">B (ha)</th>
                          <th className="px-1.5 py-1.5 text-right">Δ ha</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDF1EE] bg-white">
                        {comparisonResult.rows.map((r) => (
                          <tr key={r.code}>
                            <td className="px-1.5 py-1">
                              <div className="flex items-center gap-1">
                                <span
                                  className="h-2 w-2 shrink-0"
                                  style={{ backgroundColor: r.color }}
                                />
                                <span className="truncate font-medium text-[#17231B]">
                                  {r.nameEs}
                                </span>
                              </div>
                            </td>
                            <td className="px-1 py-1 text-right font-mono tabular-nums text-[#4B5D51]">
                              {formatMetricNumber(r.areaAHa, 1)}
                            </td>
                            <td className="px-1 py-1 text-right font-mono tabular-nums text-[#4B5D51]">
                              {formatMetricNumber(r.areaBHa, 1)}
                            </td>
                            <td
                              className={`px-1.5 py-1 text-right font-mono font-semibold tabular-nums ${
                                r.deltaHa > 0
                                  ? 'text-[#1B4332]'
                                  : r.deltaHa < 0
                                    ? 'text-[#7A3519]'
                                    : 'text-[#6C7D72]'
                              }`}
                            >
                              {r.deltaHa >= 0 ? '+' : ''}
                              {formatMetricNumber(r.deltaHa, 1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Top Pixel-to-Pixel Transitions */}
                  {comparisonResult.hasPixelTransitions &&
                    comparisonResult.topTransitions.length > 0 && (
                      <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 space-y-1.5">
                        <div className="text-[10px] font-semibold text-[#17231B]">
                          Principales transiciones píxel a píxel
                        </div>
                        <ul className="space-y-1 text-[10px]">
                          {comparisonResult.topTransitions.map((t) => {
                            const from = DYNAMIC_WORLD_CLASS_MAP[t.fromCode];
                            const to = DYNAMIC_WORLD_CLASS_MAP[t.toCode];
                            return (
                              <li
                                key={`${t.fromCode}-${t.toCode}`}
                                className="flex items-center justify-between gap-1 border-b border-[#EDF1EE] pb-1 last:border-b-0 last:pb-0"
                              >
                                <span className="flex min-w-0 items-center gap-1 truncate text-[#17231B]">
                                  <span
                                    className="h-2 w-2 shrink-0"
                                    style={{ backgroundColor: from?.color }}
                                  />
                                  <span className="truncate">{from?.nameEs}</span>
                                  <ArrowRight className="h-3 w-3 shrink-0 text-[#6C7D72]" />
                                  <span
                                    className="h-2 w-2 shrink-0"
                                    style={{ backgroundColor: to?.color }}
                                  />
                                  <span className="truncate">{to?.nameEs}</span>
                                </span>
                                <span className="shrink-0 font-mono tabular-nums text-[#1B4332]">
                                  {formatMetricNumber(t.areaHa, 1)} ha
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: STANDALONE GOOGLE EARTH ENGINE CODE EDITOR SCRIPT */}
      {tab === 'gee' && (
        <div className="space-y-3">
          <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 text-[10px] leading-snug text-[#4B5D51] space-y-1.5">
            <div className="font-semibold text-[#17231B]">
              Script independiente para Google Earth Engine Code Editor
            </div>
            <p>
              Sincronizado automáticamente con su área de estudio activa,
              periodo (<strong>{resolvedPeriod.startDate}</strong> a{' '}
              <strong>{resolvedPeriod.endDate}</strong>), método de composición
              y filtros de calidad. Exporta GeoTIFF (<code>EPSG:4326</code>{' '}
              COG) y CSV de áreas reales (<code>ee.Image.pixelArea()</code>)
              listos para importar en GeoCOVER.
            </p>
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyScript()}
                className="flex items-center justify-center gap-1 bg-[#1B4332] px-2 py-1.5 text-[11px] font-medium text-white hover:bg-[#2D6A4F]"
              >
                {copiedScript ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copiar</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadScript}
                className="flex items-center justify-center gap-1 border border-[#1B4332] bg-white px-2 py-1.5 text-[11px] font-medium text-[#1B4332] hover:bg-[#E6F0EA]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Descargar .js</span>
              </button>
            </div>
          </div>

          <pre className="max-h-96 overflow-auto border border-[#D6DFD8] bg-[#17231B] p-2.5 font-mono text-[10px] leading-relaxed text-[#E6F0EA]">
            <code>{geeScript}</code>
          </pre>

          <p className="text-[10px] text-[#6C7D72]">
            {activeFrame
              ? `Ráster activo en visor: ${activeFrame.label} (${activeFrame.nativeWidth}×${activeFrame.nativeHeight} px).`
              : 'Ejecute el script en code.earthengine.google.com, descargue el GeoTIFF/CSV desde Google Drive e impórtelo en el panel izquierdo.'}
          </p>
        </div>
      )}
    </div>
  );
}
