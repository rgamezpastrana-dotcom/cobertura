import type {
  DynamicWorldClassDef,
  DynamicWorldSeasonId,
} from '../types/dynamicWorld';

export const DYNAMIC_WORLD_COLLECTION_ID = 'GOOGLE/DYNAMICWORLD/V1';
export const DYNAMIC_WORLD_DOCS_URL =
  'https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_DYNAMICWORLD_V1';
export const DYNAMIC_WORLD_MIN_DATE = '2015-06-27';
export const DW_NODATA_CLASS = 255;

/**
 * Official 9 classes and probability bands of GOOGLE/DYNAMICWORLD/V1
 * (Brown et al., 2022, Scientific Data — Google / World Resources Institute).
 */
export const DYNAMIC_WORLD_CLASSES: DynamicWorldClassDef[] = [
  {
    code: 0,
    bandName: 'water',
    nameEs: 'Agua',
    nameEn: 'Water',
    color: '#419BDF',
    rgb: [65, 155, 223],
  },
  {
    code: 1,
    bandName: 'trees',
    nameEs: 'Árboles / Cobertura arbórea',
    nameEn: 'Trees',
    color: '#397D49',
    rgb: [57, 125, 73],
  },
  {
    code: 2,
    bandName: 'grass',
    nameEs: 'Pastizal / Herbazal',
    nameEn: 'Grass',
    color: '#88B053',
    rgb: [136, 176, 83],
  },
  {
    code: 3,
    bandName: 'flooded_vegetation',
    nameEs: 'Vegetación inundada',
    nameEn: 'Flooded vegetation',
    color: '#7A87C6',
    rgb: [122, 135, 198],
  },
  {
    code: 4,
    bandName: 'crops',
    nameEs: 'Cultivos',
    nameEn: 'Crops',
    color: '#E49635',
    rgb: [228, 150, 53],
  },
  {
    code: 5,
    bandName: 'shrub_and_scrub',
    nameEs: 'Matorral y arbustos',
    nameEn: 'Shrub and scrub',
    color: '#DFC35A',
    rgb: [223, 195, 90],
  },
  {
    code: 6,
    bandName: 'built',
    nameEs: 'Zona construida',
    nameEn: 'Built',
    color: '#C4281B',
    rgb: [196, 40, 27],
  },
  {
    code: 7,
    bandName: 'bare',
    nameEs: 'Suelo desnudo',
    nameEn: 'Bare',
    color: '#A59B8F',
    rgb: [165, 155, 143],
  },
  {
    code: 8,
    bandName: 'snow_and_ice',
    nameEs: 'Nieve y hielo',
    nameEn: 'Snow and ice',
    color: '#B39FE1',
    rgb: [179, 159, 225],
  },
];

export const DYNAMIC_WORLD_CLASS_MAP: Record<number, DynamicWorldClassDef> =
  DYNAMIC_WORLD_CLASSES.reduce(
    (acc, item) => {
      acc[item.code] = item;
      return acc;
    },
    {} as Record<number, DynamicWorldClassDef>
  );

export const DYNAMIC_WORLD_BAND_TO_CODE: Record<string, number> =
  DYNAMIC_WORLD_CLASSES.reduce(
    (acc, item) => {
      acc[item.bandName] = item.code;
      return acc;
    },
    {} as Record<string, number>
  );

export const MONTHS_ES = [
  { value: 1, label: 'Enero', short: 'Ene' },
  { value: 2, label: 'Febrero', short: 'Feb' },
  { value: 3, label: 'Marzo', short: 'Mar' },
  { value: 4, label: 'Abril', short: 'Abr' },
  { value: 5, label: 'Mayo', short: 'May' },
  { value: 6, label: 'Junio', short: 'Jun' },
  { value: 7, label: 'Julio', short: 'Jul' },
  { value: 8, label: 'Agosto', short: 'Ago' },
  { value: 9, label: 'Septiembre', short: 'Sep' },
  { value: 10, label: 'Octubre', short: 'Oct' },
  { value: 11, label: 'Noviembre', short: 'Nov' },
  { value: 12, label: 'Diciembre', short: 'Dic' },
];

export const DYNAMIC_WORLD_SEASONS: Array<{
  id: DynamicWorldSeasonId;
  label: string;
  description: string;
  getRange: (year: number) => { startDate: string; endDate: string };
}> = [
  {
    id: 'spring',
    label: 'Primavera (Mar–May)',
    description: '1 de marzo al 31 de mayo',
    getRange: (y) => ({ startDate: `${y}-03-01`, endDate: `${y}-05-31` }),
  },
  {
    id: 'summer',
    label: 'Verano (Jun–Ago)',
    description: '1 de junio al 31 de agosto',
    getRange: (y) => ({ startDate: `${y}-06-01`, endDate: `${y}-08-31` }),
  },
  {
    id: 'autumn',
    label: 'Otoño (Sep–Nov)',
    description: '1 de septiembre al 30 de noviembre',
    getRange: (y) => ({ startDate: `${y}-09-01`, endDate: `${y}-11-30` }),
  },
  {
    id: 'winter',
    label: 'Invierno (Dic–Feb)',
    description: '1 de diciembre (año previo) al 28/29 de febrero',
    getRange: (y) => {
      const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
      return {
        startDate: `${y - 1}-12-01`,
        endDate: `${y}-02-${isLeap ? '29' : '28'}`,
      };
    },
  },
  {
    id: 'dry-mx',
    label: 'Temporada seca (Nov–Abr)',
    description: 'Estiaje típico en México: 1 nov (año previo) al 30 abr',
    getRange: (y) => ({
      startDate: `${y - 1}-11-01`,
      endDate: `${y}-04-30`,
    }),
  },
  {
    id: 'wet-mx',
    label: 'Temporada de lluvias (May–Oct)',
    description: 'Estación húmeda típica en México: 1 may al 31 oct',
    getRange: (y) => ({ startDate: `${y}-05-01`, endDate: `${y}-10-31` }),
  },
];

export function getMonthDateRange(
  year: number,
  month: number
): { startDate: string; endDate: string } {
  const m = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${year}-${m}-01`,
    endDate: `${year}-${m}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getAvailableDynamicWorldYears(): number[] {
  const currentYear = new Date().getFullYear();
  const maxYear = Math.max(2025, currentYear);
  const years: number[] = [];
  for (let y = maxYear; y >= 2015; y--) {
    years.push(y);
  }
  return years;
}

/**
 * Sequential scientific color ramp (Viridis-inspired) for model confidence [0..1].
 */
export function confidenceToRgb(val: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, val));
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [68, 1, 84]],
    [0.25, [59, 82, 139]],
    [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]],
    [1.0, [253, 231, 37]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return [253, 231, 37];
}

/**
 * Sequential forest-teal ramp for valid observation count per pixel.
 */
export function validObsToRgb(
  obs: number,
  maxObs: number
): [number, number, number] {
  const denom = Math.max(1, maxObs);
  const t = Math.max(0, Math.min(1, obs / denom));
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [230, 240, 234]],
    [0.33, [149, 213, 178]],
    [0.66, [45, 106, 79]],
    [1.0, [15, 41, 30]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ];
    }
  }
  return [15, 41, 30];
}
