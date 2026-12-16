import type { LandCoverClassDef } from '../types/landcover';

/**
 * Official Esri / Impact Observatory Sentinel-2 10m Land Use/Land Cover classes.
 * Verified against Sentinel2_10m_LandCover ImageServer rasterFunctionInfos and legend.
 */
export const ESRI_S2_CLASSES: LandCoverClassDef[] = [
  {
    code: 1,
    nameEs: 'Agua',
    nameEn: 'Water',
    color: '#1A5BAB',
    rgb: [26, 91, 171],
  },
  {
    code: 2,
    nameEs: 'Árboles',
    nameEn: 'Trees',
    color: '#358221',
    rgb: [53, 130, 33],
  },
  {
    code: 4,
    nameEs: 'Vegetación inundada',
    nameEn: 'Flooded Vegetation',
    color: '#87D19E',
    rgb: [135, 209, 158],
  },
  {
    code: 5,
    nameEs: 'Cultivos',
    nameEn: 'Crops',
    color: '#FFDB5C',
    rgb: [255, 219, 92],
  },
  {
    code: 7,
    nameEs: 'Área construida',
    nameEn: 'Built Area',
    color: '#ED022A',
    rgb: [237, 2, 42],
  },
  {
    code: 8,
    nameEs: 'Suelo desnudo',
    nameEn: 'Bare Ground',
    color: '#EDE9E4',
    rgb: [237, 233, 228],
  },
  {
    code: 9,
    nameEs: 'Nieve / hielo',
    nameEn: 'Snow/Ice',
    color: '#F2FAFF',
    rgb: [242, 250, 255],
  },
  {
    code: 10,
    nameEs: 'Nubes',
    nameEn: 'Clouds',
    color: '#C8C8C8',
    rgb: [200, 200, 200],
  },
  {
    code: 11,
    nameEs: 'Pastizales y matorrales (Rangeland)',
    nameEn: 'Rangeland',
    color: '#EECFA8',
    rgb: [238, 207, 168],
  },
];

/**
 * Official ESA WorldCover 10m (2020 v100 & 2021 v200) FAO/LCCS categorical classes.
 * Verified against ESA WorldCover STAC classification:classes metadata.
 */
export const ESA_WORLDCOVER_CLASSES: LandCoverClassDef[] = [
  {
    code: 10,
    nameEs: 'Cobertura arbórea',
    nameEn: 'Tree cover',
    color: '#006400',
    rgb: [0, 100, 0],
  },
  {
    code: 20,
    nameEs: 'Matorral',
    nameEn: 'Shrubland',
    color: '#FFBB22',
    rgb: [255, 187, 34],
  },
  {
    code: 30,
    nameEs: 'Pastizal',
    nameEn: 'Grassland',
    color: '#FFFF4C',
    rgb: [255, 255, 76],
  },
  {
    code: 40,
    nameEs: 'Tierras de cultivo',
    nameEn: 'Cropland',
    color: '#F096FF',
    rgb: [240, 150, 255],
  },
  {
    code: 50,
    nameEs: 'Área construida',
    nameEn: 'Built-up',
    color: '#FA0000',
    rgb: [250, 0, 0],
  },
  {
    code: 60,
    nameEs: 'Vegetación escasa / suelo desnudo',
    nameEn: 'Bare / sparse vegetation',
    color: '#B4B4B4',
    rgb: [180, 180, 180],
  },
  {
    code: 70,
    nameEs: 'Nieve y hielo',
    nameEn: 'Snow and ice',
    color: '#F0F0F0',
    rgb: [240, 240, 240],
  },
  {
    code: 80,
    nameEs: 'Cuerpos de agua permanentes',
    nameEn: 'Permanent water bodies',
    color: '#0064C8',
    rgb: [0, 100, 200],
  },
  {
    code: 90,
    nameEs: 'Humedal herbáceo',
    nameEn: 'Herbaceous wetland',
    color: '#0096A0',
    rgb: [0, 150, 160],
  },
  {
    code: 95,
    nameEs: 'Manglar',
    nameEn: 'Mangroves',
    color: '#00CF75',
    rgb: [0, 207, 117],
  },
  {
    code: 100,
    nameEs: 'Musgo y líquenes',
    nameEn: 'Moss and lichen',
    color: '#FAE6A0',
    rgb: [250, 230, 160],
  },
];

export const ESRI_S2_CLASS_MAP: Record<number, LandCoverClassDef> = Object.fromEntries(
  ESRI_S2_CLASSES.map((c) => [c.code, c])
);

export const ESA_WORLDCOVER_CLASS_MAP: Record<number, LandCoverClassDef> =
  Object.fromEntries(ESA_WORLDCOVER_CLASSES.map((c) => [c.code, c]));

const FALLBACK_PALETTE: Array<{ hex: string; rgb: [number, number, number] }> = [
  { hex: '#2D6A4F', rgb: [45, 106, 79] },
  { hex: '#52B788', rgb: [82, 183, 136] },
  { hex: '#D4A373', rgb: [212, 163, 115] },
  { hex: '#3A86FF', rgb: [58, 134, 255] },
  { hex: '#BC4749', rgb: [188, 71, 73] },
  { hex: '#E9C46A', rgb: [233, 196, 106] },
  { hex: '#6D597A', rgb: [109, 89, 122] },
  { hex: '#2A9D8F', rgb: [42, 157, 143] },
  { hex: '#E76F51', rgb: [231, 111, 81] },
  { hex: '#8D99AE', rgb: [141, 153, 174] },
];

export function buildGenericClassDefs(codes: number[]): LandCoverClassDef[] {
  return [...codes]
    .sort((a, b) => a - b)
    .map((code, idx) => {
      const p = FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length];
      return {
        code,
        nameEs: `Clase ${code}`,
        nameEn: `Class ${code}`,
        color: p.hex,
        rgb: p.rgb,
      };
    });
}
