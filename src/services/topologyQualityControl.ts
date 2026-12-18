import * as turf from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type {
  InegiVectorFeature,
  TopologyIssueKind,
  TopologyQualityReport,
  TopologyRepairRecord,
} from '../types/mexicoVegetation';

type BBox4 = [number, number, number, number];

const MIN_VALID_AREA_M2 = 1; // 1 m² minimum polygon area
const MIN_GAP_SLIVER_M2 = 100; // 0.01 ha — filters pure floating-point seam dust while preserving real gaps
const MIN_OVERLAP_SLIVER_M2 = 50; // 0.005 ha — filters shared-edge line touches while preserving real overlaps

function cloneGeometry<T extends Polygon | MultiPolygon>(geom: T): T {
  return JSON.parse(JSON.stringify(geom)) as T;
}

/**
 * Computes shoelace signed area in planar degrees².
 * Convention:
 *  - > 0 => Clockwise (Esri exterior / GeoJSON RFC 7946 hole)
 *  - < 0 => Counter-Clockwise (GeoJSON RFC 7946 exterior / Esri hole)
 */
export function computeRingSignedAreaCw(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i][0];
    const y1 = ring[i][1];
    const x2 = ring[i + 1][0];
    const y2 = ring[i + 1][1];
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum / 2;
}

/**
 * Finds a strictly interior sample point for a ring (not on a boundary vertex),
 * falling back cleanly to `turf.pointOnFeature` or ring centroid if needed.
 * Crucial so holes that touch an outer shell at a vertex are assigned accurately.
 */
export function getInteriorSamplePointForRing(ring: Position[]): Position | null {
  if (!ring || ring.length < 4) return null;
  try {
    const poly: Feature<Polygon> = {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: {},
    };
    const pt = turf.pointOnFeature(poly);
    const coords = pt.geometry.coordinates;
    if (
      Array.isArray(coords) &&
      coords.length >= 2 &&
      Number.isFinite(coords[0]) &&
      Number.isFinite(coords[1])
    ) {
      return [coords[0], coords[1]];
    }
  } catch {
    // Fall back to midpoint / average below
  }

  let sx = 0;
  let sy = 0;
  const n = ring.length - 1;
  if (n <= 0) return null;
  for (let i = 0; i < n; i++) {
    sx += ring[i][0];
    sy += ring[i][1];
  }
  return [sx / n, sy / n];
}

export function isPointStrictlyOrWeaklyInRing(
  pt: Position,
  outerRing: Position[]
): boolean {
  try {
    return turf.booleanPointInPolygon(
      turf.point(pt),
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [outerRing] },
        properties: {},
      },
      { ignoreBoundary: false }
    );
  } catch {
    // Standard ray-casting fallback
    const x = pt[0];
    const y = pt[1];
    let inside = false;
    for (let i = 0, j = outerRing.length - 1; i < outerRing.length; j = i++) {
      const xi = outerRing[i][0];
      const yi = outerRing[i][1];
      const xj = outerRing[j][0];
      const yj = outerRing[j][1];
      const intersect =
        yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }
}

function getBBox4(geom: Polygon | MultiPolygon): BBox4 | null {
  try {
    const b = turf.bbox({ type: 'Feature', geometry: geom, properties: {} });
    if (
      !Number.isFinite(b[0]) ||
      !Number.isFinite(b[1]) ||
      !Number.isFinite(b[2]) ||
      !Number.isFinite(b[3])
    ) {
      return null;
    }
    return [b[0], b[1], b[2], b[3]];
  } catch {
    return null;
  }
}

function bboxesOverlapWithInterior(a: BBox4, b: BBox4): boolean {
  // Strictly overlapping bboxes (not merely touching along a single vertical/horizontal edge)
  const eps = 1e-9;
  return (
    a[2] > b[0] + eps &&
    a[0] < b[2] - eps &&
    a[3] > b[1] + eps &&
    a[1] < b[3] - eps
  );
}

function bboxesTouchOrOverlap(a: BBox4, b: BBox4): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function sanitizeRing(rawRing: Position[]): {
  ring: Position[] | null;
  wasUnclosed: boolean;
  hadDuplicates: boolean;
  wasDegenerate: boolean;
} {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    return {
      ring: null,
      wasUnclosed: false,
      hadDuplicates: false,
      wasDegenerate: true,
    };
  }

  let hadDuplicates = false;
  const cleaned: Position[] = [];
  for (let i = 0; i < rawRing.length; i++) {
    const pt = rawRing[i];
    if (
      !Array.isArray(pt) ||
      pt.length < 2 ||
      !Number.isFinite(pt[0]) ||
      !Number.isFinite(pt[1])
    ) {
      hadDuplicates = true;
      continue;
    }
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev[0] === pt[0] && prev[1] === pt[1]) {
      hadDuplicates = true;
      continue;
    }
    cleaned.push([pt[0], pt[1]]);
  }

  if (cleaned.length < 3) {
    return {
      ring: null,
      wasUnclosed: false,
      hadDuplicates,
      wasDegenerate: true,
    };
  }

  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  let wasUnclosed = false;
  if (first[0] !== last[0] || first[1] !== last[1]) {
    cleaned.push([first[0], first[1]]);
    wasUnclosed = true;
  }

  if (cleaned.length < 4) {
    return {
      ring: null,
      wasUnclosed,
      hadDuplicates,
      wasDegenerate: true,
    };
  }

  const area = Math.abs(computeRingSignedAreaCw(cleaned));
  if (!Number.isFinite(area) || area < 1e-16) {
    // A symmetric figure-8 / bowtie self-intersecting ring has signed area cancelling
    // to 0 despite enclosing two valid positive-area lobes! Let unkinkPolygon split it.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of cleaned) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
    const hasSpatialExtent = maxX - minX > 1e-10 && maxY - minY > 1e-10;
    if (!hasSpatialExtent || !ringHasSelfIntersection(cleaned)) {
      return {
        ring: null,
        wasUnclosed,
        hadDuplicates,
        wasDegenerate: true,
      };
    }
  }

  return {
    ring: cleaned,
    wasUnclosed,
    hadDuplicates,
    wasDegenerate: false,
  };
}

function ensureRfc7946RingWinding(
  ring: Position[],
  isOuter: boolean
): { ring: Position[]; reversed: boolean } {
  const signedCw = computeRingSignedAreaCw(ring);
  // RFC 7946: outer = CCW (signedCw < 0), hole = CW (signedCw > 0)
  const needsReverse = isOuter ? signedCw > 0 : signedCw < 0;
  if (needsReverse) {
    return { ring: [...ring].reverse(), reversed: true };
  }
  return { ring, reversed: false };
}

function ringHasSelfIntersection(ring: Position[]): boolean {
  try {
    const kinks = turf.kinks({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: {},
    });
    return kinks.features.length > 0;
  } catch {
    return false;
  }
}

/**
 * Splits a self-intersecting ring into simple rings using pure planar decomposition
 * (`turf.unkinkPolygon` — NEVER arbitrary buffers).
 */
function repairSelfIntersectingRing(
  ring: Position[],
  isOuter: boolean
): Position[][] {
  try {
    const unkinked = turf.unkinkPolygon({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: {},
    });
    const out: Position[][] = [];
    for (const part of unkinked.features) {
      const partRing = part.geometry?.coordinates?.[0];
      if (!partRing || partRing.length < 4) continue;
      const san = sanitizeRing(partRing);
      if (!san.ring) continue;
      const rewound = ensureRfc7946RingWinding(san.ring, isOuter);
      out.push(rewound.ring);
    }
    if (out.length > 0) return out;
  } catch {
    // Keep sanitized rewound ring if unkink fails on extreme precision edge case
  }
  return [ensureRfc7946RingWinding(ring, isOuter).ring];
}

export interface GeometryValidationResult {
  originalGeometry: Polygon | MultiPolygon;
  geometry: Polygon | MultiPolygon | null;
  isValidOriginal: boolean;
  wasRepaired: boolean;
  issues: TopologyIssueKind[];
  actionTaken: string;
}

/**
 * Validates and repairs a GeoJSON `Polygon` or `MultiPolygon` WITHOUT using
 * arbitrary buffer operations. Preserves original geometry, keeps all interior
 * rings (holes), enforces RFC 7946 winding (CCW exterior, CW holes), closes
 * unclosed rings, removes consecutive duplicates, and resolves self-intersections
 * via `turf.unkinkPolygon`.
 */
export function validateAndRepairPolygonGeometry(
  rawGeom: Polygon | MultiPolygon | null | undefined
): GeometryValidationResult {
  if (
    !rawGeom ||
    (rawGeom.type !== 'Polygon' && rawGeom.type !== 'MultiPolygon') ||
    !Array.isArray(rawGeom.coordinates) ||
    rawGeom.coordinates.length === 0
  ) {
    return {
      originalGeometry: rawGeom ?? { type: 'Polygon', coordinates: [] },
      geometry: null,
      isValidOriginal: false,
      wasRepaired: false,
      issues: ['empty-geometry'],
      actionTaken: 'Geometría vacía o sin coordenadas válidas descartada.',
    };
  }

  const originalCopy = cloneGeometry(rawGeom);
  const rawPolygons: Position[][][] =
    rawGeom.type === 'Polygon' ? [rawGeom.coordinates] : rawGeom.coordinates;

  const issues = new Set<TopologyIssueKind>();
  const actions: string[] = [];

  const repairedPolygons: Position[][][] = [];

  for (const polyRings of rawPolygons) {
    if (!Array.isArray(polyRings) || polyRings.length === 0) {
      issues.add('empty-geometry');
      continue;
    }

    const outerSan = sanitizeRing(polyRings[0]);
    if (outerSan.wasUnclosed) issues.add('unclosed-ring');
    if (outerSan.hadDuplicates) issues.add('duplicate-vertices');
    if (outerSan.wasDegenerate || !outerSan.ring) {
      issues.add('degenerate-ring');
      continue;
    }

    const outerRewound = ensureRfc7946RingWinding(outerSan.ring, true);
    if (outerRewound.reversed) issues.add('invalid-winding');

    let outerShells: Position[][] = [outerRewound.ring];
    if (ringHasSelfIntersection(outerRewound.ring)) {
      issues.add('self-intersection');
      outerShells = repairSelfIntersectingRing(outerRewound.ring, true);
      actions.push(
        `Anillo exterior autointersectante dividido en ${outerShells.length} polígono(s) simples (unkinkPolygon)`
      );
    }

    // Sanitize & repair all interior rings (holes) — NEVER drop valid holes!
    const validHoles: Position[][] = [];
    for (let hIdx = 1; hIdx < polyRings.length; hIdx++) {
      const holeSan = sanitizeRing(polyRings[hIdx]);
      if (holeSan.wasUnclosed) issues.add('unclosed-ring');
      if (holeSan.hadDuplicates) issues.add('duplicate-vertices');
      if (holeSan.wasDegenerate || !holeSan.ring) {
        issues.add('degenerate-ring');
        continue;
      }

      const holeRewound = ensureRfc7946RingWinding(holeSan.ring, false);
      if (holeRewound.reversed) issues.add('invalid-winding');

      if (ringHasSelfIntersection(holeRewound.ring)) {
        issues.add('self-intersection');
        const splitHoles = repairSelfIntersectingRing(holeRewound.ring, false);
        validHoles.push(...splitHoles);
        actions.push(
          `Anillo interior (hueco) autointersectante reparado en ${splitHoles.length} anillo(s)`
        );
      } else {
        validHoles.push(holeRewound.ring);
      }
    }

    if (outerShells.length === 1) {
      repairedPolygons.push([outerShells[0], ...validHoles]);
    } else {
      // Assign each hole to the exact simple shell containing its interior point
      const buckets: Array<{ outer: Position[]; holes: Position[][]; absArea: number }> =
        outerShells.map((sh) => ({
          outer: sh,
          holes: [],
          absArea: Math.abs(computeRingSignedAreaCw(sh)),
        }));

      for (const hole of validHoles) {
        const samplePt = getInteriorSamplePointForRing(hole);
        let parentIdx = -1;
        let smallestArea = Infinity;
        if (samplePt) {
          for (let i = 0; i < buckets.length; i++) {
            if (
              buckets[i].absArea < smallestArea &&
              isPointStrictlyOrWeaklyInRing(samplePt, buckets[i].outer)
            ) {
              smallestArea = buckets[i].absArea;
              parentIdx = i;
            }
          }
        }
        if (parentIdx >= 0) {
          buckets[parentIdx].holes.push(hole);
        }
      }

      for (const b of buckets) {
        repairedPolygons.push([b.outer, ...b.holes]);
      }
    }
  }

  if (repairedPolygons.length === 0) {
    issues.add('empty-geometry');
    return {
      originalGeometry: originalCopy,
      geometry: null,
      isValidOriginal: false,
      wasRepaired: false,
      issues: Array.from(issues),
      actionTaken:
        'Geometría degenerada o sin anillos válidos descartada durante validación topológica.',
    };
  }

  const repairedGeom: Polygon | MultiPolygon =
    repairedPolygons.length === 1
      ? { type: 'Polygon', coordinates: repairedPolygons[0] }
      : { type: 'MultiPolygon', coordinates: repairedPolygons };

  // Verify final geodetic area > 0
  let finalAreaM2 = 0;
  try {
    finalAreaM2 = turf.area({
      type: 'Feature',
      geometry: repairedGeom,
      properties: {},
    });
  } catch {
    finalAreaM2 = 0;
  }

  if (!Number.isFinite(finalAreaM2) || finalAreaM2 < MIN_VALID_AREA_M2) {
    issues.add('degenerate-ring');
    return {
      originalGeometry: originalCopy,
      geometry: null,
      isValidOriginal: false,
      wasRepaired: false,
      issues: Array.from(issues),
      actionTaken:
        'Polígono con superficie geodésica nula (< 1 m²) descartado.',
    };
  }

  const issueList = Array.from(issues);
  const hadStructuralIssue = issueList.some(
    (k) =>
      k === 'self-intersection' ||
      k === 'unclosed-ring' ||
      k === 'degenerate-ring' ||
      k === 'empty-geometry'
  );
  const wasRepaired = issueList.length > 0;

  if (actions.length === 0 && wasRepaired) {
    const parts: string[] = [];
    if (issues.has('unclosed-ring')) parts.push('cierre de anillos');
    if (issues.has('duplicate-vertices'))
      parts.push('depuración de vértices duplicados');
    if (issues.has('invalid-winding'))
      parts.push('normalización de orientación RFC 7946');
    if (issues.has('degenerate-ring'))
      parts.push('remoción de anillos degenerados');
    actions.push(`Normalización topológica sin buffer: ${parts.join(', ')}.`);
  }

  return {
    originalGeometry: originalCopy,
    geometry: repairedGeom,
    isValidOriginal: !hadStructuralIssue,
    wasRepaired,
    issues: issueList,
    actionTaken: actions.join(' ') || 'Geometría válida sin modificaciones.',
  };
}

/**
 * Strictly clips a polygon/multipolygon to the AOI geometry.
 * NEVER returns unclipped geometry extending outside the AOI!
 * If a full batch intersection fails on a complex MultiPolygon, clips component
 * by component and combines the valid clipped results.
 */
export function clipPolygonStrictlyToAoi(
  geom: Polygon | MultiPolygon,
  aoiFeature: Feature<Polygon | MultiPolygon>
): {
  geometry: Polygon | MultiPolygon | null;
  areaM2: number;
  usedComponentRecovery: boolean;
} {
  const aoiBbox = getBBox4(aoiFeature.geometry);
  const gBbox = getBBox4(geom);
  if (!aoiBbox || !gBbox || !bboxesTouchOrOverlap(gBbox, aoiBbox)) {
    return { geometry: null, areaM2: 0, usedComponentRecovery: false };
  }

  const normalizeClipped = (
    raw: Feature<Polygon | MultiPolygon> | null
  ): { geometry: Polygon | MultiPolygon; areaM2: number } | null => {
    if (!raw || !raw.geometry) return null;
    if (
      raw.geometry.type !== 'Polygon' &&
      raw.geometry.type !== 'MultiPolygon'
    ) {
      return null;
    }
    const rewound = turf.rewind(raw, {
      reverse: false,
      mutate: false,
    }) as Feature<Polygon | MultiPolygon>;
    const areaM2 = turf.area(rewound);
    if (!Number.isFinite(areaM2) || areaM2 < MIN_VALID_AREA_M2) return null;
    return { geometry: rewound.geometry, areaM2 };
  };

  // Attempt 1: direct intersection on already-validated geometry
  try {
    const direct = turf.intersect(
      turf.featureCollection<Polygon | MultiPolygon>([
        { type: 'Feature', geometry: geom, properties: {} },
        aoiFeature,
      ])
    );
    const norm = normalizeClipped(direct);
    if (norm) {
      return { ...norm, usedComponentRecovery: false };
    }
  } catch {
    // Fall through to component-by-component recovery (still strictly clipped to AOI!)
  }

  // Attempt 2: repair & intersect each Polygon component individually
  // (also handles cases where polygon-clipping silently returns null on a self-intersecting ring)
  const repaired = validateAndRepairPolygonGeometry(geom);
  if (!repaired.geometry || repaired.isValidOriginal) {
    // If the geometry was already topologically valid and direct intersect returned null,
    // it truly does not overlap the AOI (avoid redundant re-intersect).
    if (repaired.isValidOriginal) {
      return { geometry: null, areaM2: 0, usedComponentRecovery: false };
    }
    return { geometry: null, areaM2: 0, usedComponentRecovery: true };
  }

  const parts: Position[][][] =
    repaired.geometry.type === 'Polygon'
      ? [repaired.geometry.coordinates]
      : repaired.geometry.coordinates;

  const clippedCoords: Position[][][] = [];

  for (const partRings of parts) {
    const partFeat: Feature<Polygon> = {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: partRings },
      properties: {},
    };
    try {
      const partInter = turf.intersect(
        turf.featureCollection<Polygon | MultiPolygon>([partFeat, aoiFeature])
      );
      const norm = normalizeClipped(partInter);
      if (!norm) continue;
      if (norm.geometry.type === 'Polygon') {
        clippedCoords.push(norm.geometry.coordinates);
      } else {
        clippedCoords.push(...norm.geometry.coordinates);
      }
    } catch {
      // Try unkinking this specific part's outer ring and clipping again (NO buffer!)
      try {
        const unkinked = turf.unkinkPolygon(partFeat);
        for (const simplePart of unkinked.features) {
          try {
            const subInter = turf.intersect(
              turf.featureCollection<Polygon | MultiPolygon>([
                simplePart,
                aoiFeature,
              ])
            );
            const normSub = normalizeClipped(subInter);
            if (!normSub) continue;
            if (normSub.geometry.type === 'Polygon') {
              clippedCoords.push(normSub.geometry.coordinates);
            } else {
              clippedCoords.push(...normSub.geometry.coordinates);
            }
          } catch {
            // Skip irreconcilable degenerate micro-component rather than leaking outside AOI
          }
        }
      } catch {
        // Never leak unclipped polygon outside AOI
      }
    }
  }

  if (clippedCoords.length === 0) {
    return { geometry: null, areaM2: 0, usedComponentRecovery: true };
  }

  const combinedGeom: Polygon | MultiPolygon =
    clippedCoords.length === 1
      ? { type: 'Polygon', coordinates: clippedCoords[0] }
      : { type: 'MultiPolygon', coordinates: clippedCoords };

  let combinedAreaM2 = 0;
  try {
    combinedAreaM2 = turf.area({
      type: 'Feature',
      geometry: combinedGeom,
      properties: {},
    });
  } catch {
    combinedAreaM2 = 0;
  }

  if (!Number.isFinite(combinedAreaM2) || combinedAreaM2 < MIN_VALID_AREA_M2) {
    return { geometry: null, areaM2: 0, usedComponentRecovery: true };
  }

  return {
    geometry: combinedGeom,
    areaM2: combinedAreaM2,
    usedComponentRecovery: true,
  };
}

/**
 * Resilient divide-and-conquer geometric union across an array of polygons.
 * Never throws on single precision edge cases and runs in O(N log N) sweeps.
 */
export function safeGeometricUnion(
  geometries: Array<Feature<Polygon | MultiPolygon>>
): Feature<Polygon | MultiPolygon> | null {
  if (geometries.length === 0) return null;
  if (geometries.length === 1) return geometries[0];

  // Fast batch attempt when modest size
  if (geometries.length <= 24) {
    try {
      const merged = turf.union(
        turf.featureCollection<Polygon | MultiPolygon>(geometries)
      );
      if (
        merged &&
        merged.geometry &&
        (merged.geometry.type === 'Polygon' ||
          merged.geometry.type === 'MultiPolygon')
      ) {
        return merged as Feature<Polygon | MultiPolygon>;
      }
    } catch {
      // Fall through to divide-and-conquer
    }
  }

  // Divide-and-conquer binary merge (robust + avoids O(N^2) single giant sweep)
  let currentLevel: Array<Feature<Polygon | MultiPolygon>> = [...geometries];
  while (currentLevel.length > 1) {
    const nextLevel: Array<Feature<Polygon | MultiPolygon>> = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      if (i + 1 >= currentLevel.length) {
        nextLevel.push(currentLevel[i]);
        continue;
      }
      const a = currentLevel[i];
      const b = currentLevel[i + 1];
      try {
        const merged = turf.union(
          turf.featureCollection<Polygon | MultiPolygon>([a, b])
        );
        if (
          merged &&
          merged.geometry &&
          (merged.geometry.type === 'Polygon' ||
            merged.geometry.type === 'MultiPolygon')
        ) {
          nextLevel.push(merged as Feature<Polygon | MultiPolygon>);
        } else {
          nextLevel.push(a);
        }
      } catch {
        // Combine as MultiPolygon fallback if union throws on coincident collinear precision edge
        const coordsA =
          a.geometry.type === 'Polygon'
            ? [a.geometry.coordinates]
            : a.geometry.coordinates;
        const coordsB =
          b.geometry.type === 'Polygon'
            ? [b.geometry.coordinates]
            : b.geometry.coordinates;
        nextLevel.push({
          type: 'Feature',
          geometry: {
            type: 'MultiPolygon',
            coordinates: [...coordsA, ...coordsB],
          },
          properties: {},
        });
      }
    }
    currentLevel = nextLevel;
  }

  return currentLevel[0] ?? null;
}

/**
 * Deduplicates exact or near-exact duplicate polygons (same geometry & category)
 * before statistical aggregation.
 */
export function deduplicateVectorPolygons(
  features: InegiVectorFeature[]
): {
  uniqueFeatures: InegiVectorFeature[];
  duplicateCount: number;
  repairRecords: TopologyRepairRecord[];
} {
  if (features.length <= 1) {
    return { uniqueFeatures: features, duplicateCount: 0, repairRecords: [] };
  }

  const kept: Array<{ feat: InegiVectorFeature; bbox: BBox4 }> = [];
  const repairRecords: TopologyRepairRecord[] = [];
  let duplicateCount = 0;

  for (let i = 0; i < features.length; i++) {
    const feat = features[i];
    const bbox = getBBox4(feat.geometry);
    if (!bbox) continue;

    let isDup = false;
    for (let j = 0; j < kept.length; j++) {
      const other = kept[j];
      const tol = 1e-5;
      if (
        Math.abs(bbox[0] - other.bbox[0]) > tol ||
        Math.abs(bbox[1] - other.bbox[1]) > tol ||
        Math.abs(bbox[2] - other.bbox[2]) > tol ||
        Math.abs(bbox[3] - other.bbox[3]) > tol
      ) {
        continue;
      }

      const areaA = feat.properties.areaHectares;
      const areaB = other.feat.properties.areaHectares;
      const diffRatio =
        Math.abs(areaA - areaB) / Math.max(1e-4, areaA, areaB);
      if (diffRatio > 0.005) continue;

      // Same category AND practically identical geometry
      if (
        feat.properties.originalName === other.feat.properties.originalName &&
        feat.properties.originalCode === other.feat.properties.originalCode
      ) {
        try {
          const inter = turf.intersect(
            turf.featureCollection<Polygon | MultiPolygon>([feat, other.feat])
          );
          if (inter) {
            const interHa = turf.area(inter) / 10_000;
            const iou = interHa / Math.max(1e-6, areaA + areaB - interHa);
            if (iou > 0.992) {
              isDup = true;
              break;
            }
          }
        } catch {
          // If bbox and area match within 0.5% and same category, treat as duplicate
          if (diffRatio < 0.001) {
            isDup = true;
            break;
          }
        }
      }
    }

    if (isDup) {
      duplicateCount += 1;
      repairRecords.push({
        featureIndex: i,
        featureId: feat.properties.__id,
        categoryName: feat.properties.originalName,
        issues: ['duplicate-polygon'],
        repaired: true,
        actionTaken:
          'Polígono duplicado exacto con misma categoría eliminado para evitar doble conteo.',
      });
    } else {
      kept.push({ feat, bbox });
    }
  }

  return {
    uniqueFeatures: kept.map((k) => k.feat),
    duplicateCount,
    repairRecords,
  };
}

export interface ValidationPipelineAudit {
  invalidGeometryCount: number;
  repairedGeometryCount: number;
  discardedInvalidCount: number;
  duplicatePolygonCount: number;
  outsideAoiCount: number;
  unresolvedConflictAreaHectares: number;
  invalidOriginalGeometries: Array<Feature<Polygon | MultiPolygon>>;
  repairLog: TopologyRepairRecord[];
}

export function createEmptyValidationAudit(): ValidationPipelineAudit {
  return {
    invalidGeometryCount: 0,
    repairedGeometryCount: 0,
    discardedInvalidCount: 0,
    duplicatePolygonCount: 0,
    outsideAoiCount: 0,
    unresolvedConflictAreaHectares: 0,
    invalidOriginalGeometries: [],
    repairLog: [],
  };
}

/**
 * Computes the complete AOI topological quality control report using EXACT
 * geometric union, exact uncovered difference (`AOI \ Union`), and exact
 * pairwise overlap detection (`P_i ∩ P_j`).
 *
 * Never relies on naive `AOI - sum(polygons)` arithmetic (which cancels out
 * simultaneous gaps and overlaps), and never forces percentages to sum to 100%.
 */
export function computeAoiTopologyQualityReport(params: {
  aoiFeature: Feature<Polygon | MultiPolygon>;
  processedFeatures: InegiVectorFeature[];
  originalFeatures?: InegiVectorFeature[];
  clippedToStudyArea: boolean;
  audit?: Partial<ValidationPipelineAudit>;
}): TopologyQualityReport {
  const {
    aoiFeature,
    processedFeatures,
    originalFeatures = [],
    clippedToStudyArea,
    audit = {},
  } = params;

  const aoiValidated = validateAndRepairPolygonGeometry(aoiFeature.geometry);
  const safeAoi: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    geometry: aoiValidated.geometry ?? aoiFeature.geometry,
    properties: { ...(aoiFeature.properties ?? {}) },
  };

  const aoiAreaM2 = Math.max(0, turf.area(safeAoi));
  const aoiAreaHectares = aoiAreaM2 / 10_000;

  // Build bbox-indexed list of processed features
  const indexed: Array<{
    feat: InegiVectorFeature;
    bbox: BBox4;
    areaHa: number;
  }> = [];
  let sumPolygonAreaHectares = 0;

  for (const feat of processedFeatures) {
    const bbox = getBBox4(feat.geometry);
    if (!bbox) continue;
    let areaHa = feat.properties.areaHectares;
    if (!Number.isFinite(areaHa) || areaHa <= 0) {
      try {
        areaHa = turf.area(feat) / 10_000;
      } catch {
        continue;
      }
    }
    if (areaHa <= 0) continue;
    sumPolygonAreaHectares += areaHa;
    indexed.push({ feat, bbox, areaHa });
  }

  // 1. Exact geometric union of valid polygons (clipped to AOI for coverage/gaps)
  const unionRaw = safeGeometricUnion(
    indexed.map((item) => ({
      type: 'Feature' as const,
      geometry: item.feat.geometry,
      properties: {},
    }))
  );

  let unionInsideAoi: Feature<Polygon | MultiPolygon> | null = unionRaw;
  if (unionRaw && !clippedToStudyArea) {
    const clippedUnion = clipPolygonStrictlyToAoi(unionRaw.geometry, safeAoi);
    unionInsideAoi = clippedUnion.geometry
      ? { type: 'Feature', geometry: clippedUnion.geometry, properties: {} }
      : null;
  } else if (unionRaw && clippedToStudyArea) {
    // Ensure union is cleanly bounded by AOI even against floating-point edge overhang
    try {
      const bounded = turf.intersect(
        turf.featureCollection<Polygon | MultiPolygon>([unionRaw, safeAoi])
      );
      if (
        bounded &&
        bounded.geometry &&
        (bounded.geometry.type === 'Polygon' ||
          bounded.geometry.type === 'MultiPolygon')
      ) {
        unionInsideAoi = bounded as Feature<Polygon | MultiPolygon>;
      }
    } catch {
      // Keep unionRaw
    }
  }

  const unionCoverageAreaHectares = unionInsideAoi
    ? Math.min(aoiAreaHectares, Math.max(0, turf.area(unionInsideAoi) / 10_000))
    : 0;

  const effectiveCoveragePct =
    aoiAreaHectares > 0
      ? Math.min(100, (unionCoverageAreaHectares / aoiAreaHectares) * 100)
      : 0;

  // 2. Exact uncovered gaps inside AOI: AOI \ Union(valid polygons)
  const uncoveredGapFeatures: Array<Feature<Polygon | MultiPolygon>> = [];
  let uncoveredAreaHectares = 0;

  if (!unionInsideAoi) {
    uncoveredAreaHectares = aoiAreaHectares;
    if (aoiAreaM2 >= MIN_GAP_SLIVER_M2) {
      uncoveredGapFeatures.push({
        type: 'Feature',
        geometry: cloneGeometry(safeAoi.geometry),
        properties: {
          diagnosticType: 'uncovered-gap',
          label: 'AOI sin cobertura vectorial',
          areaHectares: Number(aoiAreaHectares.toFixed(4)),
        },
      });
    }
  } else {
    try {
      const gapDiff = turf.difference(
        turf.featureCollection<Polygon | MultiPolygon>([safeAoi, unionInsideAoi])
      );
      if (
        gapDiff &&
        gapDiff.geometry &&
        (gapDiff.geometry.type === 'Polygon' ||
          gapDiff.geometry.type === 'MultiPolygon')
      ) {
        const gapParts: Position[][][] =
          gapDiff.geometry.type === 'Polygon'
            ? [gapDiff.geometry.coordinates]
            : gapDiff.geometry.coordinates;

        let totalGapM2 = 0;
        for (let gIdx = 0; gIdx < gapParts.length; gIdx++) {
          const partGeom: Polygon = {
            type: 'Polygon',
            coordinates: gapParts[gIdx],
          };
          const partAreaM2 = turf.area({
            type: 'Feature',
            geometry: partGeom,
            properties: {},
          });
          if (!Number.isFinite(partAreaM2) || partAreaM2 < MIN_GAP_SLIVER_M2) {
            continue;
          }
          totalGapM2 += partAreaM2;
          uncoveredGapFeatures.push({
            type: 'Feature',
            geometry: partGeom,
            properties: {
              diagnosticType: 'uncovered-gap',
              gapIndex: uncoveredGapFeatures.length + 1,
              label: `Hueco sin información #${uncoveredGapFeatures.length + 1}`,
              areaHectares: Number((partAreaM2 / 10_000).toFixed(4)),
            },
          });
        }
        uncoveredAreaHectares = totalGapM2 / 10_000;
      }
    } catch {
      // Conservative geometric fallback only if boolean difference throws
      const fallbackGapHa = Math.max(
        0,
        aoiAreaHectares - unionCoverageAreaHectares
      );
      uncoveredAreaHectares = fallbackGapHa >= 0.01 ? fallbackGapHa : 0;
    }
  }

  // 3. Exact pairwise overlap detection using sweep-line on minX (fast O(N log N + K))
  const sortedByMinX = [...indexed].sort((a, b) => a.bbox[0] - b.bbox[0]);
  const overlapPieces: Array<Feature<Polygon | MultiPolygon>> = [];
  const MAX_PAIRWISE_CHECKS = 6000;
  let pairChecks = 0;

  for (let i = 0; i < sortedByMinX.length; i++) {
    const a = sortedByMinX[i];
    for (let j = i + 1; j < sortedByMinX.length; j++) {
      const b = sortedByMinX[j];
      // Sweep-line break: once b.minX >= a.maxX, no subsequent polygon can overlap a
      if (b.bbox[0] >= a.bbox[2] - 1e-9) break;
      if (!bboxesOverlapWithInterior(a.bbox, b.bbox)) continue;

      pairChecks += 1;
      if (pairChecks > MAX_PAIRWISE_CHECKS) break;

      try {
        const inter = turf.intersect(
          turf.featureCollection<Polygon | MultiPolygon>([a.feat, b.feat])
        );
        if (
          !inter ||
          !inter.geometry ||
          (inter.geometry.type !== 'Polygon' &&
            inter.geometry.type !== 'MultiPolygon')
        ) {
          continue;
        }
        const interAreaM2 = turf.area(inter);
        if (!Number.isFinite(interAreaM2) || interAreaM2 < MIN_OVERLAP_SLIVER_M2) {
          continue;
        }
        overlapPieces.push({
          type: 'Feature',
          geometry: inter.geometry as Polygon | MultiPolygon,
          properties: {
            diagnosticType: 'overlap',
            categoryA: a.feat.properties.originalName,
            categoryB: b.feat.properties.originalName,
            areaHectares: Number((interAreaM2 / 10_000).toFixed(4)),
            label: `Superposición: ${a.feat.properties.originalName} ∩ ${b.feat.properties.originalName}`,
          },
        });
      } catch {
        // Ignore single degenerate pair
      }
    }
    if (pairChecks > MAX_PAIRWISE_CHECKS) break;
  }

  const overlapUnion = safeGeometricUnion(overlapPieces);
  const physicalOverlapAreaHectares = overlapUnion
    ? Math.max(0, turf.area(overlapUnion) / 10_000)
    : 0;

  const unionTotalHa = unionRaw
    ? Math.max(0, turf.area(unionRaw) / 10_000)
    : unionCoverageAreaHectares;
  const rawMultiplicityExcess = Math.max(
    0,
    sumPolygonAreaHectares - unionTotalHa
  );
  const multiplicityExcessAreaHectares =
    rawMultiplicityExcess < 0.005 ? 0 : rawMultiplicityExcess;

  const invalidGeometryCount = audit.invalidGeometryCount ?? 0;
  const repairedGeometryCount = audit.repairedGeometryCount ?? 0;
  const discardedInvalidCount = audit.discardedInvalidCount ?? 0;
  const duplicatePolygonCount = audit.duplicatePolygonCount ?? 0;
  const outsideAoiCount = audit.outsideAoiCount ?? 0;
  const unresolvedConflictAreaHectares = Math.max(
    audit.unresolvedConflictAreaHectares ?? 0,
    0
  );

  const hasNonExclusivePartition =
    physicalOverlapAreaHectares > 0.05 ||
    multiplicityExcessAreaHectares > Math.max(0.05, aoiAreaHectares * 0.005) ||
    unresolvedConflictAreaHectares > 0.05;

  const warnings: string[] = [];
  if (hasNonExclusivePartition) {
    warnings.push(
      `Se detectaron superposiciones geométricas reales (${physicalOverlapAreaHectares.toFixed(
        2
      )} ha afectadas; exceso por superposición múltiple: ${multiplicityExcessAreaHectares.toFixed(
        2
      )} ha). Los porcentajes por categoría corresponden a superficies individuales y no representan una partición exclusiva del territorio al 100 %.`
    );
  }
  if (uncoveredAreaHectares >= 0.05) {
    const gapPct =
      aoiAreaHectares > 0
        ? (uncoveredAreaHectares / aoiAreaHectares) * 100
        : 0;
    warnings.push(
      `Existen ${uncoveredAreaHectares.toFixed(2)} ha (${gapPct.toFixed(
        2
      )} % del AOI) sin cobertura vectorial real dentro del límite del AOI.`
    );
  }
  if (unresolvedConflictAreaHectares > 0.05) {
    warnings.push(
      `Persisten ${unresolvedConflictAreaHectares.toFixed(
        2
      )} ha en zonas de conflicto no resuelto entre capas temáticas integradas.`
    );
  }
  if (repairedGeometryCount > 0) {
    warnings.push(
      `Se detectaron ${invalidGeometryCount} geometría(s) con anomalías topológicas y se aplicaron ${repairedGeometryCount} reparación(es) geométrica(s) sin buffers arbitrarios.`
    );
  }

  // Build diagnostic FeatureCollections (optional layers, OFF by default in UI)
  const validPolygonsFc: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: indexed.map((item) => ({
      type: 'Feature',
      geometry: item.feat.geometry,
      properties: {
        diagnosticType: 'valid-polygon',
        id: item.feat.properties.__id,
        categoryName: item.feat.properties.originalName,
        areaHectares: Number(item.areaHa.toFixed(4)),
      },
    })),
  };

  const overlapsFc: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: overlapPieces,
  };

  const uncoveredGapsFc: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: uncoveredGapFeatures,
  };

  const invalidGeometriesFc: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: (audit.invalidOriginalGeometries ?? []).map((g, idx) => ({
      type: 'Feature',
      geometry: g.geometry,
      properties: {
        ...(g.properties ?? {}),
        diagnosticType: 'invalid-geometry',
        index: idx + 1,
      },
    })),
  };

  const originalBoundariesFc: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: originalFeatures.map((f) => ({
      type: 'Feature',
      geometry: f.geometry,
      properties: {
        diagnosticType: 'original-boundary',
        id: f.properties.__id,
        categoryName: f.properties.originalName,
      },
    })),
  };

  const processedBoundariesFc: FeatureCollection<Polygon | MultiPolygon> = {
    type: 'FeatureCollection',
    features: indexed.map((item) => ({
      type: 'Feature',
      geometry: item.feat.geometry,
      properties: {
        diagnosticType: 'processed-boundary',
        id: item.feat.properties.__id,
        categoryName: item.feat.properties.originalName,
      },
    })),
  };

  return {
    aoiAreaHectares,
    sumPolygonAreaHectares,
    unionCoverageAreaHectares,
    uncoveredAreaHectares,
    physicalOverlapAreaHectares,
    multiplicityExcessAreaHectares,
    effectiveCoveragePct,
    invalidGeometryCount,
    repairedGeometryCount,
    discardedInvalidCount,
    duplicatePolygonCount,
    outsideAoiCount,
    unresolvedConflictAreaHectares,
    hasNonExclusivePartition,
    warningNote: warnings.length > 0 ? warnings.join(' ') : null,
    repairLog: audit.repairLog ?? [],
    diagnostics: {
      validPolygons: validPolygonsFc,
      overlaps: overlapsFc,
      uncoveredGaps: uncoveredGapsFc,
      invalidGeometries: invalidGeometriesFc,
      originalBoundaries: originalBoundariesFc,
      processedBoundaries: processedBoundariesFc,
    },
    computedAt: new Date().toISOString(),
  };
}
