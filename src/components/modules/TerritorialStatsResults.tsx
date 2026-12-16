import { BarChart3, Download, FileJson } from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAnalysis } from '../../context/AnalysisContext';
import { exportIndividualStatsCsv } from '../../services/analysisService';
import { formatMetricNumber } from '../../utils/coordinates';

function downloadText(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function TerritorialStatsResults() {
  const { individualStats } = useAnalysis();

  if (!individualStats) {
    return (
      <div className="space-y-3">
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#17231B]">
            <BarChart3 className="h-4 w-4 text-[#1B4332]" />
            <span>Sin estadísticas calculadas</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#4B5D51]">
            Seleccione una fuente cartográfica en el panel izquierdo o solicite
            un año de Esri Sentinel-2 10 m sobre el área de estudio activa para
            generar indicadores, gráficas y tablas descargables.
          </p>
        </div>
      </div>
    );
  }

  const pieData = individualStats.categories.map((c) => ({
    name: c.nameEs,
    value: Number(c.areaHectares.toFixed(2)),
    color: c.color,
    pctValid: c.pctOfValidArea,
  }));

  const barData = individualStats.categories.slice(0, 10).map((c) => ({
    name: c.nameEs.length > 16 ? `${c.nameEs.slice(0, 15)}…` : c.nameEs,
    fullName: c.nameEs,
    areaHa: Number(c.areaHectares.toFixed(2)),
    color: c.color,
  }));

  const safeSlug =
    individualStats.sourceLabel
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'estadisticas_territoriales';

  const handleDownloadCsv = () => {
    const csv = exportIndividualStatsCsv(individualStats);
    downloadText(csv, `geocover_${safeSlug}.csv`, 'text/csv;charset=utf-8');
  };

  const handleDownloadJson = () => {
    downloadText(
      JSON.stringify(individualStats, null, 2),
      `geocover_${safeSlug}.json`,
      'application/json;charset=utf-8'
    );
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Header Metadata */}
      <div>
        <p className="text-[11px] font-semibold text-[#4B5D51]">
          {individualStats.productLabel}
        </p>
        <p className="mt-0.5 font-display text-sm font-semibold text-[#17231B]">
          {individualStats.sourceLabel}
        </p>
        <p className="mt-0.5 text-[10px] text-[#6C7D72]">
          Periodo / referencia: {individualStats.dateLabel}
        </p>
      </div>

      {/* KPI Indicator Cards */}
      <div className="grid grid-cols-2 gap-2">
        <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5">
          <div className="text-[10px] text-[#6C7D72]">Área total AOI</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
            {formatMetricNumber(individualStats.totalAoiAreaHa, 2)}{' '}
            <span className="text-[10px] font-normal text-[#6C7D72]">ha</span>
          </div>
          <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
            {formatMetricNumber(individualStats.totalAoiAreaSqKm, 3)} km²
          </div>
        </div>

        <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5">
          <div className="text-[10px] text-[#6C7D72]">Datos válidos</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#1B4332]">
            {formatMetricNumber(individualStats.validAreaHa, 2)}{' '}
            <span className="text-[10px] font-normal text-[#6C7D72]">ha</span>
          </div>
          <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
            {(100 - individualStats.nodataPctOfTotal).toFixed(1)}% del AOI
          </div>
        </div>

        <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5">
          <div className="text-[10px] text-[#6C7D72]">Sin datos (NoData)</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#7A542E]">
            {formatMetricNumber(individualStats.nodataAreaHa, 2)}{' '}
            <span className="text-[10px] font-normal text-[#6C7D72]">ha</span>
          </div>
          <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
            {individualStats.nodataPctOfTotal.toFixed(1)}% del AOI
          </div>
        </div>

        <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5">
          <div className="text-[10px] text-[#6C7D72]">Categorías presentes</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#17231B]">
            {individualStats.categoriesPresentCount}
          </div>
          <div className="text-[10px] text-[#4B5D51]">clases activas</div>
        </div>
      </div>

      {/* Dominant Land Cover Card */}
      {individualStats.dominantCategory && (
        <div className="border border-[#C9DBD0] bg-[#F2F7F4] p-2.5">
          <div className="text-[10px] font-semibold text-[#4B5D51]">
            Cobertura dominante
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span
              className="h-3.5 w-3.5 shrink-0 border border-[#17231B]/30"
              style={{
                backgroundColor: individualStats.dominantCategory.color,
              }}
            />
            <span className="font-semibold text-[#17231B]">
              {individualStats.dominantCategory.nameEs}
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-[11px] tabular-nums text-[#1B4332]">
            <span>
              {formatMetricNumber(
                individualStats.dominantCategory.areaHectares,
                2
              )}{' '}
              ha ({formatMetricNumber(individualStats.dominantCategory.areaSqKm, 3)}{' '}
              km²)
            </span>
            <span className="font-semibold">
              {individualStats.dominantCategory.pctOfValidArea.toFixed(1)}% válida
            </span>
          </div>
        </div>
      )}

      {/* Pie / Donut Chart */}
      {pieData.length > 0 && (
        <div className="border border-[#E5ECE7] bg-white p-2.5">
          <h3 className="mb-1 text-[11px] font-semibold text-[#17231B]">
            Distribución porcentual (gráfica circular)
          </h3>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={36}
                  outerRadius={66}
                  paddingAngle={1}
                  stroke="#FFFFFF"
                  strokeWidth={1}
                >
                  {pieData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => {
                    const num =
                      typeof value === 'number' ? value : Number(value ?? 0);
                    return [`${formatMetricNumber(num, 2)} ha`, 'Superficie'];
                  }}
                  contentStyle={{
                    fontSize: '11px',
                    borderColor: '#D6DFD8',
                    borderRadius: 0,
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Horizontal Bar Chart */}
      {barData.length > 0 && (
        <div className="border border-[#E5ECE7] bg-white p-2.5">
          <h3 className="mb-1.5 text-[11px] font-semibold text-[#17231B]">
            Superficie por categoría (barras horizontales · ha)
          </h3>
          <div
            className="w-full"
            style={{ height: Math.max(130, barData.length * 24 + 24) }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={barData}
                layout="vertical"
                margin={{ top: 2, right: 12, bottom: 2, left: 4 }}
              >
                <XAxis
                  type="number"
                  tick={{ fontSize: 9, fill: '#4B5D51' }}
                  tickFormatter={(v) =>
                    v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v)
                  }
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={92}
                  tick={{ fontSize: 9, fill: '#17231B' }}
                />
                <Tooltip
                  formatter={(value) => {
                    const num =
                      typeof value === 'number' ? value : Number(value ?? 0);
                    return [`${formatMetricNumber(num, 2)} ha`, 'Superficie'];
                  }}
                  contentStyle={{
                    fontSize: '11px',
                    borderColor: '#D6DFD8',
                    borderRadius: 0,
                  }}
                />
                <Bar dataKey="areaHa" isAnimationActive={false}>
                  {barData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Complete Quantitative Table */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold text-[#17231B]">
            Tabla cuantitativa por categoría
          </h3>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="flex items-center gap-1 border border-[#1B4332] bg-[#1B4332] px-2 py-1 text-[10px] font-medium text-white transition-colors hover:bg-[#2D6A4F]"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:text-[#1B4332]"
            >
              <FileJson className="h-3 w-3" />
              <span>JSON</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-[#D6DFD8]">
          <table className="w-full border-collapse text-left text-[10px]">
            <thead className="bg-[#F4F6F4] text-[#4B5D51]">
              <tr className="border-b border-[#D6DFD8]">
                <th className="px-2 py-1.5 font-semibold">Categoría</th>
                <th className="px-1.5 py-1.5 text-right font-semibold">ha</th>
                <th className="px-1.5 py-1.5 text-right font-semibold">
                  % Tot.
                </th>
                <th className="px-1.5 py-1.5 text-right font-semibold">
                  % Vál.
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF1EE] font-mono tabular-nums">
              {individualStats.categories.map((cat) => (
                <tr key={cat.code} className="hover:bg-[#FAFBF9]">
                  <td className="px-2 py-1.5 font-sans">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 border border-[#17231B]/30"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate text-[#17231B]">
                        {cat.nameEs}
                      </span>
                    </div>
                  </td>
                  <td className="px-1.5 py-1.5 text-right text-[#17231B]">
                    {formatMetricNumber(cat.areaHectares, 1)}
                  </td>
                  <td className="px-1.5 py-1.5 text-right text-[#4B5D51]">
                    {cat.pctOfTotalAoi.toFixed(1)}%
                  </td>
                  <td className="px-1.5 py-1.5 text-right font-semibold text-[#1B4332]">
                    {cat.pctOfValidArea.toFixed(1)}%
                  </td>
                </tr>
              ))}
              <tr className="bg-[#FAF7F2] text-[#6E4518]">
                <td className="px-2 py-1.5 font-sans font-medium">
                  Sin datos (NoData)
                </td>
                <td className="px-1.5 py-1.5 text-right">
                  {formatMetricNumber(individualStats.nodataAreaHa, 1)}
                </td>
                <td className="px-1.5 py-1.5 text-right">
                  {individualStats.nodataPctOfTotal.toFixed(1)}%
                </td>
                <td className="px-1.5 py-1.5 text-right">—</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="text-[10px] leading-relaxed text-[#6C7D72]">
          {individualStats.methodNote}
        </p>
      </div>
    </div>
  );
}
