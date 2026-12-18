import type { MultiPolygon } from 'geojson';
import rawInegiMgee from './inegi-mgee-2025.json';

export interface InegiStateGeometryFeature {
  type: 'Feature';
  properties: {
    cve_ent: string;
    nomgeo: string;
    nom_abrev: string;
    bbox: [number, number, number, number];
    labelPoint: [number, number];
  };
  geometry: MultiPolygon;
}

export interface InegiMgeeDatasetMetadata {
  source: string;
  statisticalSource: string;
  sourceUrl: string;
  crs: string;
  generalizationToleranceDeg: number;
  minIslandAreaKm2: number;
  entityCount: number;
}

interface RawInegiMgeeCollection {
  type: 'FeatureCollection';
  metadata: InegiMgeeDatasetMetadata;
  features: InegiStateGeometryFeature[];
}

const typedCollection = rawInegiMgee as unknown as RawInegiMgeeCollection;

export const INEGI_MGEE_2025_METADATA: InegiMgeeDatasetMetadata =
  typedCollection.metadata;

export const INEGI_MGEE_2025_STATES: InegiStateGeometryFeature[] =
  typedCollection.features;

export const INEGI_MGEE_2025_STATE_BY_CLAVE: Record<
  string,
  InegiStateGeometryFeature
> = Object.fromEntries(
  INEGI_MGEE_2025_STATES.map((f) => [f.properties.cve_ent, f])
);

export interface MexicoGeographicReferencePoint {
  name: string;
  kind: 'capital' | 'city' | 'peak' | 'water';
  lng: number;
  lat: number;
  entityClave: string;
  elevationM?: number;
  priority: 1 | 2 | 3; // 1 = highest priority (always shown if in frame)
}

/**
 * Curated official Mexican geographic reference points (state capitals, key cities,
 * and major physiographic features / volcanoes) derived from INEGI / CONABIO coordinates.
 * Used to enrich regional and local PDF maps with accurate toponymy even completely offline.
 */
export const MEXICO_GEOGRAPHIC_REFERENCES: MexicoGeographicReferencePoint[] = [
  // Major volcanoes & physiographic landmarks (Eje Neovolcánico & national peaks)
  {
    name: 'Pico de Orizaba (Citlaltépetl)',
    kind: 'peak',
    lng: -97.2683,
    lat: 19.0303,
    entityClave: '30',
    elevationM: 5636,
    priority: 1,
  },
  {
    name: 'Cofre de Perote (Nauhcampatépetl)',
    kind: 'peak',
    lng: -97.1497,
    lat: 19.4922,
    entityClave: '30',
    elevationM: 4282,
    priority: 1,
  },
  {
    name: 'Sierra Negra (Tliltépetl)',
    kind: 'peak',
    lng: -97.3144,
    lat: 18.9856,
    entityClave: '21',
    elevationM: 4580,
    priority: 2,
  },
  {
    name: 'Popocatépetl',
    kind: 'peak',
    lng: -98.6278,
    lat: 19.0225,
    entityClave: '21',
    elevationM: 5426,
    priority: 1,
  },
  {
    name: 'Iztaccíhuatl',
    kind: 'peak',
    lng: -98.6417,
    lat: 19.1786,
    entityClave: '15',
    elevationM: 5230,
    priority: 1,
  },
  {
    name: 'La Malinche (Matlalcuéyetl)',
    kind: 'peak',
    lng: -98.0319,
    lat: 19.2308,
    entityClave: '29',
    elevationM: 4420,
    priority: 1,
  },
  {
    name: 'Nevado de Toluca',
    kind: 'peak',
    lng: -99.7583,
    lat: 19.1083,
    entityClave: '15',
    elevationM: 4680,
    priority: 1,
  },
  {
    name: 'Nevado de Colima',
    kind: 'peak',
    lng: -103.6083,
    lat: 19.5633,
    entityClave: '14',
    elevationM: 4260,
    priority: 1,
  },
  {
    name: 'Volcán Tacaná',
    kind: 'peak',
    lng: -92.1089,
    lat: 15.1325,
    entityClave: '07',
    elevationM: 4060,
    priority: 1,
  },
  {
    name: 'Cerro Mohinora',
    kind: 'peak',
    lng: -107.0472,
    lat: 25.9561,
    entityClave: '08',
    elevationM: 3307,
    priority: 2,
  },
  {
    name: 'Sierra de San Pedro Mártir',
    kind: 'peak',
    lng: -115.375,
    lat: 30.9917,
    entityClave: '02',
    elevationM: 3096,
    priority: 2,
  },
  {
    name: 'Lago de Chapala',
    kind: 'water',
    lng: -103.05,
    lat: 20.22,
    entityClave: '14',
    priority: 2,
  },
  {
    name: 'Laguna de Términos',
    kind: 'water',
    lng: -91.55,
    lat: 18.62,
    entityClave: '04',
    priority: 2,
  },

  // Key regional cities around Puebla–Veracruz & Central-East Mexico
  {
    name: 'Xalapa',
    kind: 'capital',
    lng: -96.9102,
    lat: 19.5438,
    entityClave: '30',
    priority: 1,
  },
  {
    name: 'Puebla',
    kind: 'capital',
    lng: -98.2063,
    lat: 19.0414,
    entityClave: '21',
    priority: 1,
  },
  {
    name: 'Veracruz',
    kind: 'city',
    lng: -96.1342,
    lat: 19.1738,
    entityClave: '30',
    priority: 1,
  },
  {
    name: 'Orizaba',
    kind: 'city',
    lng: -97.1036,
    lat: 18.8505,
    entityClave: '30',
    priority: 1,
  },
  {
    name: 'Córdoba',
    kind: 'city',
    lng: -96.9356,
    lat: 18.8942,
    entityClave: '30',
    priority: 1,
  },
  {
    name: 'Perote',
    kind: 'city',
    lng: -97.2414,
    lat: 19.5619,
    entityClave: '30',
    priority: 1,
  },
  {
    name: 'Ciudad Serdán',
    kind: 'city',
    lng: -97.4461,
    lat: 18.9886,
    entityClave: '21',
    priority: 1,
  },
  {
    name: 'Coatepec',
    kind: 'city',
    lng: -96.9606,
    lat: 19.4525,
    entityClave: '30',
    priority: 2,
  },
  {
    name: 'Huatusco',
    kind: 'city',
    lng: -96.9667,
    lat: 19.1489,
    entityClave: '30',
    priority: 2,
  },
  {
    name: 'Coscomatepec',
    kind: 'city',
    lng: -97.0469,
    lat: 19.0731,
    entityClave: '30',
    priority: 2,
  },
  {
    name: 'Tlachichuca',
    kind: 'city',
    lng: -97.4203,
    lat: 19.1061,
    entityClave: '21',
    priority: 2,
  },
  {
    name: 'Guadalupe Victoria',
    kind: 'city',
    lng: -97.3433,
    lat: 19.2903,
    entityClave: '21',
    priority: 2,
  },
  {
    name: 'Teziutlán',
    kind: 'city',
    lng: -97.3611,
    lat: 19.8167,
    entityClave: '21',
    priority: 2,
  },
  {
    name: 'Tehuacán',
    kind: 'city',
    lng: -97.3928,
    lat: 18.4631,
    entityClave: '21',
    priority: 1,
  },
  {
    name: 'Poza Rica',
    kind: 'city',
    lng: -97.4595,
    lat: 20.5332,
    entityClave: '30',
    priority: 2,
  },
  {
    name: 'Coatzacoalcos',
    kind: 'city',
    lng: -94.4586,
    lat: 18.1345,
    entityClave: '30',
    priority: 2,
  },
  {
    name: 'Tuxpan',
    kind: 'city',
    lng: -97.4067,
    lat: 20.9578,
    entityClave: '30',
    priority: 2,
  },
  {
    name: 'San Andrés Tuxtla',
    kind: 'city',
    lng: -95.2131,
    lat: 18.4486,
    entityClave: '30',
    priority: 2,
  },

  // All remaining Mexican state capitals & major cities (national coverage)
  { name: 'Aguascalientes', kind: 'capital', lng: -102.2916, lat: 21.8853, entityClave: '01', priority: 1 },
  { name: 'Mexicali', kind: 'capital', lng: -115.4523, lat: 32.6245, entityClave: '02', priority: 1 },
  { name: 'Tijuana', kind: 'city', lng: -117.0382, lat: 32.5149, entityClave: '02', priority: 1 },
  { name: 'Ensenada', kind: 'city', lng: -116.5964, lat: 31.8667, entityClave: '02', priority: 2 },
  { name: 'La Paz', kind: 'capital', lng: -110.3128, lat: 24.1426, entityClave: '03', priority: 1 },
  { name: 'Cabo San Lucas', kind: 'city', lng: -109.9167, lat: 22.8905, entityClave: '03', priority: 2 },
  { name: 'San Francisco de Campeche', kind: 'capital', lng: -90.5349, lat: 19.8301, entityClave: '04', priority: 1 },
  { name: 'Saltillo', kind: 'capital', lng: -101.0053, lat: 25.4232, entityClave: '05', priority: 1 },
  { name: 'Torreón', kind: 'city', lng: -103.4068, lat: 25.5428, entityClave: '05', priority: 2 },
  { name: 'Colima', kind: 'capital', lng: -103.7241, lat: 19.2452, entityClave: '06', priority: 1 },
  { name: 'Tuxtla Gutiérrez', kind: 'capital', lng: -93.1167, lat: 16.7528, entityClave: '07', priority: 1 },
  { name: 'San Cristóbal de las Casas', kind: 'city', lng: -92.6376, lat: 16.737, entityClave: '07', priority: 2 },
  { name: 'Tapachula', kind: 'city', lng: -92.2634, lat: 14.9056, entityClave: '07', priority: 2 },
  { name: 'Chihuahua', kind: 'capital', lng: -106.0691, lat: 28.633, entityClave: '08', priority: 1 },
  { name: 'Ciudad Juárez', kind: 'city', lng: -106.4245, lat: 31.6904, entityClave: '08', priority: 1 },
  { name: 'Ciudad de México', kind: 'capital', lng: -99.1332, lat: 19.4326, entityClave: '09', priority: 1 },
  { name: 'Durango', kind: 'capital', lng: -104.6532, lat: 24.0277, entityClave: '10', priority: 1 },
  { name: 'Guanajuato', kind: 'capital', lng: -101.2574, lat: 21.019, entityClave: '11', priority: 1 },
  { name: 'León', kind: 'city', lng: -101.6827, lat: 21.125, entityClave: '11', priority: 2 },
  { name: 'Chilpancingo', kind: 'capital', lng: -99.5058, lat: 17.5506, entityClave: '12', priority: 1 },
  { name: 'Acapulco', kind: 'city', lng: -99.8901, lat: 16.8531, entityClave: '12', priority: 1 },
  { name: 'Pachuca', kind: 'capital', lng: -98.7591, lat: 20.1011, entityClave: '13', priority: 1 },
  { name: 'Guadalajara', kind: 'capital', lng: -103.3496, lat: 20.6597, entityClave: '14', priority: 1 },
  { name: 'Puerto Vallarta', kind: 'city', lng: -105.2253, lat: 20.6534, entityClave: '14', priority: 2 },
  { name: 'Toluca', kind: 'capital', lng: -99.6557, lat: 19.2826, entityClave: '15', priority: 1 },
  { name: 'Morelia', kind: 'capital', lng: -101.195, lat: 19.706, entityClave: '16', priority: 1 },
  { name: 'Cuernavaca', kind: 'capital', lng: -99.2216, lat: 18.9242, entityClave: '17', priority: 1 },
  { name: 'Tepic', kind: 'capital', lng: -104.8946, lat: 21.5041, entityClave: '18', priority: 1 },
  { name: 'Monterrey', kind: 'capital', lng: -100.3161, lat: 25.6866, entityClave: '19', priority: 1 },
  { name: 'Oaxaca de Juárez', kind: 'capital', lng: -96.7266, lat: 17.0732, entityClave: '20', priority: 1 },
  { name: 'Querétaro', kind: 'capital', lng: -100.3899, lat: 20.5888, entityClave: '22', priority: 1 },
  { name: 'Chetumal', kind: 'capital', lng: -88.2961, lat: 18.5001, entityClave: '23', priority: 1 },
  { name: 'Cancún', kind: 'city', lng: -86.8515, lat: 21.1619, entityClave: '23', priority: 1 },
  { name: 'San Luis Potosí', kind: 'capital', lng: -100.9855, lat: 22.1565, entityClave: '24', priority: 1 },
  { name: 'Culiacán', kind: 'capital', lng: -107.394, lat: 24.8091, entityClave: '25', priority: 1 },
  { name: 'Mazatlán', kind: 'city', lng: -106.4111, lat: 23.2494, entityClave: '25', priority: 2 },
  { name: 'Hermosillo', kind: 'capital', lng: -110.9559, lat: 29.0729, entityClave: '26', priority: 1 },
  { name: 'Villahermosa', kind: 'capital', lng: -92.9475, lat: 17.9895, entityClave: '27', priority: 1 },
  { name: 'Ciudad Victoria', kind: 'capital', lng: -99.1411, lat: 23.7369, entityClave: '28', priority: 1 },
  { name: 'Tampico', kind: 'city', lng: -97.8611, lat: 22.2331, entityClave: '28', priority: 2 },
  { name: 'Tlaxcala', kind: 'capital', lng: -98.2375, lat: 19.3182, entityClave: '29', priority: 1 },
  { name: 'Mérida', kind: 'capital', lng: -89.5926, lat: 20.9674, entityClave: '31', priority: 1 },
  { name: 'Zacatecas', kind: 'capital', lng: -102.5832, lat: 22.7709, entityClave: '32', priority: 1 },
];
