import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { BASEMAP_MAP } from '../../config/basemaps';
import {
  getInegiFeatureColor,
  INEGI_GENERALIZED_GROUP_MAP,
  INEGI_SERIES_MAP,
  INEGI_WMS_BASE_URL,
  resolveGeneralizedGroup,
} from '../../config/inegiCatalog';
import { DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM } from '../../config/regions';
import { useAnalysis } from '../../context/AnalysisContext';
import { useGeoCover } from '../../context/GeoCoverContext';
import { useDynamicWorld } from '../../context/DynamicWorldContext';
import { useLandCover } from '../../context/LandCoverContext';
import { useLandscape } from '../../context/LandscapeContext';
import { useMexicoVegetation } from '../../context/MexicoVegetationContext';
import { useSpectral } from '../../context/SpectralContext';
import { buildEsriExportImageUrl } from '../../services/esriLandCover';
import type { InegiVectorFeature } from '../../types/mexicoVegetation';
import {
  createBboxPolygonFromCorners,
  createPolygonFromLatLngs,
} from '../../utils/geometry';
import {
  formatCategoryLabelWithCode,
  isOfficialThematicCode,
} from '../../utils/thematicCode';
import { ChangeSwipeOverlay } from './ChangeSwipeOverlay';
import { CoordinateBar } from './CoordinateBar';
import { MapControlsOverlay } from './MapControlsOverlay';
import { SyncDualMapsOverlay } from './SyncDualMapsOverlay';

const MAX_EDITABLE_VERTICES = 200;

function getGraticuleStep(zoom: number): number {
  if (zoom <= 3) return 20;
  if (zoom <= 5) return 10;
  if (zoom <= 7) return 4;
  if (zoom <= 9) return 1;
  if (zoom <= 11) return 0.5;
  if (zoom <= 13) return 0.1;
  return 0.05;
}

function createVertexHandleIcon(): L.DivIcon {
  return L.divIcon({
    className: 'geocover-vertex-handle',
    iconSize: [12, 12],
    iconAnchor: [6, 6],
    html: '<div style="width:12px;height:12px;background:#ffffff;border:2px solid #1B4332;box-shadow:0 1px 3px rgba(15,41,30,0.35);cursor:move;"></div>',
  });
}

function createMidpointHandleIcon(): L.DivIcon {
  return L.divIcon({
    className: 'geocover-midpoint-handle',
    iconSize: [14, 14],
    iconAnchor: [7, 7],
    html: '<div style="width:14px;height:14px;border-radius:9999px;background:rgba(255,255,255,0.92);border:1.5px solid #2D6A4F;color:#1B4332;font-size:10px;line-height:11px;text-align:center;font-weight:700;cursor:pointer;">+</div>',
  });
}

function createAnchorPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'geocover-anchor-pin',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: '<div style="width:22px;height:22px;border-radius:9999px;background:rgba(27,67,50,0.18);border:2px solid #1B4332;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(15,41,30,0.28);"><div style="width:7px;height:7px;border-radius:9999px;background:#1B4332;border:1.5px solid #ffffff;"></div></div>',
  });
}

function createSafeTooltipText(text: string): HTMLElement {
  const el = document.createElement('span');
  el.textContent = text;
  return el;
}

export function GeoMap() {
  const {
    activeModuleId,
    basemapId,
    basemapOpacity,
    layers,
    anchorPoint,
    setAnchorPoint,
    studyArea,
    setStudyAreaGeometry,
    updateMapPosition,
    setCursorCoords,
    interactionMode,
    setInteractionMode,
    setDraftVertexCount,
    finishDrawTrigger,
    undoDrawTrigger,
    cancelDraw,
    mapCommand,
    setIsResultsOpen,
  } = useGeoCover();

  const {
    activeSource,
    esriMetadata,
    activeEsriYearItem,
    selectedClassCodes,
    activeRasterOverlay,
    pointQueryResult,
    queryPointCategory,
  } = useLandCover();

  const {
    selectedSeriesId,
    wmsEnabled,
    activeDataset: inegiActiveDataset,
    visibleFeatures: inegiVisibleFeatures,
    categoryViewMode: inegiViewMode,
    homologationRules: inegiHomologationRules,
    selectedFeature: selectedInegiFeature,
    setSelectedFeature: setSelectedInegiFeature,
    topologyDiagnostics,
  } = useMexicoVegetation();

  const {
    activeOverlay: dwActiveOverlay,
    pointInspection: dwPointInspection,
    inspectPointAt: inspectDwPointAt,
  } = useDynamicWorld();

  const {
    changeResult,
    changeMapMode,
    swipePosition,
    t1Overlay,
    t2Overlay,
    thematicChangeOverlay,
  } = useAnalysis();

  const {
    activeOverlay: spectralActiveOverlay,
    pointQuery: spectralPointQuery,
    inspectPointAt: inspectSpectralPointAt,
  } = useSpectral();

  const { activeOverlay: landscapeActiveOverlay } = useLandscape();

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const inegiWmsLayerRef = useRef<L.TileLayer.WMS | null>(null);
  const inegiVectorLayerRef = useRef<L.GeoJSON | null>(null);
  const topologyDiagnosticGroupRef = useRef<L.LayerGroup | null>(null);
  const landCoverOverlayRef = useRef<L.ImageOverlay | null>(null);
  const landCoverQueryMarkerRef = useRef<L.CircleMarker | null>(null);
  const dwOverlayRef = useRef<L.ImageOverlay | null>(null);
  const dwPointMarkerRef = useRef<L.CircleMarker | null>(null);
  const changeT1OverlayRef = useRef<L.ImageOverlay | null>(null);
  const changeT2OverlayRef = useRef<L.ImageOverlay | null>(null);
  const changeThematicOverlayRef = useRef<L.ImageOverlay | null>(null);
  const spectralOverlayRef = useRef<L.ImageOverlay | null>(null);
  const spectralPointMarkerRef = useRef<L.CircleMarker | null>(null);
  const landscapeOverlayRef = useRef<L.ImageOverlay | null>(null);
  const studyAreaLayerRef = useRef<L.GeoJSON | null>(null);
  const anchorMarkerRef = useRef<L.Marker | null>(null);
  const graticuleGroupRef = useRef<L.LayerGroup | null>(null);
  const draftGroupRef = useRef<L.LayerGroup | null>(null);
  const editGroupRef = useRef<L.LayerGroup | null>(null);

  const draftPointsRef = useRef<Array<[number, number]>>([]);
  const interactionModeRef = useRef(interactionMode);
  interactionModeRef.current = interactionMode;

  const studyAreaRef = useRef(studyArea);
  studyAreaRef.current = studyArea;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);

  const studyAreaLayerConfig = layers.find((l) => l.id === 'study-area-layer');
  const graticuleLayerConfig = layers.find((l) => l.id === 'graticule-layer');
  const inegiLayerConfig = layers.find((l) => l.id === 'inegi-usv-layer');
  const globalLcLayerConfig = layers.find((l) => l.id === 'global-lc-layer');
  const dwLayerConfig = layers.find((l) => l.id === 'dynamic-world-layer');
  const changeLayerConfig = layers.find((l) => l.id === 'change-analysis-layer');
  const spectralLayerConfig = layers.find((l) => l.id === 'spectral-raster-layer');
  const landscapeLayerConfig = layers.find(
    (l) => l.id === 'landscape-ecology-layer'
  );

  const redrawGraticule = useCallback((visible: boolean, opacity: number) => {
    const map = mapRef.current;
    const group = graticuleGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (!visible || opacity <= 0) return;

    const bounds = map.getBounds();
    const zoom = map.getZoom();
    const step = getGraticuleStep(zoom);

    const south = Math.max(-85, Math.floor(bounds.getSouth() / step) * step - step);
    const north = Math.min(85, Math.ceil(bounds.getNorth() / step) * step + step);
    const west = Math.max(-180, Math.floor(bounds.getWest() / step) * step - step);
    const east = Math.min(180, Math.ceil(bounds.getEast() / step) * step + step);

    const lineOptions: L.PolylineOptions = {
      color: '#1B4332',
      weight: 1,
      opacity,
      dashArray: '3 4',
      interactive: false,
    };

    for (let lat = south; lat <= north + step * 0.1; lat += step) {
      if (lat < -85 || lat > 85) continue;
      L.polyline(
        [
          [lat, west],
          [lat, east],
        ],
        lineOptions
      ).addTo(group);
    }

    for (let lng = west; lng <= east + step * 0.1; lng += step) {
      if (lng < -180 || lng > 180) continue;
      L.polyline(
        [
          [south, lng],
          [north, lng],
        ],
        lineOptions
      ).addTo(group);
    }
  }, []);

  const renderDraftGeometry = useCallback(
    (points: Array<[number, number]>, hoverPoint?: [number, number]) => {
      const group = draftGroupRef.current;
      if (!group) return;
      group.clearLayers();

      const mode = interactionModeRef.current;
      if ((mode !== 'draw-bbox' && mode !== 'draw-polygon') || points.length === 0) {
        return;
      }

      if (mode === 'draw-bbox') {
        const start = points[0];
        L.circleMarker(start, {
          radius: 5,
          color: '#1B4332',
          fillColor: '#FFFFFF',
          fillOpacity: 1,
          weight: 2,
          interactive: false,
        }).addTo(group);

        if (hoverPoint) {
          const rectBounds = L.latLngBounds([start, hoverPoint]);
          L.rectangle(rectBounds, {
            color: '#1B4332',
            weight: 2,
            dashArray: '6 4',
            fillColor: '#2D6A4F',
            fillOpacity: 0.16,
            interactive: false,
          }).addTo(group);
        }
        return;
      }

      if (mode === 'draw-polygon') {
        const previewCoords = hoverPoint ? [...points, hoverPoint] : points;
        if (previewCoords.length >= 2) {
          L.polyline(previewCoords, {
            color: '#1B4332',
            weight: 2,
            dashArray: '6 4',
            interactive: false,
          }).addTo(group);
        }
        if (previewCoords.length >= 3) {
          L.polygon(previewCoords, {
            color: '#1B4332',
            weight: 1,
            opacity: 0.5,
            fillColor: '#2D6A4F',
            fillOpacity: 0.14,
            interactive: false,
          }).addTo(group);
        }
        points.forEach((pt, idx) => {
          L.circleMarker(pt, {
            radius: idx === 0 ? 6 : 4.5,
            color: '#1B4332',
            fillColor: idx === 0 ? '#1B4332' : '#FFFFFF',
            fillOpacity: 1,
            weight: 2,
            interactive: false,
          }).addTo(group);
        });
      }
    },
    []
  );

  const finalizePolygonDrawing = useCallback(() => {
    const pts = draftPointsRef.current;
    if (pts.length < 3) return;
    const feature = createPolygonFromLatLngs(pts, 'Polígono trazado en mapa');
    if (feature) {
      draftPointsRef.current = [];
      draftGroupRef.current?.clearLayers();
      setStudyAreaGeometry(feature, {
        name: 'Polígono trazado en mapa',
        source: 'draw-polygon',
        autoCenter: true,
      });
    }
  }, [setStudyAreaGeometry]);

  const callbacksRef = useRef({
    finalizePolygonDrawing,
    renderDraftGeometry,
    setAnchorPoint,
    setCursorCoords,
    setDraftVertexCount,
    setInteractionMode,
    setStudyAreaGeometry,
    updateMapPosition,
    queryPointCategory,
    inspectDwPointAt,
    inspectSpectralPointAt,
  });
  callbacksRef.current = {
    finalizePolygonDrawing,
    renderDraftGeometry,
    setAnchorPoint,
    setCursorCoords,
    setDraftVertexCount,
    setInteractionMode,
    setStudyAreaGeometry,
    updateMapPosition,
    queryPointCategory,
    inspectDwPointAt,
    inspectSpectralPointAt,
  };

  // Initialize Leaflet Map strictly once for the component lifetime
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: DEFAULT_MAP_CENTER,
      zoom: DEFAULT_MAP_ZOOM,
      minZoom: 2,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: true,
      doubleClickZoom: true,
    });

    map.attributionControl.setPrefix(
      '<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>'
    );

    L.control
      .scale({
        metric: true,
        imperial: false,
        maxWidth: 160,
        position: 'bottomleft',
      })
      .addTo(map);

    graticuleGroupRef.current = L.layerGroup().addTo(map);
    draftGroupRef.current = L.layerGroup().addTo(map);
    editGroupRef.current = L.layerGroup().addTo(map);

    map.on('moveend zoomend', () => {
      const c = map.getCenter();
      callbacksRef.current.updateMapPosition([c.lat, c.lng], map.getZoom());
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      const coords: [number, number] = [e.latlng.lat, e.latlng.lng];
      callbacksRef.current.setCursorCoords(coords);
      if (
        (interactionModeRef.current === 'draw-polygon' ||
          interactionModeRef.current === 'draw-bbox') &&
        draftPointsRef.current.length > 0
      ) {
        callbacksRef.current.renderDraftGeometry(draftPointsRef.current, coords);
      }
    });

    map.on('mouseout', () => {
      callbacksRef.current.setCursorCoords(null);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const mode = interactionModeRef.current;
      if (mode === 'pan' || mode === 'edit-geometry') return;

      const pt: [number, number] = [e.latlng.lat, e.latlng.lng];

      if (mode === 'query-landcover') {
        void callbacksRef.current.queryPointCategory(pt[0], pt[1]);
        return;
      }

      if (mode === 'query-dynamic-world') {
        callbacksRef.current.inspectDwPointAt(pt[0], pt[1]);
        return;
      }

      if (mode === 'query-spectral') {
        callbacksRef.current.inspectSpectralPointAt(pt[0], pt[1]);
        return;
      }

      if (mode === 'pick-point') {
        callbacksRef.current.setAnchorPoint(
          {
            lat: Number(pt[0].toFixed(6)),
            lng: Number(pt[1].toFixed(6)),
            label: `Punto seleccionado (${pt[0].toFixed(4)}°, ${pt[1].toFixed(4)}°)`,
            source: 'map-click',
          },
          false
        );
        callbacksRef.current.setInteractionMode('pan');
        return;
      }

      if (mode === 'draw-bbox') {
        if (draftPointsRef.current.length === 0) {
          draftPointsRef.current = [pt];
          callbacksRef.current.setDraftVertexCount(1);
          callbacksRef.current.renderDraftGeometry(draftPointsRef.current);
        } else {
          const cornerA = draftPointsRef.current[0];
          const feature = createBboxPolygonFromCorners(
            cornerA,
            pt,
            'Rectángulo trazado en mapa'
          );
          if (feature) {
            draftPointsRef.current = [];
            draftGroupRef.current?.clearLayers();
            callbacksRef.current.setStudyAreaGeometry(feature, {
              name: 'Rectángulo trazado en mapa',
              source: 'draw-bbox',
              autoCenter: true,
            });
          }
        }
        return;
      }

      if (mode === 'draw-polygon') {
        draftPointsRef.current = [...draftPointsRef.current, pt];
        callbacksRef.current.setDraftVertexCount(draftPointsRef.current.length);
        callbacksRef.current.renderDraftGeometry(draftPointsRef.current);
      }
    });

    map.on('dblclick', () => {
      if (
        interactionModeRef.current === 'draw-polygon' &&
        draftPointsRef.current.length >= 3
      ) {
        callbacksRef.current.finalizePolygonDrawing();
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      if (mapRef.current) {
        mapRef.current.invalidateSize({ animate: false });
      }
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.stop();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      landCoverOverlayRef.current = null;
      landCoverQueryMarkerRef.current = null;
      studyAreaLayerRef.current = null;
      anchorMarkerRef.current = null;
      graticuleGroupRef.current = null;
      draftGroupRef.current = null;
      editGroupRef.current = null;
      topologyDiagnosticGroupRef.current = null;
    };
  }, []);

  // Manage double-click zoom & draft clearing on mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (interactionMode === 'draw-polygon' || interactionMode === 'draw-bbox') {
      map.doubleClickZoom.disable();
      draftPointsRef.current = [];
      draftGroupRef.current?.clearLayers();
    } else {
      map.doubleClickZoom.enable();
      draftPointsRef.current = [];
      draftGroupRef.current?.clearLayers();
    }
  }, [interactionMode]);

  // Finish draw button listener
  useEffect(() => {
    if (finishDrawTrigger > 0 && interactionMode === 'draw-polygon') {
      finalizePolygonDrawing();
    }
  }, [finishDrawTrigger, interactionMode, finalizePolygonDrawing]);

  // Undo last vertex button listener
  useEffect(() => {
    if (undoDrawTrigger > 0 && interactionMode === 'draw-polygon') {
      if (draftPointsRef.current.length > 0) {
        draftPointsRef.current = draftPointsRef.current.slice(0, -1);
        setDraftVertexCount(draftPointsRef.current.length);
        renderDraftGeometry(draftPointsRef.current);
      }
    }
  }, [undoDrawTrigger, interactionMode, renderDraftGeometry, setDraftVertexCount]);

  // Escape cancels drawing/editing or CSS fullscreen
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (interactionMode !== 'pan') {
          cancelDraw();
        } else if (isCssFullscreen) {
          setIsCssFullscreen(false);
          setIsFullscreen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cancelDraw, interactionMode, isCssFullscreen]);

  // Sync Basemap provider
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const bm = BASEMAP_MAP[basemapId];
    if (!bm) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const layer = L.tileLayer(bm.url, {
      attribution: bm.attribution,
      maxZoom: bm.maxZoom,
      subdomains: bm.subdomains ?? 'abc',
      opacity: basemapOpacity,
    });

    layer.addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;

    map.setMaxZoom(bm.maxZoom);
    if (map.getZoom() > bm.maxZoom) {
      map.setZoom(bm.maxZoom);
    }
  }, [basemapId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync Basemap opacity
  useEffect(() => {
    if (tileLayerRef.current) {
      tileLayerRef.current.setOpacity(basemapOpacity);
    }
  }, [basemapOpacity]);

  // Sync Site Anchor Point Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (anchorMarkerRef.current) {
      map.removeLayer(anchorMarkerRef.current);
      anchorMarkerRef.current = null;
    }

    if (!anchorPoint) return;

    const marker = L.marker([anchorPoint.lat, anchorPoint.lng], {
      icon: createAnchorPinIcon(),
      zIndexOffset: 500,
    }).addTo(map);

    marker.bindTooltip(
      createSafeTooltipText(
        `${anchorPoint.label} (${anchorPoint.lat.toFixed(4)}°, ${anchorPoint.lng.toFixed(4)}°)`
      ),
      {
        direction: 'top',
        offset: [0, -10],
      }
    );

    anchorMarkerRef.current = marker;
  }, [anchorPoint]);

  // Sync Global Land Cover Overlay (Esri ImageServer exportImage OR ESA WorldCover COG / Local GeoTIFF)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const clearLandCoverOverlay = () => {
      if (landCoverOverlayRef.current) {
        map.removeLayer(landCoverOverlayRef.current);
        landCoverOverlayRef.current = null;
      }
    };

    const isVisible = globalLcLayerConfig?.visible ?? false;
    const opacity = globalLcLayerConfig?.opacity ?? 0.8;

    if (!isVisible) {
      clearLandCoverOverlay();
      return;
    }

    // Client-side categorical raster overlay (ESA WorldCover COG or Local GeoTIFF)
    if (activeSource === 'esa-worldcover' || activeSource === 'local-geotiff') {
      clearLandCoverOverlay();
      if (!activeRasterOverlay || !activeRasterOverlay.dataUrl) return;

      const overlay = L.imageOverlay(
        activeRasterOverlay.dataUrl,
        activeRasterOverlay.bounds,
        {
          opacity,
          interactive: false,
          className: 'geocover-pixelated-overlay',
        }
      ).addTo(map);
      landCoverOverlayRef.current = overlay;
      return;
    }

    // Esri Sentinel-2 10m Land Cover live exportImage overlay
    if (activeSource === 'esri-s2') {
      if (!esriMetadata || !activeEsriYearItem || selectedClassCodes.length === 0) {
        clearLandCoverOverlay();
        return;
      }

      let timerId: number | null = null;
      let cancelled = false;

      const refreshEsriOverlay = () => {
        if (cancelled || !mapRef.current) return;
        const bounds = map.getBounds();
        const size = map.getSize();
        if (size.x <= 0 || size.y <= 0) return;

        const west = Math.max(-180, bounds.getWest());
        const east = Math.min(180, bounds.getEast());
        const south = Math.max(-85, bounds.getSouth());
        const north = Math.min(85, bounds.getNorth());
        if (east <= west || north <= south) return;

        const url = buildEsriExportImageUrl({
          bbox: [west, south, east, north],
          width: size.x,
          height: size.y,
          objectId: activeEsriYearItem.objectId,
          selectedCodes: selectedClassCodes,
          maxWidth: esriMetadata.maxImageWidth,
          maxHeight: esriMetadata.maxImageHeight,
        });

        const nextOverlay = L.imageOverlay(
          url,
          [
            [south, west],
            [north, east],
          ],
          {
            opacity: globalLcLayerConfig?.opacity ?? 0.8,
            interactive: false,
            crossOrigin: 'anonymous',
          }
        );

        nextOverlay.once('load', () => {
          if (cancelled || !mapRef.current) {
            map.removeLayer(nextOverlay);
            return;
          }
          if (
            landCoverOverlayRef.current &&
            landCoverOverlayRef.current !== nextOverlay
          ) {
            map.removeLayer(landCoverOverlayRef.current);
          }
          landCoverOverlayRef.current = nextOverlay;
        });

        nextOverlay.addTo(map);
      };

      const scheduleRefresh = () => {
        if (timerId !== null) window.clearTimeout(timerId);
        timerId = window.setTimeout(refreshEsriOverlay, 220);
      };

      refreshEsriOverlay();
      map.on('moveend zoomend', scheduleRefresh);

      return () => {
        cancelled = true;
        if (timerId !== null) window.clearTimeout(timerId);
        map.off('moveend zoomend', scheduleRefresh);
      };
    }
  }, [
    activeSource,
    globalLcLayerConfig?.visible,
    esriMetadata,
    activeEsriYearItem,
    selectedClassCodes,
    activeRasterOverlay,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync Global Land Cover opacity smoothly without re-fetching Esri images
  useEffect(() => {
    if (landCoverOverlayRef.current && globalLcLayerConfig) {
      landCoverOverlayRef.current.setOpacity(globalLcLayerConfig.opacity);
    }
  }, [globalLcLayerConfig?.opacity]);

  // Render marker for last Land Cover point query
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (landCoverQueryMarkerRef.current) {
      map.removeLayer(landCoverQueryMarkerRef.current);
      landCoverQueryMarkerRef.current = null;
    }

    if (!pointQueryResult) return;

    const fillColor = pointQueryResult.classDef?.color ?? '#1B4332';
    const marker = L.circleMarker(
      [pointQueryResult.lat, pointQueryResult.lng],
      {
        radius: 6,
        color: '#17231B',
        weight: 2,
        fillColor,
        fillOpacity: 1,
      }
    ).addTo(map);

    marker.bindTooltip(
      createSafeTooltipText(
        pointQueryResult.classDef
          ? `${pointQueryResult.classDef.nameEs} (código ${pointQueryResult.rawCode})`
          : 'Sin clasificación (NoData)'
      ),
      { direction: 'top', offset: [0, -8] }
    );

    landCoverQueryMarkerRef.current = marker;
  }, [pointQueryResult]);

  // Sync Official INEGI USyV 1:250 000 WMS Layer (Series I–VII)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (inegiWmsLayerRef.current) {
      map.removeLayer(inegiWmsLayerRef.current);
      inegiWmsLayerRef.current = null;
    }

    const isVisible = (inegiLayerConfig?.visible ?? false) && wmsEnabled;
    const opacity = inegiLayerConfig?.opacity ?? 0.75;
    if (!isVisible) return;

    const seriesMeta = INEGI_SERIES_MAP[selectedSeriesId];
    const wmsLayer = L.tileLayer.wms(INEGI_WMS_BASE_URL, {
      layers: seriesMeta.wmsLayerName,
      format: 'image/png',
      transparent: true,
      version: '1.1.1',
      opacity,
      zIndex: 240,
      attribution: `INEGI — Uso del Suelo y Vegetación 1:250 000 (${seriesMeta.label}, ${seriesMeta.referenceYear})`,
    });

    wmsLayer.addTo(map);
    inegiWmsLayerRef.current = wmsLayer;

    return () => {
      if (inegiWmsLayerRef.current && mapRef.current) {
        mapRef.current.removeLayer(inegiWmsLayerRef.current);
        inegiWmsLayerRef.current = null;
      }
    };
  }, [
    inegiLayerConfig?.visible,
    wmsEnabled,
    selectedSeriesId,
    // opacity handled smoothly in dedicated effect below
  ]);

  // Smooth opacity update for INEGI WMS layer without re-requesting tiles
  useEffect(() => {
    if (inegiWmsLayerRef.current) {
      inegiWmsLayerRef.current.setOpacity(inegiLayerConfig?.opacity ?? 0.75);
    }
  }, [inegiLayerConfig?.opacity]);

  // Sync Interactive INEGI Vector Polygon Layer (external FlatGeobuf/GeoJSON or imported GeoJSON/Shapefile)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (inegiVectorLayerRef.current) {
      map.removeLayer(inegiVectorLayerRef.current);
      inegiVectorLayerRef.current = null;
    }

    const isVisible = inegiLayerConfig?.visible ?? false;
    const opacity = inegiLayerConfig?.opacity ?? 0.75;

    if (!isVisible || inegiVisibleFeatures.length === 0) return;

    const selectedId = selectedInegiFeature?.properties.__id ?? null;

    const fc = {
      type: 'FeatureCollection' as const,
      features: inegiVisibleFeatures,
    };

    const geoLayer = L.geoJSON(fc, {
      style: (feature) => {
        const f = feature as unknown as InegiVectorFeature;
        const p = f.properties;
        const isSelected = selectedId !== null && p.__id === selectedId;
        const fillColor =
          inegiViewMode === 'generalized'
            ? INEGI_GENERALIZED_GROUP_MAP[
                resolveGeneralizedGroup(
                  p.originalName,
                  p.originalCode,
                  inegiHomologationRules
                )
              ]?.color ?? '#6C7D72'
            : getInegiFeatureColor(
                p.originalName,
                p.originalCode,
                p.condition,
                p.successionPhase,
                inegiHomologationRules
              );

        return {
          color: isSelected ? '#17231B' : '#26382D',
          weight: isSelected ? 2.5 : 0.7,
          opacity: isSelected ? 1 : Math.min(0.85, opacity + 0.1),
          fillColor,
          fillOpacity: isSelected ? Math.min(0.92, opacity + 0.15) : opacity * 0.78,
        };
      },
      onEachFeature: (feature, layer) => {
        const f = feature as unknown as InegiVectorFeature;
        const p = f.properties;
        const phaseText =
          p.successionPhase !== 'No aplica' ? ` · ${p.successionPhase}` : '';
        const labelText = formatCategoryLabelWithCode(
          p.originalName,
          p.originalCode,
          isOfficialThematicCode(p.originalCode),
          'suffix'
        );
        layer.bindTooltip(
          createSafeTooltipText(`${labelText}${phaseText}`),
          { sticky: true, direction: 'top', offset: [0, -8] }
        );
        layer.on('click', (ev: L.LeafletMouseEvent) => {
          if (interactionModeRef.current !== 'pan') return;
          L.DomEvent.stopPropagation(ev.originalEvent);
          setSelectedInegiFeature(f);
          setIsResultsOpen(true);
        });
      },
    }).addTo(map);

    inegiVectorLayerRef.current = geoLayer;

    // Keep Study Area outline cleanly on top of vector polygons
    if (studyAreaLayerRef.current) {
      studyAreaLayerRef.current.bringToFront();
    }

    return () => {
      if (inegiVectorLayerRef.current && mapRef.current) {
        mapRef.current.removeLayer(inegiVectorLayerRef.current);
        inegiVectorLayerRef.current = null;
      }
    };
  }, [
    inegiLayerConfig?.visible,
    inegiLayerConfig?.opacity,
    inegiVisibleFeatures,
    inegiViewMode,
    inegiHomologationRules,
    selectedInegiFeature,
    setSelectedInegiFeature,
    setIsResultsOpen,
  ]);

  // Sync Optional «Control de calidad topológica» Diagnostic Overlays (OFF by default)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (topologyDiagnosticGroupRef.current) {
      map.removeLayer(topologyDiagnosticGroupRef.current);
      topologyDiagnosticGroupRef.current = null;
    }

    const qc = inegiActiveDataset?.topologyQc;
    if (!topologyDiagnostics.enabled || !qc) return;

    const group = L.layerGroup();

    // 1. Valid polygons (optional highlight)
    if (
      topologyDiagnostics.showValidPolygons &&
      qc.diagnostics.validPolygons.features.length > 0
    ) {
      L.geoJSON(qc.diagnostics.validPolygons, {
        interactive: false,
        style: {
          color: '#15803D',
          weight: 1.2,
          opacity: 0.85,
          fillColor: '#22C55E',
          fillOpacity: 0.14,
        },
      }).addTo(group);
    }

    // 2. Original pre-clip polygon boundaries
    if (
      topologyDiagnostics.showOriginalBoundaries &&
      qc.diagnostics.originalBoundaries.features.length > 0
    ) {
      L.geoJSON(qc.diagnostics.originalBoundaries, {
        interactive: false,
        style: {
          color: '#0284C7',
          weight: 1.4,
          opacity: 0.85,
          dashArray: '5 4',
          fillOpacity: 0,
        },
      }).addTo(group);
    }

    // 3. Processed polygon boundaries
    if (
      topologyDiagnostics.showProcessedBoundaries &&
      qc.diagnostics.processedBoundaries.features.length > 0
    ) {
      L.geoJSON(qc.diagnostics.processedBoundaries, {
        interactive: false,
        style: {
          color: '#17231B',
          weight: 1.3,
          opacity: 0.9,
          fillOpacity: 0,
        },
      }).addTo(group);
    }

    // 4. Real uncovered gaps strictly inside AOI (distinct from AOI exterior)
    if (
      topologyDiagnostics.showUncoveredGaps &&
      qc.diagnostics.uncoveredGaps.features.length > 0
    ) {
      L.geoJSON(qc.diagnostics.uncoveredGaps, {
        style: {
          color: '#C2410C',
          weight: 2,
          opacity: 0.95,
          dashArray: '3 2',
          fillColor: '#EA580C',
          fillOpacity: 0.45,
        },
        onEachFeature: (feature, layer) => {
          const props = (feature.properties ?? {}) as Record<string, unknown>;
          const areaHa = Number(props.areaHectares ?? 0);
          layer.bindTooltip(
            createSafeTooltipText(
              `Hueco sin información (interior del AOI): ${areaHa.toFixed(2)} ha`
            ),
            { sticky: true, direction: 'top', offset: [0, -6] }
          );
        },
      }).addTo(group);
    }

    // 5. Geometric overlaps between polygons
    if (
      topologyDiagnostics.showOverlaps &&
      qc.diagnostics.overlaps.features.length > 0
    ) {
      L.geoJSON(qc.diagnostics.overlaps, {
        style: {
          color: '#991B1B',
          weight: 2,
          opacity: 0.95,
          fillColor: '#DC2626',
          fillOpacity: 0.52,
        },
        onEachFeature: (feature, layer) => {
          const props = (feature.properties ?? {}) as Record<string, unknown>;
          const lbl =
            typeof props.label === 'string'
              ? props.label
              : 'Superposición geométrica';
          const areaHa = Number(props.areaHectares ?? 0);
          layer.bindTooltip(
            createSafeTooltipText(`${lbl} (${areaHa.toFixed(2)} ha)`),
            { sticky: true, direction: 'top', offset: [0, -6] }
          );
        },
      }).addTo(group);
    }

    // 6. Invalid geometries detected prior to non-buffer repair
    if (
      topologyDiagnostics.showInvalidGeometries &&
      qc.diagnostics.invalidGeometries.features.length > 0
    ) {
      L.geoJSON(qc.diagnostics.invalidGeometries, {
        style: {
          color: '#A21CAF',
          weight: 2.2,
          opacity: 0.95,
          dashArray: '6 3',
          fillColor: '#D946EF',
          fillOpacity: 0.3,
        },
        onEachFeature: (feature, layer) => {
          const props = (feature.properties ?? {}) as Record<string, unknown>;
          const cat =
            typeof props.categoryName === 'string'
              ? props.categoryName
              : 'Polígono';
          const issues =
            typeof props.issues === 'string' ? props.issues : 'anomalía';
          layer.bindTooltip(
            createSafeTooltipText(`Geometría inválida original (${cat}): ${issues}`),
            { sticky: true, direction: 'top', offset: [0, -6] }
          );
        },
      }).addTo(group);
    }

    group.addTo(map);
    topologyDiagnosticGroupRef.current = group;

    if (studyAreaLayerRef.current) {
      studyAreaLayerRef.current.bringToFront();
    }

    return () => {
      if (topologyDiagnosticGroupRef.current && mapRef.current) {
        mapRef.current.removeLayer(topologyDiagnosticGroupRef.current);
        topologyDiagnosticGroupRef.current = null;
      }
    };
  }, [inegiActiveDataset?.topologyQc, topologyDiagnostics]);

  // Sync Dynamic World V1 raster overlay (Classification / Confidence / Valid Obs)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (dwOverlayRef.current) {
      map.removeLayer(dwOverlayRef.current);
      dwOverlayRef.current = null;
    }

    const isVisible = dwLayerConfig?.visible ?? false;
    const opacity = dwLayerConfig?.opacity ?? 0.82;
    if (!isVisible || !dwActiveOverlay) return;

    const overlay = L.imageOverlay(
      dwActiveOverlay.dataUrl,
      dwActiveOverlay.bounds,
      {
        opacity,
        interactive: false,
        zIndex: 270,
        className: 'geocover-pixelated-overlay',
      }
    ).addTo(map);

    dwOverlayRef.current = overlay;

    return () => {
      if (dwOverlayRef.current && mapRef.current) {
        mapRef.current.removeLayer(dwOverlayRef.current);
        dwOverlayRef.current = null;
      }
    };
  }, [dwLayerConfig?.visible, dwActiveOverlay]);

  useEffect(() => {
    if (dwOverlayRef.current) {
      dwOverlayRef.current.setOpacity(dwLayerConfig?.opacity ?? 0.82);
    }
  }, [dwLayerConfig?.opacity]);

  // Dynamic World Point Inspection Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (dwPointMarkerRef.current) {
      map.removeLayer(dwPointMarkerRef.current);
      dwPointMarkerRef.current = null;
    }

    if (!dwPointInspection) return;

    const marker = L.circleMarker(
      [dwPointInspection.lat, dwPointInspection.lng],
      {
        radius: 6,
        color: '#17231B',
        weight: 2,
        fillColor: dwPointInspection.classDef?.color ?? '#FFFFFF',
        fillOpacity: 1,
      }
    ).addTo(map);

    marker.bindTooltip(
      dwPointInspection.classDef
        ? `DW: ${dwPointInspection.classDef.nameEs}${
            dwPointInspection.confidence !== null
              ? ` (${(dwPointInspection.confidence * 100).toFixed(0)}%)`
              : ''
          }`
        : `DW: NoData`,
      { direction: 'top', offset: [0, -8] }
    );

    dwPointMarkerRef.current = marker;
  }, [dwPointInspection]);

  // Sync Module 6 Change Analysis Overlays (Swipe T1/T2 or Persistence / Loss / Gain / Transitions)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const cleanupChangeOverlays = () => {
      if (changeT1OverlayRef.current) {
        map.removeLayer(changeT1OverlayRef.current);
        changeT1OverlayRef.current = null;
      }
      if (changeT2OverlayRef.current) {
        map.removeLayer(changeT2OverlayRef.current);
        changeT2OverlayRef.current = null;
      }
      if (changeThematicOverlayRef.current) {
        map.removeLayer(changeThematicOverlayRef.current);
        changeThematicOverlayRef.current = null;
      }
    };

    cleanupChangeOverlays();

    const isVisible = changeLayerConfig?.visible ?? false;
    const opacity = changeLayerConfig?.opacity ?? 0.86;
    if (!isVisible || !changeResult || changeMapMode === 'sync-dual') {
      return;
    }

    if (changeMapMode === 'swipe' && t1Overlay?.dataUrl && t2Overlay?.dataUrl) {
      const ov1 = L.imageOverlay(t1Overlay.dataUrl, t1Overlay.bounds, {
        opacity,
        interactive: false,
        zIndex: 274,
        className: 'geocover-pixelated-overlay',
      }).addTo(map);

      const ov2 = L.imageOverlay(t2Overlay.dataUrl, t2Overlay.bounds, {
        opacity,
        interactive: false,
        zIndex: 275,
        className: 'geocover-pixelated-overlay',
      }).addTo(map);

      changeT1OverlayRef.current = ov1;
      changeT2OverlayRef.current = ov2;
    } else if (thematicChangeOverlay?.dataUrl) {
      const ov = L.imageOverlay(
        thematicChangeOverlay.dataUrl,
        thematicChangeOverlay.bounds,
        {
          opacity,
          interactive: false,
          zIndex: 275,
          className: 'geocover-pixelated-overlay',
        }
      ).addTo(map);
      changeThematicOverlayRef.current = ov;
    }

    return cleanupChangeOverlays;
  }, [
    changeLayerConfig?.visible,
    changeResult,
    changeMapMode,
    t1Overlay,
    t2Overlay,
    thematicChangeOverlay,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // Smooth opacity update for Module 6 Change overlays
  useEffect(() => {
    const opacity = changeLayerConfig?.opacity ?? 0.86;
    changeT1OverlayRef.current?.setOpacity(opacity);
    changeT2OverlayRef.current?.setOpacity(opacity);
    changeThematicOverlayRef.current?.setOpacity(opacity);
  }, [changeLayerConfig?.opacity]);

  // Pixel-exact CSS clip-path alignment for T2 overlay during Before/After swipe across any pan/zoom
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applySwipeClip = () => {
      const ov2 = changeT2OverlayRef.current;
      const wrapper = wrapperRef.current;
      if (!ov2 || !wrapper) return;
      const img = ov2.getElement();
      if (!img) return;

      if (changeMapMode !== 'swipe') {
        img.style.clipPath = '';
        return;
      }

      const wrapRect = wrapper.getBoundingClientRect();
      const imgRect = img.getBoundingClientRect();
      if (imgRect.width <= 0) return;

      const dividerX = wrapRect.left + (swipePosition / 100) * wrapRect.width;
      const relPct = ((dividerX - imgRect.left) / imgRect.width) * 100;
      const clamped = Math.max(0, Math.min(100, relPct));
      img.style.clipPath = `inset(0 0 0 ${clamped.toFixed(2)}%)`;
    };

    applySwipeClip();
    const rafId = window.requestAnimationFrame(applySwipeClip);

    map.on('move zoom zoomend viewreset resize', applySwipeClip);
    return () => {
      window.cancelAnimationFrame(rafId);
      map.off('move zoom zoomend viewreset resize', applySwipeClip);
    };
  }, [
    swipePosition,
    changeMapMode,
    changeResult,
    t2Overlay,
    changeLayerConfig?.visible,
  ]);

  // Sync Module 7 Sentinel-2 Spectral Index Overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (spectralOverlayRef.current) {
      map.removeLayer(spectralOverlayRef.current);
      spectralOverlayRef.current = null;
    }

    const isVisible = spectralLayerConfig?.visible ?? false;
    const opacity = spectralLayerConfig?.opacity ?? 0.85;
    if (!isVisible || !spectralActiveOverlay?.dataUrl) return;

    const overlay = L.imageOverlay(
      spectralActiveOverlay.dataUrl,
      spectralActiveOverlay.bounds,
      {
        opacity,
        interactive: false,
        zIndex: 278,
        className: 'geocover-pixelated-overlay',
      }
    ).addTo(map);

    spectralOverlayRef.current = overlay;

    return () => {
      if (spectralOverlayRef.current && mapRef.current) {
        mapRef.current.removeLayer(spectralOverlayRef.current);
        spectralOverlayRef.current = null;
      }
    };
  }, [spectralLayerConfig?.visible, spectralActiveOverlay]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (spectralOverlayRef.current) {
      spectralOverlayRef.current.setOpacity(spectralLayerConfig?.opacity ?? 0.85);
    }
  }, [spectralLayerConfig?.opacity]);

  // Spectral Index Point Query Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (spectralPointMarkerRef.current) {
      map.removeLayer(spectralPointMarkerRef.current);
      spectralPointMarkerRef.current = null;
    }

    if (!spectralPointQuery) return;

    const marker = L.circleMarker(
      [spectralPointQuery.lat, spectralPointQuery.lng],
      {
        radius: 6,
        color: '#17231B',
        weight: 2,
        fillColor: '#FFFFFF',
        fillOpacity: 1,
      }
    ).addTo(map);

    marker.bindTooltip(
      spectralPointQuery.value !== null
        ? `${spectralPointQuery.indexId}: ${spectralPointQuery.value.toFixed(3)} (${spectralPointQuery.effectiveResolutionM} m)`
        : `${spectralPointQuery.indexId}: NoData / Nube`,
      { direction: 'top', offset: [0, -8] }
    );

    spectralPointMarkerRef.current = marker;
  }, [spectralPointQuery]);

  // Sync Module 8 Landscape Ecology & Habitat Fragmentation Overlay (Patches / Edges / Core / Isolation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (landscapeOverlayRef.current) {
      map.removeLayer(landscapeOverlayRef.current);
      landscapeOverlayRef.current = null;
    }

    const isVisible = landscapeLayerConfig?.visible ?? false;
    const opacity = landscapeLayerConfig?.opacity ?? 0.86;
    if (!isVisible || !landscapeActiveOverlay?.dataUrl) return;

    const overlay = L.imageOverlay(
      landscapeActiveOverlay.dataUrl,
      landscapeActiveOverlay.bounds,
      {
        opacity,
        interactive: false,
        zIndex: 280,
        className: 'geocover-pixelated-overlay',
      }
    ).addTo(map);

    landscapeOverlayRef.current = overlay;

    return () => {
      if (landscapeOverlayRef.current && mapRef.current) {
        mapRef.current.removeLayer(landscapeOverlayRef.current);
        landscapeOverlayRef.current = null;
      }
    };
  }, [landscapeLayerConfig?.visible, landscapeActiveOverlay]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (landscapeOverlayRef.current) {
      landscapeOverlayRef.current.setOpacity(
        landscapeLayerConfig?.opacity ?? 0.86
      );
    }
  }, [landscapeLayerConfig?.opacity]);

  // Sync Study Area GeoJSON layer & opacity
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (studyAreaLayerRef.current) {
      map.removeLayer(studyAreaLayerRef.current);
      studyAreaLayerRef.current = null;
    }

    const isVisible = studyAreaLayerConfig?.visible ?? true;
    const opacity = studyAreaLayerConfig?.opacity ?? 0.85;

    if (!studyArea.feature || !isVisible) return;

    const isEditing = interactionMode === 'edit-geometry';

    const geoJsonLayer = L.geoJSON(studyArea.feature, {
      style: {
        color: isEditing ? '#7A542E' : '#1B4332',
        weight: isEditing ? 2.5 : 2.5,
        dashArray: isEditing ? '6 4' : undefined,
        opacity,
        fillColor: isEditing ? '#A67C52' : '#40916C',
        fillOpacity: opacity * 0.22,
      },
    }).addTo(map);

    studyAreaLayerRef.current = geoJsonLayer;
  }, [
    studyArea.feature,
    studyAreaLayerConfig?.visible,
    studyAreaLayerConfig?.opacity,
    interactionMode,
  ]);

  // Interactive Vertex Editor for Polygon / MultiPolygon exterior rings
  useEffect(() => {
    const editGroup = editGroupRef.current;
    if (!editGroup) return;
    editGroup.clearLayers();

    if (
      interactionMode !== 'edit-geometry' ||
      !studyArea.feature ||
      !studyArea.metrics ||
      studyArea.metrics.vertexCount > MAX_EDITABLE_VERTICES
    ) {
      return;
    }

    const currentFeature = studyArea.feature;

    const updateGeometryRings = (
      mutator: (polygons: Position[][][]) => Position[][][]
    ) => {
      const cur = studyAreaRef.current;
      if (!cur.feature) return;

      const rawPolys: Position[][][] =
        cur.feature.geometry.type === 'Polygon'
          ? [cur.feature.geometry.coordinates.map((r) => r.map((p) => [...p]))]
          : cur.feature.geometry.coordinates.map((poly) =>
              poly.map((r) => r.map((p) => [...p]))
            );

      const updatedPolys = mutator(rawPolys);

      const nextFeature: Feature<Polygon | MultiPolygon> =
        cur.feature.geometry.type === 'Polygon'
          ? {
              type: 'Feature',
              properties: { ...(cur.feature.properties ?? {}) },
              geometry: {
                type: 'Polygon',
                coordinates: updatedPolys[0],
              },
            }
          : {
              type: 'Feature',
              properties: { ...(cur.feature.properties ?? {}) },
              geometry: {
                type: 'MultiPolygon',
                coordinates: updatedPolys,
              },
            };

      setStudyAreaGeometry(nextFeature, {
        name: cur.name,
        source: cur.source ?? 'draw-polygon',
        crsDetected: cur.validation?.crsDetected ?? 'EPSG:4326 (WGS84)',
        wasReprojected: cur.validation?.wasReprojected ?? false,
        bufferRadiusKm: null,
        sourceAttribution: cur.sourceAttribution,
        autoCenter: false,
        keepEditMode: true,
      });
    };

    const polys: Position[][][] =
      currentFeature.geometry.type === 'Polygon'
        ? [currentFeature.geometry.coordinates]
        : currentFeature.geometry.coordinates;

    const vertexIcon = createVertexHandleIcon();
    const midpointIcon = createMidpointHandleIcon();

    polys.forEach((poly, polyIdx) => {
      const outerRing = poly[0];
      if (!outerRing || outerRing.length < 4) return;
      const uniqueCount = outerRing.length - 1;

      for (let vIdx = 0; vIdx < uniqueCount; vIdx++) {
        const [lng, lat] = outerRing[vIdx];

        const marker = L.marker([lat, lng], {
          draggable: true,
          icon: vertexIcon,
          zIndexOffset: 700,
        }).addTo(editGroup);

        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          updateGeometryRings((draft) => {
            const ring = draft[polyIdx][0];
            ring[vIdx] = [Number(pos.lng.toFixed(6)), Number(pos.lat.toFixed(6))];
            if (vIdx === 0) {
              ring[ring.length - 1] = [...ring[0]];
            }
            return draft;
          });
        });

        marker.on('contextmenu', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev.originalEvent);
          L.DomEvent.preventDefault(ev.originalEvent);
          if (uniqueCount <= 3) return;
          updateGeometryRings((draft) => {
            const ring = draft[polyIdx][0];
            const openRing = ring.slice(0, -1);
            openRing.splice(vIdx, 1);
            openRing.push([...openRing[0]]);
            draft[polyIdx][0] = openRing;
            return draft;
          });
        });

        // Midpoint insertion handle
        const nextIdx = (vIdx + 1) % uniqueCount;
        const [nextLng, nextLat] = outerRing[nextIdx];
        const midLat = (lat + nextLat) / 2;
        const midLng = (lng + nextLng) / 2;

        const midMarker = L.marker([midLat, midLng], {
          icon: midpointIcon,
          zIndexOffset: 650,
        }).addTo(editGroup);

        midMarker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev.originalEvent);
          updateGeometryRings((draft) => {
            const ring = draft[polyIdx][0];
            const openRing = ring.slice(0, -1);
            openRing.splice(vIdx + 1, 0, [
              Number(midLng.toFixed(6)),
              Number(midLat.toFixed(6)),
            ]);
            openRing.push([...openRing[0]]);
            draft[polyIdx][0] = openRing;
            return draft;
          });
        });
      }
    });
  }, [interactionMode, studyArea.feature, studyArea.metrics, setStudyAreaGeometry]);

  // Sync Graticule visibility, opacity, and map movement
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const visible = graticuleLayerConfig?.visible ?? false;
    const opacity = graticuleLayerConfig?.opacity ?? 0.45;

    redrawGraticule(visible, opacity);

    const onMove = () => redrawGraticule(visible, opacity);
    map.on('moveend zoomend', onMove);
    return () => {
      map.off('moveend zoomend', onMove);
    };
  }, [graticuleLayerConfig?.visible, graticuleLayerConfig?.opacity, redrawGraticule]);

  // Execute imperative map commands
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapCommand) return;

    switch (mapCommand.type) {
      case 'zoom-in':
        map.zoomIn();
        break;
      case 'zoom-out':
        map.zoomOut();
        break;
      case 'set-zoom':
        map.setZoom(mapCommand.zoom);
        break;
      case 'fly-to':
        map.flyTo(mapCommand.center, mapCommand.zoom, { duration: 0.65 });
        break;
      case 'reset-view':
        map.flyTo(DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM, { duration: 0.65 });
        break;
      case 'fit-study-area':
        if (studyAreaLayerRef.current) {
          const bounds = studyAreaLayerRef.current.getBounds();
          if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [52, 52], maxZoom: 15 });
          }
        }
        break;
    }
  }, [mapCommand]);

  // Sync native browser fullscreen state changes
  useEffect(() => {
    const handleFsChange = () => {
      const nativeActive = Boolean(document.fullscreenElement);
      setIsFullscreen(nativeActive || isCssFullscreen);
      setTimeout(() => mapRef.current?.invalidateSize({ animate: false }), 60);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, [isCssFullscreen]);

  const handleToggleFullscreen = useCallback(async () => {
    const el = wrapperRef.current;
    if (!el) return;

    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        setIsCssFullscreen(false);
        setIsFullscreen(false);
      }
      return;
    }

    if (isCssFullscreen) {
      setIsCssFullscreen(false);
      setIsFullscreen(false);
      setTimeout(() => mapRef.current?.invalidateSize({ animate: false }), 60);
      return;
    }

    if (el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        setIsFullscreen(true);
        return;
      } catch {
        // Fallback for sandboxed iframes
      }
    }

    setIsCssFullscreen(true);
    setIsFullscreen(true);
    setTimeout(() => mapRef.current?.invalidateSize({ animate: false }), 60);
  }, [isCssFullscreen]);

  const crosshairActive =
    interactionMode === 'draw-polygon' ||
    interactionMode === 'draw-bbox' ||
    interactionMode === 'pick-point' ||
    interactionMode === 'query-landcover' ||
    interactionMode === 'query-dynamic-world' ||
    interactionMode === 'query-spectral';

  const showChangeSwipe =
    activeModuleId === 'change-analysis' &&
    Boolean(changeResult) &&
    changeMapMode === 'swipe' &&
    Boolean(changeLayerConfig?.visible);

  const showSyncDualMaps =
    activeModuleId === 'change-analysis' &&
    Boolean(changeResult) &&
    changeMapMode === 'sync-dual' &&
    Boolean(changeLayerConfig?.visible);

  return (
    <div
      ref={wrapperRef}
      className={`relative flex-1 overflow-hidden bg-[#E8ECE9] ${
        crosshairActive ? 'geocover-crosshair' : ''
      } ${
        isCssFullscreen ? 'fixed inset-0 z-50 h-screen w-screen' : 'h-full w-full'
      }`}
    >
      <div
        ref={mapContainerRef}
        className="h-full w-full"
        aria-label="Visor cartográfico interactivo GeoCOVER"
      />

      {showChangeSwipe && <ChangeSwipeOverlay containerRef={wrapperRef} />}

      {showSyncDualMaps && <SyncDualMapsOverlay />}

      {!showSyncDualMaps && (
        <MapControlsOverlay
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
        />
      )}

      {!showSyncDualMaps && <CoordinateBar />}
    </div>
  );
}
