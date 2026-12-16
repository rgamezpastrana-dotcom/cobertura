import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER } from '../config/landscapeMetrics';
import {
  SPECTRAL_INDEX_MAP,
  SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER,
} from '../config/spectralIndices';
import type {
  AnnualEvolutionPoint,
  ChangeAnalysisResult,
  IndividualTerritorialStats,
  SnapshotClassDef,
} from '../types/analysis';
import type {
  CartographicLayoutConfig,
  MapLayerChoice,
  ScientificReportConfig,
} from '../types/export';
import type { StudyAreaState } from '../types/geospatial';
import type {
  LandscapeAnalysisResult,
  LandscapePeriodComparison,
} from '../types/landscape';
import type {
  SpectralAreaStats,
  SpectralRasterLayer,
  SpectralTemporalProfilePoint,
  SpectralZonalStatsResult,
} from '../types/spectral';
import {
  composeCartographicMapCanvasBlob,
  yieldToBrowser,
  type CartographicDataBundle,
} from './cartographicExport';
import {
  buildAnnualEvolutionChartSvg,
  buildCompositionChartSvg,
  buildPatchDistributionChartSvg,
  buildSpectralHistogramChartSvg,
  buildSpectralProfileChartSvg,
  rasterizeSvgToDpiPngBlob,
} from './chartExport';

export interface ScientificReportDataInput {
  studyArea: StudyAreaState;
  individualStats: IndividualTerritorialStats | null;
  changeResult: ChangeAnalysisResult | null;
  annualEvolution: AnnualEvolutionPoint[];
  evolutionClasses: SnapshotClassDef[];
  spectralLayer: SpectralRasterLayer | null;
  spectralStats: SpectralAreaStats | null;
  spectralProfile: SpectralTemporalProfilePoint[];
  spectralZonal: SpectralZonalStatsResult | null;
  landscapeResult: LandscapeAnalysisResult | null;
  landscapeComparison: LandscapePeriodComparison | null;
  mapChoice: MapLayerChoice;
  mapConfig: CartographicLayoutConfig;
  mapBundle: CartographicDataBundle;
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Generación del informe PDF cancelada por el usuario.');
    err.name = 'AbortError';
    throw err;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(new Error('Error al leer imagen para inserción en el informe PDF.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Generates an automatic 11-section academic scientific PDF report exclusively from
 * real calculated GeoCOVER session data, asynchronously with progress & cancellation.
 */
export async function generateScientificReportPdfBlob(params: {
  reportConfig: ScientificReportConfig;
  data: ScientificReportDataInput;
  onProgress?: (stage: string, percent: number) => void;
  signal?: AbortSignal;
}): Promise<Blob> {
  const { reportConfig, data, onProgress, signal } = params;
  checkAborted(signal);
  onProgress?.('Inicializando estructura del informe científico PDF…', 5);
  await yieldToBrowser();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: reportConfig.paperSize,
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 16;
  const contentW = pageW - margin * 2;
  let y = margin;

  const todayLabel = new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  doc.setProperties({
    title: reportConfig.title || 'Informe científico GeoCOVER',
    subject: `Vegetación, uso del suelo y dinámica de la cobertura terrestre — ${data.studyArea.name || 'Área de estudio'}`,
    author: reportConfig.author || 'GeoCOVER',
    creator: 'GeoCOVER',
  });

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageH - 18) {
      doc.addPage();
      y = margin;
    }
  };

  const addSectionHeader = (num: number, title: string) => {
    ensureSpace(16);
    y += 4;
    doc.setFillColor(230, 240, 234);
    doc.rect(margin, y, contentW, 7.5, 'F');
    doc.setDrawColor(27, 67, 50);
    doc.setLineWidth(0.35);
    doc.line(margin, y + 7.5, margin + contentW, y + 7.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(27, 67, 50);
    doc.text(`${num}. ${title}`, margin + 2.5, y + 5.2);
    y += 11;
    doc.setTextColor(23, 35, 27);
  };

  const addParagraph = (text: string, fontSize = 9, color: [number, number, number] = [55, 72, 60]) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(text, contentW) as string[];
    const lineH = fontSize * 0.45;
    for (const ln of lines) {
      ensureSpace(lineH + 2);
      doc.text(ln, margin, y);
      y += lineH;
    }
    y += 2;
  };

  const addUnavailableNote = (num: number, title: string, reason: string) => {
    if (reportConfig.omitUnavailableSections) return;
    addSectionHeader(num, title);
    addParagraph(`No disponible en esta sesión: ${reason}`, 8.8, [110, 69, 24]);
  };

  const getLastTableY = (): number => {
    const internal = doc as unknown as { lastAutoTable?: { finalY?: number } };
    return internal.lastAutoTable?.finalY ?? y;
  };

  // === COVER / DOCUMENT BANNER ===
  doc.setFillColor(27, 67, 50);
  doc.rect(margin, y, contentW, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  const titleLines = doc.splitTextToSize(
    reportConfig.title.trim() ||
      'Informe técnico de cobertura terrestre y dinámica del paisaje',
    contentW - 10
  ) as string[];
  doc.text(titleLines.slice(0, 2), margin + 5, y + 9);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.text(
    'GeoCOVER — Vegetación, uso del suelo y dinámica de la cobertura terrestre',
    margin + 5,
    y + 22
  );
  y += 33;

  doc.setFontSize(8.8);
  doc.setTextColor(75, 93, 81);
  const metaHeader = [
    `Área de estudio: ${data.studyArea.name || 'No definida'}`,
    reportConfig.author.trim() ? `Autor: ${reportConfig.author.trim()}` : null,
    `Fecha de elaboración: ${todayLabel}`,
    'Sistema de referencia base: EPSG:4326 (WGS84) · Métricas geodésicas WGS84',
  ]
    .filter(Boolean)
    .join('   |   ');
  addParagraph(metaHeader, 8.5, [75, 93, 81]);

  // === SECTION 1: DESCRIPCIÓN DEL ÁREA DE ESTUDIO ===
  checkAborted(signal);
  onProgress?.('Redacción de sección 1: Área de estudio…', 14);
  await yieldToBrowser();

  if (data.studyArea.feature && data.studyArea.metrics) {
    addSectionHeader(1, 'Descripción del área de estudio');
    const sm = data.studyArea.metrics;
    addParagraph(
      `El análisis corresponde al área de estudio «${data.studyArea.name}», delimitada mediante ${data.studyArea.source ?? 'geometría vectorial WGS84'}. Todas las superficies, perímetros y extensiones se calcularon mediante fórmulas geodésicas sobre el elipsoide WGS84.`
    );
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [27, 67, 50], textColor: 255 },
      head: [['Parámetro espacial', 'Valor calculado']],
      body: [
        ['Nombre del área de estudio', data.studyArea.name],
        ['Superficie geodésica', `${sm.areaHectares.toFixed(2)} ha (${sm.areaSqKm.toFixed(4)} km²)`],
        ['Perímetro geodésico', `${sm.perimeterKm.toFixed(3)} km`],
        ['Amplitud aproximada (N–S × E–O)', `${sm.spanNorthSouthKm.toFixed(2)} km × ${sm.spanEastWestKm.toFixed(2)} km`],
        ['Centroide (WGS84)', `${sm.centroid[0].toFixed(5)}°, ${sm.centroid[1].toFixed(5)}°`],
        [
          'Coordenadas extremas (O, S, E, N)',
          `${sm.bbox[0].toFixed(4)}°, ${sm.bbox[1].toFixed(4)}°, ${sm.bbox[2].toFixed(4)}°, ${sm.bbox[3].toFixed(4)}°`,
        ],
        [
          'Validación geométrica y CRS',
          `${data.studyArea.validation?.isValid ? 'Geometría válida' : 'Revisar topología'} · ${data.studyArea.validation?.crsDetected ?? 'EPSG:4326'}`,
        ],
      ],
    });
    y = getLastTableY() + 5;
  } else {
    addUnavailableNote(
      1,
      'Descripción del área de estudio',
      'No se ha definido un polígono de área de estudio en el módulo 1.'
    );
  }

  // === SECTION 2: FUENTES Y METODOLOGÍA ===
  checkAborted(signal);
  onProgress?.('Redacción de sección 2: Fuentes y metodología…', 22);
  await yieldToBrowser();

  addSectionHeader(2, 'Fuentes y metodología');
  const activeSourcesList: string[] = [];
  if (data.individualStats) {
    activeSourcesList.push(
      `• Estadísticas territoriales: ${data.individualStats.sourceLabel} (${data.individualStats.productLabel}, ${data.individualStats.dateLabel}).`
    );
  }
  if (data.changeResult) {
    activeSourcesList.push(
      `• Análisis de cambios: ${data.changeResult.t1Label} → ${data.changeResult.t2Label} (cuadrícula común alineada por vecino más cercano en Web Worker).`
    );
  }
  if (data.spectralLayer) {
    const def = SPECTRAL_INDEX_MAP[data.spectralLayer.indexId];
    activeSourcesList.push(
      `• Índices espectrales Sentinel-2: ${data.spectralLayer.collectionLabel} (${data.spectralLayer.indexId}, resolución efectiva ${data.spectralLayer.effectiveResolutionM} m; máscara: ${data.spectralLayer.cloudMaskMethod}; fórmula ${def.formula}).`
    );
  }
  if (data.landscapeResult) {
    activeSourcesList.push(
      `• Ecología del paisaje: ${data.landscapeResult.snapshotLabel} (conectividad ${data.landscapeResult.connectivity}-vecinos, efecto de borde ${data.landscapeResult.edgeDistanceM} m, celda métrica WGS84 ~${data.landscapeResult.cellWidthM.toFixed(1)}×${data.landscapeResult.cellHeightM.toFixed(1)} m).`
    );
  }
  if (activeSourcesList.length === 0) {
    activeSourcesList.push(
      '• Sesión sin capas temáticas calculadas; se documenta únicamente la geometría del área de estudio.'
    );
  }
  addParagraph(
    `Este informe emplea exclusivamente resultados calculados a partir de datos geoespaciales reales cargados en la sesión, sin valores simulados ni generados mediante inteligencia artificial.\n${activeSourcesList.join('\n')}`
  );

  // === SECTION 3: CARTOGRAFÍA TEMÁTICA ===
  checkAborted(signal);
  onProgress?.('Generando lámina cartográfica temática independiente…', 34);
  await yieldToBrowser();

  if (data.studyArea.feature || data.mapChoice.kind !== 'study-area-only') {
    addSectionHeader(3, 'Cartografía temática');
    const { blob: mapBlob, dims: mapDims } =
      await composeCartographicMapCanvasBlob({
        config: {
          ...data.mapConfig,
          dpi: reportConfig.includeMapDpi,
          orientation: 'landscape',
          paperSize: reportConfig.paperSize,
        },
        choice: data.mapChoice,
        bundle: data.mapBundle,
        signal,
      });
    const mapDataUrl = await blobToDataUrl(mapBlob);
    const imgW = contentW;
    const imgH = (mapDims.heightMm / mapDims.widthMm) * imgW;
    ensureSpace(imgH + 8);
    doc.addImage(mapDataUrl, 'PNG', margin, y, imgW, imgH, undefined, 'FAST');
    y += imgH + 3;
    addParagraph(
      `Figura 1. ${data.mapConfig.title || data.mapChoice.label}. Resolución de composición verificable: ${mapDims.dpi} dpi (${mapDims.widthPx}×${mapDims.heightPx} px). Fuente: ${data.mapChoice.sourceAttribution}.`,
      8,
      [95, 110, 100]
    );
  } else {
    addUnavailableNote(
      3,
      'Cartografía temática',
      'No existe un área de estudio ni capa temática cargada para componer el mapa.'
    );
  }

  // === SECTION 4: COMPOSICIÓN DEL TERRITORIO ===
  checkAborted(signal);
  onProgress?.('Secciones 4 y 5: Composición y tablas estadísticas…', 48);
  await yieldToBrowser();

  if (data.individualStats) {
    const st = data.individualStats;
    addSectionHeader(4, 'Composición del territorio');
    addParagraph(
      `Sobre un área total de ${st.totalAoiAreaHa.toFixed(2)} ha (${st.totalAoiAreaSqKm.toFixed(3)} km²), se registraron ${st.validAreaHa.toFixed(2)} ha con datos válidos y ${st.nodataAreaHa.toFixed(2)} ha sin datos (${st.nodataPctOfTotal.toFixed(2)}%). Se identificaron ${st.categoriesPresentCount} categorías; la cobertura dominante es «${st.dominantCategory?.nameEs ?? 'N/D'}» con ${st.dominantCategory?.areaHectares.toFixed(2) ?? '0'} ha (${st.dominantCategory?.pctOfValidArea.toFixed(2) ?? '0'}% del área válida).`
    );

    const compSvg = buildCompositionChartSvg(st);
    const compPng = await rasterizeSvgToDpiPngBlob(compSvg, 2, 150);
    const chartH = (compPng.height / compPng.width) * contentW;
    ensureSpace(chartH + 6);
    doc.addImage(compPng.dataUrl, 'PNG', margin, y, contentW, chartH, undefined, 'FAST');
    y += chartH + 4;

    // === SECTION 5: TABLAS ESTADÍSTICAS ===
    addSectionHeader(5, 'Tablas estadísticas');
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 8, cellPadding: 1.8 },
      headStyles: { fillColor: [27, 67, 50], textColor: 255 },
      head: [['Código', 'Categoría', 'Área (ha)', 'Área (km²)', '% Total AOI', '% Válida']],
      body: [
        ...st.categories.map((c) => [
          String(c.code),
          c.nameEs,
          c.areaHectares.toFixed(2),
          c.areaSqKm.toFixed(4),
          `${c.pctOfTotalAoi.toFixed(2)}%`,
          `${c.pctOfValidArea.toFixed(2)}%`,
        ]),
        [
          'NoData',
          'Sin datos / enmascarado',
          st.nodataAreaHa.toFixed(2),
          st.nodataAreaSqKm.toFixed(4),
          `${st.nodataPctOfTotal.toFixed(2)}%`,
          '—',
        ],
      ],
    });
    y = getLastTableY() + 5;
  } else {
    addUnavailableNote(
      4,
      'Composición del territorio',
      'No se han calculado estadísticas territoriales individuales (módulo 5).'
    );
    addUnavailableNote(
      5,
      'Tablas estadísticas',
      'No existen tablas de composición calculadas en el módulo 5.'
    );
  }

  // === SECTION 6: GRÁFICAS TEMPORALES ===
  checkAborted(signal);
  onProgress?.('Sección 6: Gráficas temporales…', 60);
  await yieldToBrowser();

  const hasAnnualSeries = data.annualEvolution.length >= 2;
  const hasSpectralSeries = data.spectralProfile.length >= 2 && data.spectralLayer;
  if (hasAnnualSeries || hasSpectralSeries) {
    addSectionHeader(6, 'Gráficas temporales');
    if (hasAnnualSeries) {
      const evSvg = buildAnnualEvolutionChartSvg(
        data.annualEvolution,
        data.evolutionClasses
      );
      const evPng = await rasterizeSvgToDpiPngBlob(evSvg, 2, 150);
      const h = (evPng.height / evPng.width) * contentW;
      ensureSpace(h + 8);
      doc.addImage(evPng.dataUrl, 'PNG', margin, y, contentW, h, undefined, 'FAST');
      y += h + 4;
    }
    if (hasSpectralSeries && data.spectralLayer) {
      const profSvg = buildSpectralProfileChartSvg(
        data.spectralLayer.indexId,
        data.spectralProfile
      );
      const profPng = await rasterizeSvgToDpiPngBlob(profSvg, 2, 150);
      const h = (profPng.height / profPng.width) * contentW;
      ensureSpace(h + 8);
      doc.addImage(profPng.dataUrl, 'PNG', margin, y, contentW, h, undefined, 'FAST');
      y += h + 4;
    }
  } else {
    addUnavailableNote(
      6,
      'Gráficas temporales',
      'No se han cargado series multianuales de cobertura (módulo 6) ni perfiles multifecha de índices espectrales (módulo 7).'
    );
  }

  // === SECTION 7: MATRIZ DE TRANSICIÓN ===
  checkAborted(signal);
  onProgress?.('Sección 7: Matriz de transición y tasas de cambio…', 70);
  await yieldToBrowser();

  if (data.changeResult) {
    const cr = data.changeResult;
    addSectionHeader(7, 'Matriz de transición y dinámica de cambios');
    addParagraph(
      `Comparación entre ${cr.t1Label} y ${cr.t2Label}. Intersección válida común: ${cr.validIntersectionAreaHa.toFixed(2)} ha (área excluida: ${cr.excludedAreaHa.toFixed(2)} ha, ${cr.excludedPctOfAoi.toFixed(2)}%). Permanencia total: ${cr.persistencePct.toFixed(2)}%; superficie con cambio: ${cr.changedPct.toFixed(2)}%.`
    );

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.5, cellPadding: 1.6 },
      headStyles: { fillColor: [27, 67, 50], textColor: 255 },
      head: [['Categoría', 'T1 (ha)', 'T2 (ha)', 'Persist.', 'Pérdida', 'Ganancia', 'Neto', 'Tasa %/año']],
      body: cr.categoryMetrics.map((cm) => [
        cm.nameEs,
        cm.areaT1Ha.toFixed(1),
        cm.areaT2Ha.toFixed(1),
        cm.persistenceHa.toFixed(1),
        cm.grossLossHa.toFixed(1),
        cm.grossGainHa.toFixed(1),
        `${cm.netChangeHa >= 0 ? '+' : ''}${cm.netChangeHa.toFixed(1)}`,
        cm.annualRatePct !== null ? `${cm.annualRatePct.toFixed(2)}%` : '—',
      ]),
    });
    y = getLastTableY() + 4;

    // Compact N×N Transition Matrix (ha)
    const activeClasses = cr.classes.slice(0, 9);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 6.8, cellPadding: 1.2 },
      headStyles: { fillColor: [45, 106, 79], textColor: 255 },
      head: [['T1 \\ T2 (ha)', ...activeClasses.map((c) => c.nameEs.slice(0, 10))]],
      body: activeClasses.map((rowCls, rIdx) => [
        rowCls.nameEs.slice(0, 14),
        ...activeClasses.map((_, cIdx) => (cr.matrixHa[rIdx]?.[cIdx] ?? 0).toFixed(1)),
      ]),
    });
    y = getLastTableY() + 5;
  } else {
    addUnavailableNote(
      7,
      'Matriz de transición',
      'No se ha ejecutado un análisis de cambios entre dos periodos en el módulo 6.'
    );
  }

  // === SECTION 8: RESULTADOS DE ÍNDICES ESPECTRALES ===
  checkAborted(signal);
  onProgress?.('Sección 8: Índices espectrales Sentinel-2…', 80);
  await yieldToBrowser();

  if (data.spectralLayer && data.spectralStats) {
    const sl = data.spectralLayer;
    const ss = data.spectralStats;
    const def = SPECTRAL_INDEX_MAP[sl.indexId];
    addSectionHeader(8, 'Resultados de índices espectrales');
    addParagraph(
      `Índice analizado: ${sl.indexId} — ${def.nameEs} (${def.formula}). Resolución efectiva estricta: ${sl.effectiveResolutionM} m. Colección: ${sl.collectionLabel}. Periodo: ${sl.dateLabel}. Máscara de nubes: ${sl.cloudMaskMethod}.`
    );

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 8, cellPadding: 1.8 },
      headStyles: { fillColor: [27, 67, 50], textColor: 255 },
      head: [['Indicador espectral', 'Valor']],
      body: [
        ['Media / Mediana', `${ss.mean.toFixed(4)} / ${ss.median.toFixed(4)}`],
        ['Desviación estándar', ss.stdDev.toFixed(4)],
        ['Mínimo / Máximo', `${ss.min.toFixed(4)} / ${ss.max.toFixed(4)}`],
        ['Percentiles P10 – P90', `${ss.p10.toFixed(4)} a ${ss.p90.toFixed(4)}`],
        ['Área válida / Sin datos', `${ss.validAreaHa.toFixed(2)} ha / ${ss.nodataAreaHa.toFixed(2)} ha (${ss.nodataPctOfAoi.toFixed(1)}%)`],
        ['Documentación de escala', sl.resamplingDocumented],
      ],
    });
    y = getLastTableY() + 4;

    const histSvg = buildSpectralHistogramChartSvg(sl, ss);
    const histPng = await rasterizeSvgToDpiPngBlob(histSvg, 2, 150);
    const h = (histPng.height / histPng.width) * contentW;
    ensureSpace(h + 6);
    doc.addImage(histPng.dataUrl, 'PNG', margin, y, contentW, h, undefined, 'FAST');
    y += h + 3;

    if (data.spectralZonal && data.spectralZonal.rows.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        styles: { fontSize: 7.5, cellPadding: 1.6 },
        headStyles: { fillColor: [45, 106, 79], textColor: 255 },
        head: [['Vegetación / Cobertura', 'Área (ha)', 'Media', 'Mediana', 'DE']],
        body: data.spectralZonal.rows.slice(0, 12).map((r) => [
          r.categoryName,
          r.validAreaHa.toFixed(1),
          r.mean.toFixed(4),
          r.median.toFixed(4),
          r.stdDev.toFixed(4),
        ]),
      });
      y = getLastTableY() + 4;
    }

    addParagraph(SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER, 8, [110, 69, 24]);
  } else {
    addUnavailableNote(
      8,
      'Resultados de índices espectrales',
      'No se han calculado índices espectrales Sentinel-2 en el módulo 7.'
    );
  }

  // === SECTION 9: INDICADORES DE FRAGMENTACIÓN ===
  checkAborted(signal);
  onProgress?.('Sección 9: Ecología del paisaje y fragmentación…', 88);
  await yieldToBrowser();

  if (data.landscapeResult) {
    const lr = data.landscapeResult;
    const lm = lr.metrics;
    addSectionHeader(9, 'Indicadores de fragmentación y ecología del paisaje');
    addParagraph(
      `Hábitat focal: ${lr.habitatLabels.join(', ')} sobre ${lr.snapshotLabel}. Conectividad: ${lr.connectivity} vecinos; profundidad de efecto de borde: ${lr.edgeDistanceM} m; celda métrica WGS84 ~${lr.cellWidthM.toFixed(1)}×${lr.cellHeightM.toFixed(1)} m.`
    );

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      styles: { fontSize: 7.8, cellPadding: 1.6 },
      headStyles: { fillColor: [27, 67, 50], textColor: 255 },
      head: [['Código', 'Indicador', 'Valor', 'Unidades']],
      body: [
        ['CA', 'Superficie total del hábitat', lm.habitatAreaHa.toFixed(2), 'ha'],
        ['PLAND', 'Porcentaje del paisaje ocupado', lm.plandPct.toFixed(2), '%'],
        ['NP', 'Número de parches', String(lm.patchCount), 'parches'],
        ['PD', 'Densidad de parches', lm.patchDensityPer100Ha.toFixed(2), 'parches / 100 ha'],
        ['AREA_MN', 'Tamaño medio de parche (Mediana)', `${lm.meanPatchAreaHa.toFixed(2)} (${lm.medianPatchAreaHa.toFixed(2)})`, 'ha'],
        ['AREA_MAX', 'Tamaño máximo de parche', lm.maxPatchAreaHa.toFixed(2), 'ha'],
        ['LPI', 'Índice del parche mayor', lm.largestPatchIndexPct.toFixed(2), '%'],
        ['TE', 'Perímetro total de parches', lm.totalPerimeterKm.toFixed(2), 'km'],
        ['ED', 'Densidad de bordes', lm.edgeDensityMPerHa.toFixed(2), 'm / ha'],
        ['TCA', `Área núcleo (borde ${lm.edgeDistanceM} m)`, `${lm.totalCoreAreaHa.toFixed(2)} (${lm.corePctOfHabitat.toFixed(1)}%)`, 'ha (% háb.)'],
        ['ENN_MN', 'Distancia al vecino más cercano', lm.ennMeanM !== null ? lm.ennMeanM.toFixed(1) : 'No aplica', 'm'],
        ['SHDI', 'Índice de diversidad de Shannon (SHEI)', `${lm.shannonDiversity.toFixed(4)} (${lm.shannonEvenness.toFixed(3)})`, 'nats'],
        ['SIDI', 'Índice de diversidad de Simpson', lm.simpsonDiversity.toFixed(4), '0–1'],
        ['COHESION / MESH', 'Conectividad estructural', `${lm.cohesionIndex.toFixed(2)}% / ${lm.effectiveMeshSizeHa.toFixed(2)} ha`, '% / ha'],
      ],
    });
    y = getLastTableY() + 4;

    const patchSvg = buildPatchDistributionChartSvg(lr);
    const patchPng = await rasterizeSvgToDpiPngBlob(patchSvg, 2, 150);
    const h = (patchPng.height / patchPng.width) * contentW;
    ensureSpace(h + 6);
    doc.addImage(patchPng.dataUrl, 'PNG', margin, y, contentW, h, undefined, 'FAST');
    y += h + 3;

    if (data.landscapeComparison) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        styles: { fontSize: 7.4, cellPadding: 1.5 },
        headStyles: { fillColor: [45, 106, 79], textColor: 255 },
        head: [
          [
            'Indicador',
            `T1 (${data.landscapeComparison.t1.dateLabel})`,
            `T2 (${data.landscapeComparison.t2.dateLabel})`,
            'Δ (T2 − T1)',
          ],
        ],
        body: data.landscapeComparison.rows.map((r) => [
          `${r.code} (${r.units})`,
          r.t1Value !== null ? r.t1Value.toFixed(2) : '—',
          r.t2Value !== null ? r.t2Value.toFixed(2) : '—',
          r.absDelta !== null
            ? `${r.absDelta >= 0 ? '+' : ''}${r.absDelta.toFixed(2)}`
            : '—',
        ]),
      });
      y = getLastTableY() + 4;
    }

    addParagraph(STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER, 8, [110, 69, 24]);
  } else {
    addUnavailableNote(
      9,
      'Indicadores de fragmentación',
      'No se ha ejecutado el análisis de ecología del paisaje en el módulo 8.'
    );
  }

  // === SECTION 10: LIMITACIONES E INCERTIDUMBRE ===
  checkAborted(signal);
  onProgress?.('Secciones 10 y 11: Limitaciones, referencias y metadatos…', 94);
  await yieldToBrowser();

  addSectionHeader(10, 'Limitaciones e incertidumbre');
  const limitations: string[] = [
    '• Precisión temática y resolución: las estimaciones de superficie y fragmentación dependen de la exactitud de clasificación y escala espacial nativa de cada producto fuente (10 m, 20 m o escala 1:250 000).',
    '• Datos ausentes y nubosidad: los píxeles enmascarados por nubes, sombras o NoData se excluyen explícitamente de las proporciones sobre área válida y se reportan por separado.',
  ];
  if (data.changeResult?.warnings.length) {
    for (const w of data.changeResult.warnings) limitations.push(`• ${w}`);
  }
  if (data.landscapeResult?.warnings.length) {
    for (const w of data.landscapeResult.warnings) limitations.push(`• ${w}`);
  }
  limitations.push(`• ${SPECTRAL_NO_UNIVERSAL_QUALITY_DISCLAIMER}`);
  limitations.push(`• ${STRUCTURAL_VS_FUNCTIONAL_DISCLAIMER}`);
  addParagraph(limitations.join('\n'), 8.4);

  // === SECTION 11: REFERENCIAS Y METADATOS ===
  addSectionHeader(11, 'Referencias y metadatos');
  const refs = [
    '• Karra, K., Kontgis, C., Statman-Weil, Z., Mazzariello, J. C., Mathis, M., & Brumby, S. P. (2021). Global land use / land cover with Sentinel-2 and deep learning (Esri / Impact Observatory).',
    '• Zanaga, D. et al. (2022). ESA WorldCover 10 m 2020 v100 & 2021 v200. Zenodo / European Space Agency.',
    '• Brown, C. F. et al. (2022). Dynamic World, Near real-time global 10 m land use land cover mapping. Scientific Data, 9(1), 251 (GOOGLE/DYNAMICWORLD/V1).',
    '• INEGI. Conjunto de Datos Vectoriales de Uso del Suelo y Vegetación, Escala 1:250 000 (Series I–VII). Instituto Nacional de Estadística y Geografía, México.',
    '• Copernicus Sentinel-2 MSI Level-2A (COPERNICUS/S2_SR_HARMONIZED) & Google Cloud Score+ (Pasquarella et al., 2023).',
    '• McGarigal, K., Cushman, S. A., & Ene, E. (2012). FRAGSTATS v4: Spatial Pattern Analysis Program for Categorical and Continuous Maps; Schumaker (1996); Jaeger (2000).',
  ];
  addParagraph(refs.join('\n'), 8);
  addParagraph(
    `Metadatos de sesión: Generado el ${new Date().toISOString()} con GeoCOVER (procesamiento 100% cliente en navegador; CRS EPSG:4326 WGS84).`,
    7.8,
    [108, 125, 114]
  );

  // Add subtle page numbering footer to all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(108, 125, 114);
    doc.text(
      `GeoCOVER · Informe científico — ${data.studyArea.name || 'Sesión'}`,
      margin,
      pageH - 9
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 9, {
      align: 'right',
    });
  }

  onProgress?.('Informe científico PDF completado.', 100);
  return doc.output('blob');
}
