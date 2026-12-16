import React, { useRef, useState } from 'react';
import {
  FileUp,
  Globe,
  Info,
  Loader2,
  Search,
} from 'lucide-react';
import { useGeoCover } from '../../../context/GeoCoverContext';
import type {
  BoundaryCandidate,
  ImportedFeatureOption,
} from '../../../types/geospatial';
import { formatMetricNumber } from '../../../utils/coordinates';
import {
  fetchRemoteGeoJsonEndpoint,
  searchVerifiedBoundaries,
} from '../../../utils/geocoding';

type UnitCategory = 'municipio' | 'anp' | 'cuenca' | 'subcuenca';

const QUICK_EXAMPLES: Record<'municipio' | 'anp', string[]> = {
  municipio: ['Calakmul', 'Oaxaca de Juárez', 'Xalapa', 'Mérida'],
  anp: [
    'Reserva de la Biosfera Calakmul',
    'Reserva de la Biosfera Sian Ka\'an',
    'Parque Nacional Pico de Orizaba',
    'Reserva de la Biosfera Mariposa Monarca',
  ],
};

export function VerifiedBoundariesTool({
  onSwitchToImport,
}: {
  onSwitchToImport: () => void;
}) {
  const { setStudyAreaGeometry } = useGeoCover();

  const [category, setCategory] = useState<UnitCategory>('municipio');
  const [query, setQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<BoundaryCandidate[]>([]);
  const [hasSearched, setHasSearched] = useState(false);

  // Verified remote GeoJSON / WFS / ArcGIS REST endpoint for Cuencas / Subcuencas
  const [endpointUrl, setEndpointUrl] = useState('');
  const [remoteOptions, setRemoteOptions] = useState<ImportedFeatureOption[]>([]);
  const [remoteFilter, setRemoteFilter] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const handleCategoryChange = (next: UnitCategory) => {
    abortRef.current?.abort();
    setCategory(next);
    setQuery('');
    setResults([]);
    setRemoteOptions([]);
    setErrorMsg(null);
    setHasSearched(false);
  };

  const runBoundarySearch = async (searchTerm: string) => {
    if (category !== 'municipio' && category !== 'anp') return;
    const trimmed = searchTerm.trim();
    if (trimmed.length < 2) {
      setErrorMsg('Ingrese al menos 2 caracteres para buscar la unidad territorial.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setErrorMsg(null);
    setHasSearched(false);

    try {
      const found = await searchVerifiedBoundaries(
        category,
        trimmed,
        controller.signal
      );
      setResults(found);
      setHasSearched(true);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No fue posible consultar los límites territoriales.'
      );
      setResults([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleBoundarySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runBoundarySearch(query);
  };

  const handleSelectBoundary = (item: BoundaryCandidate) => {
    setErrorMsg(null);
    const applied = setStudyAreaGeometry(item.feature, {
      name: item.name,
      source: 'verified-boundary',
      crsDetected: 'EPSG:4326 (WGS84)',
      sourceAttribution: item.attribution,
      autoCenter: true,
    });
    if (!applied.ok) {
      setErrorMsg(applied.error);
    }
  };

  const handleLoadRemoteEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setErrorMsg(null);
    setRemoteOptions([]);
    setRemoteFilter('');

    try {
      const options = await fetchRemoteGeoJsonEndpoint(
        endpointUrl,
        controller.signal
      );
      setRemoteOptions(options);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el servicio GeoJSON remoto.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectRemoteOption = (opt: ImportedFeatureOption) => {
    setErrorMsg(null);
    const applied = setStudyAreaGeometry(opt.feature, {
      name: opt.name,
      source: 'remote-geojson',
      crsDetected: 'EPSG:4326 (WGS84)',
      sourceAttribution: `Servicio remoto verificado (${new URL(endpointUrl.trim()).hostname})`,
      autoCenter: true,
    });
    if (!applied.ok) {
      setErrorMsg(applied.error);
    }
  };

  const filteredRemote = remoteOptions.filter((o) =>
    o.name.toLowerCase().includes(remoteFilter.trim().toLowerCase())
  );

  return (
    <div className="space-y-3.5">
      {/* Category Selector */}
      <div
        className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1"
        role="tablist"
        aria-label="Tipo de unidad territorial"
      >
        {(
          [
            { id: 'municipio', label: 'Municipios' },
            { id: 'anp', label: 'ANP' },
            { id: 'cuenca', label: 'Cuencas' },
            { id: 'subcuenca', label: 'Subcuencas' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={category === tab.id}
            onClick={() => handleCategoryChange(tab.id)}
            className={`px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              category === tab.id
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Municipios & ANP: Live Verified OpenStreetMap Polygon Search */}
      {(category === 'municipio' || category === 'anp') && (
        <div className="space-y-3">
          <p className="text-[11px] leading-relaxed text-[#4B5D51]">
            {category === 'municipio'
              ? 'Consulta polígonos administrativos reales de municipios de México disponibles en OpenStreetMap (Nominatim). Para cartografía oficial del Marco Geoestadístico INEGI, importe su Shapefile ZIP.'
              : 'Consulta límites poligonales reales de Áreas Naturales Protegidas disponibles en OpenStreetMap. Para decretos oficiales actualizados del SIG CONANP, importe el Shapefile ZIP oficial.'}
          </p>

          <form onSubmit={handleBoundarySubmit} className="flex gap-1.5">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                category === 'municipio'
                  ? 'Nombre del municipio (ej. Calakmul)...'
                  : 'Nombre del ANP (ej. Montes Azules)...'
              }
              className="min-w-0 flex-1 border border-[#D6DFD8] bg-white px-2.5 py-1.5 text-xs text-[#17231B] placeholder:text-[#8E9E93] focus:border-[#1B4332] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isLoading}
              aria-label="Buscar unidad territorial"
              className="flex items-center justify-center border border-[#1B4332] bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-60"
            >
              {isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
            </button>
          </form>

          {/* Quick Verified Queries */}
          <div>
            <span className="text-[10px] text-[#6C7D72]">
              Consultas de referencia:
            </span>
            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">
              {QUICK_EXAMPLES[category].map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => {
                    setQuery(example);
                    runBoundarySearch(example);
                  }}
                  className="text-left text-[11px] text-[#1B4332] underline-offset-2 hover:underline"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <p
              role="alert"
              className="border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[11px] leading-snug text-[#7A3519]"
            >
              {errorMsg}
            </p>
          )}

          {hasSearched && results.length === 0 && !errorMsg && (
            <div className="border border-[#E2D6C5] bg-[#FAF7F2] p-2.5 text-[11px] leading-snug text-[#5E3F20]">
              No se encontró un polígono verificado en OpenStreetMap para esa
              consulta. Puede importar directamente el archivo oficial
              (Shapefile ZIP o GeoJSON) desde la pestaña Importar.
            </div>
          )}

          {results.length > 0 && (
            <ul className="gis-scroll max-h-44 divide-y divide-[#EDF1EE] overflow-y-auto border border-[#D6DFD8] bg-white">
              {results.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleSelectBoundary(item)}
                    className="w-full px-2.5 py-2 text-left transition-colors hover:bg-[#F2F7F4]"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#17231B]">
                        {item.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#1B4332]">
                        {formatMetricNumber(item.areaSqKm, 1)} km²
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-[#6C7D72]">
                      {item.displayName}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Cuencas & Subcuencas: Verified Official Service Connector or Official File Import */}
      {(category === 'cuenca' || category === 'subcuenca') && (
        <div className="space-y-3">
          <div className="flex items-start gap-2 border border-[#E2D6C5] bg-[#FAF7F2] p-2.5 text-[11px] leading-relaxed text-[#5E3F20]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7A542E]" />
            <p>
              Las delimitaciones oficiales de{' '}
              <strong>
                {category === 'cuenca' ? 'cuencas hidrográficas' : 'subcuencas'}
              </strong>{' '}
              (SINA-CONAGUA, INEGI SIATL, HydroBASINS) no se aproximan ni se
              simulan. Conéctese a un endpoint GeoJSON/WFS/ArcGIS REST con CORS
              habilitado o importe la capa oficial descargada.
            </p>
          </div>

          <form onSubmit={handleLoadRemoteEndpoint} className="space-y-1.5">
            <label
              htmlFor="geocover-remote-endpoint"
              className="block text-[11px] font-semibold text-[#4B5D51]"
            >
              Endpoint GeoJSON / WFS / ArcGIS REST (f=geojson)
            </label>
            <div className="flex gap-1.5">
              <input
                id="geocover-remote-endpoint"
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://.../query?where=1=1&f=geojson"
                className="min-w-0 flex-1 border border-[#D6DFD8] bg-white px-2 py-1.5 font-mono text-[11px] text-[#17231B] placeholder:font-sans placeholder:text-[#8E9E93] focus:border-[#1B4332] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isLoading || !endpointUrl.trim()}
                className="flex items-center justify-center gap-1 border border-[#1B4332] bg-[#1B4332] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2D6A4F] disabled:opacity-50"
              >
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </form>

          {errorMsg && (
            <p
              role="alert"
              className="border border-[#D8B4A0] bg-[#FAF3EE] p-2 text-[11px] leading-snug text-[#7A3519]"
            >
              {errorMsg}
            </p>
          )}

          {remoteOptions.length > 0 && (
            <div className="space-y-1.5 border border-[#D6DFD8] bg-white p-2">
              <div className="text-[11px] font-semibold text-[#17231B]">
                {remoteOptions.length} unidades disponibles
              </div>
              {remoteOptions.length > 5 && (
                <input
                  type="text"
                  value={remoteFilter}
                  onChange={(e) => setRemoteFilter(e.target.value)}
                  placeholder="Filtrar por nombre..."
                  className="w-full border border-[#D6DFD8] px-2 py-1 text-xs focus:border-[#1B4332] focus:outline-none"
                />
              )}
              <ul className="gis-scroll max-h-36 divide-y divide-[#EDF1EE] overflow-y-auto">
                {filteredRemote.map((opt) => (
                  <li key={opt.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectRemoteOption(opt)}
                      className="flex w-full items-baseline justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-[#F2F7F4]"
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
            </div>
          )}

          <button
            type="button"
            onClick={onSwitchToImport}
            className="flex w-full items-center justify-center gap-1.5 border border-[#D6DFD8] bg-white px-3 py-2 text-xs font-medium text-[#1B4332] transition-colors hover:border-[#1B4332] hover:bg-[#F2F7F4]"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>Importar Shapefile ZIP / GeoJSON de CONAGUA o INEGI</span>
          </button>
        </div>
      )}
    </div>
  );
}
