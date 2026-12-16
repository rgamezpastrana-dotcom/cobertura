import type {
  HomologationRule,
  InegiCondition,
  InegiGeneralizedGroupDef,
  InegiGeneralizedGroupId,
  InegiSeriesId,
  InegiSeriesMeta,
  InegiSuccessionPhase,
  MexicanEntityMeta,
} from '../types/mexicoVegetation';

export const INEGI_USOSUELO_URL = 'https://www.inegi.org.mx/temas/usosuelo/';
export const INEGI_USYV_PROGRAMA_URL = 'https://www.inegi.org.mx/programas/usyv/';
export const INEGI_WMS_BASE_URL =
  'https://gaia.inegi.org.mx/NLB/tunnel/wms/wms61';

export const INEGI_SCALE_WARNING_TEXT =
  'La cartografía oficial de Uso del Suelo y Vegetación de INEGI está elaborada a escala 1:250 000 (unidad mínima cartografiable aprox. 25–50 ha). Esta escala NO equivale a una resolución espacial de 10 m como Sentinel-2 o ESA WorldCover; evite comparaciones píxel a píxel sin armonización metodológica.';

export const INEGI_SERIES_CATALOG: InegiSeriesMeta[] = [
  {
    id: 'I',
    shortCode: 'S1',
    label: 'Serie I',
    referenceYear: '1985',
    surveyPeriod: '1976–1991 (fotografía aérea)',
    wmsLayerName: 'c420',
    scale: '1:250 000',
    crsOfficial: 'ITRF92 / CCL (original histórico)',
    methodologyNotes:
      'Primera carta nacional 1:250 000 elaborada mediante fotointerpretación de fotografías aéreas y verificación de campo. Algunas subdivisiones de matorral y fases secundarias difieren de las Series III–VII.',
  },
  {
    id: 'II',
    shortCode: 'S2',
    label: 'Serie II',
    referenceYear: '1993',
    surveyPeriod: '1993 (imágenes Landsat TM)',
    wmsLayerName: 'c421',
    scale: '1:250 000',
    crsOfficial: 'ITRF92 / CCL',
    methodologyNotes:
      'Primera actualización nacional basada en imágenes Landsat TM. Introduce ajustes en cobertura agrícola y delimitación de vegetación secundaria respecto a la Serie I.',
  },
  {
    id: 'III',
    shortCode: 'S3',
    label: 'Serie III',
    referenceYear: '2002',
    surveyPeriod: '2002 (Landsat ETM+)',
    wmsLayerName: 'c789',
    scale: '1:250 000',
    crsOfficial: 'ITRF92 / CCL',
    methodologyNotes:
      'Consolida la diferenciación sistemática de fases sucesionales secundarias (VSa arbórea, VSs arbustiva, VSh herbácea) con criterios más homogéneos.',
  },
  {
    id: 'IV',
    shortCode: 'S4',
    label: 'Serie IV',
    referenceYear: '2007',
    surveyPeriod: '2007–2008 (SPOT 5 / Landsat)',
    wmsLayerName: 'c780',
    scale: '1:250 000',
    crsOfficial: 'ITRF92 / CCL',
    methodologyNotes:
      'Actualización con apoyo de imágenes SPOT 5 y validación en campo; conserva la estructura de fases sucesionales y desglose agrícola de riego/temporal.',
  },
  {
    id: 'V',
    shortCode: 'S5',
    label: 'Serie V',
    referenceYear: '2011',
    surveyPeriod: '2011 (Landsat TM5)',
    wmsLayerName: 'c781',
    scale: '1:250 000',
    crsOfficial: 'ITRF92 / CCL (EPSG:6372)',
    methodologyNotes:
      'Refina la continuidad geométrica nacional y separa categorías de vegetación hidrófila y plantaciones forestales con mayor detalle.',
  },
  {
    id: 'VI',
    shortCode: 'S6',
    label: 'Serie VI',
    referenceYear: '2014',
    surveyPeriod: '2014 (Landsat 8 OLI)',
    wmsLayerName: 'c782',
    scale: '1:250 000',
    crsOfficial: 'ITRF92 / CCL (EPSG:6372)',
    methodologyNotes:
      'Elaborada con imágenes Landsat 8 y verificación en campo; desglosa 58 tipos de vegetación y sus fases secundarias sobre el continuo nacional.',
  },
  {
    id: 'VII',
    shortCode: 'S7',
    label: 'Serie VII',
    referenceYear: '2018',
    surveyPeriod: '2018 (publicada 2021 · geomedianas Landsat 8)',
    wmsLayerName: 'c783',
    scale: '1:250 000',
    crsOfficial: 'ITRF2008 / CCL (EPSG:6372)',
    methodologyNotes:
      'Serie vigente del continuo nacional 1:250 000 generada con geomedianas Landsat 8 y verificación en campo; incluye más de 180 combinaciones de tipo, condición y fase sucesional.',
  },
];

export const INEGI_SERIES_MAP: Record<InegiSeriesId, InegiSeriesMeta> =
  INEGI_SERIES_CATALOG.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<InegiSeriesId, InegiSeriesMeta>
  );

export function buildInegiWmsLegendUrl(seriesId: InegiSeriesId): string {
  const layer = INEGI_SERIES_MAP[seriesId].wmsLayerName;
  return `${INEGI_WMS_BASE_URL}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetLegendGraphic&LAYER=${encodeURIComponent(
    layer
  )}&FORMAT=image/png`;
}

export const MEXICAN_ENTITIES: MexicanEntityMeta[] = [
  { clave: '01', slug: 'aguascalientes', name: 'Aguascalientes', region: 'Centro-Occidente', bbox: [-102.88, 21.62, -101.83, 22.46] },
  { clave: '02', slug: 'baja_california', name: 'Baja California', region: 'Noroeste', bbox: [-117.13, 28.0, -112.76, 32.72] },
  { clave: '03', slug: 'baja_california_sur', name: 'Baja California Sur', region: 'Noroeste', bbox: [-115.08, 22.87, -109.41, 28.0] },
  { clave: '04', slug: 'campeche', name: 'Campeche', region: 'Península de Yucatán', bbox: [-92.47, 17.81, -89.12, 20.85] },
  { clave: '05', slug: 'coahuila', name: 'Coahuila de Zaragoza', region: 'Noreste', bbox: [-103.96, 24.54, -99.84, 29.88] },
  { clave: '06', slug: 'colima', name: 'Colima', region: 'Occidente', bbox: [-104.7, 18.65, -103.48, 19.51] },
  { clave: '07', slug: 'chiapas', name: 'Chiapas', region: 'Sur-Sureste', bbox: [-94.14, 14.53, -90.37, 17.99] },
  { clave: '08', slug: 'chihuahua', name: 'Chihuahua', region: 'Norte', bbox: [-109.08, 25.56, -103.31, 31.78] },
  { clave: '09', slug: 'ciudad_de_mexico', name: 'Ciudad de México', region: 'Centro', bbox: [-99.37, 19.05, -98.94, 19.59] },
  { clave: '10', slug: 'durango', name: 'Durango', region: 'Norte', bbox: [-107.21, 22.34, -102.47, 26.85] },
  { clave: '11', slug: 'guanajuato', name: 'Guanajuato', region: 'Centro-Occidente', bbox: [-102.1, 19.91, -99.67, 21.84] },
  { clave: '12', slug: 'guerrero', name: 'Guerrero', region: 'Sur', bbox: [-102.18, 16.32, -98.01, 18.89] },
  { clave: '13', slug: 'hidalgo', name: 'Hidalgo', region: 'Centro', bbox: [-99.86, 19.6, -97.98, 21.4] },
  { clave: '14', slug: 'jalisco', name: 'Jalisco', region: 'Occidente', bbox: [-105.7, 18.93, -101.51, 22.75] },
  { clave: '15', slug: 'mexico', name: 'Estado de México', region: 'Centro', bbox: [-100.61, 18.37, -98.6, 20.29] },
  { clave: '16', slug: 'michoacan', name: 'Michoacán de Ocampo', region: 'Occidente', bbox: [-103.74, 17.91, -100.06, 20.39] },
  { clave: '17', slug: 'morelos', name: 'Morelos', region: 'Centro', bbox: [-99.5, 18.33, -98.63, 19.13] },
  { clave: '18', slug: 'nayarit', name: 'Nayarit', region: 'Occidente', bbox: [-105.77, 20.6, -103.72, 23.09] },
  { clave: '19', slug: 'nuevo_leon', name: 'Nuevo León', region: 'Noreste', bbox: [-101.21, 23.16, -98.42, 27.8] },
  { clave: '20', slug: 'oaxaca', name: 'Oaxaca', region: 'Sur', bbox: [-98.55, 15.65, -93.87, 18.67] },
  { clave: '21', slug: 'puebla', name: 'Puebla', region: 'Centro-Golfo', bbox: [-99.07, 17.86, -96.72, 20.84] },
  { clave: '22', slug: 'queretaro', name: 'Querétaro', region: 'Centro', bbox: [-100.6, 20.01, -99.04, 21.67] },
  { clave: '23', slug: 'quintana_roo', name: 'Quintana Roo', region: 'Península de Yucatán', bbox: [-89.3, 17.89, -86.71, 21.61] },
  { clave: '24', slug: 'san_luis_potosi', name: 'San Luis Potosí', region: 'Centro-Norte', bbox: [-102.3, 21.16, -98.33, 24.49] },
  { clave: '25', slug: 'sinaloa', name: 'Sinaloa', region: 'Noroeste', bbox: [-109.45, 22.47, -105.39, 27.04] },
  { clave: '26', slug: 'sonora', name: 'Sonora', region: 'Noroeste', bbox: [-115.05, 26.29, -108.42, 32.49] },
  { clave: '27', slug: 'tabasco', name: 'Tabasco', region: 'Sur-Sureste', bbox: [-94.13, 17.25, -90.99, 18.65] },
  { clave: '28', slug: 'tamaulipas', name: 'Tamaulipas', region: 'Noreste', bbox: [-100.15, 22.21, -97.14, 27.68] },
  { clave: '29', slug: 'tlaxcala', name: 'Tlaxcala', region: 'Centro', bbox: [-98.71, 19.1, -97.63, 19.73] },
  { clave: '30', slug: 'veracruz', name: 'Veracruz de Ignacio de la Llave', region: 'Golfo', bbox: [-98.68, 17.14, -93.61, 22.47] },
  { clave: '31', slug: 'yucatan', name: 'Yucatán', region: 'Península de Yucatán', bbox: [-90.41, 19.55, -87.53, 21.62] },
  { clave: '32', slug: 'zacatecas', name: 'Zacatecas', region: 'Centro-Norte', bbox: [-104.35, 21.04, -100.74, 25.12] },
];

/**
 * Generalized ecological groupings strictly aligned with INEGI / CONABIO
 * Mexican vegetation taxonomy (never replaced by Dynamic World categories).
 */
export const INEGI_GENERALIZED_GROUPS: InegiGeneralizedGroupDef[] = [
  {
    id: 'bosques-templados',
    nameEs: 'Bosques templados (coníferas y encino)',
    color: '#1F5C3A',
    description:
      'Bosques de pino, encino, pino-encino, oyamel, táscate, ayarin, cedro y sus fases secundarias.',
  },
  {
    id: 'bosque-mesofilo',
    nameEs: 'Bosque mesófilo de montaña',
    color: '#0D7A5F',
    description: 'Bosque mesófilo de montaña primario y vegetación secundaria derivada.',
  },
  {
    id: 'selvas-humedas',
    nameEs: 'Selvas húmedas (altas y medianas perennifolias/subperennifolias)',
    color: '#15803D',
    description:
      'Selva alta y mediana perennifolia y subperennifolia, selva baja perennifolia y sus fases secundarias.',
  },
  {
    id: 'selvas-subhumedas',
    nameEs: 'Selvas subhúmedas (caducifolias, subcaducifolias y espinosas)',
    color: '#65A30D',
    description:
      'Selva baja caducifolia, subcaducifolia, espinosa, mediana caducifolia/subcaducifolia y vegetación secundaria.',
  },
  {
    id: 'matorrales-xerofilos',
    nameEs: 'Matorrales xerófilos',
    color: '#C28B4E',
    description:
      'Matorral desértico micrófilo, rosetófilo, crasicaule, sarcocaule, submontano, mezquital, chaparral y vegetación de desiertos arenosos.',
  },
  {
    id: 'pastizales-naturales',
    nameEs: 'Pastizales naturales y pradera alpina',
    color: '#D4B655',
    description:
      'Pastizal natural, halófilo, gipsófilo y pradera de alta montaña (excluye pastizal cultivado/inducido).',
  },
  {
    id: 'vegetacion-hidrofila-halofila',
    nameEs: 'Vegetación hidrófila, manglar y halófila',
    color: '#2A9D8F',
    description:
      'Manglar, tular, popal, bosque de galería, selva de galería, vegetación de petén, dunas costeras y vegetación halófila/gipsófila.',
  },
  {
    id: 'agricultura',
    nameEs: 'Agricultura (riego, temporal y humedad)',
    color: '#E5B84B',
    description:
      'Agricultura de temporal, riego y humedad (anual, semipermanente y permanente).',
  },
  {
    id: 'pastizal-inducido-cultivado',
    nameEs: 'Pastizal inducido y cultivado',
    color: '#E9D67A',
    description:
      'Pastizal inducido, cultivado y sabanoide de origen antrópico o manejo pecuario.',
  },
  {
    id: 'plantacion-forestal',
    nameEs: 'Bosque cultivado / plantación forestal',
    color: '#3F8F6B',
    description: 'Bosque cultivado y plantaciones forestales comerciales.',
  },
  {
    id: 'zonas-urbanas',
    nameEs: 'Asentamientos humanos y zonas urbanas',
    color: '#B5534B',
    description: 'Zona urbana y asentamientos humanos.',
  },
  {
    id: 'cuerpos-agua',
    nameEs: 'Cuerpos de agua',
    color: '#3A7CA5',
    description: 'Cuerpos de agua continentales y costeros (H2O).',
  },
  {
    id: 'otras-coberturas',
    nameEs: 'Sin vegetación aparente y otras coberturas',
    color: '#9BA39D',
    description:
      'Área sin vegetación aparente (DV), desprovisto de vegetación, palmar natural/inducido u otras clases no agrupadas.',
  },
];

export const INEGI_GENERALIZED_GROUP_MAP: Record<
  InegiGeneralizedGroupId,
  InegiGeneralizedGroupDef
> = INEGI_GENERALIZED_GROUPS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<InegiGeneralizedGroupId, InegiGeneralizedGroupDef>
);

/**
 * Default documented INEGI Series I–VII temporal homologation table.
 * Users can edit, add, reset, export and import rules for multi-series comparisons.
 */
export const DEFAULT_HOMOLOGATION_RULES: HomologationRule[] = [
  {
    id: 'rule-bp',
    originalCode: 'BP',
    originalName: 'Bosque de pino',
    generalizedGroupId: 'bosques-templados',
    seriesEquivalenceNote: 'Equivalente directo en Series I a VII (incluye fases secundarias VSa/VSs/VSh de BP).',
  },
  {
    id: 'rule-bq',
    originalCode: 'BQ',
    originalName: 'Bosque de encino',
    generalizedGroupId: 'bosques-templados',
    seriesEquivalenceNote: 'Equivalente directo en Series I a VII (incluye vegetación secundaria de encino).',
  },
  {
    id: 'rule-bpq',
    originalCode: 'BPQ',
    originalName: 'Bosque de pino-encino',
    generalizedGroupId: 'bosques-templados',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII; suele agruparse con BQP para análisis multitemporales.',
  },
  {
    id: 'rule-bqp',
    originalCode: 'BQP',
    originalName: 'Bosque de encino-pino',
    generalizedGroupId: 'bosques-templados',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII; compatible con bosques mixtos de coníferas y latifoliadas.',
  },
  {
    id: 'rule-ba',
    originalCode: 'BA',
    originalName: 'Bosque de oyamel',
    generalizedGroupId: 'bosques-templados',
    seriesEquivalenceNote: 'Estable en Series I–VII (Abies spp.); revisar bordes con BP en Series I–II.',
  },
  {
    id: 'rule-bj',
    originalCode: 'BJ',
    originalName: 'Bosque de táscate',
    generalizedGroupId: 'bosques-templados',
    seriesEquivalenceNote: 'Juniperus spp.; en Serie I algunos rodales abiertos aparecían asociados a matorral o pastizal.',
  },
  {
    id: 'rule-bm',
    originalCode: 'BM',
    originalName: 'Bosque mesófilo de montaña',
    generalizedGroupId: 'bosque-mesofilo',
    seriesEquivalenceNote: 'Separado explícitamente en Series I–VII; en Serie I–II algunas áreas de transición se cartografiaron como BQ o selva mediana.',
  },
  {
    id: 'rule-sap',
    originalCode: 'SAP',
    originalName: 'Selva alta perennifolia',
    generalizedGroupId: 'selvas-humedas',
    seriesEquivalenceNote: 'Estable en Series I–VII; las fases VSa/VSs/VSh se detallan sistemáticamente a partir de la Serie III.',
  },
  {
    id: 'rule-saq',
    originalCode: 'SAQ',
    originalName: 'Selva alta subperennifolia',
    generalizedGroupId: 'selvas-humedas',
    seriesEquivalenceNote: 'Homologable con selvas húmedas en Series I–VII.',
  },
  {
    id: 'rule-smq',
    originalCode: 'SMQ',
    originalName: 'Selva mediana subperennifolia',
    generalizedGroupId: 'selvas-humedas',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII (frecuente en Península de Yucatán y vertiente del Golfo).',
  },
  {
    id: 'rule-smc',
    originalCode: 'SMC',
    originalName: 'Selva mediana subcaducifolia',
    generalizedGroupId: 'selvas-subhumedas',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII; revisar transiciones con SBC en la vertiente del Pacífico.',
  },
  {
    id: 'rule-sbc',
    originalCode: 'SBC',
    originalName: 'Selva baja caducifolia',
    generalizedGroupId: 'selvas-subhumedas',
    seriesEquivalenceNote: 'Estable en Series I–VII; en Series I–II algunas áreas perturbadas aparecían sin subdivisión de fase arbustiva/herbácea.',
  },
  {
    id: 'rule-sbs',
    originalCode: 'SBS',
    originalName: 'Selva baja espinosa caducifolia / subperennifolia',
    generalizedGroupId: 'selvas-subhumedas',
    seriesEquivalenceNote: 'En Series I–II se denominaba «Selva baja espinosa» (SBK/SBE); en Series III–VII se subdivide en caducifolia y subperennifolia.',
  },
  {
    id: 'rule-mdm',
    originalCode: 'MDM',
    originalName: 'Matorral desértico micrófilo',
    generalizedGroupId: 'matorrales-xerofilos',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII.',
  },
  {
    id: 'rule-mdr',
    originalCode: 'MDR',
    originalName: 'Matorral desértico rosetófilo',
    generalizedGroupId: 'matorrales-xerofilos',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII.',
  },
  {
    id: 'rule-mc',
    originalCode: 'MC',
    originalName: 'Matorral crasicaule',
    generalizedGroupId: 'matorrales-xerofilos',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII.',
  },
  {
    id: 'rule-ms',
    originalCode: 'MS',
    originalName: 'Matorral submontano',
    generalizedGroupId: 'matorrales-xerofilos',
    seriesEquivalenceNote: 'Estable en Series I–VII; en transiciones de sierra puede alternar con BQ o SBC.',
  },
  {
    id: 'rule-ml',
    originalCode: 'ML',
    originalName: 'Chaparral',
    generalizedGroupId: 'matorrales-xerofilos',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII (noroeste y sierras semiáridas).',
  },
  {
    id: 'rule-mk',
    originalCode: 'MK',
    originalName: 'Mezquital xerófilo / tropical',
    generalizedGroupId: 'matorrales-xerofilos',
    seriesEquivalenceNote: 'En Series I–II aparecía como «Mezquital» (MK); a partir de Serie III se separa en mezquital xerófilo (MKX) y mezquital tropical (MK).',
  },
  {
    id: 'rule-pn',
    originalCode: 'PN',
    originalName: 'Pastizal natural',
    generalizedGroupId: 'pastizales-naturales',
    seriesEquivalenceNote: 'Conservar separado de Pastizal inducido (PI) y cultivado (PC) en comparaciones ecológicas.',
  },
  {
    id: 'rule-vm',
    originalCode: 'VM',
    originalName: 'Manglar',
    generalizedGroupId: 'vegetacion-hidrofila-halofila',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII; escala 1:250 000 omite franjas angostas menores a la UMC.',
  },
  {
    id: 'rule-vt',
    originalCode: 'VT',
    originalName: 'Tular / Popal (VH / VT / VP)',
    generalizedGroupId: 'vegetacion-hidrofila-halofila',
    seriesEquivalenceNote: 'Vegetación hidrófila; en Series V–VII se refina la separación entre tular (VT), popal (VP) y vegetación halófila hidrófila (VHH).',
  },
  {
    id: 'rule-bg',
    originalCode: 'BG',
    originalName: 'Bosque de galería / Selva de galería',
    generalizedGroupId: 'vegetacion-hidrofila-halofila',
    seriesEquivalenceNote: 'Por la escala 1:250 000 solo se cartografían corredores ribereños amplios.',
  },
  {
    id: 'rule-ta',
    originalCode: 'TA',
    originalName: 'Agricultura de temporal',
    generalizedGroupId: 'agricultura',
    seriesEquivalenceNote: 'Incluye TA anual, semipermanente y permanente; en Series III–VII se detalla el ciclo agrícola.',
  },
  {
    id: 'rule-ra',
    originalCode: 'RA',
    originalName: 'Agricultura de riego',
    generalizedGroupId: 'agricultura',
    seriesEquivalenceNote: 'Incluye RA anual, semipermanente y permanente en Series I–VII.',
  },
  {
    id: 'rule-ha',
    originalCode: 'HA',
    originalName: 'Agricultura de humedad',
    generalizedGroupId: 'agricultura',
    seriesEquivalenceNote: 'Equivalente en Series I–VII; suele agruparse en Agricultura para balances generales.',
  },
  {
    id: 'rule-pi',
    originalCode: 'PI',
    originalName: 'Pastizal inducido',
    generalizedGroupId: 'pastizal-inducido-cultivado',
    seriesEquivalenceNote: 'Estable en Series I–VII; distinguir cuidadosamente de Pastizal natural (PN).',
  },
  {
    id: 'rule-pc',
    originalCode: 'PC',
    originalName: 'Pastizal cultivado',
    generalizedGroupId: 'pastizal-inducido-cultivado',
    seriesEquivalenceNote: 'Equivalente directo en Series I–VII.',
  },
  {
    id: 'rule-bc',
    originalCode: 'BC',
    originalName: 'Bosque cultivado / Plantación forestal',
    generalizedGroupId: 'plantacion-forestal',
    seriesEquivalenceNote: 'Consolidado con mayor consistencia a partir de la Serie V.',
  },
  {
    id: 'rule-zu',
    originalCode: 'ZU',
    originalName: 'Zona urbana / Asentamientos humanos',
    generalizedGroupId: 'zonas-urbanas',
    seriesEquivalenceNote: 'En Series I–II se rotulaba «Zona urbana» (ZU); en Series III–VII incorpora «Asentamientos humanos» (AH).',
  },
  {
    id: 'rule-h2o',
    originalCode: 'H2O',
    originalName: 'Cuerpo de agua',
    generalizedGroupId: 'cuerpos-agua',
    seriesEquivalenceNote: 'Cuerpos de agua continentales y lagunas costeras en Series I–VII.',
  },
  {
    id: 'rule-dv',
    originalCode: 'DV',
    originalName: 'Sin vegetación aparente',
    generalizedGroupId: 'otras-coberturas',
    seriesEquivalenceNote: 'Desprovisto de vegetación (DV) y áreas sin vegetación aparente en Series I–VII.',
  },
];

/**
 * Official INEGI-inspired color palette keyed by base vegetation code or keyword,
 * with distinct muted tones for secondary vegetation phases (VSa, VSs, VSh).
 */
const CODE_COLOR_PALETTE: Record<string, string> = {
  BP: '#1B5E3A',
  BQ: '#2D6A4F',
  BPQ: '#236443',
  BQP: '#2A724F',
  BA: '#144932',
  BJ: '#3B7A57',
  BS: '#1F6A4A',
  BM: '#0D7A5F',
  BG: '#1E8275',
  BC: '#3F8F6B',
  SAP: '#0E7A2D',
  SAQ: '#15803D',
  SMP: '#1E8A3D',
  SMQ: '#2B9348',
  SMC: '#55A630',
  SMS: '#65A30D',
  SBC: '#7CB518',
  SBQ: '#84B824',
  SBS: '#92B82E',
  SBE: '#92B82E',
  SBK: '#92B82E',
  SG: '#2D936C',
  MDM: '#C79252',
  MDR: '#B87D3E',
  MC: '#C48349',
  MSC: '#D1995B',
  MS: '#B0854B',
  MST: '#A87C44',
  ML: '#9E7442',
  MK: '#A68049',
  MKX: '#B68C52',
  VD: '#D8B57C',
  PN: '#D4B655',
  PH: '#C9B468',
  PY: '#D6C27A',
  VW: '#B5B06B',
  PI: '#E6D273',
  PC: '#EFE08B',
  VM: '#1F8A7B',
  VT: '#35A495',
  VP: '#42B3A2',
  VH: '#4BB8A8',
  VHH: '#59C2B3',
  VU: '#CBB88A',
  TA: '#E5B84B',
  RA: '#F2C94C',
  HA: '#DFB03A',
  ZU: '#B5534B',
  AH: '#C25E55',
  H2O: '#3A7CA5',
  DV: '#9BA39D',
};

function lightenHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const nr = Math.min(245, Math.round(r + (255 - r) * factor));
  const ng = Math.min(245, Math.round(g + (255 - g) * factor));
  const nb = Math.min(245, Math.round(b + (255 - b) * factor));
  return `#${nr.toString(16).padStart(2, '0')}${ng
    .toString(16)
    .padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

export function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function extractBaseInegiCode(rawCode: string): string {
  const cleaned = rawCode.trim().toUpperCase();
  if (!cleaned) return '';
  // Typical INEGI codes: VSa/BP, VSs/SBC, VSh/BM, TA, RA, BPQ, etc.
  const parts = cleaned.split(/[\/\-_\s]+/).filter(Boolean);
  for (const p of parts) {
    if (!/^VS[ASH]?$/i.test(p)) {
      return p;
    }
  }
  return parts[0] ?? cleaned;
}

export function inferInegiConditionAndPhase(
  originalName: string,
  originalCode: string,
  explicitCondition?: string,
  explicitPhase?: string
): {
  condition: InegiCondition;
  successionPhase: InegiSuccessionPhase;
} {
  const normName = normalizeText(originalName);
  const upperCode = originalCode.trim().toUpperCase();
  const normCond = explicitCondition ? normalizeText(explicitCondition) : '';
  const normPhase = explicitPhase ? normalizeText(explicitPhase) : '';

  // 1. Water bodies
  if (
    upperCode === 'H2O' ||
    normName.includes('cuerpo de agua') ||
    normName.includes('agua')
  ) {
    return { condition: 'Cuerpo de agua', successionPhase: 'No aplica' };
  }

  // 2. Without apparent vegetation
  if (
    upperCode === 'DV' ||
    normName.includes('sin vegetacion') ||
    normName.includes('desprovisto de vegetacion')
  ) {
    return {
      condition: 'Sin vegetación aparente',
      successionPhase: 'No aplica',
    };
  }

  // 3. Anthropic land uses
  const isAnthropic =
    /^(TA|RA|HA|ZU|AH|PI|PC|BC)\b/.test(upperCode) ||
    normName.includes('agricultura') ||
    normName.includes('zona urbana') ||
    normName.includes('asentamiento') ||
    normName.includes('pastizal inducido') ||
    normName.includes('pastizal cultivado') ||
    normName.includes('bosque cultivado') ||
    normName.includes('plantacion forestal') ||
    normCond.includes('antrop');

  if (isAnthropic && !normName.includes('vegetacion secundaria')) {
    return { condition: 'Uso antrópico', successionPhase: 'No aplica' };
  }

  // 4. Secondary vegetation & successional phase (VSa / VSs / VSh)
  const isSecondary =
    /\bVS[ASH]?\b/i.test(upperCode) ||
    upperCode.startsWith('VS') ||
    normName.includes('vegetacion secundaria') ||
    normName.includes('secundaria') ||
    normCond.includes('secundaria');

  if (isSecondary) {
    if (
      upperCode.includes('VSA') ||
      normName.includes('arborea') ||
      normPhase.includes('arborea')
    ) {
      return {
        condition: 'Secundaria',
        successionPhase: 'Arbórea (VSa)',
      };
    }
    if (
      upperCode.includes('VSS') ||
      normName.includes('arbustiva') ||
      normPhase.includes('arbustiva')
    ) {
      return {
        condition: 'Secundaria',
        successionPhase: 'Arbustiva (VSs)',
      };
    }
    if (
      upperCode.includes('VSH') ||
      normName.includes('herbacea') ||
      normPhase.includes('herbacea')
    ) {
      return {
        condition: 'Secundaria',
        successionPhase: 'Herbácea (VSh)',
      };
    }
    return {
      condition: 'Secundaria',
      successionPhase: 'Secundaria sin especificar (VS)',
    };
  }

  if (
    normCond.includes('primaria') ||
    normName.includes('bosque') ||
    normName.includes('selva') ||
    normName.includes('matorral') ||
    normName.includes('pastizal natural') ||
    normName.includes('manglar') ||
    normName.includes('tular') ||
    normName.includes('popal') ||
    normName.includes('chaparral') ||
    normName.includes('mezquital') ||
    normName.includes('palmar') ||
    normName.includes('pradera') ||
    normName.includes('sabana') ||
    normName.includes('vegetacion')
  ) {
    return { condition: 'Primaria', successionPhase: 'No aplica' };
  }

  return { condition: 'No especificada', successionPhase: 'No aplica' };
}

export function resolveGeneralizedGroup(
  originalName: string,
  originalCode: string,
  rules: HomologationRule[]
): InegiGeneralizedGroupId {
  const upperCode = originalCode.trim().toUpperCase();
  const baseCode = extractBaseInegiCode(upperCode);
  const normName = normalizeText(originalName);

  // 1. Exact code match in editable homologation rules
  for (const rule of rules) {
    const rCode = rule.originalCode.trim().toUpperCase();
    if (rCode && (rCode === upperCode || rCode === baseCode)) {
      return rule.generalizedGroupId;
    }
  }

  // 2. Name match in editable homologation rules
  for (const rule of rules) {
    const rName = normalizeText(rule.originalName);
    if (rName && normName.includes(rName)) {
      return rule.generalizedGroupId;
    }
  }

  // 3. Ecological fallback strictly following INEGI taxonomy
  if (normName.includes('mesofilo')) return 'bosque-mesofilo';
  if (normName.includes('cultivado') && normName.includes('bosque'))
    return 'plantacion-forestal';
  if (normName.includes('plantacion')) return 'plantacion-forestal';
  if (normName.includes('galeria')) return 'vegetacion-hidrofila-halofila';
  if (normName.includes('bosque')) return 'bosques-templados';
  if (
    normName.includes('selva') &&
    (normName.includes('alta') || normName.includes('perennifolia'))
  ) {
    return 'selvas-humedas';
  }
  if (normName.includes('selva')) return 'selvas-subhumedas';
  if (
    normName.includes('matorral') ||
    normName.includes('chaparral') ||
    normName.includes('mezquital') ||
    normName.includes('desierto')
  ) {
    return 'matorrales-xerofilos';
  }
  if (
    normName.includes('manglar') ||
    normName.includes('tular') ||
    normName.includes('popal') ||
    normName.includes('hidrofila') ||
    normName.includes('halofila') ||
    normName.includes('peten') ||
    normName.includes('dunas')
  ) {
    return 'vegetacion-hidrofila-halofila';
  }
  if (
    normName.includes('pastizal inducido') ||
    normName.includes('pastizal cultivado')
  ) {
    return 'pastizal-inducido-cultivado';
  }
  if (normName.includes('pastizal') || normName.includes('pradera')) {
    return 'pastizales-naturales';
  }
  if (normName.includes('agricultura') || normName.includes('riego') || normName.includes('temporal')) {
    return 'agricultura';
  }
  if (normName.includes('urbana') || normName.includes('asentamiento')) {
    return 'zonas-urbanas';
  }
  if (normName.includes('agua')) return 'cuerpos-agua';

  return 'otras-coberturas';
}

export function getInegiFeatureColor(
  originalName: string,
  originalCode: string,
  condition: InegiCondition,
  successionPhase: InegiSuccessionPhase,
  rules: HomologationRule[]
): string {
  const baseCode = extractBaseInegiCode(originalCode);
  let baseColor = CODE_COLOR_PALETTE[baseCode];

  if (!baseColor) {
    const groupId = resolveGeneralizedGroup(originalName, originalCode, rules);
    baseColor = INEGI_GENERALIZED_GROUP_MAP[groupId]?.color ?? '#6C7D72';
  }

  // Differentiate secondary vegetation phases subtly while keeping family hue
  if (condition === 'Secundaria') {
    if (successionPhase === 'Arbórea (VSa)') return lightenHex(baseColor, 0.18);
    if (successionPhase === 'Arbustiva (VSs)') return lightenHex(baseColor, 0.34);
    if (successionPhase === 'Herbácea (VSh)') return lightenHex(baseColor, 0.48);
    return lightenHex(baseColor, 0.28);
  }

  return baseColor;
}
