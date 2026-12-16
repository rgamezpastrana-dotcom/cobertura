import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  FileUp,
  Layers,
  Loader2,
  MapPin,
} from 'lucide-react';
import { useGeoCover } from '../../../context/GeoCoverContext';
import type { ImportedFeatureOption, StudyAreaSource } from '../../../types/geospatial';
import { formatMetricNumber } from '../../../utils/coordinates';
import { combinePolygonsToMultiPolygon } from '../../../utils/geometry';
import { importVectorFile } from '../../../utils/importers';

interface PendingMultiImport {
  source: StudyAreaSource;
  fileName: string;
  crsDetected: string;
  wasReprojected: boolean;
  features: ImportedFeatureOption[];
}

export function VectorImportTool({
  onSwitchToBuffer,
}: {
  onSwitchToBuffer: () => void;
}) {
  const { setStudyAreaGeometry, setAnchorPoint } = useGeoCover();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [pendingMulti, setPendingMulti] = useState<PendingMultiImport | null>(null);
  const [featureFilter, setFeatureFilter] = useState('');

  const processFile = async (file: File) => {
    setIsLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setPendingMulti(null);
    setFeatureFilter('');

    const result = await importVectorFile(file);
    setIsLoading(false);

    if ('error' in result) {
      setErrorMsg(result.error);
      return;
    }

    if (result.features.length === 0 && result.pointAnchor) {
      setAnchorPoint(
        {
          lat: result.pointAnchor.lat,
          lng: result.pointAnchor.lng,
          label: result.pointAnchor.label,
          source: 'imported-point',
        },
        true
      );
      setStatusMsg(
        `Se cargó el punto "${result.pointAnchor.label}" (${result.crsDetected}). Puede generar un buffer circular alrededor de este punto.`
      );
      return;
    }

    if (result.features.length === 1) {
      const only = result.features[0];
      const applied = setStudyAreaGeometry(only.feature, {
        name: only.name,
        source: result.source,
        crsDetected: result.crsDetected,
        wasReprojected: result.wasReprojected,
        sourceAttribution: `Archivo local (${result.fileName})`,
        autoCenter: true,
      });

      if (!applied.ok) {
        setErrorMsg(applied.error);
        return;
      }

      setStatusMsg(
        `Archivo validado y cargado: ${only.name} (${result.crsDetected}).`
      );
      return;
    }

    // Multiple polygons found: let user choose a specific entity or merge all
    setPendingMulti({
      source: result.source,
      fileName: result.fileName,
      crsDetected: result.crsDetected,
      wasReprojected: result.wasReprojected,
      features: result.features,
    });
  };

  const handleInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processFile(file);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSelectFeature = (opt: ImportedFeatureOption) => {
    if (!pendingMulti) return;
    setErrorMsg(null);
    const applied = setStudyAreaGeometry(opt.feature, {
      name: opt.name,
      source: pendingMulti.source,
      crsDetected: pendingMulti.crsDetected,
      wasReprojected: pendingMulti.wasReprojected,
      sourceAttribution: `Archivo local (${pendingMulti.fileName})`,
      autoCenter: true,
    });

    if (!applied.ok) {
      setErrorMsg(applied.error);
      return;
    }

    setStatusMsg(`Entidad seleccionada: ${opt.name} (${pendingMulti.crsDetected}).`);
  };

  const handleCombineAll = () => {
    if (!pendingMulti || pendingMulti.features.length === 0) return;
    setErrorMsg(null);
    const baseName = pendingMulti.fileName.replace(/\.(geojson|json|kml|zip)$/i, '');
    const combined = combinePolygonsToMultiPolygon(
      pendingMulti.features.map((f) => f.feature),
      `${baseName} (${pendingMulti.features.length} polígonos)`
    );

    const applied = setStudyAreaGeometry(combined, {
      name: `${baseName} (${pendingMulti.features.length} polígonos)`,
      source: pendingMulti.source,
      crsDetected: pendingMulti.crsDetected,
      wasReprojected: pendingMulti.wasReprojected,
      sourceAttribution: `Archivo local (${pendingMulti.fileName})`,
      autoCenter: true,
    });

    if (!applied.ok) {
      setErrorMsg(applied.error);
      return;
    }

    setStatusMsg(
      `Se integraron ${pendingMulti.features.length} polígonos en un MultiPolygon válido.`
    );
  };

  const filteredFeatures = pendingMulti
    ? pendingMulti.features.filter((f) =>
        f.name.toLowerCase().includes(featureFilter.trim().toLowerCase())
      )
    : [];

  return (
    <div className="space-y-3.5">
      <div>
        <h4 className="text-[11px] font-semibold text-[#4B5D51]">
          Importación vectorial validada
        </h4>
        <p className="mt-1 text-[11px] leading-relaxed text-[#6C7D72]">
          Admite archivos <strong>GeoJSON</strong> (.geojson, .json),{' '}
          <strong>KML</strong> (.kml) y <strong>Shapefile comprimido</strong>{' '}
          (.zip con .shp, .dbf, .shx y .prj). Máximo 25 MB.
        </p>
      </div>

      {/* File Dropzone / Picker */}
      <div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".geojson,.json,.kml,.zip,application/geo+json,application/json,application/vnd.google-earth.kml+xml,application/zip"
          onChange={handleInputChange}
          className="hidden"
          id="geocover-vector-upload"
        />

        <button
          type="button"
          disabled={isLoading}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full flex-col items-center justify-center gap-1.5 border border-dashed border-[#9EB0A3] bg-[#FAFBF9] px-3 py-4 text-center transition-colors hover:border-[#1B4332] hover:bg-[#E6F0EA] disabled:cursor-wait disabled:opacity-60"
        >
          {isLoading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin text-[#1B4332]" />
              <span className="text-xs font-medium text-[#1B4332]">
                Validando geometría y sistema de coordenadas...
              </span>
            </>
          ) : (
            <>
              <FileUp className="h-5 w-5 text-[#1B4332]" />
              <span className="text-xs font-semibold text-[#1B4332]">
                Seleccionar GeoJSON, KML o Shapefile ZIP
              </span>
              <span className="text-[10px] text-[#6C7D72]">
                Reproyección automática a WGS84 si el ZIP incluye archivo .prj
              </span>
            </>
          )}
        </button>
      </div>

      {/* Validation Error */}
      {errorMsg && (
        <div
          role="alert"
          className="border border-[#D8B4A0] bg-[#FAF3EE] p-2.5 text-[11px] leading-relaxed text-[#7A3519]"
        >
          {errorMsg}
        </div>
      )}

      {/* Success Status */}
      {statusMsg && !errorMsg && (
        <div className="space-y-2 border border-[#C9DBD0] bg-[#F2F7F4] p-2.5 text-[11px] text-[#1B4332]">
          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="leading-snug">{statusMsg}</span>
          </div>
          {statusMsg.includes('buffer circular') && (
            <button
              type="button"
              onClick={onSwitchToBuffer}
              className="flex w-full items-center justify-center gap-1.5 bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#2D6A4F]"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>Crear buffer circular desde este punto</span>
            </button>
          )}
        </div>
      )}

      {/* Multi-Feature Picker (ideal for Municipalities, ANP, or Watershed Shapefiles) */}
      {pendingMulti && (
        <div className="space-y-2 border border-[#D6DFD8] bg-white p-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#17231B]">
              {pendingMulti.features.length} polígonos detectados
            </span>
            <span className="truncate font-mono text-[10px] text-[#6C7D72]">
              {pendingMulti.crsDetected}
            </span>
          </div>

          {pendingMulti.features.length > 5 && (
            <input
              type="text"
              value={featureFilter}
              onChange={(e) => setFeatureFilter(e.target.value)}
              placeholder="Filtrar entidad por nombre..."
              className="w-full border border-[#D6DFD8] px-2 py-1 text-xs text-[#17231B] placeholder:text-[#8E9E93] focus:border-[#1B4332] focus:outline-none"
            />
          )}

          <ul className="gis-scroll max-h-40 divide-y divide-[#EDF1EE] overflow-y-auto border border-[#EDF1EE]">
            {filteredFeatures.slice(0, 80).map((opt) => (
              <li key={opt.id}>
                <button
                  type="button"
                  onClick={() => handleSelectFeature(opt)}
                  className="flex w-full items-baseline justify-between gap-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-[#F2F7F4]"
                >
                  <span className="truncate font-medium text-[#17231B]">
                    {opt.name}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#6C7D72]">
                    {formatMetricNumber(opt.areaSqKm, 1)} km²
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={handleCombineAll}
            className="flex w-full items-center justify-center gap-1.5 border border-[#1B4332] bg-[#E6F0EA] px-2.5 py-1.5 text-xs font-medium text-[#1B4332] transition-colors hover:bg-[#1B4332] hover:text-white"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Usar todos ({pendingMulti.features.length}) combinados</span>
          </button>
        </div>
      )}
    </div>
  );
}
