import { Compass } from 'lucide-react';
import { BASEMAP_MAP } from '../../config/basemaps';
import { useGeoCover } from '../../context/GeoCoverContext';
import { formatCoordinatePair } from '../../utils/coordinates';

export function CoordinateBar() {
  const { mapView, basemapId, toggleCoordFormat } = useGeoCover();
  const activeBasemap = BASEMAP_MAP[basemapId];

  const coordText = mapView.cursorCoords
    ? formatCoordinatePair(
        mapView.cursorCoords[0],
        mapView.cursorCoords[1],
        mapView.coordFormat
      )
    : formatCoordinatePair(mapView.center[0], mapView.center[1], mapView.coordFormat);

  return (
    <div
      className="pointer-events-auto absolute bottom-8 left-3 z-[400] flex flex-wrap items-center gap-x-3 gap-y-1 border border-[#D6DFD8] bg-white/95 px-2.5 py-1.5 text-[11px] text-[#17231B] shadow-xs backdrop-blur-xs"
      role="region"
      aria-label="Coordenadas geográficas y referencia espacial"
    >
      <div className="flex items-center gap-1.5">
        <Compass className="h-3.5 w-3.5 text-[#1B4332]" aria-hidden="true" />
        <span className="text-[#6C7D72]">
          {mapView.cursorCoords ? 'Cursor' : 'Centro'}
        </span>
        <span className="font-mono font-medium tabular-nums text-[#17231B]">
          {coordText}
        </span>
      </div>

      <span className="text-[#C7D3CA]" aria-hidden="true">
        |
      </span>

      <button
        type="button"
        onClick={toggleCoordFormat}
        title="Cambiar formato entre grados decimales (DD) y grados-minutos-segundos (DMS)"
        className="font-mono text-[11px] font-medium text-[#1B4332] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B4332] whitespace-nowrap"
      >
        {mapView.coordFormat === 'DD' ? 'DD' : 'DMS'}
      </button>

      <span className="text-[#C7D3CA]" aria-hidden="true">
        |
      </span>

      <span className="font-mono text-[#4B5D51] tabular-nums whitespace-nowrap">
        EPSG:4326 · Z{mapView.zoom}/{mapView.maxZoom}
      </span>

      {activeBasemap && (
        <>
          <span className="hidden text-[#C7D3CA] xl:inline" aria-hidden="true">
            |
          </span>
          <span className="hidden text-[#6C7D72] xl:inline whitespace-nowrap">
            Base: {activeBasemap.name} ({activeBasemap.provider})
          </span>
        </>
      )}
    </div>
  );
}
