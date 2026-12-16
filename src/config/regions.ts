import type { RegionPreset } from '../types/geospatial';

export const DEFAULT_MAP_CENTER: [number, number] = [23.6345, -102.5528];
export const DEFAULT_MAP_ZOOM = 5;

export const REGION_PRESETS: RegionPreset[] = [
  {
    id: 'mexico',
    name: 'República Mexicana',
    subtitle: 'Extensión nacional',
    center: [23.6345, -102.5528],
    zoom: 5,
  },
  {
    id: 'valle-mexico',
    name: 'Cuenca de México',
    subtitle: 'Eje Neovolcánico',
    center: [19.4326, -99.1332],
    zoom: 10,
  },
  {
    id: 'calakmul',
    name: 'Región Calakmul',
    subtitle: 'Selva Maya, Campeche',
    center: [18.42, -89.81],
    zoom: 9,
  },
  {
    id: 'lacandona',
    name: 'Selva Lacandona',
    subtitle: 'Chiapas',
    center: [16.55, -91.05],
    zoom: 9,
  },
  {
    id: 'sierra-tarahumara',
    name: 'Sierra Tarahumara',
    subtitle: 'Sierra Madre Occidental',
    center: [27.55, -107.65],
    zoom: 8,
  },
  {
    id: 'global',
    name: 'Vista global',
    subtitle: 'Escala planetaria',
    center: [15.0, -35.0],
    zoom: 2,
  },
];
