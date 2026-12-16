import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Columns2,
  Eye,
  EyeOff,
  GitCompare,
  Layers,
  Loader2,
  MapPin,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandCover } from '../../context/LandCoverContext';
import { COMMON_CROSS_PRODUCT_CLASSES } from '../../services/analysisService';
import type { ChangeMapMode } from '../../types/analysis';
import { formatMetricNumber } from '../../utils/coordinates';

const MAP_MODES: Array<{ id: ChangeMapMode; label: string }> = [
  { id: 'swipe', label: 'Deslizador' },
  { id: 'sync-dual', label: 'Sincronizados' },
  { id: 'persistence', label: 'Permanencia' },
  { id: 'loss', label: 'Pérdida' },
  { id: 'gain', label: 'Ganancia' },
  { id: 'transitions', label: 'Transiciones' },
];

export function ChangeAnalysisControls() {
  const { studyArea, setActiveModuleId, layers, toggleLayerVisibility, setLayerOpacity } =
    useGeoCover();
  const { esriMetadata } = useLandCover();
  const {
    snapshots,
    isLoadingSnapshot,
    snapshotProgressText,
    snapshotError,
    fetchEsriComparisonPair,
    fetchWorldCoverComparisonPair,
    importGeoTiffSnapshot,
    t1SnapshotId,
    setT1SnapshotId,
    t2SnapshotId,
    setT2SnapshotId,
    t1Snapshot,
    t2Snapshot,
    requiresCrossProductHomologation,
    crossProductMappings,
    updateCrossProductMapping,
    resetCrossProductMappings,
    homologationConfirmed,
    setHomologationConfirmed,
    changeResult,
    isRunningChangeWorker,
    changeError,
    runChangeAnalysis,
    changeMapMode,
    setChangeMapMode,
    focalClassCode,
    setFocalClassCode,
  } = useAnalysis();

  const availableYears = esriMetadata?.availableYears ?? [];
  const [esriYear1, setEsriYear1] = useState<number>(2017);
  const [esriYear2, setEsriYear2] = useState<number>(2024);
  const [uploadYear, setUploadYear] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effYear1 = availableYears.some((y) => y.year === esriYear1)
    ? esriYear1
    : availableYears[0]?.year ?? 2017;
  const effYear2 = availableYears.some((y) => y.year === esriYear2)
    ? esriYear2
    : availableYears[availableYears.length - 1]?.year ?? 2024;

  const changeLayer = layers.find((l) => l.id === 'change-analysis-layer');
  const busy = isLoadingSnapshot || isRunningChangeWorker;

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const yr = uploadYear.trim() ? Number(uploadYear.trim()) : null;
    await importGeoTiffSnapshot(file, Number.isFinite(yr) ? yr : null);
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Study Area Check */}
      <section className="border border-[#D6DFD8] bg-[#FAFBF9] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[#17231B]">
            Área de estudio activa
          </span>
          {!studyArea.feature && (
            <button
              type="button"
              onClick={() => setActiveModuleId('study-area')}
              className="flex items-center gap-1 text-[11px] font-medium text-[#1B4332] underline underline-offset-2"
            >
              <MapPin className="h-3 w-3" />
              <span>Definir</span>
            </button>
          )}
        </div>
        {studyArea.feature && studyArea.metrics ? (
          <div className="mt-1">
            <p className="font-medium text-[#1B4332]">{studyArea.name}</p>
            <p className="font-mono text-[11px] tabular-nums text-[#4B5D51]">
              {formatMetricNumber(studyArea.metrics.areaHectares, 2)} ha
            </p>
          </div>
        ) : (
          <p className="mt-1 text-[11px] leading-relaxed text-[#6C7D72]">
            Defina un área de estudio en el módulo 1 para alinear dos periodos y
            ejecutar la matriz de transición.
          </p>
        )}
      </section>

      {/* Recommended Same-Source Quick Pair Loaders */}
      <section className="space-y-2.5">
        <div>
          <h3 className="font-semibold text-[#17231B]">
            Comparación con misma fuente (recomendado)
          </h3>
          <p className="mt-0.5 text-[11px] leading-snug text-[#6C7D72]">
            Evita sesgos de leyenda al comparar periodos del mismo producto.
          </p>
        </div>

        {/* Esri Sentinel-2 10m Pair */}
        <div className="space-y-2 border border-[#D6DFD8] bg-white p-2.5">
          <div className="text-[11px] font-semibold text-[#1B4332]">
            Esri Sentinel-2 10 m (2017–2025)
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="esri-t1-year"
                className="mb-0.5 block text-[10px] text-[#6C7D72]"
              >
                Periodo T1 (antes)
              </label>
              <select
                id="esri-t1-year"
                value={effYear1}
                onChange={(e) => setEsriYear1(Number(e.target.value))}
                disabled={availableYears.length === 0 || busy}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y.year} value={y.year}>
                    {y.year}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="esri-t2-year"
                className="mb-0.5 block text-[10px] text-[#6C7D72]"
              >
                Periodo T2 (después)
              </label>
              <select
                id="esri-t2-year"
                value={effYear2}
                onChange={(e) => setEsriYear2(Number(e.target.value))}
                disabled={availableYears.length === 0 || busy}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y.year} value={y.year}>
                    {y.year}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={
              !studyArea.feature ||
              availableYears.length < 2 ||
              effYear1 === effYear2 ||
              busy
            }
            onClick={() => void fetchEsriComparisonPair(effYear1, effYear2)}
            className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <GitCompare className="h-3.5 w-3.5" />
            )}
            <span>Comparar Esri {effYear1} → {effYear2}</span>
          </button>
        </div>

        {/* ESA WorldCover 2020 v100 vs 2021 v200 */}
        <button
          type="button"
          disabled={!studyArea.feature || busy}
          onClick={() => void fetchWorldCoverComparisonPair()}
          className="flex w-full items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-2 text-[11px] font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Cargar par ESA WorldCover 2020 (v100) vs 2021 (v200)</span>
        </button>

        {/* Local GeoTIFF Import for Custom Pairs */}
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={1970}
            max={2100}
            placeholder="Año"
            value={uploadYear}
            onChange={(e) => setUploadYear(e.target.value)}
            aria-label="Año opcional del GeoTIFF"
            className="w-20 border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-1 items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Importar GeoTIFF (.tif)</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff"
            onChange={(e) => void handleUploadFile(e)}
            className="hidden"
          />
        </div>

        {snapshotProgressText && (
          <p className="font-mono text-[10px] text-[#1B4332]">
            {snapshotProgressText}
          </p>
        )}
      </section>

      {/* Manual Snapshot T1 & T2 Pairing (includes Dynamic World, WorldCover, Local GeoTIFFs, Esri) */}
      {snapshots.length >= 2 && (
        <section className="space-y-2.5 border-t border-[#E5ECE7] pt-3.5">
          <h3 className="font-semibold text-[#17231B]">
            Selección manual de capas cargadas ({snapshots.length})
          </h3>

          <div className="space-y-2">
            <div>
              <label
                htmlFor="manual-t1-snap"
                className="mb-0.5 block text-[10px] text-[#6C7D72]"
              >
                Capa inicial (T1)
              </label>
              <select
                id="manual-t1-snap"
                value={t1SnapshotId ?? ''}
                onChange={(e) => setT1SnapshotId(e.target.value || null)}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                <option value="">— Seleccione T1 —</option>
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="manual-t2-snap"
                className="mb-0.5 block text-[10px] text-[#6C7D72]"
              >
                Capa final (T2)
              </label>
              <select
                id="manual-t2-snap"
                value={t2SnapshotId ?? ''}
                onChange={(e) => setT2SnapshotId(e.target.value || null)}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                <option value="">— Seleccione T2 —</option>
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Mandatory Cross-Product Homologation Gate & Editable Table */}
          {requiresCrossProductHomologation && t1Snapshot && t2Snapshot && (
            <div className="space-y-2 border border-[#D9B684] bg-[#FAF7F2] p-2.5">
              <div className="flex items-start gap-1.5 text-[11px] font-semibold text-[#6E4518]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Productos distintos ({t1Snapshot.productLabel} vs{' '}
                  {t2Snapshot.productLabel})
                </span>
              </div>
              <p className="text-[10px] leading-snug text-[#6E4518]">
                Se recomienda comparar la misma fuente. Para continuar entre
                productos distintos, revise o edite la tabla de homologación
                categórica y confírmela explícitamente.
              </p>

              <div className="max-h-40 overflow-y-auto border border-[#E2C8A5] bg-white">
                <table className="w-full border-collapse text-[10px]">
                  <thead className="sticky top-0 bg-[#F4F6F4] text-[#4B5D51]">
                    <tr className="border-b border-[#D6DFD8]">
                      <th className="px-1.5 py-1 text-left">Clase origen</th>
                      <th className="px-1.5 py-1 text-left">Clase común</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF1EE]">
                    {crossProductMappings.map((row) => (
                      <tr key={`${row.sourceProduct}-${row.sourceCode}`}>
                        <td className="px-1.5 py-1 text-[#17231B]">
                          <span className="font-mono text-[9px] text-[#6C7D72]">
                            [{row.sourceCode}]
                          </span>{' '}
                          {row.sourceName}
                        </td>
                        <td className="px-1 py-1">
                          <select
                            aria-label={`Homologar ${row.sourceName}`}
                            value={row.targetCode}
                            onChange={(e) =>
                              updateCrossProductMapping(
                                row.sourceProduct,
                                row.sourceCode,
                                Number(e.target.value)
                              )
                            }
                            className="w-full border border-[#D6DFD8] bg-white px-1 py-0.5 text-[10px] text-[#17231B]"
                          >
                            {COMMON_CROSS_PRODUCT_CLASSES.map((cc) => (
                              <option key={cc.code} value={cc.code}>
                                {cc.nameEs}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 text-[10px] font-medium text-[#6E4518]">
                  <input
                    type="checkbox"
                    checked={homologationConfirmed}
                    onChange={(e) => setHomologationConfirmed(e.target.checked)}
                    className="accent-[#1B4332]"
                  />
                  <span>Confirmo homologación</span>
                </label>

                <button
                  type="button"
                  onClick={resetCrossProductMappings}
                  className="flex items-center gap-1 text-[10px] text-[#6E4518] hover:underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Restablecer</span>
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={
              !t1Snapshot ||
              !t2Snapshot ||
              t1Snapshot.id === t2Snapshot.id ||
              (requiresCrossProductHomologation && !homologationConfirmed) ||
              busy
            }
            onClick={() => void runChangeAnalysis()}
            className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-3 py-2 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isRunningChangeWorker ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>Ejecutar análisis (Web Worker)</span>
          </button>
        </section>
      )}

      {(snapshotError || changeError) && (
        <div className="flex items-start gap-2 border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[11px] text-[#6E4518]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{changeError ?? snapshotError}</span>
        </div>
      )}

      {/* Map Display Mode Switcher & Thematic Legend */}
      {changeResult && (
        <section className="space-y-2.5 border-t border-[#D6DFD8] pt-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-[#17231B]">
              Visualización cartográfica
            </h3>
            {changeLayer && (
              <button
                type="button"
                onClick={() => toggleLayerVisibility('change-analysis-layer')}
                aria-label="Alternar capa de análisis de cambios"
                className={`flex items-center gap-1 border px-2 py-0.5 text-[10px] font-medium ${
                  changeLayer.visible
                    ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                    : 'border-[#D6DFD8] bg-white text-[#6C7D72]'
                }`}
              >
                {changeLayer.visible ? (
                  <Eye className="h-3 w-3" />
                ) : (
                  <EyeOff className="h-3 w-3" />
                )}
                <span>{changeLayer.visible ? 'Visible' : 'Oculta'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {MAP_MODES.map((m) => {
              const active = changeMapMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChangeMapMode(m.id)}
                  className={`flex items-center justify-center gap-1 border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    active
                      ? 'border-[#1B4332] bg-[#1B4332] text-white'
                      : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4]'
                  }`}
                >
                  {m.id === 'swipe' && <SlidersHorizontal className="h-3 w-3" />}
                  {m.id === 'sync-dual' && <Columns2 className="h-3 w-3" />}
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {/* Focal Class Picker for Loss / Gain Maps */}
          {(changeMapMode === 'loss' || changeMapMode === 'gain') && (
            <div>
              <label
                htmlFor="change-focal-class"
                className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
              >
                Categoría objetivo ({changeMapMode === 'loss' ? 'pérdida' : 'ganancia'})
              </label>
              <select
                id="change-focal-class"
                value={focalClassCode === null ? '' : String(focalClassCode)}
                onChange={(e) =>
                  setFocalClassCode(
                    e.target.value === '' ? null : Number(e.target.value)
                  )
                }
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
              >
                <option value="">Todas las categorías (cambio general)</option>
                {changeResult.classes.map((cls) => (
                  <option key={cls.code} value={cls.code}>
                    {cls.nameEs}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Layer Opacity */}
          {changeLayer && (
            <div className="flex items-center gap-2 border border-[#E5ECE7] bg-[#FAFBF9] px-2.5 py-2">
              <span className="text-[10px] text-[#6C7D72]">Opacidad</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={changeLayer.opacity}
                onChange={(e) =>
                  setLayerOpacity(
                    'change-analysis-layer',
                    Number(e.target.value)
                  )
                }
                aria-label="Opacidad de capa de cambios"
                className="gis-slider flex-1"
              />
              <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#4B5D51]">
                {Math.round(changeLayer.opacity * 100)}%
              </span>
            </div>
          )}

          {/* Active Map Mode Legend */}
          <div className="space-y-1.5 border border-[#E5ECE7] bg-white p-2.5 text-[10px]">
            <div className="font-semibold text-[#4B5D51]">Leyenda activa</div>

            {(changeMapMode === 'swipe' || changeMapMode === 'sync-dual') && (
              <div className="grid grid-cols-1 gap-1">
                {changeResult.classes.map((cls) => (
                  <div key={cls.code} className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 border border-[#17231B]/25"
                      style={{ backgroundColor: cls.color }}
                    />
                    <span className="truncate text-[#17231B]">{cls.nameEs}</span>
                  </div>
                ))}
              </div>
            )}

            {changeMapMode === 'persistence' && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 bg-[#2D6A4F]" />
                  <span>Permanencia (sin cambio de clase)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 bg-[#C4281B]" />
                  <span>Cambio (transición entre clases)</span>
                </div>
              </div>
            )}

            {changeMapMode === 'loss' && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 bg-[#C4281B]" />
                  <span>Pérdida bruta (presente en T1, ausente en T2)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 bg-[#2D6A4F]" />
                  <span>Persistencia de la categoría seleccionada</span>
                </div>
              </div>
            )}

            {changeMapMode === 'gain' && (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 bg-[#1D6FA5]" />
                  <span>Ganancia bruta (ausente en T1, presente en T2)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 bg-[#2D6A4F]" />
                  <span>Persistencia de la categoría seleccionada</span>
                </div>
              </div>
            )}

            {changeMapMode === 'transitions' && (
              <div className="space-y-1">
                {changeResult.topTransitionLegend.map((tr) => (
                  <div key={tr.id} className="flex items-center justify-between gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0"
                        style={{ backgroundColor: tr.color }}
                      />
                      <span className="truncate text-[#17231B]">{tr.label}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[9px] tabular-nums text-[#6C7D72]">
                      {formatMetricNumber(tr.areaHa, 1)} ha
                    </span>
                  </div>
                ))}
                <div className="flex items-center gap-1.5 text-[#6C7D72]">
                  <span className="h-2.5 w-2.5 bg-[#E0E8E2]" />
                  <span>Permanencia (sin transición)</span>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
