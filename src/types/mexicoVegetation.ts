import type { Feature, MultiPolygon, Polygon } from 'geojson';

export type InegiSeriesId = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII';

export type InegiCondition =
  | 'Primaria'
  | 'Secundaria'
  | 'Uso antrópico'
  | 'Cuerpo de agua'
  | 'Sin vegetación aparente'
  | 'No especificada';

export type InegiSuccessionPhase =
  | 'Arbórea (VSa)'
  | 'Arbustiva (VSs)'
  | 'Herbácea (VSh)'
  | 'Secundaria sin especificar (VS)'
  | 'No aplica';

export type InegiGeneralizedGroupId =
  | 'bosques-templados'
  | 'bosque-mesofilo'
  | 'selvas-humedas'
  | 'selvas-subhumedas'
  | 'matorrales-xerofilos'
  | 'pastizales-naturales'
  | 'vegetacion-hidrofila-halofila'
  | 'agricultura'
  | 'pastizal-inducido-cultivado'
  | 'plantacion-forestal'
  | 'zonas-urbanas'
  | 'cuerpos-agua'
  | 'otras-coberturas';

export interface InegiSeriesMeta {
  id: InegiSeriesId;
  shortCode: string; // e.g. 'S1'..'S7'
  label: string;
  referenceYear: string;
  surveyPeriod: string;
  wmsLayerName: string; // Verified on gaia.inegi.org.mx/NLB/tunnel/wms/wms61
  scale: '1:250 000';
  crsOfficial: string;
  methodologyNotes: string;
}

export interface MexicanEntityMeta {
  clave: string; // '01'..'32'
  slug: string;
  name: string;
  region: string;
  bbox: [number, number, number, number]; // [west, south, east, north]
}

export interface InegiGeneralizedGroupDef {
  id: InegiGeneralizedGroupId;
  nameEs: string;
  color: string;
  description: string;
}

export interface HomologationRule {
  id: string;
  originalCode: string; // e.g., 'BP', 'VSa/BP', 'SBC', 'TA'
  originalName: string; // Original INEGI type name preserved verbatim
  generalizedGroupId: InegiGeneralizedGroupId;
  seriesEquivalenceNote: string; // Documented temporal equivalence across Series I–VII
  isCustom?: boolean;
}

export interface InegiVectorFeatureProps {
  __id: string;
  originalName: string; // Exact INEGI vegetation / land use name
  originalCode: string; // Exact CLAVE / CVE_UNION
  condition: InegiCondition;
  successionPhase: InegiSuccessionPhase;
  seriesId: InegiSeriesId;
  referenceYear: string;
  sourceLabel: string;
  areaHectares: number;
  areaSqKm: number;
  rawAttributes: Record<string, unknown>;
}

export type InegiVectorFeature = Feature<
  Polygon | MultiPolygon,
  InegiVectorFeatureProps
>;

export interface InegiCategorySummary {
  key: string; // unique original category key (name + code) or generalizedGroupId
  code: string;
  name: string;
  condition: InegiCondition;
  successionPhase: InegiSuccessionPhase;
  color: string;
  polygonCount: number;
  areaHectares: number;
  areaSqKm: number;
  percentage: number;
}

export interface InegiVectorDataset {
  id: string;
  label: string;
  seriesId: InegiSeriesId;
  referenceYear: string;
  scopeLabel: string; // e.g. Entidad federativa, Región o Archivo importado
  accessMethod: 'external-fgb' | 'external-geojson' | 'local-geojson' | 'local-shapefile';
  sourceUrlOrFile: string;
  crsDetected: string;
  wasReprojected: boolean;
  totalSourceFeatures: number;
  features: InegiVectorFeature[];
  clippedToStudyArea: boolean;
  studyAreaName: string | null;
  loadedAt: string;
}

export interface InegiExternalCatalogEntry {
  seriesId: InegiSeriesId;
  entityClave?: string;
  regionName?: string;
  label: string;
  format: 'fgb' | 'geojson';
  url: string;
}

export interface InegiAnalysisStats {
  mode: 'original' | 'generalized';
  datasetLabel: string;
  seriesId: InegiSeriesId;
  referenceYear: string;
  clippedToStudyArea: boolean;
  studyAreaName: string | null;
  totalPolygons: number;
  totalAreaHectares: number;
  totalAreaSqKm: number;
  studyAreaTotalHectares: number | null;
  coverageOfStudyAreaPct: number | null;
  categories: InegiCategorySummary[];
  computedAt: string;
}
