import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Crosshair,
  Download,
  Globe2,
  Loader2,
  MapPin,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandCover } from '../../context/LandCoverContext';
import { formatCoordinatePair, formatMetricNumber } from '../../utils/coordinates';

function triggerCsvDownload(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const SOURCE_LABELS: Record<string, string> = {
  'esri-s2': 'Esri Sentinel-2 Land Cover (10 m)',
  'esa-worldcover': 'ESA WorldCover (10 m · COG)',
  'local-geotiff': 'GeoTIFF categórico local',
};

export function GlobalLandCoverResults() {
  const { studyArea, mapView, setActiveModuleId } = useGeoCover();
  const {
    activeSource,
    esriSelectedYear,
    worldCoverYear,
    localBuffer,
    pointQueryResult,
    isQueryingPoint,
    pointQueryError,
    clearPointQuery,
    statsResult,
    isComputingStats,
    worldCoverLoading,
    statsError,
    computeAreaStatistics,
  } = useLandCover();

  const activeSourceLabel = SOURCE_LABELS[activeSource] ?? activeSource;
  const activeYearLabel =
    activeSource === 'esri-s2'
      ? esriSelectedYear
        ? String(esriSelectedYear)
        : '—'
      : activeSource === 'esa-worldcover'
        ? `${worldCoverYear} (${worldCoverYear === 2020 ? 'v100' : 'v200'})`
        : localBuffer?.yearLabel ?? 'Sin archivo';

  const handleExportCsv = () => {
    if (!statsResult) return;
    const header = [
      'codigo',
      'clase_es',
      'clase_en',
      'pixeles_validos',
      'superficie_ha',
      'superficie_km2',
      'porcentaje',
      'fuente',
      'anio_solicitado',
      'anio_verificado',
    ].join(',');

    const rows = statsResult.classes.map((c) =>
      [
        c.code,
        `"${c.nameEs.replace(/"/g, '""')}"`,
        `"${c.nameEn.replace(/"/g, '""')}"`,
        c.pixelCount,
        c.areaHectares.toFixed(4),
        c.areaSqKm.toFixed(6),
        c.percentage.toFixed(4),
        `"${SOURCE_LABELS[statsResult.source] ?? statsResult.source}"`,
        `"${statsResult.requestedYearLabel}"`,
        statsResult.verifiedYear ?? '',
      ].join(',')
    );

    const safeStudyName = (statsResult.studyAreaName || 'area_de_estudio')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');

    const csv = `\uFEFF${[header, ...rows].join('\n')}`;
    triggerCsvDownload(
      csv,
      `geocover_${statsResult.source}_${safeStudyName || 'aoi'}.csv`
    );
  };

  const showWorldCoverWarning =
    activeSource === 'esa-worldcover' ||
    statsResult?.source === 'esa-worldcover' ||
    pointQueryResult?.source === 'esa-worldcover';

  return (
    <div className="space-y-4">
      {/* Active Source Context */}
      <div className="border-b border-[#E5ECE7] pb-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4B5D51]">
          <Globe2 className="h-3.5 w-3.5 text-[#1B4332]" />
          <span>Fuente seleccionada</span>
        </div>
        <p className="mt-1 font-display text-xs font-semibold text-[#17231B]">
          {activeSourceLabel}
        </p>
        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#4B5D51]">
          Periodo activo: {activeYearLabel}
        </p>
      </div>

      {/* Mandatory Algorithm Difference Notice for ESA WorldCover */}
      {showWorldCoverWarning && (
        <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[11px] text-[#6E4518]">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8F5A1F]" />
            <p className="leading-snug">
              <strong>ESA WorldCover 2020 vs 2021:</strong> v100 (2020) y v200
              (2021) se generaron con algoritmos distintos; evite interpretar
              diferencias entre ambos años como cambio real sin verificación.
            </p>
          </div>
        </div>
      )}

      {/* Point Category Query Section */}
      <section aria-label="Consulta puntual de cobertura terrestre">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4B5D51]">
            <Crosshair className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>Consulta puntual</span>
          </h3>
          {pointQueryResult && (
            <button
              type="button"
              onClick={clearPointQuery}
              title="Limpiar consulta puntual"
              className="flex h-5 w-5 items-center justify-center text-[#6C7D72] hover:text-[#17231B]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {isQueryingPoint && (
          <div className="mt-2 flex items-center gap-2 border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-xs text-[#4B5D51]">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1B4332]" />
            <span>Consultando valor categórico del píxel...</span>
          </div>
        )}

        {pointQueryError && !isQueryingPoint && (
          <div className="mt-2 border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="leading-snug">{pointQueryError}</p>
            </div>
          </div>
        )}

        {pointQueryResult && !isQueryingPoint && (
          <div className="mt-2 border border-[#D6DFD8] bg-[#FAFBF9] p-3 space-y-2">
            <div className="flex items-start gap-2.5">
              <span
                className="mt-0.5 h-5 w-5 shrink-0 border border-black/20"
                style={{
                  backgroundColor: pointQueryResult.classDef?.color ?? '#CCCCCC',
                }}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold leading-snug text-[#17231B]">
                  {pointQueryResult.classDef
                    ? pointQueryResult.classDef.nameEs
                    : 'Sin dato / NoData'}
                </div>
                {pointQueryResult.classDef && (
                  <div className="text-[10px] text-[#6C7D72]">
                    {pointQueryResult.classDef.nameEn}
                  </div>
                )}
              </div>
              <span className="shrink-0 border border-[#D6DFD8] bg-white px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#17231B]">
                Cód. {pointQueryResult.rawCode ?? '—'}
              </span>
            </div>

            <dl className="space-y-1 border-t border-[#E5ECE7] pt-2 text-[10px]">
              <div className="flex justify-between gap-2">
                <dt className="text-[#6C7D72]">Coordenadas</dt>
                <dd className="text-right font-mono tabular-nums text-[#17231B]">
                  {formatCoordinatePair(
                    pointQueryResult.lat,
                    pointQueryResult.lng,
                    mapView.coordFormat
                  )}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#6C7D72]">Año verificado</dt>
                <dd className="flex items-center gap-1 font-mono tabular-nums text-[#17231B]">
                  {pointQueryResult.verifiedYearMatch === true && (
                    <CheckCircle2 className="h-3 w-3 text-[#1B4332]" />
                  )}
                  {pointQueryResult.verifiedYearMatch === false && (
                    <AlertTriangle className="h-3 w-3 text-[#8F5A1F]" />
                  )}
                  <span>
                    {pointQueryResult.verifiedYear ??
                      pointQueryResult.requestedYearLabel}
                  </span>
                </dd>
              </div>
              {pointQueryResult.tileId && (
                <div className="flex justify-between gap-2">
                  <dt className="text-[#6C7D72]">Mosaico</dt>
                  <dd className="font-mono tabular-nums text-[#17231B]">
                    {pointQueryResult.tileId}
                  </dd>
                </div>
              )}
              {pointQueryResult.verifiedRasterName && (
                <div className="flex justify-between gap-2">
                  <dt className="text-[#6C7D72]">Ráster</dt>
                  <dd className="truncate font-mono text-[#4B5D51]">
                    {pointQueryResult.verifiedRasterName}
                  </dd>
                </div>
              )}
            </dl>
            <p className="text-[10px] leading-snug text-[#6C7D72]">
              {pointQueryResult.method}
            </p>
          </div>
        )}

        {!pointQueryResult && !isQueryingPoint && !pointQueryError && (
          <p className="mt-1.5 text-[11px] leading-snug text-[#6C7D72]">
            Active «Consultar categoría de un punto» en el panel izquierdo y
            haga clic sobre el mapa para inspeccionar el código categórico
            original.
          </p>
        )}
      </section>

      {/* Categorical Surface Statistics Section */}
      <section
        aria-label="Superficies por clase de cobertura terrestre"
        className="border-t border-[#E5ECE7] pt-3.5 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4B5D51]">
            <BarChart3 className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>Superficie por categoría</span>
          </h3>
          {statsResult && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-0.5 text-[10px] font-medium text-[#1B4332] transition-colors hover:border-[#1B4332] hover:bg-[#E6F0EA]"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>
          )}
        </div>

        {(isComputingStats || worldCoverLoading) && (
          <div className="flex items-center gap-2 border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-xs text-[#4B5D51]">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#1B4332]" />
            <span>Calculando histograma categórico original...</span>
          </div>
        )}

        {statsError && !isComputingStats && !worldCoverLoading && (
          <div className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="leading-snug">{statsError}</p>
            </div>
          </div>
        )}

        {!statsResult && !isComputingStats && !worldCoverLoading && (
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] text-[#4B5D51] space-y-2.5">
            {!studyArea.feature && activeSource !== 'local-geotiff' ? (
              <>
                <p className="leading-snug">
                  Defina un área de estudio en el módulo 1 para cuantificar las
                  superficies categóricas en hectáreas y kilómetros cuadrados.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveModuleId('study-area')}
                  className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1B4332] hover:bg-[#E6F0EA]"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Ir a 1. Área de estudio</span>
                </button>
              </>
            ) : (
              <>
                <p className="leading-snug">
                  {studyArea.feature
                    ? `Área de estudio lista: «${studyArea.name}». Pulse calcular para obtener la distribución de clases desde los valores enteros originales.`
                    : 'Importe un archivo GeoTIFF categórico en el panel izquierdo para calcular su distribución de clases.'}
                </p>
                {(studyArea.feature || localBuffer) && (
                  <button
                    type="button"
                    onClick={() => void computeAreaStatistics()}
                    className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2D6A4F]"
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    <span>Calcular superficies</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {statsResult && !isComputingStats && !worldCoverLoading && (
          <div className="space-y-3">
            {/* Year Verification & Summary Metrics */}
            <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#17231B]">
                    {statsResult.studyAreaName}
                  </div>
                  <div className="text-[10px] text-[#6C7D72]">
                    {SOURCE_LABELS[statsResult.source] ?? statsResult.source}
                  </div>
                </div>
                {statsResult.verifiedYearMatch === true && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[#1B4332]">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>Año {statsResult.verifiedYear} verificado</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-[#E5ECE7] pt-2">
                <div>
                  <div className="text-[10px] text-[#6C7D72]">
                    Superficie total
                  </div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                    {formatMetricNumber(statsResult.totalGeodeticHa, 1)}{' '}
                    <span className="text-[10px] font-normal text-[#6C7D72]">
                      ha
                    </span>
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
                    {formatMetricNumber(statsResult.totalGeodeticSqKm, 2)} km²
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#6C7D72]">
                    Píxeles válidos
                  </div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                    {formatMetricNumber(statsResult.totalValidPixels, 0)}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-[#6C7D72]">
                    {statsResult.effectiveResolutionLabel}
                  </div>
                </div>
              </div>
            </div>

            {/* Recharts Horizontal Categorical Bar Chart */}
            {statsResult.classes.length > 0 && (
              <div className="border border-[#E5ECE7] bg-white p-2">
                <div className="mb-1.5 text-[10px] font-semibold text-[#4B5D51]">
                  Participación porcentual por clase (%)
                </div>
                <div
                  style={{
                    height: Math.max(130, statsResult.classes.length * 26 + 24),
                  }}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={statsResult.classes}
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
                        width={92}
                        tick={{ fontSize: 10, fill: '#17231B' }}
                        tickFormatter={(v: string) =>
                          v.length > 14 ? `${v.slice(0, 13)}…` : v
                        }
                      />
                      <Tooltip
                        formatter={(value, _name, item) => {
                          const numVal =
                            typeof value === 'number' ? value : Number(value ?? 0);
                          const row = item.payload as {
                            areaHectares: number;
                            areaSqKm: number;
                          };
                          return [
                            `${numVal.toFixed(2)}% (${formatMetricNumber(
                              row.areaHectares,
                              1
                            )} ha · ${formatMetricNumber(row.areaSqKm, 2)} km²)`,
                            'Cobertura',
                          ];
                        }}
                        contentStyle={{
                          fontSize: '11px',
                          borderColor: '#D6DFD8',
                          borderRadius: 0,
                        }}
                      />
                      <Bar dataKey="percentage" barSize={14} isAnimationActive={false}>
                        {statsResult.classes.map((entry) => (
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

            {/* Tabular Breakdown */}
            <div className="overflow-x-auto border border-[#E5ECE7]">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-[#D6DFD8] bg-[#F4F6F4] text-[10px] font-semibold text-[#4B5D51]">
                    <th className="px-2 py-1.5">Clase</th>
                    <th className="px-1.5 py-1.5 text-right">ha</th>
                    <th className="px-1.5 py-1.5 text-right">km²</th>
                    <th className="px-2 py-1.5 text-right">%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF1EE] bg-white">
                  {statsResult.classes.map((row) => (
                    <tr key={row.code}>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 border border-black/20"
                            style={{ backgroundColor: row.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate font-medium text-[#17231B]">
                            {row.nameEs}
                          </span>
                          <span className="font-mono text-[9px] text-[#8A9A8F]">
                            ({row.code})
                          </span>
                        </div>
                      </td>
                      <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-[#17231B]">
                        {formatMetricNumber(row.areaHectares, 1)}
                      </td>
                      <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-[#4B5D51]">
                        {formatMetricNumber(row.areaSqKm, 2)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-medium tabular-nums text-[#1B4332]">
                        {row.percentage.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Methodological Provenance & Attribution */}
            <div className="border-t border-[#E5ECE7] pt-2.5 text-[10px] leading-snug text-[#6C7D72] space-y-1">
              <p>
                <strong>Método:</strong> {statsResult.calculationMethod}
              </p>
              {statsResult.tilesUsed.length > 0 && (
                <p className="font-mono">
                  Mosaicos/Ráster: {statsResult.tilesUsed.join(', ')}
                </p>
              )}
              <p>{statsResult.attribution}</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
