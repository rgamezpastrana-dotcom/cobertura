import { useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  DownloadCloud,
  Loader2,
  MapPin,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useLandCover } from '../../context/LandCoverContext';
import { formatMetricNumber } from '../../utils/coordinates';

export function TerritorialStatsControls() {
  const { studyArea, setActiveModuleId } = useGeoCover();
  const { esriMetadata, esriMetadataLoading, reloadEsriMetadata } = useLandCover();
  const {
    statsSourceOptions,
    selectedStatsSourceId,
    setSelectedStatsSourceId,
    isLoadingSnapshot,
    snapshotProgressText,
    snapshotError,
    fetchEsriSnapshotForYear,
    importGeoTiffSnapshot,
  } = useAnalysis();

  const availableYears = esriMetadata?.availableYears ?? [];
  const defaultYear =
    availableYears[availableYears.length - 1]?.year ?? 2024;
  const [selectedEsriYear, setSelectedEsriYear] = useState<number>(defaultYear);
  const [uploadYearHint, setUploadYearHint] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveEsriYear = availableYears.some((y) => y.year === selectedEsriYear)
    ? selectedEsriYear
    : availableYears[availableYears.length - 1]?.year ?? selectedEsriYear;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const yr = uploadYearHint.trim() ? Number(uploadYearHint.trim()) : null;
    await importGeoTiffSnapshot(file, Number.isFinite(yr) ? yr : null);
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Study Area Prerequisite */}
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
          <div className="mt-1.5 space-y-0.5">
            <p className="font-medium text-[#1B4332]">{studyArea.name}</p>
            <p className="font-mono text-[11px] tabular-nums text-[#4B5D51]">
              {formatMetricNumber(studyArea.metrics.areaHectares, 2)} ha ·{' '}
              {formatMetricNumber(studyArea.metrics.areaSqKm, 3)} km²
            </p>
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] leading-relaxed text-[#6C7D72]">
            Defina primero un polígono en el módulo 1 para calcular estadísticas
            territoriales exactas y reportar áreas sin datos.
          </p>
        )}
      </section>

      {/* Active Source Selector */}
      <section className="space-y-2">
        <label
          htmlFor="m5-source-select"
          className="block font-semibold text-[#17231B]"
        >
          Fuente cartográfica analizada
        </label>

        {statsSourceOptions.length > 0 ? (
          <select
            id="m5-source-select"
            value={selectedStatsSourceId ?? ''}
            onChange={(e) => setSelectedStatsSourceId(e.target.value || null)}
            className="w-full border border-[#D6DFD8] bg-white px-2.5 py-2 text-xs text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          >
            {statsSourceOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : (
          <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-2.5 text-[11px] text-[#4B5D51]">
            Aún no hay capas categóricas cargadas en memoria. Recupere un año de
            Esri Sentinel-2 abajo o cargue datos en los módulos 2, 3 o 4.
          </div>
        )}
      </section>

      {/* Direct Esri Sentinel-2 10m Raw GeoTIFF Loader */}
      <section className="space-y-2 border-t border-[#E5ECE7] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-[#17231B]">
            Cálculo directo: Esri Sentinel-2 10 m
          </h3>
          {!esriMetadata && !esriMetadataLoading && (
            <button
              type="button"
              onClick={() => void reloadEsriMetadata()}
              className="flex items-center gap-1 text-[11px] text-[#1B4332] hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Catálogo</span>
            </button>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-[#4B5D51]">
          Recupera el ráster categórico oficial (uint8, vecino más cercano)
          recortado al área de estudio y calcula superficies geodésicas por clase.
        </p>

        <div className="flex items-center gap-2">
          <select
            aria-label="Año de Esri Sentinel-2 para estadísticas"
            value={effectiveEsriYear}
            onChange={(e) => setSelectedEsriYear(Number(e.target.value))}
            disabled={availableYears.length === 0 || isLoadingSnapshot}
            className="w-24 border border-[#D6DFD8] bg-white px-2 py-2 font-mono text-xs tabular-nums text-[#17231B] focus:border-[#1B4332] focus:outline-none disabled:bg-[#F4F6F4]"
          >
            {availableYears.length > 0 ? (
              availableYears.map((y) => (
                <option key={y.year} value={y.year}>
                  {y.year}
                </option>
              ))
            ) : (
              <option value={effectiveEsriYear}>
                {esriMetadataLoading ? '…' : 'N/D'}
              </option>
            )}
          </select>

          <button
            type="button"
            disabled={
              !studyArea.feature ||
              availableYears.length === 0 ||
              isLoadingSnapshot
            }
            onClick={() => void fetchEsriSnapshotForYear(effectiveEsriYear)}
            className="flex flex-1 items-center justify-center gap-1.5 bg-[#1B4332] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoadingSnapshot ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="h-3.5 w-3.5" />
            )}
            <span>Calcular estadísticas</span>
          </button>
        </div>

        {snapshotProgressText && (
          <p className="font-mono text-[10px] text-[#1B4332]">
            {snapshotProgressText}
          </p>
        )}
      </section>

      {/* Import Local Categorical GeoTIFF */}
      <section className="space-y-2 border-t border-[#E5ECE7] pt-3.5">
        <h3 className="font-semibold text-[#17231B]">
          Importar GeoTIFF categórico local
        </h3>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={1970}
            max={2100}
            placeholder="Año (opc.)"
            value={uploadYearHint}
            onChange={(e) => setUploadYearHint(e.target.value)}
            aria-label="Año de referencia opcional del GeoTIFF"
            className="w-24 border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-xs tabular-nums text-[#17231B] focus:border-[#1B4332] focus:outline-none"
          />
          <button
            type="button"
            disabled={isLoadingSnapshot}
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-1 items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4] hover:text-[#1B4332] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Cargar .tif / .tiff</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
        </div>
      </section>

      {snapshotError && (
        <div className="flex items-start gap-2 border border-[#E2C8A5] bg-[#FAF7F2] p-2.5 text-[11px] text-[#6E4518]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{snapshotError}</span>
        </div>
      )}

      {/* Scientific Methodological Note */}
      <section className="border-t border-[#E5ECE7] pt-3 text-[11px] leading-relaxed text-[#6C7D72]">
        <div className="mb-1 flex items-center gap-1.5 font-semibold text-[#4B5D51]">
          <BarChart3 className="h-3.5 w-3.5 text-[#1B4332]" />
          <span>Criterio métrico</span>
        </div>
        <p>
          Las superficies se calculan por área geodésica real de píxel sobre el
          elipsoide WGS84 (R²·Δλ·|sen φ₁ − sen φ₂|) y se reportan por separado el
          porcentaje sobre el área total del AOI y sobre la superficie con datos
          válidos.
        </p>
      </section>
    </div>
  );
}
