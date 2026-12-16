# GeoCOVER — Vegetación, uso del suelo y dinámica de la cobertura terrestre

Aplicación web geoespacial estática (React + TypeScript + Vite + Leaflet + Turf.js + GeoTIFF.js + Web Workers) orientada a investigadores, docentes y estudiantes de ciencias biológicas, ambientales, geográficas y forestales.

GeoCOVER funciona íntegramente en el navegador y **no requiere un servidor Node.js permanente** para su despliegue en GitHub Pages o cualquier alojamiento estático.

---

## Arquitectura estática y módulos incluidos

La navegación entre los 9 módulos se gestiona mediante estado en cliente sin rutas dependientes del servidor, lo que garantiza compatibilidad directa con GitHub Pages y subrutas de repositorio:

1. **Área de estudio**: localización por búsqueda geográfica (Nominatim), coordenadas WGS84, marcado en mapa, buffers circulares geodésicos (1–50 km y personalizados), dibujo y edición de polígonos/rectángulos, importación GeoJSON/KML/Shapefile ZIP, validación topológica/CRS, exportación GeoJSON/KML y consulta de límites territoriales verificados.
2. **Vegetación y uso del suelo de México (INEGI 1:250 000)**: visualización oficial vía WMS (Series I–VII), carga particionada externa (FlatGeobuf/GeoJSON), importación directa GeoJSON/Shapefile ZIP, recorte al área de estudio, filtros por tipo/condición/fase sucesional y tabla de homologación temporal editable.
3. **Cobertura terrestre mundial**: Esri Sentinel-2 10 m Land Cover (`ImageServer` con verificación de atributo `Year`), ESA WorldCover 10 m (2020 `v100` y 2021 `v200` vía COG HTTP Range) e importación local de GeoTIFF categóricos.
4. **Dynamic World (`GOOGLE/DYNAMICWORLD/V1`)**: soporte mediante backend externo autorizado opcional o importación de GeoTIFF/CSV generados con el script reproducible incluido (`scripts/geocover_dynamic_world_gee.js`).
5. **Estadísticas territoriales**: cuantificación geodésica por categoría (ha, km², % total, % área válida, cobertura dominante, área NoData), gráficas y exportación CSV/JSON.
6. **Análisis de cambios**: comparación T1–T2 en Web Worker sobre cuadrícula común alineada con remuestreo estricto por vecino más cercano, mapas sincronizados, deslizador antes/después, matriz completa de transición N×N, tasas anuales, evolución multianual y diagrama Sankey.
7. **Índices espectrales Sentinel-2**: cálculo de NDVI, EVI, SAVI, GNDVI (10 m nativos) y NDMI, NBR, MNDWI, dNBR (20 m nativos) con conversión a reflectancia, acceso directo Sentinel-2 L2A STAC COG (máscara SCL), opción de backend GEE con Cloud Score+, script independiente (`scripts/geocover_sentinel2_spectral_gee.js`), perfiles temporales y estadísticas zonales por vegetación.
8. **Ecología del paisaje y fragmentación**: componentes conectados (4 u 8 vecinos) en Web Worker, 14 métricas estructurales (CA, PLAND, NP, PD, AREA_MN, AREA_MAX, LPI, TE, ED, área núcleo 10–500 m con EDT 2D, ENN, Shannon, Simpson y conectividad estructural COHESION/MESH/CONNECT), 4 mapas temáticos y comparación T1–T2.
9. **Exportación científica y cartográfica**: composición independiente en Canvas (sin capturas DOM afectadas por CORS) en PNG y PDF a 150 y 300 dpi con resolución verificable (A4 y Carta, vertical/horizontal), GeoTIFF categóricos (`Uint16`) y espectrales (`Float32`) en EPSG:4326, GeoJSON, KML, CSV, libros Excel (`.xlsx`), gráficas SVG/PNG (300 dpi) e informe científico automático PDF de 11 secciones.

---

## Instalación y ejecución local

Requisitos: **Node.js 20 o superior** (recomendado Node.js 22) y `npm`.

```bash
# 1. Instalar dependencias
npm install

# 2. Iniciar entorno de desarrollo (puerto 3000)
npm run dev
```

---

## Pruebas, verificación y compilación de producción

```bash
# Verificación estricta de tipos TypeScript
npm run lint

# Pruebas científicas automatizadas (superficies, matrices de transición, NoData y recodificación)
npm test

# Compilación estática de producción en ./dist/
npm run build

# Previsualización local de la compilación de producción
npm run preview
```

### Configuración de ruta base (`VITE_BASE_PATH`)

Por defecto, `npm run build` genera rutas relativas (`./`), permitiendo alojar `dist/` en cualquier subdirectorio estático. Si desea fijar explícitamente la subruta del repositorio:

```bash
VITE_BASE_PATH=/nombre-del-repositorio/ npm run build
```

---

## Publicación en GitHub Pages

El repositorio incluye el flujo automatizado `.github/workflows/deploy-pages.yml`:

1. Suba el repositorio a GitHub en la rama `main`.
2. En GitHub, abra **Settings → Pages → Build and deployment → Source** y seleccione **GitHub Actions**.
3. En cada `push` a `main` (o manualmente desde la pestaña **Actions → Run workflow**), el workflow:
   - Ejecuta `npm ci`, `npm run lint` y `npm test`.
   - Calcula automáticamente `VITE_BASE_PATH` (`/` para repositorios `<usuario>.github.io` o `/<repositorio>/` para repositorios de proyecto).
   - Compila la aplicación estática (`npm run build`), genera `dist/.nojekyll` y publica el artefacto en GitHub Pages.

---

## Servicios externos opcionales y requisitos

GeoCOVER **no almacena ni solicita claves privadas o cuentas de servicio en el frontend**. Todas las fuentes directas operan mediante APIs públicas oficiales; los servicios de procesamiento remoto son estrictamente opcionales:

### 1. Backend autorizado de Google Earth Engine (opcional)
- **Uso**: consulta y generación directa desde el navegador de composiciones `GOOGLE/DYNAMICWORLD/V1` (Módulo 4) y `COPERNICUS/S2_SR_HARMONIZED` + `GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED` (Módulo 7).
- **Requisitos del servidor externo** (p. ej. Cloud Run, FastAPI o Express desplegado por el usuario):
  - Mantener la cuenta de servicio / credenciales de Earth Engine exclusivamente en el servidor.
  - Habilitar cabeceras CORS para el origen de GitHub Pages (`Access-Control-Allow-Origin: https://<usuario>.github.io`).
  - Aceptar tokens de sesión efímeros vía cabecera `Authorization: Bearer <token>` (GeoCOVER nunca guarda tokens en `localStorage` ni `sessionStorage`).
  - Exponer los endpoints documentados en la interfaz (`POST /api/dynamic-world/availability`, `POST /api/dynamic-world/composite`, `POST /spectral-indices/availability`, `POST /spectral-indices/composite`).
- **Alternativa 100% sin servidor**: utilizar los scripts reproducibles incluidos en `scripts/geocover_dynamic_world_gee.js` y `scripts/geocover_sentinel2_spectral_gee.js` en Google Earth Engine Code Editor e importar los GeoTIFF/CSV resultantes directamente en GeoCOVER.

### 2. Repositorio externo particionado de INEGI USyV (opcional)
- **Uso**: lectura espacial bajo demanda por entidad/serie de capas INEGI 1:250 000 en formato **FlatGeobuf (`.fgb`)** o **GeoJSON** (Módulo 2).
- **Requisitos del servidor estático externo** (p. ej. Cloudflare R2, S3 o servidor universitario):
  - Habilitar `Access-Control-Allow-Origin` y `Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges` para lecturas `HTTP Range` de FlatGeobuf.
- **Alternativa directa**: usar el servicio WMS oficial de INEGI integrado (`gaia.inegi.org.mx`) para visualización o importar localmente Shapefile ZIP / GeoJSON descargados desde el portal oficial de INEGI.

### 3. Endpoints WFS / ArcGIS REST (`f=geojson`) para unidades territoriales (opcional)
- **Uso**: consulta directa de cuencas, subcuencas, ANP o municipios institucionales en el Módulo 1.
- **Requisitos**: HTTPS, salida GeoJSON en WGS84 y permisos CORS habilitados.

---

## Dependencias externas en tiempo de ejecución

| Servicio | Propósito | Disponibilidad y notas |
| --- | --- | --- |
| OpenStreetMap / Esri World Imagery / OpenTopoMap | Mapas base cartográficos | Servicios públicos sujetos a políticas de uso justo |
| OpenStreetMap Nominatim | Búsqueda geográfica y límites verificados | Límite público de tasa (~1 req/s) |
| Esri Sentinel-2 10m Land Cover `ImageServer` | Cobertura mundial 2017–2025 (`exportImage`, `identify`, `query`, `computeStatisticsHistograms`) | Servicio oficial ArcGIS REST público |
| Microsoft Planetary Computer STAC + SAS | Acceso COG HTTP Range a ESA WorldCover (2020/2021) y Sentinel-2 L2A | Token SAS público efímero sin clave privada |
| INEGI Gaia WMS (`wms61`) | Visualización oficial USyV 1:250 000 Series I–VII | Solo visualización cartográfica (no descarga de atributos vectoriales) |

---

## Limitaciones conocidas

- **Restricciones CORS de terceros**: si un servidor institucional externo bloquea CORS o presenta intermitencia, GeoCOVER muestra un mensaje controlado y permite trabajar mediante importación local (GeoTIFF, GeoJSON, KML, Shapefile ZIP o CSV).
- **Procesamiento en navegador**: para evitar saturación de memoria en áreas extensas, las cuadrículas rasterizadas de análisis de cambios y ecología del paisaje se limitan a un tamaño máximo seguro (documentado explícitamente en las advertencias y metadatos de salida), empleando siempre remuestreo por vecino más cercano en datos categóricos.
- **Conectividad del paisaje**: las métricas `COHESION`, `MESH` y `CONNECT` del Módulo 8 describen conectividad **estructural** (geometría del hábitat) y no sustituyen análisis de conectividad funcional específicos por especie.
- **Índices espectrales**: los índices derivados de bandas de 20 m (`NDMI`, `NBR`, `MNDWI`, `dNBR`) conservan su resolución nativa documentada de 20 m y nunca se presentan como información original de 10 m.
