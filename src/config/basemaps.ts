import type { BasemapDefinition } from '../types/geospatial';

export const BASEMAPS: BasemapDefinition[] = [
  {
    id: 'streets',
    name: 'Calles',
    provider: 'OpenStreetMap',
    description: 'Cartografía base vectorial estándar con red vial, localidades e hidrografía.',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    plainAttribution: '© OpenStreetMap contributors',
    maxZoom: 19,
  },
  {
    id: 'satellite',
    name: 'Satelital',
    provider: 'Esri World Imagery',
    description: 'Mosaico global de imágenes satelitales y aéreas de alta resolución espacial.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution:
      'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    plainAttribution: 'Tiles © Esri — Maxar, Earthstar Geographics, GIS User Community',
    maxZoom: 18,
  },
  {
    id: 'topographic',
    name: 'Topográfico',
    provider: 'OpenTopoMap',
    description: 'Relieve sombreado, curvas de nivel y elevaciones derivadas de SRTM y OSM.',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    attribution:
      'Map data: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, <a href="https://viewfinderpanoramas.org" target="_blank" rel="noopener noreferrer">SRTM</a> | Map style: &copy; <a href="https://opentopomap.org" target="_blank" rel="noopener noreferrer">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC-BY-SA</a>)',
    plainAttribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)',
    maxZoom: 17,
  },
];

export const BASEMAP_MAP: Record<string, BasemapDefinition> = Object.fromEntries(
  BASEMAPS.map((item) => [item.id, item])
);
