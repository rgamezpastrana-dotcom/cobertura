import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  BarChart3,
  Crosshair,
  Download,
  GitCompare,
  Info,
  Loader2,
  Radar,
  Trees,
  X,
} from 'lucide-react';
import {
  buildColorRampCssGradient,
  sampleSpectralColorRamp,
  SPECTRAL_INDEX_MAP,
  SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER,
} from '../../config/spectralIndices';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useSpectral } from '../../context/SpectralContext';
import {
  exportSpectralSummaryCsv,
  exportSpectralZonalCsv,
} from '../../services/spectralIndices';
import type { SpectralBandName } from '../../types/spectral';
import { formatCoordinatePair, formatMetricNumber } from '../../utils/coordinates';

type ResultsTabId =
  | 'summary'
  | 'histogram'
  | 'profile'
  | 'compare'
  | 'vegetation';

function downloadCsvFile(csv: string, filename: string) {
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

export function SpectralIndicesResults() {
  const { studyArea, mapView, interactionMode, setInteractionMode } =
    useGeoCover();
  const {
    fetchEsriSnapshotForYear,
    isLoadingSnapshot,
  } = useAnalysis();
  const {
    query,
    availability,
    isProcessing,
    spectralLayers,
    activeLayer,
    activeStats,
    pointQuery,
    clearPointQuery,
    temporalProfile,
    buildSeasonalTemporalProfile,
    comparePreId,
    setComparePreId,
    comparePostId,
    setComparePostId,
    comparisonResult,
    runTwoDateComparison,
    zonalSourceOptions,
    selectedZonalSourceId,
    setSelectedZonalSourceId,
    zonalStats,
    downloadActiveGeoTiff,
  } = useSpectral();

  const [tab, setTab] = useState<ResultsTabId>('summary');

  if (!activeLayer || !activeStats) {
    const def = SPECTRAL_INDEX_MAP[query.indexId];
    return (
      <div className="space-y-4 text-xs">
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3.5">
          <div className="flex items-center gap-2 font-semibold text-[#17231B]">
            <Radar className="h-4 w-4 text-[#1B4332]" />
            <span>Sin capa espectral activa</span>
          </div>
          <p className="mt-2 leading-relaxed text-[#4B5D51]">
            Seleccione un índice espectral ({def.id}, resolución efectiva{' '}
            {def.effectiveResolutionM} m) y un periodo en el panel izquierdo
            para calcular una composición real Sentinel-2 o importe un GeoTIFF
            procesado.
          </p>
        </div>

        {availability && (
          <div className="border border-[#D6DFD8] bg-white p-3 space-y-1.5">
            <div className="font-semibold text-[#17231B]">
              Consulta de escenas ({availability.periodLabel})
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
              <div className="border border-[#EDF1EE] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">Escenas</div>
                <div className="text-base font-semibold text-[#1B4332]">
                  {availability.sceneCount}
                </div>
              </div>
              <div className="border border-[#EDF1EE] bg-[#FAFBF9] p-2">
                <div className="text-[10px] text-[#6C7D72]">Nube mín.</div>
                <div className="text-base font-semibold text-[#17231B]">
                  {availability.minCloudPct !== null
                    ? `${availability.minCloudPct.toFixed(1)}%`
                    : '—'}
                </div>
              </div>
            </div>
            <p className="text-[11px] leading-snug text-[#4B5D51]">
              {availability.note}
            </p>
          </div>
        )}

        <div className="border border-[#E5ECE7] bg-white p-3 space-y-1.5">
          <div className="text-[11px] font-semibold text-[#17231B]">
            {def.id} · {def.nameEs}
          </div>
          <div className="border border-[#EDF1EE] bg-[#FAFBF9] px-2 py-1 font-mono text-[10px] text-[#1B4332]">
            {def.formula}
          </div>
          <p className="text-[11px] leading-snug text-[#4B5D51]">
            {def.physicalDescription}
          </p>
          <p className="text-[10px] leading-snug text-[#6C7D72]">
            {SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER}
          </p>
        </div>
      </div>
    );
  }

  const def = SPECTRAL_INDEX_MAP[activeLayer.indexId];
  const rampGradient = buildColorRampCssGradient(def.colorStops);
  const rampMid = ((def.displayMin + def.displayMax) / 2).toFixed(2);
  const safeSlug = activeLayer.label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const handleDownloadSummaryCsv = () => {
    const csv = exportSpectralSummaryCsv(activeLayer, activeStats);
    downloadCsvFile(
      csv,
      `geocover_${safeSlug || activeLayer.indexId}_resumen.csv`
    );
  };

  const handleDownloadProfileCsv = () => {
    const header =
      'fecha,periodo,media,mediana,percentil_10,percentil_90,area_valida_ha';
    const rows = temporalProfile.map((p) =>
      [
        p.dateKey,
        `"${p.label.replace(/"/g, '""')}"`,
        p.mean.toFixed(5),
        p.median.toFixed(5),
        p.p10.toFixed(5),
        p.p90.toFixed(5),
        p.validAreaHa.toFixed(2),
      ].join(',')
    );
    downloadCsvFile(
      [header, ...rows].join('\n'),
      `geocover_${activeLayer.indexId.toLowerCase()}_perfil_temporal.csv`
    );
  };

  const handleDownloadZonalCsv = () => {
    if (!zonalStats) return;
    const csv = exportSpectralZonalCsv(zonalStats);
    downloadCsvFile(
      csv,
      `geocover_${activeLayer.indexId.toLowerCase()}_zonal_vegetacion.csv`
    );
  };

  const histSpan = Math.max(1e-6, def.displayMax - def.displayMin);

  return (
    <div className="space-y-3.5 text-xs">
      {/* Active Layer Identity & Direct GeoTIFF / CSV Downloads */}
      <div className="space-y-2 border-b border-[#EDF1EE] pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-display text-sm font-semibold leading-snug text-[#17231B]">
              {activeLayer.label}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-[#4B5D51]">
              {activeLayer.indexId} · Resolución efectiva:{' '}
              <strong className="text-[#1B4332]">
                {activeLayer.effectiveResolutionM} m
              </strong>{' '}
              · {activeLayer.width}×{activeLayer.height} px
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={downloadActiveGeoTiff}
            className="flex items-center justify-center gap-1 bg-[#1B4332] px-2 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#2D6A4F] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>GeoTIFF (.tif)</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadSummaryCsv}
            className="flex items-center justify-center gap-1 border border-[#1B4332] bg-[#E6F0EA] px-2 py-1.5 text-[11px] font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV resumen</span>
          </button>
        </div>
      </div>

      {/* Continuous Scientific Color Ramp Legend */}
      <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5">
        <div className="flex items-baseline justify-between text-[10px] font-semibold text-[#17231B]">
          <span>Rampa cromática ({def.id})</span>
          <span className="font-normal text-[#6C7D72]">{def.paletteName}</span>
        </div>
        <div
          className="mt-1.5 h-3 w-full border border-[#C6D1C9]"
          style={{ background: rampGradient }}
          aria-label={`Rampa cromática de ${def.id} de ${def.displayMin} a ${def.displayMax}`}
        />
        <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#4B5D51]">
          <span>{def.displayMin.toFixed(2)}</span>
          <span>{rampMid}</span>
          <span>{def.displayMax.toFixed(2)}</span>
        </div>
      </div>

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="Vistas de resultados espectrales"
        className="grid grid-cols-5 gap-0.5 bg-[#E5ECE7] p-0.5"
      >
        {(
          [
            { id: 'summary', label: 'Datos', icon: Info },
            { id: 'histogram', label: 'Hist.', icon: BarChart3 },
            { id: 'profile', label: 'Perfil', icon: Activity },
            { id: 'compare', label: 'dNBR', icon: GitCompare },
            { id: 'vegetation', label: 'Veg.', icon: Trees },
          ] as Array<{
            id: ResultsTabId;
            label: string;
            icon: typeof Info;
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

      {/* TAB 1: SUMMARY & POINT QUERY */}
      {tab === 'summary' && (
        <div className="space-y-3">
          {/* Point Query Readout Card */}
          <div className="border border-[#D6DFD8] bg-white p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#17231B]">
                <Crosshair className="h-3.5 w-3.5 text-[#1B4332]" />
                <span>Consulta puntual</span>
              </span>
              {pointQuery ? (
                <button
                  type="button"
                  onClick={clearPointQuery}
                  className="text-[#6C7D72] hover:text-[#17231B]"
                  aria-label="Limpiar consulta puntual"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setInteractionMode(
                      interactionMode === 'query-spectral'
                        ? 'pan'
                        : 'query-spectral'
                    )
                  }
                  className="text-[10px] font-medium text-[#1B4332] underline"
                >
                  {interactionMode === 'query-spectral'
                    ? 'Clic en el mapa…'
                    : 'Activar'}
                </button>
              )}
            </div>

            {pointQuery ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-baseline justify-between border-b border-[#EDF1EE] pb-1">
                  <span className="text-[11px] text-[#4B5D51]">
                    {pointQuery.indexId} ({pointQuery.effectiveResolutionM} m)
                  </span>
                  <span className="font-mono text-base font-semibold tabular-nums text-[#1B4332]">
                    {pointQuery.value !== null
                      ? pointQuery.value.toFixed(4)
                      : 'Sin datos / Nube'}
                  </span>
                </div>
                <div className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
                  {formatCoordinatePair(
                    pointQuery.lat,
                    pointQuery.lng,
                    mapView.coordFormat
                  )}
                </div>
                {pointQuery.bandReflectances && (
                  <div className="pt-1">
                    <div className="text-[10px] font-medium text-[#4B5D51]">
                      Reflectancia superficial por banda (0–1):
                    </div>
                    <div className="mt-1 grid grid-cols-3 gap-1 font-mono text-[10px] tabular-nums">
                      {(
                        Object.keys(
                          pointQuery.bandReflectances
                        ) as SpectralBandName[]
                      ).map((b) => (
                        <div
                          key={b}
                          className="border border-[#EDF1EE] bg-[#FAFBF9] px-1.5 py-0.5"
                        >
                          <span className="text-[#6C7D72]">{b}: </span>
                          <span className="text-[#17231B]">
                            {pointQuery.bandReflectances![b]!.toFixed(3)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-1 text-[10px] leading-snug text-[#6C7D72]">
                Active la consulta puntual y haga clic sobre el mapa para
                inspeccionar el valor exacto del píxel y las reflectancias
                superficiales.
              </p>
            )}
          </div>

          {/* Core Descriptive KPIs */}
          <div className="grid grid-cols-2 gap-1.5">
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] text-[#6C7D72]">Media</div>
              <div className="font-mono text-base font-semibold tabular-nums text-[#1B4332]">
                {activeStats.mean.toFixed(4)}
              </div>
            </div>
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] text-[#6C7D72]">Mediana</div>
              <div className="font-mono text-base font-semibold tabular-nums text-[#17231B]">
                {activeStats.median.toFixed(4)}
              </div>
            </div>
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] text-[#6C7D72]">Desv. estándar</div>
              <div className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                {activeStats.stdDev.toFixed(4)}
              </div>
            </div>
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] text-[#6C7D72]">P10 – P90</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-[#17231B]">
                {activeStats.p10.toFixed(3)} a {activeStats.p90.toFixed(3)}
              </div>
            </div>
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] text-[#6C7D72]">Mínimo / Máximo</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-[#17231B]">
                {activeStats.min.toFixed(3)} / {activeStats.max.toFixed(3)}
              </div>
            </div>
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="text-[10px] text-[#6C7D72]">Área válida</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-[#17231B]">
                {formatMetricNumber(activeStats.validAreaHa, 1)} ha
              </div>
              <div className="font-mono text-[9px] tabular-nums text-[#6C7D72]">
                Sin datos: {activeStats.nodataPctOfAoi.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Technical Provenance & Methodological Rigor */}
          <div className="border border-[#E5ECE7] bg-white p-2.5 space-y-1.5 text-[10px]">
            <div className="font-semibold text-[#17231B]">
              Trazabilidad técnica y resolución
            </div>
            <dl className="space-y-1 text-[#4B5D51]">
              <div>
                <dt className="inline font-semibold text-[#17231B]">
                  Fórmula:{' '}
                </dt>
                <dd className="inline font-mono">{def.formula}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#17231B]">
                  Colección:{' '}
                </dt>
                <dd className="inline">{activeLayer.collectionLabel}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#17231B]">
                  Máscara:{' '}
                </dt>
                <dd className="inline">{activeLayer.cloudMaskMethod}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#17231B]">
                  Reflectancia:{' '}
                </dt>
                <dd className="inline">
                  {activeLayer.reflectanceConverted
                    ? 'Convertida a reflectancia superficial (0–1)'
                    : 'Sin conversión declarada'}
                </dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#17231B]">
                  Remuestreo / escala:{' '}
                </dt>
                <dd className="inline">{activeLayer.resamplingDocumented}</dd>
              </div>
            </dl>
          </div>

          {/* Explicit Scientific Non-Normative Disclaimer */}
          <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] leading-snug text-[#6E4518]">
            {SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER}
          </div>
        </div>
      )}

      {/* TAB 2: HISTOGRAM */}
      {tab === 'histogram' && (
        <div className="space-y-3">
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Distribución de {activeLayer.indexId}
            </span>
            <span className="font-mono text-[10px] text-[#6C7D72]">
              {activeStats.validPixelCount.toLocaleString('es-MX')} px válidos
            </span>
          </div>

          <div className="h-48 w-full border border-[#E5ECE7] bg-white p-1.5">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={activeStats.histogram}
                margin={{ top: 6, right: 6, left: -16, bottom: 2 }}
              >
                <CartesianGrid strokeDasharray="2 2" stroke="#EDF1EE" />
                <XAxis
                  dataKey="binLabel"
                  tick={{ fontSize: 9, fill: '#4B5D51' }}
                  interval={2}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: '#4B5D51' }}
                  tickFormatter={(v) => `${Number(v).toFixed(0)}%`}
                />
                <Tooltip
                  formatter={(value) => {
                    const num =
                      typeof value === 'number' ? value : Number(value ?? 0);
                    return [`${num.toFixed(2)}% del área válida`, 'Frecuencia'];
                  }}
                  labelFormatter={(label) => `${activeLayer.indexId} ≈ ${label}`}
                  contentStyle={{
                    fontSize: '11px',
                    border: '1px solid #D6DFD8',
                    borderRadius: 0,
                  }}
                />
                <Bar dataKey="pctOfValid" isAnimationActive={false}>
                  {activeStats.histogram.map((bin, idx) => {
                    const norm = (bin.binCenter - def.displayMin) / histSpan;
                    const [r, g, b] = sampleSpectralColorRamp(
                      def.colorStops,
                      norm
                    );
                    return (
                      <Cell
                        key={`${bin.binLabel}-${idx}`}
                        fill={`rgb(${r},${g},${b})`}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <p className="text-[10px] leading-snug text-[#6C7D72]">
            Histograma ponderado por área geodésica WGS84 de cada píxel válido
            en 18 intervalos entre {activeStats.min.toFixed(3)} y{' '}
            {activeStats.max.toFixed(3)}.
          </p>
        </div>
      )}

      {/* TAB 3: TEMPORAL PROFILE */}
      {tab === 'profile' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Perfil temporal ({activeLayer.indexId})
            </span>
            {temporalProfile.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadProfileCsv}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332]"
              >
                <Download className="h-3 w-3" />
                <span>CSV</span>
              </button>
            )}
          </div>

          {temporalProfile.length >= 2 ? (
            <div className="h-48 w-full border border-[#E5ECE7] bg-white p-1.5">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={temporalProfile}
                  margin={{ top: 8, right: 8, left: -16, bottom: 2 }}
                >
                  <CartesianGrid strokeDasharray="2 2" stroke="#EDF1EE" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 9, fill: '#4B5D51' }}
                  />
                  <YAxis tick={{ fontSize: 9, fill: '#4B5D51' }} />
                  <Tooltip
                    formatter={(value, name) => {
                      const num =
                        typeof value === 'number' ? value : Number(value ?? 0);
                      return [num.toFixed(4), String(name)];
                    }}
                    contentStyle={{
                      fontSize: '11px',
                      border: '1px solid #D6DFD8',
                      borderRadius: 0,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="p90"
                    name="P90"
                    stroke="#74C476"
                    strokeDasharray="3 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="mean"
                    name="Media"
                    stroke="#1B4332"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="p10"
                    name="P10"
                    stroke="#8C510A"
                    strokeDasharray="3 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] text-[#4B5D51]">
              Cargue 2 o más fechas del mismo índice para graficar la evolución
              temporal (media, P10 y P90), o genere automáticamente los 4
              trimestres reales de {query.year}.
            </div>
          )}

          <button
            type="button"
            disabled={!studyArea.feature || isProcessing}
            onClick={buildSeasonalTemporalProfile}
            className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-2 text-[11px] font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white disabled:opacity-50"
          >
            {isProcessing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Activity className="h-3.5 w-3.5" />
            )}
            <span>Generar perfil trimestral {query.year} (T1–T4)</span>
          </button>

          {temporalProfile.length > 0 && (
            <div className="overflow-x-auto border border-[#E5ECE7]">
              <table className="w-full border-collapse text-left font-mono text-[10px]">
                <thead className="bg-[#F4F6F4] text-[#4B5D51]">
                  <tr>
                    <th className="px-2 py-1 font-sans font-semibold">
                      Periodo
                    </th>
                    <th className="px-2 py-1 text-right">Media</th>
                    <th className="px-2 py-1 text-right">Med.</th>
                    <th className="px-2 py-1 text-right">ha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1EE] tabular-nums">
                  {temporalProfile.map((row) => (
                    <tr key={row.layerId}>
                      <td className="px-2 py-1 font-sans text-[#17231B]">
                        {row.label}
                      </td>
                      <td className="px-2 py-1 text-right font-semibold text-[#1B4332]">
                        {row.mean.toFixed(3)}
                      </td>
                      <td className="px-2 py-1 text-right text-[#4B5D51]">
                        {row.median.toFixed(3)}
                      </td>
                      <td className="px-2 py-1 text-right text-[#6C7D72]">
                        {row.validAreaHa.toFixed(0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: TWO-DATE COMPARISON / dNBR */}
      {tab === 'compare' && (
        <div className="space-y-3">
          <div className="text-[11px] font-semibold text-[#17231B]">
            Comparación entre dos fechas / dNBR
          </div>

          <div className="space-y-2 border border-[#E5ECE7] bg-[#FAFBF9] p-2.5">
            <div>
              <label
                htmlFor="spec-cmp-pre"
                className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
              >
                Fecha anterior (T1)
              </label>
              <select
                id="spec-cmp-pre"
                value={comparePreId ?? ''}
                onChange={(e) => setComparePreId(e.target.value || null)}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
              >
                <option value="">Seleccione capa anterior…</option>
                {spectralLayers
                  .filter((l) => l.sourceOrigin !== 'computed-diff')
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      [{l.indexId} · {l.effectiveResolutionM} m] {l.label}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="spec-cmp-post"
                className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
              >
                Fecha posterior (T2)
              </label>
              <select
                id="spec-cmp-post"
                value={comparePostId ?? ''}
                onChange={(e) => setComparePostId(e.target.value || null)}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
              >
                <option value="">Seleccione capa posterior…</option>
                {spectralLayers
                  .filter((l) => l.sourceOrigin !== 'computed-diff')
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      [{l.indexId} · {l.effectiveResolutionM} m] {l.label}
                    </option>
                  ))}
              </select>
            </div>

            <button
              type="button"
              disabled={!comparePreId || !comparePostId}
              onClick={runTwoDateComparison}
              className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-2 text-[11px] font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span>Calcular diferencia / dNBR</span>
            </button>
          </div>

          {comparisonResult ? (
            <div className="space-y-2.5 border border-[#D6DFD8] bg-white p-2.5">
              <div className="font-mono text-[10px] font-semibold text-[#1B4332]">
                {comparisonResult.formulaUsed}
              </div>
              <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px] tabular-nums">
                <div className="border border-[#EDF1EE] bg-[#FAFBF9] p-1.5">
                  <div className="text-[9px] text-[#6C7D72]">Media T1</div>
                  <div className="font-semibold text-[#17231B]">
                    {comparisonResult.meanPre.toFixed(3)}
                  </div>
                </div>
                <div className="border border-[#EDF1EE] bg-[#FAFBF9] p-1.5">
                  <div className="text-[9px] text-[#6C7D72]">Media T2</div>
                  <div className="font-semibold text-[#17231B]">
                    {comparisonResult.meanPost.toFixed(3)}
                  </div>
                </div>
                <div className="border border-[#EDF1EE] bg-[#FAFBF9] p-1.5">
                  <div className="text-[9px] text-[#6C7D72]">Media Δ</div>
                  <div className="font-semibold text-[#1B4332]">
                    {comparisonResult.meanDiff >= 0 ? '+' : ''}
                    {comparisonResult.meanDiff.toFixed(3)}
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-[#4B5D51]">
                Resolución efectiva:{' '}
                <span className="font-mono font-semibold">
                  {comparisonResult.diffLayer.effectiveResolutionM} m
                </span>{' '}
                · Área común válida:{' '}
                <span className="font-mono">
                  {formatMetricNumber(comparisonResult.diffStats.validAreaHa, 1)}{' '}
                  ha
                </span>
              </div>
            </div>
          ) : (
            <p className="text-[10px] leading-snug text-[#6C7D72]">
              Cuando ambas fechas correspondan al índice NBR (20 m), GeoCOVER
              aplica automáticamente{' '}
              <span className="font-mono">
                dNBR = NBR anterior − NBR posterior
              </span>
              . También puede seleccionar directamente «dNBR» en el panel
              izquierdo.
            </p>
          )}
        </div>
      )}

      {/* TAB 5: ZONAL STATS BY VEGETATION TYPE */}
      {tab === 'vegetation' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#17231B]">
              Estadísticas por tipo de vegetación
            </span>
            {zonalStats && zonalStats.rows.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadZonalCsv}
                className="flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332]"
              >
                <Download className="h-3 w-3" />
                <span>CSV</span>
              </button>
            )}
          </div>

          {zonalSourceOptions.length === 0 ? (
            <div className="space-y-2 border border-[#E5ECE7] bg-[#FAFBF9] p-3">
              <p className="text-[11px] leading-snug text-[#4B5D51]">
                No hay ninguna capa de vegetación o cobertura cargada para
                cruzar con {activeLayer.indexId}. Importe polígonos INEGI USyV
                (módulo 2) o cargue la cobertura Esri Sentinel-2 10 m:
              </p>
              <button
                type="button"
                disabled={!studyArea.feature || isLoadingSnapshot}
                onClick={() => fetchEsriSnapshotForYear(2024)}
                className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#1B4332] px-2.5 py-2 text-[11px] font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
              >
                {isLoadingSnapshot ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trees className="h-3.5 w-3.5" />
                )}
                <span>Cargar cobertura Esri S2 10 m (2024)</span>
              </button>
            </div>
          ) : (
            <>
              <div>
                <label
                  htmlFor="spectral-zonal-src"
                  className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
                >
                  Capa de vegetación / cobertura base
                </label>
                <select
                  id="spectral-zonal-src"
                  value={selectedZonalSourceId ?? ''}
                  onChange={(e) =>
                    setSelectedZonalSourceId(e.target.value || null)
                  }
                  className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B]"
                >
                  {zonalSourceOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {zonalStats && zonalStats.rows.length > 0 ? (
                <>
                  {/* Horizontal Mean Comparison Chart */}
                  <div className="h-44 w-full border border-[#E5ECE7] bg-white p-1.5">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={zonalStats.rows.slice(0, 8)}
                        layout="vertical"
                        margin={{ top: 4, right: 12, left: 4, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="2 2" stroke="#EDF1EE" />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 9, fill: '#4B5D51' }}
                        />
                        <YAxis
                          type="category"
                          dataKey="categoryName"
                          width={84}
                          tick={{ fontSize: 9, fill: '#17231B' }}
                          tickFormatter={(v) => {
                            const s = String(v);
                            return s.length > 13 ? `${s.slice(0, 12)}…` : s;
                          }}
                        />
                        <Tooltip
                          formatter={(value) => {
                            const num =
                              typeof value === 'number'
                                ? value
                                : Number(value ?? 0);
                            return [num.toFixed(4), `Media ${zonalStats.indexId}`];
                          }}
                          contentStyle={{
                            fontSize: '11px',
                            border: '1px solid #D6DFD8',
                            borderRadius: 0,
                          }}
                        />
                        <Bar dataKey="mean" isAnimationActive={false}>
                          {zonalStats.rows.slice(0, 8).map((row) => (
                            <Cell key={row.categoryKey} fill={row.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Full Zonal Table */}
                  <div className="overflow-x-auto border border-[#E5ECE7]">
                    <table className="w-full border-collapse text-left font-mono text-[10px]">
                      <thead className="bg-[#F4F6F4] text-[#4B5D51]">
                        <tr>
                          <th className="px-1.5 py-1 font-sans font-semibold">
                            Vegetación / Clase
                          </th>
                          <th className="px-1.5 py-1 text-right">ha</th>
                          <th className="px-1.5 py-1 text-right">Media</th>
                          <th className="px-1.5 py-1 text-right">DE</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDF1EE] tabular-nums">
                        {zonalStats.rows.map((row) => (
                          <tr key={row.categoryKey}>
                            <td className="px-1.5 py-1 font-sans text-[#17231B]">
                              <span className="flex items-center gap-1">
                                <span
                                  className="inline-block h-2 w-2 shrink-0"
                                  style={{ backgroundColor: row.color }}
                                />
                                <span className="truncate max-w-[115px]">
                                  {row.categoryName}
                                </span>
                              </span>
                            </td>
                            <td className="px-1.5 py-1 text-right text-[#4B5D51]">
                              {row.validAreaHa.toFixed(1)}
                            </td>
                            <td className="px-1.5 py-1 text-right font-semibold text-[#1B4332]">
                              {row.mean.toFixed(3)}
                            </td>
                            <td className="px-1.5 py-1 text-right text-[#6C7D72]">
                              {row.stdDev.toFixed(3)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[11px] text-[#4B5D51]">
                  No hubo intersección válida entre la capa de vegetación
                  seleccionada y los píxeles válidos de {activeLayer.indexId}.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
