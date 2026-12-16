import { useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Download,
  FileUp,
  Info,
  Plus,
  RotateCcw,
  Table2,
  Trash2,
  Trees,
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
import {
  INEGI_GENERALIZED_GROUPS,
  INEGI_GENERALIZED_GROUP_MAP,
  INEGI_SCALE_WARNING_TEXT,
  INEGI_SERIES_MAP,
  resolveGeneralizedGroup,
} from '../../config/inegiCatalog';
import { useMexicoVegetation } from '../../context/MexicoVegetationContext';
import type { InegiGeneralizedGroupId } from '../../types/mexicoVegetation';
import { formatMetricNumber } from '../../utils/coordinates';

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

export function MexicoVegetationResults() {
  const {
    selectedSeriesId,
    activeDataset,
    categoryViewMode,
    setCategoryViewMode,
    selectedFeature,
    setSelectedFeature,
    stats,
    homologationRules,
    updateHomologationRule,
    addHomologationRule,
    deleteHomologationRule,
    resetHomologationRules,
    importHomologationRulesJson,
  } = useMexicoVegetation();

  const [panelTab, setPanelTab] = useState<'analysis' | 'homologation'>(
    'analysis'
  );
  const [showRawAttrs, setShowRawAttrs] = useState(false);

  // Homologation editor form state
  const [homologSearch, setHomologSearch] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newGroup, setNewGroup] =
    useState<InegiGeneralizedGroupId>('bosques-templados');
  const [newNote, setNewNote] = useState('');
  const [homologMsg, setHomologMsg] = useState<string | null>(null);
  const homologFileRef = useRef<HTMLInputElement | null>(null);

  const activeSeriesMeta = INEGI_SERIES_MAP[selectedSeriesId];

  const handleExportCompositionCsv = () => {
    if (!stats) return;
    const header = [
      'modo',
      'clave_o_grupo',
      'categoria',
      'condicion',
      'fase_sucesional',
      'poligonos',
      'superficie_ha',
      'superficie_km2',
      'porcentaje',
      'serie_inegi',
      'anio_referencia',
      'escala',
    ].join(',');

    const rows = stats.categories.map((c) =>
      [
        stats.mode,
        `"${c.code.replace(/"/g, '""')}"`,
        `"${c.name.replace(/"/g, '""')}"`,
        `"${c.condition}"`,
        `"${c.successionPhase}"`,
        c.polygonCount,
        c.areaHectares.toFixed(4),
        c.areaSqKm.toFixed(6),
        c.percentage.toFixed(4),
        `"Serie ${stats.seriesId}"`,
        `"${stats.referenceYear}"`,
        '"1:250 000"',
      ].join(',')
    );

    const csv = `\uFEFF${[header, ...rows].join('\n')}`;
    triggerDownload(
      csv,
      `geocover_inegi_serie_${stats.seriesId}_${stats.mode}.csv`,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportHomologationJson = () => {
    triggerDownload(
      JSON.stringify(homologationRules, null, 2),
      'geocover_tabla_homologacion_inegi_series_I_VII.json',
      'application/json;charset=utf-8'
    );
  };

  const handleExportHomologationCsv = () => {
    const header = [
      'clave_original',
      'nombre_original_inegi',
      'grupo_generalizado_id',
      'grupo_generalizado_nombre',
      'nota_equivalencia_series_I_VII',
    ].join(',');
    const rows = homologationRules.map((r) =>
      [
        `"${r.originalCode.replace(/"/g, '""')}"`,
        `"${r.originalName.replace(/"/g, '""')}"`,
        `"${r.generalizedGroupId}"`,
        `"${(INEGI_GENERALIZED_GROUP_MAP[r.generalizedGroupId]?.nameEs ?? '').replace(/"/g, '""')}"`,
        `"${r.seriesEquivalenceNote.replace(/"/g, '""')}"`,
      ].join(',')
    );
    triggerDownload(
      `\uFEFF${[header, ...rows].join('\n')}`,
      'geocover_tabla_homologacion_inegi_series_I_VII.csv',
      'text/csv;charset=utf-8'
    );
  };

  const handleImportHomologationFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = importHomologationRulesJson(text);
    setHomologMsg(
      res.ok
        ? `Tabla de homologación cargada desde ${file.name}.`
        : res.error ?? 'Error al importar la tabla.'
    );
    e.target.value = '';
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCode.trim() || !newName.trim()) return;
    addHomologationRule({
      originalCode: newCode,
      originalName: newName,
      generalizedGroupId: newGroup,
      seriesEquivalenceNote:
        newNote.trim() || 'Regla definida por el usuario para comparación temporal.',
    });
    setNewCode('');
    setNewName('');
    setNewNote('');
    setHomologMsg('Regla agregada a la tabla de homologación.');
  };

  const filteredRules = homologationRules.filter((r) => {
    const q = homologSearch.trim().toLowerCase();
    if (!q) return true;
    const grpName =
      INEGI_GENERALIZED_GROUP_MAP[r.generalizedGroupId]?.nameEs.toLowerCase() ??
      '';
    return (
      r.originalCode.toLowerCase().includes(q) ||
      r.originalName.toLowerCase().includes(q) ||
      grpName.includes(q) ||
      r.seriesEquivalenceNote.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      {/* Sub-navigation: Análisis y atributos | Tabla de homologación */}
      <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
        <button
          type="button"
          onClick={() => setPanelTab('analysis')}
          className={`flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors ${
            panelTab === 'analysis'
              ? 'bg-white text-[#1B4332] shadow-xs'
              : 'text-[#4B5D51] hover:text-[#17231B]'
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          <span>Composición</span>
        </button>
        <button
          type="button"
          onClick={() => setPanelTab('homologation')}
          className={`flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium transition-colors ${
            panelTab === 'homologation'
              ? 'bg-white text-[#1B4332] shadow-xs'
              : 'text-[#4B5D51] hover:text-[#17231B]'
          }`}
        >
          <Table2 className="h-3.5 w-3.5" />
          <span>Homologación</span>
        </button>
      </div>

      {panelTab === 'analysis' ? (
        <div className="space-y-4">
          {/* Selected Polygon Inspector (Required 7 attributes) */}
          {selectedFeature && (
            <section
              aria-label="Atributos del polígono seleccionado"
              className="border border-[#1B4332] bg-[#F2F7F4] p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-[#1B4332]">
                    Polígono seleccionado (INEGI 1:250 000)
                  </div>
                  <div className="mt-0.5 text-xs font-semibold leading-snug text-[#17231B]">
                    {selectedFeature.properties.originalName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFeature(null)}
                  title="Cerrar ficha del polígono"
                  className="flex h-5 w-5 shrink-0 items-center justify-center text-[#4B5D51] hover:text-[#17231B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <dl className="space-y-1.5 border-t border-[#C9DBD0] pt-2 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Clave original</dt>
                  <dd className="font-mono font-semibold text-[#17231B]">
                    {selectedFeature.properties.originalCode}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Condición</dt>
                  <dd className="font-medium text-[#17231B]">
                    {selectedFeature.properties.condition}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Fase sucesional</dt>
                  <dd className="text-right text-[#17231B]">
                    {selectedFeature.properties.successionPhase}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Serie cartográfica</dt>
                  <dd className="font-mono text-[#17231B]">
                    Serie {selectedFeature.properties.seriesId}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Año de referencia</dt>
                  <dd className="font-mono tabular-nums text-[#17231B]">
                    {selectedFeature.properties.referenceYear}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Superficie</dt>
                  <dd className="text-right font-mono tabular-nums text-[#17231B]">
                    {formatMetricNumber(
                      selectedFeature.properties.areaHectares,
                      2
                    )}{' '}
                    ha ({formatMetricNumber(selectedFeature.properties.areaSqKm, 3)}{' '}
                    km²)
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#4B5D51]">Grupo homologado</dt>
                  <dd className="text-right text-[#1B4332]">
                    {
                      INEGI_GENERALIZED_GROUP_MAP[
                        resolveGeneralizedGroup(
                          selectedFeature.properties.originalName,
                          selectedFeature.properties.originalCode,
                          homologationRules
                        )
                      ]?.nameEs
                    }
                  </dd>
                </div>
                <div className="pt-1 text-[10px] leading-snug text-[#4B5D51]">
                  <span className="font-semibold">Fuente:</span>{' '}
                  {selectedFeature.properties.sourceLabel}
                </div>
              </dl>

              {/* Expandable Raw Source Attributes */}
              <div className="border-t border-[#C9DBD0] pt-1.5">
                <button
                  type="button"
                  onClick={() => setShowRawAttrs((v) => !v)}
                  className="flex w-full items-center justify-between text-[10px] font-medium text-[#1B4332] hover:underline"
                >
                  <span>Atributos originales del archivo</span>
                  {showRawAttrs ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
                {showRawAttrs && (
                  <div className="mt-1.5 max-h-32 overflow-y-auto border border-[#D6DFD8] bg-white p-1.5 font-mono text-[10px] text-[#4B5D51]">
                    {Object.entries(selectedFeature.properties.rawAttributes).map(
                      ([k, v]) => (
                        <div key={k} className="flex justify-between gap-2 py-0.5">
                          <span className="text-[#6C7D72]">{k}</span>
                          <span className="truncate text-[#17231B]">
                            {String(v ?? '')}
                          </span>
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Composition Results */}
          {!activeDataset || !stats ? (
            <div className="space-y-3">
              <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#17231B]">
                  <Trees className="h-4 w-4 text-[#1B4332]" />
                  <span>
                    INEGI USyV 1:250 000 · {activeSeriesMeta.label} (
                    {activeSeriesMeta.referenceYear})
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-[#4B5D51]">
                  El servicio WMS oficial muestra la cartografía de referencia
                  para las Series I–VII. Para recortar polígonos al área de
                  estudio, inspeccionar atributos y calcular superficies por
                  tipo de vegetación, importe un archivo vectorial (GeoJSON o
                  Shapefile ZIP) o conecte un archivo externo particionado
                  (FlatGeobuf / GeoJSON) en el panel izquierdo.
                </p>
              </div>

              <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[10px] leading-snug text-[#6E4518]">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8F5A1F]" />
                  <p>{INEGI_SCALE_WARNING_TEXT}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              {/* View Mode Switch (Original INEGI vs Optional Generalized) */}
              <div className="flex items-center justify-between gap-2">
                <div className="grid flex-1 grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
                  <button
                    type="button"
                    onClick={() => setCategoryViewMode('original')}
                    className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                      categoryViewMode === 'original'
                        ? 'bg-white text-[#1B4332] shadow-xs'
                        : 'text-[#4B5D51] hover:text-[#17231B]'
                    }`}
                  >
                    Originales INEGI
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoryViewMode('generalized')}
                    className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                      categoryViewMode === 'generalized'
                        ? 'bg-white text-[#1B4332] shadow-xs'
                        : 'text-[#4B5D51] hover:text-[#17231B]'
                    }`}
                  >
                    Generalizadas
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleExportCompositionCsv}
                  className="inline-flex shrink-0 items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1.5 text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332] hover:bg-[#E6F0EA]"
                >
                  <Download className="h-3 w-3" />
                  <span>CSV</span>
                </button>
              </div>

              {/* Dataset & Geodetic Area Summary */}
              <div className="border border-[#D6DFD8] bg-[#FAFBF9] p-2.5 space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="truncate text-xs font-semibold text-[#17231B]">
                    {stats.datasetLabel}
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[#1B4332]">
                    Serie {stats.seriesId} ({stats.referenceYear})
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[#E5ECE7] pt-2">
                  <div>
                    <div className="text-[10px] text-[#6C7D72]">
                      Superficie analizada
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                      {formatMetricNumber(stats.totalAreaHectares, 1)}{' '}
                      <span className="text-[10px] font-normal text-[#6C7D72]">
                        ha
                      </span>
                    </div>
                    <div className="font-mono text-[10px] tabular-nums text-[#4B5D51]">
                      {formatMetricNumber(stats.totalAreaSqKm, 2)} km²
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#6C7D72]">
                      Polígonos / Clases
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-[#17231B]">
                      {stats.totalPolygons} / {stats.categories.length}
                    </div>
                    <div className="text-[10px] text-[#6C7D72]">
                      {stats.clippedToStudyArea
                        ? `Recortado · ${
                            stats.coverageOfStudyAreaPct !== null
                              ? `${stats.coverageOfStudyAreaPct.toFixed(1)}% AOI`
                              : 'AOI'
                          }`
                        : 'Sin recorte AOI'}
                    </div>
                  </div>
                </div>

                <p className="text-[10px] text-[#6C7D72]">
                  Haga clic en cualquier polígono del mapa para inspeccionar su
                  tipo, condición, fase sucesional y atributos completos.
                </p>
              </div>

              {/* Recharts Composition Chart */}
              {stats.categories.length > 0 && (
                <div className="border border-[#E5ECE7] bg-white p-2">
                  <div className="mb-1.5 text-[10px] font-semibold text-[#4B5D51]">
                    Composición de vegetación ({stats.mode === 'original' ? 'original INEGI' : 'generalizada'}, %)
                  </div>
                  <div
                    style={{
                      height: Math.max(
                        130,
                        Math.min(10, stats.categories.length) * 26 + 24
                      ),
                    }}
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={stats.categories.slice(0, 10)}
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
                          dataKey="name"
                          width={96}
                          tick={{ fontSize: 10, fill: '#17231B' }}
                          tickFormatter={(v: string) =>
                            v.length > 15 ? `${v.slice(0, 14)}…` : v
                          }
                        />
                        <Tooltip
                          formatter={(value, _name, item) => {
                            const numVal =
                              typeof value === 'number'
                                ? value
                                : Number(value ?? 0);
                            const row = item.payload as {
                              areaHectares: number;
                              areaSqKm: number;
                              code: string;
                            };
                            return [
                              `${numVal.toFixed(2)}% (${formatMetricNumber(
                                row.areaHectares,
                                1
                              )} ha · ${formatMetricNumber(
                                row.areaSqKm,
                                2
                              )} km²)`,
                              row.code,
                            ];
                          }}
                          contentStyle={{
                            fontSize: '11px',
                            borderColor: '#D6DFD8',
                            borderRadius: 0,
                          }}
                        />
                        <Bar
                          dataKey="percentage"
                          barSize={14}
                          isAnimationActive={false}
                        >
                          {stats.categories.slice(0, 10).map((entry) => (
                            <Cell
                              key={entry.key}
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
                      <th className="px-2 py-1.5">Categoría</th>
                      <th className="px-1.5 py-1.5 text-right">ha</th>
                      <th className="px-2 py-1.5 text-right">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF1EE] bg-white">
                    {stats.categories.map((row) => (
                      <tr key={row.key}>
                        <td className="px-2 py-1.5">
                          <div className="flex items-start gap-1.5">
                            <span
                              className="mt-1 h-2.5 w-2.5 shrink-0 border border-black/20"
                              style={{ backgroundColor: row.color }}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="font-medium leading-snug text-[#17231B]">
                                {row.name}
                              </div>
                              {stats.mode === 'original' && (
                                <div className="font-mono text-[9px] text-[#6C7D72]">
                                  {row.code} · {row.condition}
                                  {row.successionPhase !== 'No aplica'
                                    ? ` · ${row.successionPhase}`
                                    : ''}
                                </div>
                              )}
                            </div>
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

              <div className="border-t border-[#E5ECE7] pt-2 text-[10px] leading-snug text-[#6C7D72]">
                <p>
                  Superficies geodésicas calculadas sobre el elipsoide WGS84
                  (Turf.js). Escala cartográfica de origen: 1:250 000 (no
                  equivalente a 10 m).
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Editable & Documented Temporal Homologation Table (Series I–VII) */
        <div className="space-y-3">
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[11px] leading-snug text-[#4B5D51] space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#17231B]">
              <Info className="h-3.5 w-3.5 text-[#1B4332]" />
              <span>Tabla de homologación editable (Series I–VII)</span>
            </div>
            <p className="text-[10px]">
              Documenta la correspondencia entre claves originales de INEGI y
              agrupaciones ecológicas mexicanas para comparaciones
              multitemporales (nunca reemplaza las categorías originales por
              clases de Dynamic World).
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                onClick={handleExportHomologationJson}
                className="inline-flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332]"
              >
                <Download className="h-3 w-3" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportHomologationCsv}
                className="inline-flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:border-[#1B4332]"
              >
                <Download className="h-3 w-3" />
                <span>CSV</span>
              </button>
              <input
                ref={homologFileRef}
                type="file"
                accept=".json"
                onChange={(e) => void handleImportHomologationFile(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => homologFileRef.current?.click()}
                className="inline-flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#17231B] hover:border-[#1B4332]"
              >
                <FileUp className="h-3 w-3" />
                <span>Importar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resetHomologationRules();
                  setHomologMsg('Tabla restablecida a valores documentados por defecto.');
                }}
                className="inline-flex items-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#7A542E] hover:border-[#7A542E]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Restablecer</span>
              </button>
            </div>
            {homologMsg && (
              <p className="text-[10px] font-medium text-[#1B4332]">
                {homologMsg}
              </p>
            )}
          </div>

          {/* Add New Homologation Rule */}
          <form
            onSubmit={handleAddRule}
            className="border border-[#D6DFD8] bg-white p-2.5 space-y-2"
          >
            <div className="text-[10px] font-semibold text-[#17231B]">
              Agregar regla de homologación
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="Clave (ej. VSa/BP)"
                className="border border-[#C6D2C9] px-1.5 py-1 font-mono text-[10px] text-[#17231B]"
              />
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nombre original INEGI"
                className="col-span-2 border border-[#C6D2C9] px-1.5 py-1 text-[10px] text-[#17231B]"
              />
            </div>
            <select
              value={newGroup}
              onChange={(e) =>
                setNewGroup(e.target.value as InegiGeneralizedGroupId)
              }
              className="w-full border border-[#C6D2C9] bg-white px-1.5 py-1 text-[10px] text-[#17231B]"
            >
              {INEGI_GENERALIZED_GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nameEs}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder="Nota de equivalencia entre Series I–VII"
              className="w-full border border-[#C6D2C9] px-1.5 py-1 text-[10px] text-[#17231B]"
            />
            <button
              type="submit"
              disabled={!newCode.trim() || !newName.trim()}
              className="flex w-full items-center justify-center gap-1 bg-[#1B4332] py-1.5 text-[11px] font-medium text-white hover:bg-[#2D6A4F] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Agregar regla</span>
            </button>
          </form>

          {/* Filter Rules */}
          <input
            type="text"
            value={homologSearch}
            onChange={(e) => setHomologSearch(e.target.value)}
            placeholder="Filtrar reglas por clave, vegetación o grupo..."
            className="w-full border border-[#C6D2C9] bg-white px-2.5 py-1.5 text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          />

          {/* Editable Rules List */}
          <div className="space-y-2">
            {filteredRules.map((rule) => {
              const grp = INEGI_GENERALIZED_GROUP_MAP[rule.generalizedGroupId];
              return (
                <div
                  key={rule.id}
                  className="border border-[#E5ECE7] bg-white p-2 space-y-1.5 text-[10px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-block border border-[#D6DFD8] bg-[#F4F6F4] px-1 py-0.5 font-mono font-semibold text-[#17231B]">
                        {rule.originalCode}
                      </span>{' '}
                      <span className="font-semibold text-[#17231B]">
                        {rule.originalName}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteHomologationRule(rule.id)}
                      title="Eliminar regla"
                      className="text-[#8A9A8F] hover:text-[#7A3519]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 border border-black/20"
                      style={{ backgroundColor: grp?.color ?? '#999' }}
                    />
                    <select
                      value={rule.generalizedGroupId}
                      onChange={(e) =>
                        updateHomologationRule(rule.id, {
                          generalizedGroupId: e.target
                            .value as InegiGeneralizedGroupId,
                        })
                      }
                      aria-label={`Grupo generalizado para ${rule.originalCode}`}
                      className="min-w-0 flex-1 border border-[#D6DFD8] bg-[#FAFBF9] px-1.5 py-0.5 text-[10px] text-[#17231B]"
                    >
                      {INEGI_GENERALIZED_GROUPS.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.nameEs}
                        </option>
                      ))}
                    </select>
                  </div>

                  <input
                    type="text"
                    value={rule.seriesEquivalenceNote}
                    onChange={(e) =>
                      updateHomologationRule(rule.id, {
                        seriesEquivalenceNote: e.target.value,
                      })
                    }
                    aria-label={`Nota temporal para ${rule.originalCode}`}
                    className="w-full border border-transparent bg-[#FAFBF9] px-1.5 py-1 text-[10px] text-[#4B5D51] focus:border-[#C6D2C9] focus:bg-white focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
