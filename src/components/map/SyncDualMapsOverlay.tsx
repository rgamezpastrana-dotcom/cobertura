import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Columns2, SlidersHorizontal } from 'lucide-react';
import { BASEMAP_MAP } from '../../config/basemaps';
import { DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM } from '../../config/regions';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';

export function SyncDualMapsOverlay() {
  const { basemapId, basemapOpacity, studyArea, layers } = useGeoCover();
  const { changeResult, t1Overlay, t2Overlay, setChangeMapMode } = useAnalysis();

  const leftContainerRef = useRef<HTMLDivElement | null>(null);
  const rightContainerRef = useRef<HTMLDivElement | null>(null);

  const leftMapRef = useRef<L.Map | null>(null);
  const rightMapRef = useRef<L.Map | null>(null);

  const leftTileRef = useRef<L.TileLayer | null>(null);
  const rightTileRef = useRef<L.TileLayer | null>(null);

  const leftOverlayRef = useRef<L.ImageOverlay | null>(null);
  const rightOverlayRef = useRef<L.ImageOverlay | null>(null);

  const leftAoiRef = useRef<L.GeoJSON | null>(null);
  const rightAoiRef = useRef<L.GeoJSON | null>(null);

  const syncingRef = useRef(false);

  const changeLayerConfig = layers.find((l) => l.id === 'change-analysis-layer');
  const overlayOpacity = changeLayerConfig?.opacity ?? 0.86;

  // Initialize dual synchronized Leaflet maps once on mount
  useEffect(() => {
    if (
      !leftContainerRef.current ||
      !rightContainerRef.current ||
      leftMapRef.current ||
      rightMapRef.current
    ) {
      return;
    }

    const commonOpts: L.MapOptions = {
      center: DEFAULT_MAP_CENTER,
      zoom: DEFAULT_MAP_ZOOM,
      minZoom: 2,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
    };

    const leftMap = L.map(leftContainerRef.current, commonOpts);
    const rightMap = L.map(rightContainerRef.current, commonOpts);

    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(leftMap);
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(rightMap);

    const syncFromLeft = () => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      rightMap.setView(leftMap.getCenter(), leftMap.getZoom(), { animate: false });
      syncingRef.current = false;
    };

    const syncFromRight = () => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      leftMap.setView(rightMap.getCenter(), rightMap.getZoom(), { animate: false });
      syncingRef.current = false;
    };

    leftMap.on('move zoom', syncFromLeft);
    rightMap.on('move zoom', syncFromRight);

    leftMapRef.current = leftMap;
    rightMapRef.current = rightMap;

    const ro = new ResizeObserver(() => {
      leftMapRef.current?.invalidateSize({ animate: false });
      rightMapRef.current?.invalidateSize({ animate: false });
    });
    ro.observe(leftContainerRef.current);
    ro.observe(rightContainerRef.current);

    return () => {
      ro.disconnect();
      leftMap.off('move zoom', syncFromLeft);
      rightMap.off('move zoom', syncFromRight);
      leftMap.remove();
      rightMap.remove();
      leftMapRef.current = null;
      rightMapRef.current = null;
      leftTileRef.current = null;
      rightTileRef.current = null;
      leftOverlayRef.current = null;
      rightOverlayRef.current = null;
      leftAoiRef.current = null;
      rightAoiRef.current = null;
    };
  }, []);

  // Sync active basemap on both maps
  useEffect(() => {
    const leftMap = leftMapRef.current;
    const rightMap = rightMapRef.current;
    if (!leftMap || !rightMap) return;

    const bm = BASEMAP_MAP[basemapId];
    if (!bm) return;

    if (leftTileRef.current) leftMap.removeLayer(leftTileRef.current);
    if (rightTileRef.current) rightMap.removeLayer(rightTileRef.current);

    const opts: L.TileLayerOptions = {
      attribution: bm.attribution,
      maxZoom: bm.maxZoom,
      subdomains: bm.subdomains ?? 'abc',
      opacity: basemapOpacity,
    };

    leftTileRef.current = L.tileLayer(bm.url, opts).addTo(leftMap);
    leftTileRef.current.bringToBack();
    rightTileRef.current = L.tileLayer(bm.url, opts).addTo(rightMap);
    rightTileRef.current.bringToBack();
  }, [basemapId, basemapOpacity]);

  // Sync T1 & T2 categorical overlays and fit common bounds
  useEffect(() => {
    const leftMap = leftMapRef.current;
    const rightMap = rightMapRef.current;
    if (!leftMap || !rightMap) return;

    if (leftOverlayRef.current) {
      leftMap.removeLayer(leftOverlayRef.current);
      leftOverlayRef.current = null;
    }
    if (rightOverlayRef.current) {
      rightMap.removeLayer(rightOverlayRef.current);
      rightOverlayRef.current = null;
    }

    if (t1Overlay && t1Overlay.dataUrl) {
      leftOverlayRef.current = L.imageOverlay(t1Overlay.dataUrl, t1Overlay.bounds, {
        opacity: overlayOpacity,
        interactive: false,
        className: 'geocover-pixelated-overlay',
      }).addTo(leftMap);
    }

    if (t2Overlay && t2Overlay.dataUrl) {
      rightOverlayRef.current = L.imageOverlay(t2Overlay.dataUrl, t2Overlay.bounds, {
        opacity: overlayOpacity,
        interactive: false,
        className: 'geocover-pixelated-overlay',
      }).addTo(rightMap);
    }

    if (changeResult) {
      const [w, s, e, n] = changeResult.commonBbox;
      const bounds = L.latLngBounds([s, w], [n, e]);
      syncingRef.current = true;
      leftMap.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: false });
      rightMap.setView(leftMap.getCenter(), leftMap.getZoom(), { animate: false });
      syncingRef.current = false;
    }
  }, [changeResult, t1Overlay, t2Overlay]); // eslint-disable-line react-hooks/exhaustive-deps

  // Smooth opacity updates without resetting bounds
  useEffect(() => {
    leftOverlayRef.current?.setOpacity(overlayOpacity);
    rightOverlayRef.current?.setOpacity(overlayOpacity);
  }, [overlayOpacity]);

  // Sync AOI outline on both maps
  useEffect(() => {
    const leftMap = leftMapRef.current;
    const rightMap = rightMapRef.current;
    if (!leftMap || !rightMap) return;

    if (leftAoiRef.current) {
      leftMap.removeLayer(leftAoiRef.current);
      leftAoiRef.current = null;
    }
    if (rightAoiRef.current) {
      rightMap.removeLayer(rightAoiRef.current);
      rightAoiRef.current = null;
    }

    if (!studyArea.feature) return;

    const style: L.PathOptions = {
      color: '#17231B',
      weight: 2,
      fillOpacity: 0,
      interactive: false,
    };

    leftAoiRef.current = L.geoJSON(studyArea.feature, { style }).addTo(leftMap);
    rightAoiRef.current = L.geoJSON(studyArea.feature, { style }).addTo(rightMap);
  }, [studyArea.feature]);

  if (!changeResult) return null;

  return (
    <div
      className="absolute inset-0 z-[415] flex flex-col bg-[#E8ECE9]"
      aria-label="Mapas sincronizados para comparación temporal"
    >
      {/* Top synchronization bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#D6DFD8] bg-white px-3 py-1.5 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-[#1B4332]">
          <Columns2 className="h-3.5 w-3.5" />
          <span>Mapas sincronizados (T1 ↔ T2)</span>
        </div>
        <button
          type="button"
          onClick={() => setChangeMapMode('swipe')}
          className="flex items-center gap-1 border border-[#D6DFD8] bg-[#F4F6F4] px-2 py-1 text-[11px] font-medium text-[#17231B] transition-colors hover:border-[#1B4332] hover:text-[#1B4332]"
        >
          <SlidersHorizontal className="h-3 w-3" />
          <span>Cambiar a deslizador</span>
        </button>
      </div>

      {/* Dual synchronized viewports */}
      <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-[#1B4332]/40">
        <div className="relative min-h-0">
          <div className="pointer-events-none absolute left-2.5 top-2.5 z-[400] border border-[#1B4332] bg-white/95 px-2 py-1 text-[11px] font-semibold text-[#1B4332] shadow-xs">
            T1 · {changeResult.t1Label}
          </div>
          <div ref={leftContainerRef} className="h-full w-full" />
        </div>

        <div className="relative min-h-0">
          <div className="pointer-events-none absolute left-2.5 top-2.5 z-[400] border border-[#7A542E] bg-white/95 px-2 py-1 text-[11px] font-semibold text-[#6E4518] shadow-xs">
            T2 · {changeResult.t2Label}
          </div>
          <div ref={rightContainerRef} className="h-full w-full" />
        </div>
      </div>
    </div>
  );
}
