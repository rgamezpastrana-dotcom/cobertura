import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { BASEMAP_MAP } from '../config/basemaps';
import { INITIAL_LAYERS } from '../config/modules';
import { DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM } from '../config/regions';
import type {
  BasemapId,
  CoordinateFormat,
  LayerItem,
  MapInteractionMode,
  MapViewState,
  ModuleId,
  SiteAnchorPoint,
  StudyAreaSource,
  StudyAreaState,
} from '../types/geospatial';
import {
  computeStudyAreaMetrics,
  normalizeAndValidatePolygon,
} from '../utils/geometry';

export type MapCommandInput =
  | { type: 'zoom-in' }
  | { type: 'zoom-out' }
  | { type: 'set-zoom'; zoom: number }
  | { type: 'fly-to'; center: [number, number]; zoom: number }
  | { type: 'fit-study-area' }
  | { type: 'reset-view' };

export type MapCommand = MapCommandInput & { id: number };

export interface SetStudyAreaOptions {
  name: string;
  source: StudyAreaSource;
  crsDetected?: string;
  wasReprojected?: boolean;
  bufferRadiusKm?: number | null;
  sourceAttribution?: string | null;
  autoCenter?: boolean;
  keepEditMode?: boolean;
}

interface GeoCoverContextValue {
  // Navigation & layout
  activeModuleId: ModuleId;
  setActiveModuleId: (id: ModuleId) => void;
  sidebarTab: 'modules' | 'layers';
  setSidebarTab: (tab: 'modules' | 'layers') => void;
  isSidebarOpen: boolean;
  setIsSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  isResultsOpen: boolean;
  setIsResultsOpen: (open: boolean) => void;
  toggleResults: () => void;

  // Site Anchor Point (search, coords, map click)
  anchorPoint: SiteAnchorPoint | null;
  setAnchorPoint: (point: SiteAnchorPoint | null, flyTo?: boolean) => void;
  clearAnchorPoint: () => void;

  // Global Study Area (AOI)
  studyArea: StudyAreaState;
  setStudyAreaGeometry: (
    feature: Feature<Polygon | MultiPolygon>,
    options: SetStudyAreaOptions
  ) => { ok: true } | { ok: false; error: string };
  clearStudyArea: () => void;
  startEditingStudyArea: () => void;
  finishEditingStudyArea: () => void;
  cancelEditingStudyArea: () => void;

  // Global Basemap & Layers
  basemapId: BasemapId;
  setBasemapId: (id: BasemapId) => void;
  basemapOpacity: number;
  setBasemapOpacity: (opacity: number) => void;
  layers: LayerItem[];
  toggleLayerVisibility: (layerId: string) => void;
  setLayerVisibility: (layerId: string, visible: boolean) => void;
  setLayerOpacity: (layerId: string, opacity: number) => void;

  // Map View & Interaction
  mapView: MapViewState;
  updateMapPosition: (center: [number, number], zoom: number) => void;
  setCursorCoords: (coords: [number, number] | null) => void;
  toggleCoordFormat: () => void;
  interactionMode: MapInteractionMode;
  setInteractionMode: (mode: MapInteractionMode) => void;
  draftVertexCount: number;
  setDraftVertexCount: (count: number) => void;
  finishDrawTrigger: number;
  triggerFinishDraw: () => void;
  undoDrawTrigger: number;
  triggerUndoDraw: () => void;
  cancelDraw: () => void;

  // Map Commands
  mapCommand: MapCommand | null;
  dispatchMapCommand: (cmd: MapCommandInput) => void;
}

const EMPTY_STUDY_AREA: StudyAreaState = {
  feature: null,
  name: '',
  source: null,
  sourceAttribution: null,
  bufferRadiusKm: null,
  metrics: null,
  validation: null,
  updatedAt: null,
};

const GeoCoverContext = createContext<GeoCoverContextValue | null>(null);

export function GeoCoverProvider({ children }: { children: React.ReactNode }) {
  const [activeModuleId, setActiveModuleIdState] = useState<ModuleId>('study-area');
  const [sidebarTab, setSidebarTab] = useState<'modules' | 'layers'>('modules');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [isResultsOpen, setIsResultsOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1200 : true
  );

  const [anchorPoint, setAnchorPointState] = useState<SiteAnchorPoint | null>(null);
  const [studyArea, setStudyArea] = useState<StudyAreaState>(EMPTY_STUDY_AREA);
  const editSnapshotRef = useRef<StudyAreaState | null>(null);

  const [basemapId, setBasemapIdState] = useState<BasemapId>('streets');
  const [basemapOpacity, setBasemapOpacityState] = useState<number>(1);
  const [layers, setLayers] = useState<LayerItem[]>(INITIAL_LAYERS);

  const [mapView, setMapView] = useState<MapViewState>({
    center: DEFAULT_MAP_CENTER,
    zoom: DEFAULT_MAP_ZOOM,
    minZoom: 2,
    maxZoom: BASEMAP_MAP.streets.maxZoom,
    cursorCoords: null,
    coordFormat: 'DD',
  });
  const currentZoomRef = useRef<number>(DEFAULT_MAP_ZOOM);
  currentZoomRef.current = mapView.zoom;

  const [interactionMode, setInteractionModeState] = useState<MapInteractionMode>('pan');
  const [draftVertexCount, setDraftVertexCount] = useState<number>(0);
  const [finishDrawTrigger, setFinishDrawTrigger] = useState<number>(0);
  const [undoDrawTrigger, setUndoDrawTrigger] = useState<number>(0);
  const [mapCommand, setMapCommand] = useState<MapCommand | null>(null);

  const dispatchMapCommand = useCallback((cmd: MapCommandInput) => {
    setMapCommand({ ...cmd, id: Date.now() + Math.random() });
  }, []);

  const setActiveModuleId = useCallback((id: ModuleId) => {
    setActiveModuleIdState(id);
    // Preserve active study area and layers across module switches; exit temporary drawing modes
    setInteractionModeState((prev) => (prev === 'pan' ? prev : 'pan'));
    setDraftVertexCount(0);
    editSnapshotRef.current = null;
  }, []);

  const setAnchorPoint = useCallback(
    (point: SiteAnchorPoint | null, flyTo = true) => {
      setAnchorPointState(point);
      if (point && flyTo) {
        dispatchMapCommand({
          type: 'fly-to',
          center: [point.lat, point.lng],
          zoom: Math.max(currentZoomRef.current, 11),
        });
      }
    },
    [dispatchMapCommand]
  );

  const clearAnchorPoint = useCallback(() => {
    setAnchorPointState(null);
  }, []);

  const setBasemapId = useCallback((id: BasemapId) => {
    setBasemapIdState(id);
    const maxZoom = BASEMAP_MAP[id]?.maxZoom ?? 18;
    setMapView((prev) => ({
      ...prev,
      maxZoom,
      zoom: Math.min(prev.zoom, maxZoom),
    }));
  }, []);

  const setBasemapOpacity = useCallback((opacity: number) => {
    const clamped = Math.max(0.1, Math.min(1, opacity));
    setBasemapOpacityState(clamped);
  }, []);

  const toggleLayerVisibility = useCallback((layerId: string) => {
    setLayers((prev) =>
      prev.map((layer) =>
        layer.id === layerId && layer.status === 'active'
          ? { ...layer, visible: !layer.visible }
          : layer
      )
    );
  }, []);

  const setLayerVisibility = useCallback((layerId: string, visible: boolean) => {
    setLayers((prev) =>
      prev.map((layer) =>
        layer.id === layerId && layer.status === 'active'
          ? { ...layer, visible }
          : layer
      )
    );
  }, []);

  const setLayerOpacity = useCallback((layerId: string, opacity: number) => {
    const clamped = Math.max(0, Math.min(1, opacity));
    setLayers((prev) =>
      prev.map((layer) =>
        layer.id === layerId ? { ...layer, opacity: clamped } : layer
      )
    );
  }, []);

  const setStudyAreaGeometry = useCallback(
    (
      rawFeature: Feature<Polygon | MultiPolygon>,
      options: SetStudyAreaOptions
    ): { ok: true } | { ok: false; error: string } => {
      const validated = normalizeAndValidatePolygon(
        rawFeature,
        options.crsDetected ?? 'EPSG:4326 (WGS84)',
        options.wasReprojected ?? false
      );

      if ('error' in validated) {
        return { ok: false, error: validated.error };
      }

      const metrics = computeStudyAreaMetrics(validated.feature);
      setStudyArea({
        feature: validated.feature,
        name: options.name,
        source: options.source,
        sourceAttribution: options.sourceAttribution ?? null,
        bufferRadiusKm: options.bufferRadiusKm ?? null,
        metrics,
        validation: validated.validation,
        updatedAt: new Date().toISOString(),
      });

      setLayers((prev) =>
        prev.map((layer) =>
          layer.id === 'study-area-layer' ? { ...layer, visible: true } : layer
        )
      );

      if (!options.keepEditMode) {
        setInteractionModeState('pan');
        setDraftVertexCount(0);
        editSnapshotRef.current = null;
      }

      if (options.autoCenter !== false) {
        // Delay slightly so Leaflet GeoJSON layer updates before fitBounds executes
        setTimeout(() => {
          dispatchMapCommand({ type: 'fit-study-area' });
        }, 40);
      }

      return { ok: true };
    },
    [dispatchMapCommand]
  );

  const clearStudyArea = useCallback(() => {
    setStudyArea(EMPTY_STUDY_AREA);
    setInteractionModeState('pan');
    setDraftVertexCount(0);
    editSnapshotRef.current = null;
  }, []);

  const startEditingStudyArea = useCallback(() => {
    if (!studyArea.feature) return;
    editSnapshotRef.current = studyArea;
    setLayers((prev) =>
      prev.map((layer) =>
        layer.id === 'study-area-layer' ? { ...layer, visible: true } : layer
      )
    );
    setInteractionModeState('edit-geometry');
  }, [studyArea]);

  const finishEditingStudyArea = useCallback(() => {
    editSnapshotRef.current = null;
    setInteractionModeState('pan');
  }, []);

  const cancelEditingStudyArea = useCallback(() => {
    if (editSnapshotRef.current) {
      setStudyArea(editSnapshotRef.current);
      editSnapshotRef.current = null;
    }
    setInteractionModeState('pan');
  }, []);

  const updateMapPosition = useCallback((center: [number, number], zoom: number) => {
    setMapView((prev) => {
      if (
        Math.abs(prev.center[0] - center[0]) < 1e-6 &&
        Math.abs(prev.center[1] - center[1]) < 1e-6 &&
        prev.zoom === zoom
      ) {
        return prev;
      }
      return { ...prev, center, zoom };
    });
  }, []);

  const setCursorCoords = useCallback((coords: [number, number] | null) => {
    setMapView((prev) => ({ ...prev, cursorCoords: coords }));
  }, []);

  const toggleCoordFormat = useCallback(() => {
    setMapView((prev) => ({
      ...prev,
      coordFormat: prev.coordFormat === 'DD' ? ('DMS' as CoordinateFormat) : 'DD',
    }));
  }, []);

  const setInteractionMode = useCallback((mode: MapInteractionMode) => {
    if (mode !== 'edit-geometry') {
      editSnapshotRef.current = null;
    }
    setInteractionModeState(mode);
    setDraftVertexCount(0);
  }, []);

  const triggerFinishDraw = useCallback(() => {
    setFinishDrawTrigger((n) => n + 1);
  }, []);

  const triggerUndoDraw = useCallback(() => {
    setUndoDrawTrigger((n) => n + 1);
  }, []);

  const cancelDraw = useCallback(() => {
    if (interactionMode === 'edit-geometry' && editSnapshotRef.current) {
      setStudyArea(editSnapshotRef.current);
      editSnapshotRef.current = null;
    }
    setInteractionModeState('pan');
    setDraftVertexCount(0);
  }, [interactionMode]);

  const toggleSidebar = useCallback(() => setIsSidebarOpen((v) => !v), []);
  const toggleResults = useCallback(() => setIsResultsOpen((v) => !v), []);

  const value = useMemo<GeoCoverContextValue>(
    () => ({
      activeModuleId,
      setActiveModuleId,
      sidebarTab,
      setSidebarTab,
      isSidebarOpen,
      setIsSidebarOpen,
      toggleSidebar,
      isResultsOpen,
      setIsResultsOpen,
      toggleResults,
      anchorPoint,
      setAnchorPoint,
      clearAnchorPoint,
      studyArea,
      setStudyAreaGeometry,
      clearStudyArea,
      startEditingStudyArea,
      finishEditingStudyArea,
      cancelEditingStudyArea,
      basemapId,
      setBasemapId,
      basemapOpacity,
      setBasemapOpacity,
      layers,
      toggleLayerVisibility,
      setLayerVisibility,
      setLayerOpacity,
      mapView,
      updateMapPosition,
      setCursorCoords,
      toggleCoordFormat,
      interactionMode,
      setInteractionMode,
      draftVertexCount,
      setDraftVertexCount,
      finishDrawTrigger,
      triggerFinishDraw,
      undoDrawTrigger,
      triggerUndoDraw,
      cancelDraw,
      mapCommand,
      dispatchMapCommand,
    }),
    [
      activeModuleId,
      setActiveModuleId,
      sidebarTab,
      isSidebarOpen,
      toggleSidebar,
      isResultsOpen,
      toggleResults,
      anchorPoint,
      setAnchorPoint,
      clearAnchorPoint,
      studyArea,
      setStudyAreaGeometry,
      clearStudyArea,
      startEditingStudyArea,
      finishEditingStudyArea,
      cancelEditingStudyArea,
      basemapId,
      setBasemapId,
      basemapOpacity,
      setBasemapOpacity,
      layers,
      toggleLayerVisibility,
      setLayerVisibility,
      setLayerOpacity,
      mapView,
      updateMapPosition,
      setCursorCoords,
      toggleCoordFormat,
      interactionMode,
      setInteractionMode,
      draftVertexCount,
      finishDrawTrigger,
      triggerFinishDraw,
      undoDrawTrigger,
      triggerUndoDraw,
      cancelDraw,
      mapCommand,
      dispatchMapCommand,
    ]
  );

  return <GeoCoverContext.Provider value={value}>{children}</GeoCoverContext.Provider>;
}

export function useGeoCover(): GeoCoverContextValue {
  const ctx = useContext(GeoCoverContext);
  if (!ctx) {
    throw new Error('useGeoCover must be used within a GeoCoverProvider');
  }
  return ctx;
}
