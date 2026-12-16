import { useRef, useState } from 'react';
import {
  AlertTriangle,
  DownloadCloud,
  Eye,
  EyeOff,
  FileUp,
  GitCompare,
  Grid2x2,
  Loader2,
  MapPin,
  Play,
  Square,
} from 'lucide-react';
import {
  CONNECTANCE_THRESHOLD_OPTIONS_M,
  EDGE_DISTANCE_OPTIONS_M,
  LANDSCAPE_LIMITS,
} from '../../config/landscapeMetrics';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandscape } from '../../context/LandscapeContext';
import type { LandscapeMapMode } from '../../types/landscape';

const ESRI_QUICK_YEARS = [2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017];

export function LandscapeEcologyControls() {
  const {
    studyArea,
    setActiveModuleId,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
  } = useGeoCover();

  const {
    isLoadingSnapshot,
    snapshotProgressText,
    snapshotError,
    fetchEsriSnapshotForYear,
    fetchEsriComparisonPair,
    fetchWorldCoverComparisonPair,
    importGeoTiffSnapshot,
  } = useAnalysis();

  const {
    availableSnapshots,
    selectedSnapshotId,
    setSelectedSnapshotId,
    selectedSnapshot,
    selectedHabitatCodes,
    toggleHabitatCode,
    setHabitatCodes,
    connectivity,
    setConnectivity,
    edgeDistanceM,
    setEdgeDistanceM,
    connectanceThresholdM,
    setConnectanceThresholdM,
    mapMode,
    setMapMode,
    isRunning,
    progressStage,
    errorMessage,
    runSingleAnalysis,
    cancelAnalysis,
    activeResult,
    compareT1SnapshotId,
    setCompareT1SnapshotId,
    compareT2SnapshotId,
    setCompareT2SnapshotId,
    comparisonResult,
    displayComparePeriod,
    setDisplayComparePeriod,
    runPeriodComparison,
    clearComparison,
  } = useLandscape();

  const [quickYear, setQuickYear] = useState<number>(2024);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const landscapeLayer = layers.find((l) => l.id === 'landscape-ecology-layer');

  const handleLocalGeoTiff = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await importGeoTiffSnapshot(file, null);
    e.target.value = '';
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Study Area Prerequisite */}
      {!studyArea.feature ? (
        <div className="border border-[#E2C8A5] bg-[#FAF7F2] p-3 text-[#6E4518]">
          <div className="flex items-center gap-1.5 font-semibold">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span>Área de estudio requerida</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug">
            Defina primero un polígono, rectángulo o buffer en el módulo 1 para
            analizar parches, bordes, áreas núcleo y fragmentación sobre datos
            reales.
          </p>
          <button
            type="button"
            onClick={() => setActiveModuleId('study-area')}
            className="mt-2 w-full border border-[#1B4332] bg-[#1B4332] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#2D6A4F]"
          >
            Ir al módulo 1 · Área de estudio
          </button>
        </div>
      ) : (
        <div className="border border-[#D6DFD8] bg-[#FAFBF9] px-2.5 py-2">
          <div className="text-[10px] font-medium text-[#6C7D72]">
            Área de estudio activa
          </div>
          <div className="mt-0.5 truncate font-semibold text-[#17231B]">
            {studyArea.name}
          </div>
          {studyArea.metrics && (
            <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#4B5D51]">
              {studyArea.metrics.areaHectares.toLocaleString('es-MX', {
                maximumFractionDigits: 1,
              })}{' '}
              ha · {studyArea.metrics.areaSqKm.toFixed(2)} km²
            </div>
          )}
        </div>
      )}

      {/* Categorical Raster Input Selector + Real Data Fetchers */}
      <section className="space-y-2">
        <div className="text-[11px] font-semibold text-[#4B5D51]">
          1. Capa categórica base
        </div>

        {availableSnapshots.length > 0 ? (
          <select
            aria-label="Seleccionar capa categórica para ecología del paisaje"
            value={selectedSnapshotId ?? ''}
            onChange={(e) => setSelectedSnapshotId(e.target.value || null)}
            className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 text-[11px] text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          >
            {availableSnapshots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} ({s.width}×{s.height})
              </option>
            ))}
          </select>
        ) : (
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[11px] leading-snug text-[#4B5D51]">
            Cargue una capa categórica real (Esri Sentinel-2 10 m, ESA
            WorldCover, Dynamic World, INEGI USyV o GeoTIFF local) para iniciar.
          </div>
        )}

        {/* Quick real-data acquisition buttons */}
        <div className="space-y-1.5 border border-[#E5ECE7] bg-[#FAFBF9] p-2">
          <div className="text-[10px] font-medium text-[#4B5D51]">
            Cargar datos reales para el área activa
          </div>
          <div className="flex gap-1.5">
            <select
              aria-label="Año Esri Sentinel-2"
              value={quickYear}
              onChange={(e) => setQuickYear(Number(e.target.value))}
              className="w-20 border border-[#D6DFD8] bg-white px-1.5 py-1 font-mono text-[11px] text-[#17231B]"
            >
              {ESRI_QUICK_YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!studyArea.feature || isLoadingSnapshot}
              onClick={() => fetchEsriSnapshotForYear(quickYear)}
              className="flex flex-1 items-center justify-center gap-1 border border-[#1B4332] bg-white px-2 py-1 text-[10px] font-medium text-[#1B4332] hover:bg-[#E6F0EA] disabled:opacity-50"
            >
              {isLoadingSnapshot ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <DownloadCloud className="h-3 w-3" />
              )}
              <span>Esri S2 10m ({quickYear})</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!studyArea.feature || isLoadingSnapshot}
              onClick={() => fetchEsriComparisonPair(2017, 2024)}
              className="border border-[#D6DFD8] bg-white px-1.5 py-1 text-[10px] font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] disabled:opacity-50"
            >
              Par Esri 2017 vs 2024
            </button>
            <button
              type="button"
              disabled={!studyArea.feature || isLoadingSnapshot}
              onClick={fetchWorldCoverComparisonPair}
              className="border border-[#D6DFD8] bg-white px-1.5 py-1 text-[10px] font-medium text-[#17231B] hover:border-[#1B4332] hover:bg-[#F2F7F4] disabled:opacity-50"
            >
              ESA WC 2020 vs 2021
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff,image/tiff"
            onChange={handleLocalGeoTiff}
            className="hidden"
          />
          <button
            type="button"
            disabled={isLoadingSnapshot}
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-1 border border-[#D6DFD8] bg-white px-2 py-1 text-[10px] font-medium text-[#4B5D51] hover:border-[#1B4332] hover:text-[#17231B] disabled:opacity-50"
          >
            <FileUp className="h-3 w-3" />
            <span>Importar GeoTIFF categórico local</span>
          </button>

          {snapshotProgressText && (
            <div className="flex items-center gap-1.5 text-[10px] text-[#1B4332]">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span>{snapshotProgressText}</span>
            </div>
          )}
          {snapshotError && (
            <div className="text-[10px] text-[#7A3519]">{snapshotError}</div>
          )}
        </div>
      </section>

      {/* Habitat Category Multi-Selector */}
      {selectedSnapshot && (
        <section className="space-y-2 border-t border-[#EDF1EE] pt-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#4B5D51]">
              2. Hábitat de interés (1 o más clases)
            </span>
            <span className="font-mono text-[10px] text-[#6C7D72]">
              {selectedHabitatCodes.length} sel.
            </span>
          </div>

          <div className="gis-scroll max-h-36 space-y-1 overflow-y-auto border border-[#E5ECE7] bg-[#FAFBF9] p-1.5">
            {selectedSnapshot.classes.map((cls) => {
              const checked = selectedHabitatCodes.includes(cls.code);
              return (
                <label
                  key={cls.code}
                  className={`flex cursor-pointer items-center gap-2 px-1.5 py-1 text-[11px] transition-colors ${
                    checked
                      ? 'bg-[#E6F0EA] font-medium text-[#1B4332]'
                      : 'text-[#17231B] hover:bg-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleHabitatCode(cls.code)}
                    className="accent-[#1B4332]"
                  />
                  <span
                    className="h-2.5 w-2.5 shrink-0 border border-black/15"
                    style={{ backgroundColor: cls.color }}
                  />
                  <span className="min-w-0 flex-1 truncate">{cls.nameEs}</span>
                  <span className="font-mono text-[9px] text-[#6C7D72]">
                    {cls.code}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex justify-end gap-2 text-[10px]">
            <button
              type="button"
              onClick={() =>
                setHabitatCodes(selectedSnapshot.classes.map((c) => c.code))
              }
              className="text-[#4B5D51] underline hover:text-[#1B4332]"
            >
              Todas
            </button>
            <button
              type="button"
              onClick={() => setHabitatCodes([])}
              className="text-[#6C7D72] underline hover:text-[#7A3519]"
            >
              Limpiar
            </button>
          </div>
        </section>
      )}

      {/* Structural Parameters: Connectivity (4/8), Edge Depth (10–500 m), Connectance Threshold */}
      <section className="space-y-3 border-t border-[#EDF1EE] pt-3">
        <div className="text-[11px] font-semibold text-[#4B5D51]">
          3. Parámetros de fragmentación
        </div>

        {/* 4 vs 8 neighbor connectivity */}
        <div>
          <div className="mb-1 text-[10px] font-medium text-[#4B5D51]">
            Conectividad de componentes conectados
          </div>
          <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1">
            <button
              type="button"
              onClick={() => setConnectivity(4)}
              className={`px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                connectivity === 4
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              4 vecinos (ortogonal)
            </button>
            <button
              type="button"
              onClick={() => setConnectivity(8)}
              className={`px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                connectivity === 8
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              8 vecinos (diagonal)
            </button>
          </div>
        </div>

        {/* Edge-effect distances: 10, 30, 50, 100, 200, 500 m */}
        <div>
          <div className="mb-1 flex items-baseline justify-between text-[10px]">
            <span className="font-medium text-[#4B5D51]">
              Distancia de efecto de borde
            </span>
            <span className="font-mono text-[#1B4332]">{edgeDistanceM} m</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {EDGE_DISTANCE_OPTIONS_M.map((dist) => (
              <button
                key={dist}
                type="button"
                onClick={() => setEdgeDistanceM(dist)}
                className={`border px-1.5 py-1.5 font-mono text-[11px] tabular-nums transition-colors ${
                  edgeDistanceM === dist
                    ? 'border-[#1B4332] bg-[#E6F0EA] font-semibold text-[#1B4332]'
                    : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#9EB0A3]'
                }`}
              >
                {dist} m
              </button>
            ))}
          </div>
        </div>

        {/* Structural connectance threshold */}
        <div>
          <label
            htmlFor="le-connect-threshold"
            className="mb-1 block text-[10px] font-medium text-[#4B5D51]"
          >
            Umbral de conectividad estructural (CONNECT)
          </label>
          <select
            id="le-connect-threshold"
            value={connectanceThresholdM}
            onChange={(e) => setConnectanceThresholdM(Number(e.target.value))}
            className="w-full border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B]"
          >
            {CONNECTANCE_THRESHOLD_OPTIONS_M.map((d) => (
              <option key={d} value={d}>
                ≤ {d} m entre bordes de parches
              </option>
            ))}
          </select>
        </div>

        {/* Primary Web Worker Run / Cancel Controls */}
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={
              !selectedSnapshot ||
              selectedHabitatCodes.length === 0 ||
              isRunning
            }
            onClick={runSingleAnalysis}
            className="flex flex-1 items-center justify-center gap-1.5 border border-[#1B4332] bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
          >
            {isRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>Calcular métricas en Worker</span>
          </button>

          {isRunning && (
            <button
              type="button"
              onClick={cancelAnalysis}
              aria-label="Cancelar procesamiento"
              className="flex items-center justify-center border border-[#D8B4A0] bg-[#FAF3EE] px-2.5 py-2 text-[#7A3519] hover:bg-[#F2DFD3]"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <p className="text-[10px] leading-snug text-[#6C7D72]">
          Ejecución asíncrona en Web Worker con límite de cuadrícula{' '}
          <span className="font-mono">
            {LANDSCAPE_LIMITS.maxWorkingDimension}×
            {LANDSCAPE_LIMITS.maxWorkingDimension}
          </span>{' '}
          px para evitar el bloqueo del navegador.
        </p>
      </section>

      {/* Progress / Error Feedback */}
      {progressStage && (
        <div className="flex items-center gap-2 border border-[#C9DBD0] bg-[#F2F7F4] px-2.5 py-2 text-[11px] text-[#1B4332]">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span className="leading-snug">{progressStage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-start gap-2 border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] text-[#7A3519]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="leading-snug">{errorMessage}</span>
        </div>
      )}

      {/* 4 Thematic Cartographic Maps + Layer Visibility / Opacity */}
      {activeResult && (
        <section className="space-y-2.5 border-t border-[#EDF1EE] pt-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4B5D51]">
            <Grid2x2 className="h-3.5 w-3.5 text-[#1B4332]" />
            <span>4. Cartografía estructural en visor</span>
          </div>

          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'patches', label: 'Parches' },
                { id: 'edges', label: 'Bordes' },
                { id: 'core', label: 'Áreas núcleo' },
                { id: 'isolation', label: 'Aislamiento (ENN)' },
              ] as Array<{ id: LandscapeMapMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMapMode(opt.id)}
                className={`border px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  mapMode === opt.id
                    ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                    : 'border-[#D6DFD8] bg-white text-[#17231B] hover:border-[#9EB0A3]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {landscapeLayer && (
            <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#17231B]">
                  Capa en visor
                </span>
                <button
                  type="button"
                  onClick={() =>
                    toggleLayerVisibility('landscape-ecology-layer')
                  }
                  className={`flex h-6 w-6 items-center justify-center border ${
                    landscapeLayer.visible
                      ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                      : 'border-[#D6DFD8] bg-white text-[#6C7D72]'
                  }`}
                  aria-label={
                    landscapeLayer.visible
                      ? 'Ocultar capa de ecología del paisaje'
                      : 'Mostrar capa de ecología del paisaje'
                  }
                >
                  {landscapeLayer.visible ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[10px] text-[#6C7D72]">Opacidad</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={landscapeLayer.opacity}
                  disabled={!landscapeLayer.visible}
                  onChange={(e) =>
                    setLayerOpacity(
                      'landscape-ecology-layer',
                      Number(e.target.value)
                    )
                  }
                  aria-label="Opacidad de la capa de ecología del paisaje"
                  className="gis-slider flex-1 disabled:opacity-40"
                />
                <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#4B5D51]">
                  {Math.round(landscapeLayer.opacity * 100)}%
                </span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Two-Period Landscape Comparison Controls */}
      {availableSnapshots.length >= 2 && (
        <section className="space-y-2 border-t border-[#EDF1EE] pt-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-[11px] font-semibold text-[#4B5D51]">
              <GitCompare className="h-3.5 w-3.5 text-[#1B4332]" />
              <span>5. Comparar dos periodos</span>
            </span>
            {comparisonResult && (
              <button
                type="button"
                onClick={clearComparison}
                className="text-[10px] text-[#6C7D72] underline hover:text-[#7A3519]"
              >
                Limpiar
              </button>
            )}
          </div>

          <div className="space-y-1.5 border border-[#E5ECE7] bg-[#FAFBF9] p-2">
            <div>
              <label
                htmlFor="le-cmp-t1"
                className="mb-0.5 block text-[10px] text-[#6C7D72]"
              >
                Periodo inicial (T1)
              </label>
              <select
                id="le-cmp-t1"
                value={compareT1SnapshotId ?? ''}
                onChange={(e) => setCompareT1SnapshotId(e.target.value || null)}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1 text-[11px] text-[#17231B]"
              >
                {availableSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="le-cmp-t2"
                className="mb-0.5 block text-[10px] text-[#6C7D72]"
              >
                Periodo posterior (T2)
              </label>
              <select
                id="le-cmp-t2"
                value={compareT2SnapshotId ?? ''}
                onChange={(e) => setCompareT2SnapshotId(e.target.value || null)}
                className="w-full border border-[#D6DFD8] bg-white px-2 py-1 text-[11px] text-[#17231B]"
              >
                {availableSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={
                isRunning ||
                !compareT1SnapshotId ||
                !compareT2SnapshotId ||
                compareT1SnapshotId === compareT2SnapshotId ||
                selectedHabitatCodes.length === 0
              }
              onClick={runPeriodComparison}
              className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-1.5 text-[11px] font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white disabled:opacity-50"
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span>Comparar T1 vs T2</span>
            </button>

            {comparisonResult && (
              <div className="pt-1">
                <div className="mb-1 text-[10px] text-[#4B5D51]">
                  Mapa visible en visor:
                </div>
                <div className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-0.5">
                  <button
                    type="button"
                    onClick={() => setDisplayComparePeriod('t1')}
                    className={`px-2 py-1 text-[10px] font-medium ${
                      displayComparePeriod === 't1'
                        ? 'bg-white text-[#1B4332]'
                        : 'text-[#4B5D51]'
                    }`}
                  >
                    T1 ({comparisonResult.t1.dateLabel})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayComparePeriod('t2')}
                    className={`px-2 py-1 text-[10px] font-medium ${
                      displayComparePeriod === 't2'
                        ? 'bg-white text-[#1B4332]'
                        : 'text-[#4B5D51]'
                    }`}
                  >
                    T2 ({comparisonResult.t2.dateLabel})
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
