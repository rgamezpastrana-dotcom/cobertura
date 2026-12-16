import type {
  EdgeDistanceMeters,
  LandscapeMetricFormulaDoc,
} from '../types/landscape';

export const EDGE_DISTANCE_OPTIONS_M: EdgeDistanceMeters[] = [
  10, 30, 50, 100, 200, 500,
];

export const CONNECTANCE_THRESHOLD_OPTIONS_M = [100, 250, 500, 1000, 2000];

/** Processing guardrails to keep Web Worker computation responsive and memory-safe */
export const LANDSCAPE_LIMITS = {
  maxWorkingDimension: 480,
  maxWorkingCells: 230_400, // 480 x 480
  maxExactEnnPatches: 3_500,
  maxConnectancePatches: 1_500,
} as const;

export const STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER =
  'Aclaración ecológica: las métricas de conectividad estructural (COHESION, MESH y CONNECT) cuantifican exclusivamente la configuración física y proximidad geométrica de los parches de hábitat en el mapa. No representan necesariamente la conectividad funcional de una especie, la cual depende de su capacidad de dispersión, biología, comportamiento y resistencia/permeabilidad de la matriz circundante.';

export const LANDSCAPE_METRIC_DOCS: LandscapeMetricFormulaDoc[] = [
  {
    id: 'ca',
    code: 'CA',
    nameEs: 'Superficie total del hábitat',
    level: 'Hábitat (clase)',
    formula: 'CA = (Σ a_j) / 10 000',
    units: 'ha (y km²)',
    convention:
      'Suma del área geodésica métrica (m²) de todas las celdas pertenecientes al hábitat seleccionado, convertida a hectáreas.',
  },
  {
    id: 'pland',
    code: 'PLAND',
    nameEs: 'Porcentaje del paisaje ocupado por el hábitat',
    level: 'Hábitat (clase)',
    formula: 'PLAND = (CA / A_paisaje) × 100',
    units: '%',
    convention:
      'Proporción relativa del hábitat respecto al área válida total analizada (excluyendo píxeles NoData).',
  },
  {
    id: 'np',
    code: 'NP',
    nameEs: 'Número de parches',
    level: 'Hábitat (clase)',
    formula: 'NP = n',
    units: 'parches',
    convention:
      'Conteo de componentes conectados discretos identificados con vecindad de 4 (ortogonal) u 8 vecinos (incluye diagonales).',
  },
  {
    id: 'pd',
    code: 'PD',
    nameEs: 'Densidad de parches',
    level: 'Hábitat (clase)',
    formula: 'PD = (NP / A_paisaje_ha) × 100',
    units: 'parches / 100 ha',
    convention:
      'Número de parches estandarizado por cada 100 hectáreas de paisaje válido, útil para comparar áreas de distinto tamaño.',
  },
  {
    id: 'area_mn',
    code: 'AREA_MN',
    nameEs: 'Tamaño medio de parche',
    level: 'Hábitat (clase)',
    formula: 'AREA_MN = CA / NP',
    units: 'ha',
    convention:
      'Promedio aritmético del tamaño de los parches; se reporta junto con la mediana y desviación estándar debido a la asimetría típica de paisajes fragmentados.',
  },
  {
    id: 'area_max',
    code: 'AREA_MAX',
    nameEs: 'Tamaño máximo de parche',
    level: 'Hábitat (clase)',
    formula: 'AREA_MAX = max(a_j)',
    units: 'ha',
    convention:
      'Superficie en hectáreas del parche de hábitat de mayor extensión (identificado como Parche #1).',
  },
  {
    id: 'lpi',
    code: 'LPI',
    nameEs: 'Índice del parche mayor',
    level: 'Hábitat (clase)',
    formula: 'LPI = (max(a_j) / A_paisaje) × 100',
    units: '%',
    convention:
      'Porcentaje del paisaje válido ocupado por el parche de hábitat más grande (medida de dominancia espacial).',
  },
  {
    id: 'te',
    code: 'TE',
    nameEs: 'Perímetro de los parches (borde total)',
    level: 'Hábitat (clase)',
    formula: 'TE = Σ e_k (aristas hábitat–matriz)',
    units: 'm (y km)',
    convention:
      'Longitud total en metros de las aristas que separan celdas de hábitat de celdas de matriz no-hábitat usando Δx y Δy métricos sobre WGS84. Las aristas contra NoData / límite externo del AOI no se contabilizan como borde ecológico artificial.',
  },
  {
    id: 'ed',
    code: 'ED',
    nameEs: 'Densidad de bordes',
    level: 'Hábitat (clase)',
    formula: 'ED = TE (m) / A_paisaje (ha)',
    units: 'm / ha',
    convention:
      'Longitud de borde real de hábitat por hectárea de paisaje válido.',
  },
  {
    id: 'tca',
    code: 'TCA',
    nameEs: 'Área núcleo',
    level: 'Hábitat (clase)',
    formula: 'TCA = Σ a_celda [d_borde(celda) > d_efecto]',
    units: 'ha (y % del hábitat)',
    convention:
      'Superficie interior del hábitat cuya distancia euclidiana métrica a la celda no-hábitat más cercana supera la profundidad de efecto de borde seleccionada (10, 30, 50, 100, 200 o 500 m), calculada mediante Transformada de Distancia Euclidiana (EDT) 2D anisotrópica.',
  },
  {
    id: 'enn',
    code: 'ENN_MN',
    nameEs: 'Distancia al vecino más cercano',
    level: 'Hábitat (clase)',
    formula: 'ENN_MN = (1 / NP) Σ min_{k≠j} d_eucl(borde_j, borde_k)',
    units: 'm',
    convention:
      'Distancia euclidiana borde a borde (en metros) desde cada parche hasta el parche de hábitat distinto más próximo. No aplica cuando NP ≤ 1.',
  },
  {
    id: 'shdi',
    code: 'SHDI',
    nameEs: 'Índice de diversidad de Shannon',
    level: 'Paisaje completo',
    formula: 'SHDI = −Σ P_i × ln(P_i)',
    units: 'nats (≥ 0)',
    convention:
      'Calculado sobre las proporciones P_i de todas las categorías válidas presentes en el paisaje (logaritmo natural base e). Se acompaña de la equitatividad SHEI = SHDI / ln(m).',
  },
  {
    id: 'sidi',
    code: 'SIDI',
    nameEs: 'Índice de diversidad de Simpson',
    level: 'Paisaje completo',
    formula: 'SIDI = 1 − Σ (P_i)²',
    units: 'adimensional (0–1)',
    convention:
      'Probabilidad de que dos puntos seleccionados aleatoriamente en el paisaje pertenezcan a categorías de cobertura distintas.',
  },
  {
    id: 'connectivity',
    code: 'COHESION / MESH / CONNECT',
    nameEs: 'Conectividad estructural',
    level: 'Hábitat (clase)',
    formula:
      'COHESION = [1 − (Σ p_j / Σ p_j√a_j)] · [1 − 1/√Z]⁻¹ × 100; MESH = Σ(a_j²) / A_paisaje',
    units: '% (COHESION/CONNECT) · ha (MESH)',
    convention:
      'Evalúa la continuidad física y agregación geométrica de los parches (Schumaker 1996; Jaeger 2000; conectividad por pares bajo distancia umbral). No equivale a conectividad funcional específica de fauna o flora.',
  },
];

export const PATCH_SIZE_BINS_SPEC: Array<{
  id: string;
  label: string;
  minHa: number;
  maxHa: number | null;
}> = [
  { id: 'lt-1', label: '< 1 ha', minHa: 0, maxHa: 1 },
  { id: '1-5', label: '1–5 ha', minHa: 1, maxHa: 5 },
  { id: '5-25', label: '5–25 ha', minHa: 5, maxHa: 25 },
  { id: '25-100', label: '25–100 ha', minHa: 25, maxHa: 100 },
  { id: '100-500', label: '100–500 ha', minHa: 100, maxHa: 500 },
  { id: 'gt-500', label: '> 500 ha', minHa: 500, maxHa: null },
];
