import type { LayerItem, ModuleDefinition } from '../types/geospatial';

export const GEOCOVER_MODULES: ModuleDefinition[] = [
  {
    id: 'study-area',
    order: 1,
    title: 'Área de estudio',
    shortTitle: 'Área de estudio',
    status: 'active',
    summary:
      'Selección, digitalización, edición, validación e importación/exportación del área de estudio con búsqueda geográfica, buffers circulares geodésicos, archivos GeoJSON/KML/Shapefile ZIP y unidades territoriales verificadas.',
    plannedSources: [
      'Búsqueda geográfica y coordenadas WGS84',
      'Buffers circulares geodésicos (1–50 km y personalizados)',
      'Archivos GeoJSON, KML y Shapefile ZIP',
      'Límites verificados (OpenStreetMap / servicios GeoJSON)',
    ],
    engines: ['Leaflet', 'Turf.js'],
    deliverables: [
      'Superficie geodésica en hectáreas y km²',
      'Perímetro, centroide y coordenadas extremas (WGS84)',
      'Validación de geometría y exportación GeoJSON / KML',
    ],
  },
  {
    id: 'mexico-vegetation',
    order: 2,
    title: 'Vegetación y uso del suelo de México',
    shortTitle: 'Vegetación México',
    status: 'active',
    summary:
      'Cartografía oficial INEGI de Uso del Suelo y Vegetación escala 1:250 000 (Series I–VII) con servicio WMS oficial, carga particionada por serie/entidad (FlatGeobuf/GeoJSON), importación directa GeoJSON/Shapefile ZIP, recorte al área de estudio, inspección de polígonos y tabla de homologación temporal editable.',
    plannedSources: [
      'INEGI — Carta de Uso del Suelo y Vegetación 1:250 000 (Series I–VII, WMS oficial)',
      'Archivos vectoriales particionados por serie/entidad (FlatGeobuf / GeoJSON)',
      'Importación directa de GeoJSON y Shapefile ZIP oficiales',
    ],
    engines: ['Leaflet', 'Turf.js', 'Recharts'],
    deliverables: [
      'Categorías originales INEGI con claves y fases secundarias (VSa/VSs/VSh)',
      'Recorte espacial por área de estudio y composición en ha / km² / %',
      'Vista generalizada opcional y tabla de homologación editable',
    ],
  },
  {
    id: 'global-landcover',
    order: 3,
    title: 'Cobertura terrestre mundial',
    shortTitle: 'Cobertura mundial',
    status: 'active',
    summary:
      'Consulta, visualización, identificación puntual y cálculo de superficies sobre productos globales reales: Esri Sentinel-2 10 m Land Cover (2017–2025), ESA WorldCover 10 m (2020 v100 y 2021 v200 vía COG HTTP Range) y GeoTIFF categóricos locales.',
    plannedSources: [
      'Esri / Impact Observatory — Sentinel-2 10m Land Use/Land Cover (ImageServer)',
      'ESA WorldCover 10 m — 2020 (v100) y 2021 (v200) Cloud Optimized GeoTIFF',
      'Archivos GeoTIFF categóricos locales (.tif / .tiff)',
    ],
    engines: ['Leaflet', 'GeoTIFF.js', 'Turf.js', 'Recharts'],
    deliverables: [
      'Visualización temática con simbología oficial y selección de clases',
      'Consulta puntual de categoría original y verificación de año',
      'Superficies en ha y km² calculadas desde valores categóricos originales',
    ],
  },
  {
    id: 'dynamic-world',
    order: 4,
    title: 'Dynamic World',
    shortTitle: 'Dynamic World',
    status: 'active',
    summary:
      'Análisis temporal de la cobertura terrestre a 10 m con datos reales de GOOGLE/DYNAMICWORLD/V1: moda temporal de label o mayor probabilidad media (9 bandas), umbrales de probabilidad y observaciones válidas, capas de confianza y conteo, comparación entre periodos, animación temporal, backend autorizado o importación GeoTIFF/CSV y script independiente de GEE.',
    plannedSources: [
      'Google Earth Engine — GOOGLE/DYNAMICWORLD/V1 (vía backend autorizado)',
      'GeoTIFF y CSV exportados desde GEE (local o servidor público HTTPS)',
      'Script independiente para Google Earth Engine Code Editor',
    ],
    engines: ['Leaflet', 'GeoTIFF.js', 'Turf.js', 'Recharts'],
    deliverables: [
      'Composiciones mensuales, estacionales, anuales y multianuales recortadas al AOI',
      'Capas de clasificación (9 clases), confianza del modelo y observaciones válidas',
      'Comparación entre dos periodos, animación temporal y script GEE descargable',
    ],
  },
  {
    id: 'territorial-stats',
    order: 5,
    title: 'Estadísticas territoriales',
    shortTitle: 'Estadísticas',
    status: 'active',
    summary:
      'Cuantificación individual por categoría sobre superficies geodésicas: área en ha y km², porcentaje respecto al área total y respecto a datos válidos, cobertura dominante, área sin datos (NoData), tarjetas KPI, gráficas circulares/barras y tablas descargables CSV/JSON.',
    plannedSources: [
      'Esri Sentinel-2 10m (GeoTIFF categórico alineado)',
      'ESA WorldCover 10m COG, Dynamic World V1, GeoTIFF local e INEGI USyV',
    ],
    engines: ['Turf.js', 'GeoTIFF.js', 'Recharts'],
    deliverables: [
      'Superficie por categoría, % total y % sobre área válida',
      'Cobertura dominante, superficie sin datos y número de categorías',
      'Gráficas circulares, barras horizontales y exportación CSV / JSON',
    ],
  },
  {
    id: 'change-analysis',
    order: 6,
    title: 'Análisis de cambios',
    shortTitle: 'Cambios',
    status: 'active',
    summary:
      'Comparación multitemporal sobre cuadrícula común alineada (remuestreo exclusivo por vecino más cercano en Web Worker): mapas sincronizados, deslizador antes/después, cartografía de permanencia/pérdida/ganancia/transición, matriz N×N, tasas anuales, evolución multianual y diagrama Sankey.',
    plannedSources: [
      'Pares multitemporales del mismo producto (Esri Sentinel-2 2017–2025, ESA WorldCover 2020/2021, Dynamic World o GeoTIFF)',
      'Comparación entre productos distintos sujeta a tabla de homologación editable',
    ],
    engines: ['Web Worker', 'Leaflet', 'GeoTIFF.js', 'Recharts'],
    deliverables: [
      'Mapas sincronizados y deslizador interactivo antes/después',
      'Matriz completa de transición, persistencia, pérdida/ganancia bruta y tasa anual',
      'Diagrama Sankey, evolución anual y reporte explícito de área excluida',
    ],
  },
  {
    id: 'spectral-indices',
    order: 7,
    title: 'Índices espectrales',
    shortTitle: 'Índices espectrales',
    status: 'active',
    summary:
      'Cálculo y análisis de índices espectrales Sentinel-2 (NDVI, EVI, SAVI, GNDVI a 10 m; NDMI, NBR, MNDWI y dNBR a 20 m) con conversión a reflectancia, enmascaramiento de nubes (Cloud Score+ en GEE / SCL en COG), consulta puntual, histogramas, perfiles temporales, comparación entre fechas, estadísticas por tipo de vegetación y descarga GeoTIFF/CSV.',
    plannedSources: [
      'COPERNICUS/S2_SR_HARMONIZED + Cloud Score+ (Backend GEE autorizado / Script GEE)',
      'Sentinel-2 L2A STAC COG directo (HTTP Range + máscara SCL)',
      'Importación local de GeoTIFF preprocesados (índice o bandas de reflectancia)',
    ],
    engines: ['GeoTIFF.js', 'Proj4', 'Leaflet', 'Recharts'],
    deliverables: [
      'Mapas con rampas cromáticas calibradas y resolución nativa documentada (10 m vs 20 m)',
      'Estadísticas, histogramas, perfiles temporales y zonal por tipo de vegetación',
      'Descarga directa de GeoTIFF (Float32 EPSG:4326) y tablas CSV',
    ],
  },
  {
    id: 'landscape-ecology',
    order: 8,
    title: 'Ecología del paisaje',
    shortTitle: 'Ecología paisaje',
    status: 'active',
    summary:
      'Análisis de fragmentación del hábitat en Web Worker: identificación de parches por componentes conectados (4 u 8 vecinos), métricas de área/borde/núcleo (10–500 m), distancia al vecino más cercano (ENN), diversidad de Shannon y Simpson, conectividad estructural (COHESION, MESH, CONNECT), mapas de parches/bordes/núcleo/aislamiento y comparación entre dos periodos.',
    plannedSources: [
      'Capas categóricas reales (Esri Sentinel-2 10m, ESA WorldCover 10m, Dynamic World V1, GeoTIFF e INEGI USyV)',
    ],
    engines: ['Web Worker', 'Leaflet', 'GeoTIFF.js', 'Recharts'],
    deliverables: [
      '14 métricas estructurales con fórmulas, unidades y convenciones documentadas',
      'Mapas de parches, bordes, áreas núcleo y aislamiento espacial (ENN)',
      'Distribución de tamaños de parches y comparación cuantitativa entre dos periodos',
    ],
  },
  {
    id: 'export-results',
    order: 9,
    title: 'Exportación científica y cartográfica',
    shortTitle: 'Exportación',
    status: 'active',
    summary:
      'Composición cartográfica verificable en PNG y PDF a 150 y 300 dpi (A4 y Carta, horizontal/vertical) sin capturas CORS, exportación de GeoTIFF categóricos y espectrales preservando códigos/NoData/EPSG:4326, GeoJSON, KML, CSV, XLSX multi-hoja, gráficas PNG/SVG e informe científico automático en PDF de 11 secciones.',
    plannedSources: [
      'Capas vectoriales y rásteres reales cargados en GeoCOVER',
      'Resultados calculados de los módulos 1 a 8',
    ],
    engines: ['Canvas 2D', 'jsPDF', 'GeoTIFF', 'OOXML XLSX', 'SVG'],
    deliverables: [
      'Mapas PDF/PNG a 150 y 300 dpi con 12 elementos cartográficos verificables',
      'GeoTIFF (Uint16/Float32), GeoJSON, KML, CSV, XLSX y gráficas PNG/SVG',
      'Informe científico automático en PDF (11 secciones con datos reales)',
    ],
  },
];

export const INITIAL_LAYERS: LayerItem[] = [
  {
    id: 'study-area-layer',
    name: 'Polígono de área de estudio',
    category: 'study-area',
    moduleId: 'study-area',
    visible: true,
    opacity: 0.85,
    status: 'active',
    provider: 'Definición del usuario (WGS84)',
    description: 'Límite vectorial del polígono de análisis almacenado en el estado global.',
  },
  {
    id: 'graticule-layer',
    name: 'Retícula geográfica (WGS84)',
    category: 'reference',
    visible: false,
    opacity: 0.45,
    status: 'active',
    provider: 'Referencia cartográfica matemática (EPSG:4326)',
    description: 'Paralelos y meridianos adaptativos según el nivel de zoom actual.',
  },
  {
    id: 'inegi-usv-layer',
    name: 'Vegetación y uso del suelo (México · INEGI 1:250 000)',
    category: 'thematic',
    moduleId: 'mexico-vegetation',
    visible: false,
    opacity: 0.75,
    status: 'active',
    provider: 'INEGI USyV 1:250 000 (Series I–VII · WMS oficial / Vectorial)',
    description:
      'Cartografía oficial de vegetación y uso del suelo de México escala 1:250 000 con filtros por tipo y fase sucesional.',
  },
  {
    id: 'global-lc-layer',
    name: 'Cobertura terrestre mundial',
    category: 'thematic',
    moduleId: 'global-landcover',
    visible: false,
    opacity: 0.8,
    status: 'active',
    provider: 'Esri Sentinel-2 10m / ESA WorldCover COG / GeoTIFF local',
    description: 'Capa temática global de cobertura terrestre con control de opacidad y clases.',
  },
  {
    id: 'dynamic-world-layer',
    name: 'Dynamic World (GOOGLE/DYNAMICWORLD/V1)',
    category: 'thematic',
    moduleId: 'dynamic-world',
    visible: false,
    opacity: 0.82,
    status: 'active',
    provider: 'GOOGLE/DYNAMICWORLD/V1 (GEE Backend / GeoTIFF)',
    description:
      'Clasificación de 9 clases, confianza del modelo y número de observaciones válidas a 10 m.',
  },
  {
    id: 'change-analysis-layer',
    name: 'Análisis de cambios (T1 → T2)',
    category: 'thematic',
    moduleId: 'change-analysis',
    visible: false,
    opacity: 0.86,
    status: 'active',
    provider: 'Cuadrícula común alineada · Vecino más cercano',
    description:
      'Capas temáticas de deslizador antes/después, permanencia, pérdida, ganancia y transiciones.',
  },
  {
    id: 'spectral-raster-layer',
    name: 'Índices espectrales (Sentinel-2)',
    category: 'thematic',
    moduleId: 'spectral-indices',
    visible: false,
    opacity: 0.85,
    status: 'active',
    provider: 'COPERNICUS/S2_SR_HARMONIZED · STAC COG · GeoTIFF local',
    description:
      'Capa continua de índices espectrales Sentinel-2 (10 m y 20 m) con rampas cromáticas calibradas.',
  },
  {
    id: 'landscape-ecology-layer',
    name: 'Ecología del paisaje y fragmentación',
    category: 'thematic',
    moduleId: 'landscape-ecology',
    visible: false,
    opacity: 0.86,
    status: 'active',
    provider: 'Componentes conectados · EDT 2D · Web Worker',
    description:
      'Mapas de parches de hábitat, zonas de borde, áreas núcleo (10–500 m) y aislamiento espacial (ENN).',
  },
];
