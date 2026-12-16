import type {
  SpectralBandRequirement,
  SpectralColorStop,
  SpectralIndexDefinition,
  SpectralIndexId,
  SpectralSeasonId,
} from '../types/spectral';

const BANDS: Record<string, SpectralBandRequirement> = {
  B2: { band: 'B2', stacAssetKey: 'B02', wavelengthNm: 490, nativeResolutionM: 10 },
  B3: { band: 'B3', stacAssetKey: 'B03', wavelengthNm: 560, nativeResolutionM: 10 },
  B4: { band: 'B4', stacAssetKey: 'B04', wavelengthNm: 665, nativeResolutionM: 10 },
  B8: { band: 'B8', stacAssetKey: 'B08', wavelengthNm: 842, nativeResolutionM: 10 },
  B8A: { band: 'B8A', stacAssetKey: 'B8A', wavelengthNm: 865, nativeResolutionM: 20 },
  B11: { band: 'B11', stacAssetKey: 'B11', wavelengthNm: 1610, nativeResolutionM: 20 },
  B12: { band: 'B12', stacAssetKey: 'B12', wavelengthNm: 2190, nativeResolutionM: 20 },
};

const VEGETATION_RAMP: SpectralColorStop[] = [
  { position: 0.0, rgb: [140, 81, 10], hex: '#8C510A' },
  { position: 0.25, rgb: [216, 179, 101], hex: '#D8B365' },
  { position: 0.45, rgb: [246, 232, 195], hex: '#F6E8C3' },
  { position: 0.65, rgb: [166, 217, 106], hex: '#A6D96A' },
  { position: 0.85, rgb: [45, 138, 78], hex: '#2D8A4E' },
  { position: 1.0, rgb: [15, 76, 46], hex: '#0F4C2E' },
];

const MOISTURE_WATER_RAMP: SpectralColorStop[] = [
  { position: 0.0, rgb: [166, 97, 26], hex: '#A6611A' },
  { position: 0.3, rgb: [223, 194, 125], hex: '#DFC27D' },
  { position: 0.5, rgb: [245, 245, 245], hex: '#F5F5F5' },
  { position: 0.72, rgb: [128, 205, 193], hex: '#80CDC1' },
  { position: 0.9, rgb: [1, 133, 113], hex: '#018571' },
  { position: 1.0, rgb: [8, 69, 148], hex: '#084594' },
];

const NBR_RAMP: SpectralColorStop[] = [
  { position: 0.0, rgb: [127, 39, 4], hex: '#7F2704' },
  { position: 0.25, rgb: [217, 95, 14], hex: '#D95F0E' },
  { position: 0.5, rgb: [247, 244, 233], hex: '#F7F4E9' },
  { position: 0.75, rgb: [116, 196, 118], hex: '#74C476' },
  { position: 1.0, rgb: [0, 90, 50], hex: '#005A32' },
];

const DNBR_DIVERGING_RAMP: SpectralColorStop[] = [
  { position: 0.0, rgb: [27, 120, 55], hex: '#1B7837' },
  { position: 0.28, rgb: [166, 219, 160], hex: '#A6DBA0' },
  { position: 0.45, rgb: [247, 247, 247], hex: '#F7F7F7' },
  { position: 0.62, rgb: [253, 219, 130], hex: '#FDDB82' },
  { position: 0.8, rgb: [230, 97, 1], hex: '#E66101' },
  { position: 1.0, rgb: [153, 0, 13], hex: '#99000D' },
];

export const SPECTRAL_INDICES: SpectralIndexDefinition[] = [
  {
    id: 'NDVI',
    nameEs: 'Índice de Vegetación de Diferencia Normalizada',
    formula: 'NDVI = (B8 − B4) / (B8 + B4)',
    requiredBands: [BANDS.B8, BANDS.B4],
    effectiveResolutionM: 10,
    requiresReflectanceConversion: false,
    resamplingDocumentation:
      'Resolución nativa 10 m (B8 y B4 a 10 m). No requiere remuestreo entre bandas; se aplica conversión a reflectancia superficial (0–1) por consistencia radiométrica.',
    physicalRangeMin: -1,
    physicalRangeMax: 1,
    displayMin: -0.2,
    displayMax: 0.9,
    paletteName: 'Marrón–Ocre–Verde bosque',
    colorStops: VEGETATION_RAMP,
    physicalDescription:
      'Contraste espectral entre la reflectancia en el infrarrojo cercano (B8) y la absorción de clorofila en el rojo (B4). Sensible a la densidad foliar verde y saturable en doseles cerrados.',
  },
  {
    id: 'EVI',
    nameEs: 'Índice de Vegetación Mejorado',
    formula: 'EVI = 2.5 × (B8 − B4) / (B8 + 6 × B4 − 7.5 × B2 + 1)',
    requiredBands: [BANDS.B8, BANDS.B4, BANDS.B2],
    effectiveResolutionM: 10,
    requiresReflectanceConversion: true,
    resamplingDocumentation:
      'Resolución nativa 10 m (B8, B4 y B2 a 10 m). Conversión obligatoria a reflectancia superficial (÷10 000, ajuste BOA PB≥04.00) debido a la constante aditiva L = 1.',
    physicalRangeMin: -1,
    physicalRangeMax: 2.5,
    displayMin: -0.1,
    displayMax: 0.85,
    paletteName: 'Marrón–Ocre–Verde bosque',
    colorStops: VEGETATION_RAMP,
    physicalDescription:
      'Reduce la influencia atmosférica y del suelo de fondo incorporando la banda azul (B2) y la constante aditiva +1; responde a variaciones estructurales en doseles con alta biomasa.',
  },
  {
    id: 'SAVI',
    nameEs: 'Índice de Vegetación Ajustado al Suelo',
    formula: 'SAVI = 1.5 × (B8 − B4) / (B8 + B4 + 0.5)',
    requiredBands: [BANDS.B8, BANDS.B4],
    effectiveResolutionM: 10,
    requiresReflectanceConversion: true,
    resamplingDocumentation:
      'Resolución nativa 10 m (B8 y B4 a 10 m). Conversión obligatoria a reflectancia superficial (÷10 000, ajuste BOA PB≥04.00) debido a la constante de ajuste al suelo L = 0.5.',
    physicalRangeMin: -1.5,
    physicalRangeMax: 1.5,
    displayMin: -0.1,
    displayMax: 0.75,
    paletteName: 'Marrón–Ocre–Verde bosque',
    colorStops: VEGETATION_RAMP,
    physicalDescription:
      'Incorpora el factor L = 0.5 para minimizar el brillo del suelo expuesto en áreas con cobertura vegetal dispersa o semiárida.',
  },
  {
    id: 'GNDVI',
    nameEs: 'Índice de Vegetación Verde de Diferencia Normalizada',
    formula: 'GNDVI = (B8 − B3) / (B8 + B3)',
    requiredBands: [BANDS.B8, BANDS.B3],
    effectiveResolutionM: 10,
    requiresReflectanceConversion: false,
    resamplingDocumentation:
      'Resolución nativa 10 m (B8 y B3 a 10 m). Sin remuestreo entre bandas; reflectancia superficial normalizada a 0–1.',
    physicalRangeMin: -1,
    physicalRangeMax: 1,
    displayMin: -0.2,
    displayMax: 0.85,
    paletteName: 'Marrón–Ocre–Verde bosque',
    colorStops: VEGETATION_RAMP,
    physicalDescription:
      'Sustituye el rojo por la banda verde (B3, 560 nm); presenta mayor sensibilidad a variaciones en concentración foliar de clorofila en estadios avanzados.',
  },
  {
    id: 'NDMI',
    nameEs: 'Índice de Humedad de Diferencia Normalizada',
    formula: 'NDMI = (B8A − B11) / (B8A + B11)',
    requiredBands: [BANDS.B8A, BANDS.B11],
    effectiveResolutionM: 20,
    requiresReflectanceConversion: false,
    resamplingDocumentation:
      'Resolución nativa 20 m (B8A a 20 m y B11 a 20 m). Este producto se procesa y reporta estrictamente a 20 m, nunca como dato original de 10 m.',
    physicalRangeMin: -1,
    physicalRangeMax: 1,
    displayMin: -0.6,
    displayMax: 0.6,
    paletteName: 'Ocre seco–Turquesa–Azul húmedo',
    colorStops: MOISTURE_WATER_RAMP,
    physicalDescription:
      'Relaciona el infrarrojo cercano estrecho (B8A) con el infrarrojo de onda corta SWIR-1 (B11), sensible al contenido hídrico foliar y del dosel.',
  },
  {
    id: 'NBR',
    nameEs: 'Índice Normalizado de Área Quemada',
    formula: 'NBR = (B8A − B12) / (B8A + B12)',
    requiredBands: [BANDS.B8A, BANDS.B12],
    effectiveResolutionM: 20,
    requiresReflectanceConversion: false,
    resamplingDocumentation:
      'Resolución nativa 20 m (B8A a 20 m y B12 a 20 m). Este índice se genera y reporta estrictamente a 20 m, nunca como información de 10 m.',
    physicalRangeMin: -1,
    physicalRangeMax: 1,
    displayMin: -0.5,
    displayMax: 0.8,
    paletteName: 'Terracota–Crema–Verde bosque',
    colorStops: NBR_RAMP,
    physicalDescription:
      'Contrasta el infrarrojo cercano estrecho (B8A) frente al SWIR-2 (B12, 2190 nm), empleado en el análisis espectral de cicatrices de fuego y respuesta post-incendio.',
  },
  {
    id: 'MNDWI',
    nameEs: 'Índice de Agua de Diferencia Normalizada Modificado',
    formula: 'MNDWI = (B3 − B11) / (B3 + B11)',
    requiredBands: [BANDS.B3, BANDS.B11],
    effectiveResolutionM: 20,
    requiresReflectanceConversion: false,
    resamplingDocumentation:
      'Resolución efectiva 20 m: B3 (nativa 10 m) se remuestrea/agrega a la cuadrícula de 20 m de B11. No se presenta como producto original de 10 m.',
    physicalRangeMin: -1,
    physicalRangeMax: 1,
    displayMin: -0.7,
    displayMax: 0.7,
    paletteName: 'Ocre seco–Turquesa–Azul profundo',
    colorStops: MOISTURE_WATER_RAMP,
    physicalDescription:
      'Contrasta la banda verde (B3) frente al SWIR-1 (B11) para realzar láminas de agua abierta y reducir el ruido de superficies construidas.',
  },
  {
    id: 'dNBR',
    nameEs: 'Diferencia del Índice Normalizado de Área Quemada',
    formula: 'dNBR = NBR anterior − NBR posterior',
    requiredBands: [BANDS.B8A, BANDS.B12],
    effectiveResolutionM: 20,
    requiresReflectanceConversion: false,
    resamplingDocumentation:
      'Resolución nativa 20 m derivada de dos fechas de NBR (B8A y B12 a 20 m) sobre cuadrícula común alineada. Nunca se reporta como resolución de 10 m.',
    physicalRangeMin: -2,
    physicalRangeMax: 2,
    displayMin: -0.5,
    displayMax: 0.8,
    paletteName: 'Divergente Verde–Neutro–Ámbar–Carmesí',
    colorStops: DNBR_DIVERGING_RAMP,
    physicalDescription:
      'Mide el cambio espectral entre un periodo previo y uno posterior al evento. Valores positivos indican descenso de NBR respecto a la fecha anterior; requiere calibración local y verificación en campo.',
    isMultiDateDifference: true,
  },
];

export const SPECTRAL_INDEX_MAP: Record<SpectralIndexId, SpectralIndexDefinition> =
  Object.fromEntries(SPECTRAL_INDICES.map((def) => [def.id, def])) as Record<
    SpectralIndexId,
    SpectralIndexDefinition
  >;

export const SPECTRAL_SEASONS: Array<{
  id: SpectralSeasonId;
  label: string;
  getRange: (year: number) => { startDate: string; endDate: string };
}> = [
  {
    id: 'dry-mx',
    label: 'Estiaje / Seca (Nov–Abr)',
    getRange: (year) => ({
      startDate: `${year - 1}-11-01`,
      endDate: `${year}-04-30`,
    }),
  },
  {
    id: 'wet-mx',
    label: 'Lluvias (May–Oct)',
    getRange: (year) => ({
      startDate: `${year}-05-01`,
      endDate: `${year}-10-31`,
    }),
  },
  {
    id: 'spring',
    label: 'Primavera (Mar–May)',
    getRange: (year) => ({
      startDate: `${year}-03-01`,
      endDate: `${year}-05-31`,
    }),
  },
  {
    id: 'summer',
    label: 'Verano (Jun–Ago)',
    getRange: (year) => ({
      startDate: `${year}-06-01`,
      endDate: `${year}-08-31`,
    }),
  },
  {
    id: 'autumn',
    label: 'Otoño (Sep–Nov)',
    getRange: (year) => ({
      startDate: `${year}-09-01`,
      endDate: `${year}-11-30`,
    }),
  },
  {
    id: 'winter',
    label: 'Invierno (Dic–Feb)',
    getRange: (year) => ({
      startDate: `${year - 1}-12-01`,
      endDate: `${year}-02-28`,
    }),
  },
];

export const SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER =
  'Nota científica: los índices espectrales son medidas físicas de respuesta radiométrica dependientes del ecosistema, fenología, humedad, suelo de fondo, topografía e iluminación solar. GeoCOVER no asigna categorías universales de «calidad ecológica» a rangos numéricos de un índice.';

export function sampleSpectralColorRamp(
  stops: SpectralColorStop[],
  normalizedValue: number
): [number, number, number] {
  const t = Math.max(0, Math.min(1, normalizedValue));
  if (stops.length === 0) return [128, 128, 128];
  if (t <= stops[0].position) return stops[0].rgb;
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const curr = stops[i];
    if (t <= curr.position) {
      const span = Math.max(1e-6, curr.position - prev.position);
      const frac = (t - prev.position) / span;
      return [
        Math.round(prev.rgb[0] + (curr.rgb[0] - prev.rgb[0]) * frac),
        Math.round(prev.rgb[1] + (curr.rgb[1] - prev.rgb[1]) * frac),
        Math.round(prev.rgb[2] + (curr.rgb[2] - prev.rgb[2]) * frac),
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}

export function buildColorRampCssGradient(stops: SpectralColorStop[]): string {
  const parts = stops.map(
    (s) => `${s.hex} ${Math.round(s.position * 100)}%`
  );
  return `linear-gradient(to right, ${parts.join(', ')})`;
}
