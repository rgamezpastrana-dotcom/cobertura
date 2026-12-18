import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import {
  INEGI_SERIES_MAP,
  inferInegiConditionAndPhase,
  normalizeText,
} from '../config/inegiCatalog';
import type {
  InegiAgroIntegrationMode,
  InegiCondition,
  InegiSeriesAdapterKey,
  InegiSeriesId,
  InegiSuccessionPhase,
  InegiVectorFeature,
} from '../types/mexicoVegetation';
import { pickOfficialThematicCodeFromProps } from '../utils/thematicCode';

const MIN_VALID_POLYGON_AREA_M2 = 500; // 0.05 ha — prevents floating-point sliver noise

export interface AdaptedInegiAttributes {
  originalName: string;
  originalCode: string;
  condition: InegiCondition;
  successionPhase: InegiSuccessionPhase;
  referenceYear: string;
  skipFeature?: boolean;
  isAgroPlaceholder?: boolean;
}

function pickAttr(
  props: Record<string, unknown>,
  candidates: string[]
): string {
  const entries = Object.entries(props);
  for (const key of candidates) {
    const direct = props[key];
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return String(direct);
    }
    const lowerTarget = key.toLowerCase();
    const found = entries.find(([k]) => k.toLowerCase() === lowerTarget);
    if (found) {
      const val = found[1];
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    }
  }
  return '';
}

function isNoAplicable(raw: string): boolean {
  const norm = normalizeText(raw);
  return (
    !norm ||
    norm === 'no aplicable' ||
    norm === 'n/a' ||
    norm === 'na' ||
    norm === 'null' ||
    norm === 'ninguno' ||
    norm === 'sin dato' ||
    norm === 'sin informacion' ||
    norm === '-' ||
    norm === '0'
  );
}

function formatSpanishLabel(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  const hasLower = /[a-záéíóúñ]/.test(trimmed);
  const hasUpper = /[A-ZÁÉÍÓÚÑ]/.test(trimmed);
  if (hasLower && hasUpper) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function formatSecondaryLabel(
  baseVeg: string,
  rawCondition: string,
  rawPhase: string
): {
  name: string;
  explicitCondition: string;
  explicitPhase: string;
} {
  const cleanBase = formatSpanishLabel(baseVeg);
  const normBase = normalizeText(cleanBase);
  const normCond = normalizeText(rawCondition);
  const normPhase = normalizeText(rawPhase);

  const isSecondary =
    normCond.includes('secundari') ||
    normPhase.includes('arbore') ||
    normPhase.includes('arbustiv') ||
    normPhase.includes('herbace') ||
    normBase.includes('vegetacion secundaria');

  if (!isSecondary) {
    return {
      name: cleanBase,
      explicitCondition: isNoAplicable(rawCondition) ? '' : rawCondition,
      explicitPhase: isNoAplicable(rawPhase) ? '' : rawPhase,
    };
  }

  if (normBase.includes('vegetacion secundaria')) {
    return {
      name: cleanBase,
      explicitCondition: 'Secundaria',
      explicitPhase: isNoAplicable(rawPhase) ? '' : rawPhase,
    };
  }

  let phaseWord = '';
  if (normPhase.includes('arbore')) phaseWord = 'arbórea';
  else if (normPhase.includes('arbustiv')) phaseWord = 'arbustiva';
  else if (normPhase.includes('herbace')) phaseWord = 'herbácea';

  const baseLower = cleanBase.charAt(0).toLowerCase() + cleanBase.slice(1);
  const composed = phaseWord
    ? `Vegetación secundaria ${phaseWord} de ${baseLower}`
    : `Vegetación secundaria de ${baseLower}`;

  return {
    name: composed,
    explicitCondition: 'Secundaria',
    explicitPhase: phaseWord || (isNoAplicable(rawPhase) ? '' : rawPhase),
  };
}

function adaptSeriesIInfoteca(
  props: Record<string, unknown>,
  defaultYear: string
): AdaptedInegiAttributes {
  const entidad = pickAttr(props, ['S1ENTIDAD']);
  const tipo = pickAttr(props, ['S1TIPO']);
  const vegSec = pickAttr(props, ['S1VEG_SEC']);
  const fisonomi = pickAttr(props, ['S1FISONOMI']);

  const normEnt = normalizeText(entidad);
  const normTipo = normalizeText(tipo);
  const normSec = normalizeText(vegSec);

  let baseName = '';

  if (normEnt.includes('agricol')) {
    if (!isNoAplicable(tipo)) {
      baseName = normTipo.includes('agricult')
        ? formatSpanishLabel(tipo)
        : `Agricultura de ${tipo.trim().toLowerCase()}`;
    } else {
      baseName = 'Área agrícola';
    }
  } else if (isNoAplicable(tipo)) {
    baseName = !isNoAplicable(entidad)
      ? formatSpanishLabel(entidad)
      : !isNoAplicable(fisonomi)
        ? formatSpanishLabel(fisonomi)
        : 'Categoría sin descripción';
  } else {
    const tipoSelfDescriptive =
      /^(bosque|selva|matorral|pastizal|vegetacion|manglar|tular|popal|chaparral|mezquital|pradera|sabana|palmar|zona|cuerpo|area|agricultura|plantacion|sin vegetacion)/i.test(
        normTipo
      );
    if (tipoSelfDescriptive || isNoAplicable(entidad)) {
      baseName = formatSpanishLabel(tipo);
    } else if (normEnt.includes(normTipo)) {
      baseName = formatSpanishLabel(entidad);
    } else if (normEnt === 'bosque' || normEnt === 'selva' || normEnt === 'matorral') {
      baseName = `${formatSpanishLabel(entidad)} de ${tipo.trim().toLowerCase()}`;
    } else {
      baseName = `${formatSpanishLabel(entidad)} — ${tipo.trim().toLowerCase()}`;
    }
  }

  const hasSecondary =
    !isNoAplicable(vegSec) &&
    !normSec.includes('sin vegetacion secundaria') &&
    normSec !== 'no' &&
    normSec !== 'primaria';

  const { name, explicitCondition, explicitPhase } = formatSecondaryLabel(
    baseName,
    hasSecondary ? 'Secundaria' : '',
    hasSecondary ? vegSec : ''
  );

  const officialCode = pickOfficialThematicCodeFromProps(props);
  const originalCode = officialCode || 'S/C';
  const { condition, successionPhase } = inferInegiConditionAndPhase(
    name,
    originalCode,
    explicitCondition,
    explicitPhase
  );

  return {
    originalName: name || 'Categoría sin descripción',
    originalCode,
    condition,
    successionPhase,
    referenceYear: defaultYear,
  };
}

function adaptInfotecaVegetationLayer(
  props: Record<string, unknown>,
  defaultYear: string,
  hasCodeColumns: boolean
): AdaptedInegiAttributes {
  const tipInfo = pickAttr(props, ['TIP_INFO']);
  const tipVeg = pickAttr(props, ['TIP_VEG']);
  const desVeg = pickAttr(props, ['DESVEG', 'DES_VEG']);
  const faseVs = pickAttr(props, ['FASE_VS']);
  const otros = pickAttr(props, ['OTROS']);

  const rawCode = pickOfficialThematicCodeFromProps(
    props,
    hasCodeColumns
      ? ['CLAVEFOT', 'CLAVE_FOT', 'CVE_UNION', 'CLAVE', 'CVE_VEG', 'CVE_USO', 'CODIGO']
      : undefined
  );
  const originalCode = rawCode || 'S/C';

  const normTipInfo = normalizeText(tipInfo);

  if (
    isNoAplicable(tipVeg) &&
    isNoAplicable(otros) &&
    (normTipInfo.includes('agricola') || normTipInfo.includes('agropecuari'))
  ) {
    return {
      originalName: 'Uso agrícola-pecuario-forestal (sin desglose)',
      originalCode,
      condition: 'Uso antrópico',
      successionPhase: 'No aplica',
      referenceYear: defaultYear,
      isAgroPlaceholder: true,
    };
  }

  let finalName = '';
  let explicitCondition = '';
  let explicitPhase = '';

  if (!isNoAplicable(tipVeg)) {
    const formatted = formatSecondaryLabel(tipVeg, desVeg, faseVs);
    finalName = formatted.name;
    explicitCondition = formatted.explicitCondition;
    explicitPhase = formatted.explicitPhase;
  } else if (!isNoAplicable(otros)) {
    finalName = formatSpanishLabel(otros);
  } else if (!isNoAplicable(tipInfo)) {
    finalName = formatSpanishLabel(tipInfo);
  } else {
    finalName = 'Categoría sin descripción';
  }

  const { condition, successionPhase } = inferInegiConditionAndPhase(
    finalName,
    originalCode,
    explicitCondition,
    explicitPhase
  );

  return {
    originalName: finalName,
    originalCode,
    condition,
    successionPhase,
    referenceYear: defaultYear,
  };
}

function adaptSeriesIIAgro(
  props: Record<string, unknown>,
  defaultYear: string
): AdaptedInegiAttributes {
  const tipo = pickAttr(props, ['TIPO', 'AGECOSIS', 'TIPAGES']);
  if (isNoAplicable(tipo)) {
    return {
      originalName: 'No aplicable',
      originalCode: 'S/C',
      condition: 'No especificada',
      successionPhase: 'No aplica',
      referenceYear: defaultYear,
      skipFeature: true,
    };
  }

  const normTipo = normalizeText(tipo);
  const name =
    normTipo.includes('agricult') ||
    normTipo.includes('pastizal') ||
    normTipo.includes('bosque') ||
    normTipo.includes('plantacion') ||
    normTipo.includes('zona') ||
    normTipo.includes('agua')
      ? formatSpanishLabel(tipo)
      : `Agricultura de ${tipo.trim().toLowerCase()}`;

  const officialAgroCode = pickOfficialThematicCodeFromProps(props);
  const agroCode = officialAgroCode || 'S/C';
  const { condition, successionPhase } = inferInegiConditionAndPhase(
    name,
    agroCode,
    'Uso antrópico',
    ''
  );

  return {
    originalName: name,
    originalCode: agroCode,
    condition,
    successionPhase,
    referenceYear: defaultYear,
  };
}

function adaptInfotecaAgroLayer(
  props: Record<string, unknown>,
  defaultYear: string
): AdaptedInegiAttributes {
  const agecosis = pickAttr(props, ['AGECOSIS']);
  const tipages = pickAttr(props, ['TIPAGES']);
  const otros = pickAttr(props, ['OTROS']);

  const hasAgecosis = !isNoAplicable(agecosis);
  const hasTipages = !isNoAplicable(tipages);

  if (!hasAgecosis && !hasTipages) {
    return {
      originalName: 'No aplicable',
      originalCode: 'S/C',
      condition: 'No especificada',
      successionPhase: 'No aplica',
      referenceYear: defaultYear,
      skipFeature: true,
    };
  }

  let name = '';
  if (hasAgecosis) {
    const base = formatSpanishLabel(agecosis);
    const normBase = normalizeText(base);
    const normTip = normalizeText(tipages);
    if (
      hasTipages &&
      !normBase.includes(normTip) &&
      !normTip.includes(normBase)
    ) {
      name = `${base} (${tipages.trim().toLowerCase()})`;
    } else {
      name = base;
    }
  } else if (hasTipages) {
    name = formatSpanishLabel(tipages);
  } else if (!isNoAplicable(otros)) {
    name = formatSpanishLabel(otros);
  }

  const officialAgroCode = pickOfficialThematicCodeFromProps(props);
  const agroCode = officialAgroCode || 'S/C';
  const { condition, successionPhase } = inferInegiConditionAndPhase(
    name,
    agroCode,
    'Uso antrópico',
    ''
  );

  return {
    originalName: name || 'Agroecosistema sin descripción',
    originalCode: agroCode,
    condition,
    successionPhase,
    referenceYear: defaultYear,
  };
}

function adaptGenericOrSiatsa(
  props: Record<string, unknown>,
  seriesId: InegiSeriesId,
  defaultYear: string
): AdaptedInegiAttributes {
  const originalName =
    pickAttr(props, [
      'DESCRIPCIO',
      'DESCRIPCION',
      'TIP_VEG',
      'TIPO_VEG',
      'TIPO_USO',
      'NOM_VEG',
      'USO_SUELO',
      'COBERTURA',
      'DESCRIP',
      'CLASE',
      'VEGETACION',
      'NOMBRE',
      'NAME',
    ]) || 'Categoría sin descripción';

  const originalCode = pickOfficialThematicCodeFromProps(props) || 'S/C';

  const explicitCondition = pickAttr(props, [
    'DES_VEG',
    'DESVEG',
    'CONDICION',
    'COND_VEG',
    'COND',
    'ESTADO',
  ]);
  const explicitPhase = pickAttr(props, [
    'FASE_VS',
    'FASE',
    'FASE_SUC',
    'FASE_VEG',
  ]);
  const rawYearAttr = pickAttr(props, ['ANIO', 'AÑO', 'YEAR', 'FECHA']);
  const referenceYear =
    rawYearAttr || defaultYear || INEGI_SERIES_MAP[seriesId].referenceYear;

  const { condition, successionPhase } = inferInegiConditionAndPhase(
    originalName,
    originalCode,
    explicitCondition,
    explicitPhase
  );

  return {
    originalName,
    originalCode,
    condition,
    successionPhase,
    referenceYear,
  };
}

export function adaptInegiFeatureAttributes(params: {
  adapterKey: InegiSeriesAdapterKey;
  props: Record<string, unknown>;
  seriesId: InegiSeriesId;
  metadataReferenceYear?: string;
}): AdaptedInegiAttributes {
  const { adapterKey, props, seriesId, metadataReferenceYear } = params;
  const defaultYear =
    metadataReferenceYear || INEGI_SERIES_MAP[seriesId].referenceYear;

  switch (adapterKey) {
    case 's1-infoteca':
      return adaptSeriesIInfoteca(props, defaultYear);
    case 's2-infoteca-veg':
    case 's3-infoteca-veg':
      return adaptInfotecaVegetationLayer(props, defaultYear, false);
    case 's4-infoteca-veg':
    case 's5-infoteca-veg':
      return adaptInfotecaVegetationLayer(props, defaultYear, true);
    case 's2-infoteca-agro':
      return adaptSeriesIIAgro(props, defaultYear);
    case 's3-infoteca-agro':
    case 's4-infoteca-agro':
    case 's5-infoteca-agro':
      return adaptInfotecaAgroLayer(props, defaultYear);
    case 's6-siatsa':
    case 's7-siatsa':
    case 's7-inegi-fs':
    case 'generic':
    default:
      return adaptGenericOrSiatsa(props, seriesId, defaultYear);
  }
}

type BBox4 = [number, number, number, number];

function getBBox4(feat: Feature<Polygon | MultiPolygon>): BBox4 | null {
  try {
    const b = turf.bbox(feat);
    return [b[0], b[1], b[2], b[3]];
  } catch {
    return null;
  }
}

function bboxesIntersect(a: BBox4, b: BBox4): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function isNearExactDuplicate(
  a: InegiVectorFeature,
  aBox: BBox4,
  b: InegiVectorFeature,
  bBox: BBox4
): boolean {
  const tol = 1e-4;
  if (
    Math.abs(aBox[0] - bBox[0]) > tol ||
    Math.abs(aBox[1] - bBox[1]) > tol ||
    Math.abs(aBox[2] - bBox[2]) > tol ||
    Math.abs(aBox[3] - bBox[3]) > tol
  ) {
    return false;
  }
  const areaDiffRatio =
    Math.abs(a.properties.areaHectares - b.properties.areaHectares) /
    Math.max(0.01, a.properties.areaHectares, b.properties.areaHectares);
  return areaDiffRatio < 0.015;
}

function subtractPolygonsFromTarget(
  target: InegiVectorFeature,
  targetBox: BBox4,
  cutters: Array<{ feat: InegiVectorFeature; bbox: BBox4 }>
): {
  feature: InegiVectorFeature | null;
  removedAreaHa: number;
  unresolvedConflictAreaHa: number;
  duplicateSkipped: boolean;
} {
  const initialAreaHa = target.properties.areaHectares;
  const overlappingCutters: InegiVectorFeature[] = [];

  for (let i = 0; i < cutters.length; i++) {
    const cutter = cutters[i];
    if (!bboxesIntersect(targetBox, cutter.bbox)) continue;

    if (isNearExactDuplicate(target, targetBox, cutter.feat, cutter.bbox)) {
      return {
        feature: null,
        removedAreaHa: initialAreaHa,
        unresolvedConflictAreaHa: 0,
        duplicateSkipped: true,
      };
    }
    overlappingCutters.push(cutter.feat);
  }

  if (overlappingCutters.length === 0) {
    return {
      feature: target,
      removedAreaHa: 0,
      unresolvedConflictAreaHa: 0,
      duplicateSkipped: false,
    };
  }

  const subject: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    geometry: target.geometry,
    properties: {},
  };

  // Single-pass multi-polygon difference (Turf v7 polygon-clipping sweeps once)
  try {
    const batchDiff = turf.difference(
      turf.featureCollection<Polygon | MultiPolygon>([
        subject,
        ...overlappingCutters,
      ])
    );
    if (!batchDiff || !batchDiff.geometry) {
      return {
        feature: null,
        removedAreaHa: initialAreaHa,
        unresolvedConflictAreaHa: 0,
        duplicateSkipped: false,
      };
    }
    if (
      batchDiff.geometry.type !== 'Polygon' &&
      batchDiff.geometry.type !== 'MultiPolygon'
    ) {
      return {
        feature: null,
        removedAreaHa: initialAreaHa,
        unresolvedConflictAreaHa: 0,
        duplicateSkipped: false,
      };
    }

    const finalAreaM2 = turf.area(batchDiff);
    if (!Number.isFinite(finalAreaM2) || finalAreaM2 < MIN_VALID_POLYGON_AREA_M2) {
      return {
        feature: null,
        removedAreaHa: initialAreaHa,
        unresolvedConflictAreaHa: 0,
        duplicateSkipped: false,
      };
    }

    const finalAreaHa = finalAreaM2 / 10_000;
    const removedHa = Math.max(0, initialAreaHa - finalAreaHa);
    if (removedHa < 0.01) {
      return {
        feature: target,
        removedAreaHa: 0,
        unresolvedConflictAreaHa: 0,
        duplicateSkipped: false,
      };
    }

    return {
      feature: {
        type: 'Feature',
        geometry: batchDiff.geometry,
        properties: {
          ...target.properties,
          areaHectares: finalAreaHa,
          areaSqKm: finalAreaM2 / 1_000_000,
        },
      },
      removedAreaHa: removedHa,
      unresolvedConflictAreaHa: 0,
      duplicateSkipped: false,
    };
  } catch {
    // Fallback to sequential subtraction if a single cutter had degenerate topology
  }

  let current: Feature<Polygon | MultiPolygon> = subject;
  let currentBox = targetBox;
  let modified = false;
  let unresolvedConflictAreaHa = 0;

  for (let i = 0; i < overlappingCutters.length; i++) {
    const cutterFeat = overlappingCutters[i];
    const cBox = getBBox4(cutterFeat);
    if (cBox && !bboxesIntersect(currentBox, cBox)) continue;

    try {
      const diff = turf.difference(
        turf.featureCollection([current, cutterFeat])
      );
      if (!diff || !diff.geometry) {
        return {
          feature: null,
          removedAreaHa: initialAreaHa,
          unresolvedConflictAreaHa,
          duplicateSkipped: false,
        };
      }
      if (
        diff.geometry.type !== 'Polygon' &&
        diff.geometry.type !== 'MultiPolygon'
      ) {
        return {
          feature: null,
          removedAreaHa: initialAreaHa,
          unresolvedConflictAreaHa,
          duplicateSkipped: false,
        };
      }

      const areaM2 = turf.area(diff);
      if (!Number.isFinite(areaM2) || areaM2 < MIN_VALID_POLYGON_AREA_M2) {
        return {
          feature: null,
          removedAreaHa: initialAreaHa,
          unresolvedConflictAreaHa,
          duplicateSkipped: false,
        };
      }

      current = diff as Feature<Polygon | MultiPolygon>;
      const nextBox = getBBox4(current);
      if (nextBox) currentBox = nextBox;
      modified = true;
    } catch {
      // Measure unresolved overlap conflict explicitly instead of silently ignoring it
      try {
        const inter = turf.intersect(
          turf.featureCollection([current, cutterFeat])
        );
        if (inter) {
          const interHa = turf.area(inter) / 10_000;
          if (Number.isFinite(interHa) && interHa > 0) {
            unresolvedConflictAreaHa += interHa;
          }
        }
      } catch {
        // Conservative lower-bound conflict estimate if intersect also fails
        unresolvedConflictAreaHa += Math.min(
          initialAreaHa,
          cutterFeat.properties.areaHectares
        );
      }
    }
  }

  if (!modified) {
    return {
      feature: target,
      removedAreaHa: 0,
      unresolvedConflictAreaHa,
      duplicateSkipped: false,
    };
  }

  const finalAreaM2 = turf.area(current);
  if (!Number.isFinite(finalAreaM2) || finalAreaM2 < MIN_VALID_POLYGON_AREA_M2) {
    return {
      feature: null,
      removedAreaHa: initialAreaHa,
      unresolvedConflictAreaHa,
      duplicateSkipped: false,
    };
  }

  const finalAreaHa = finalAreaM2 / 10_000;
  return {
    feature: {
      type: 'Feature',
      geometry: current.geometry,
      properties: {
        ...target.properties,
        areaHectares: finalAreaHa,
        areaSqKm: finalAreaM2 / 1_000_000,
      },
    },
    removedAreaHa: Math.max(0, initialAreaHa - finalAreaHa),
    unresolvedConflictAreaHa,
    duplicateSkipped: false,
  };
}

export interface AgroIntegrationResult {
  features: InegiVectorFeature[];
  agroAddedCount: number;
  placeholdersRetainedCount: number;
  duplicatesRemoved: number;
  overlapAreaResolvedHa: number;
  unresolvedConflictAreaHa: number;
  overlapResolutionNote: string;
}

export function integrateVegetationAndAgroLayers(params: {
  vegFeatures: InegiVectorFeature[];
  vegPlaceholderIds: Set<string>;
  agroFeatures: InegiVectorFeature[];
  mode: InegiAgroIntegrationMode;
  agroLayerLabel: string;
}): AgroIntegrationResult {
  const { vegFeatures, vegPlaceholderIds, agroFeatures, mode, agroLayerLabel } =
    params;

  if (mode === 'none' || agroFeatures.length === 0) {
    return {
      features: vegFeatures,
      agroAddedCount: 0,
      placeholdersRetainedCount: vegPlaceholderIds.size,
      duplicatesRemoved: 0,
      overlapAreaResolvedHa: 0,
      unresolvedConflictAreaHa: 0,
      overlapResolutionNote:
        'Sin integración complementaria de agroecosistemas aplicada.',
    };
  }

  const concreteVeg: InegiVectorFeature[] = [];
  const placeholders: InegiVectorFeature[] = [];

  for (const f of vegFeatures) {
    if (mode === 'replace-placeholders' && vegPlaceholderIds.has(f.properties.__id)) {
      placeholders.push(f);
    } else {
      concreteVeg.push(f);
    }
  }

  const concreteIndexed = concreteVeg
    .map((feat) => ({ feat, bbox: getBBox4(feat) }))
    .filter((item): item is { feat: InegiVectorFeature; bbox: BBox4 } =>
      Boolean(item.bbox)
    );

  let duplicatesRemoved = 0;
  let overlapAreaResolvedHa = 0;
  let unresolvedConflictAreaHa = 0;
  const cleanedAgro: InegiVectorFeature[] = [];

  for (const agroFeat of agroFeatures) {
    const aBox = getBBox4(agroFeat);
    if (!aBox) continue;
    const res = subtractPolygonsFromTarget(agroFeat, aBox, concreteIndexed);
    unresolvedConflictAreaHa += res.unresolvedConflictAreaHa;
    if (res.duplicateSkipped) {
      duplicatesRemoved += 1;
      overlapAreaResolvedHa += res.removedAreaHa;
      continue;
    }
    overlapAreaResolvedHa += res.removedAreaHa;
    if (res.feature) {
      cleanedAgro.push(res.feature);
    }
  }

  const conflictSuffix =
    unresolvedConflictAreaHa > 0.05
      ? ` Advertencia: persisten ${unresolvedConflictAreaHa.toFixed(
          2
        )} ha en zonas de conflicto topológico no resuelto; los porcentajes podrían no representar una partición exclusiva del territorio.`
      : '';

  if (mode === 'complement-holes') {
    const merged = [...concreteVeg, ...cleanedAgro];
    return {
      features: merged,
      agroAddedCount: cleanedAgro.length,
      placeholdersRetainedCount: 0,
      duplicatesRemoved,
      overlapAreaResolvedHa,
      unresolvedConflictAreaHa,
      overlapResolutionNote: `Integración complementaria con ${agroLayerLabel} (criterio documentado: precedencia a vegetación natural sobre agroecosistemas): ${cleanedAgro.length} polígonos agropecuarios integrados, ${duplicatesRemoved} duplicado(s) descartado(s) y ${overlapAreaResolvedHa.toFixed(
        2
      )} ha de superposición removidas sin doble conteo.${conflictSuffix}`,
    };
  }

  const cleanedAgroIndexed = cleanedAgro
    .map((feat) => ({ feat, bbox: getBBox4(feat) }))
    .filter((item): item is { feat: InegiVectorFeature; bbox: BBox4 } =>
      Boolean(item.bbox)
    );

  const survivingPlaceholders: InegiVectorFeature[] = [];
  let replacedPlaceholderAreaHa = 0;

  for (const phFeat of placeholders) {
    const pBox = getBBox4(phFeat);
    if (!pBox) continue;
    const res = subtractPolygonsFromTarget(phFeat, pBox, cleanedAgroIndexed);
    unresolvedConflictAreaHa += res.unresolvedConflictAreaHa;
    replacedPlaceholderAreaHa += res.removedAreaHa;
    if (res.feature) {
      survivingPlaceholders.push(res.feature);
    }
  }

  const merged = [...concreteVeg, ...cleanedAgro, ...survivingPlaceholders];
  return {
    features: merged,
    agroAddedCount: cleanedAgro.length,
    placeholdersRetainedCount: survivingPlaceholders.length,
    duplicatesRemoved,
    overlapAreaResolvedHa,
    unresolvedConflictAreaHa,
    overlapResolutionNote: `Reemplazo de polígonos agrícolas genéricos con ${agroLayerLabel} (criterio documentado: precedencia a vegetación natural y sustitución de usos agrícolas sin desglose): ${cleanedAgro.length} polígonos desglosados integrados (${replacedPlaceholderAreaHa.toFixed(
      1
    )} ha reemplazadas), ${survivingPlaceholders.length} residuo(s) sin desglose conservado(s) y ${overlapAreaResolvedHa.toFixed(
      2
    )} ha de superposición resueltas.${conflictSuffix}`,
  };
}
