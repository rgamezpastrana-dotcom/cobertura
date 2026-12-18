import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AoiReportConfig,
  AoiReportGenerationResult,
  AoiReportMapAssets,
  AoiReportPaperSize,
  AoiReportSnapshot,
} from '../types/aoiReport';
import {
  drawVectorDonutChartInPdf,
  drawVectorHorizontalBarChartInPdf,
  hexToRgb,
} from './aoiReportCharts';
import {
  drawNativeVectorNationalLocatorInPdf,
  drawNativeVectorThematicMapInPdf,
  prepareAoiCartographicComposition,
} from './aoiReportMapRenderer';
import type { InegiMunicipalityFeature } from './aoiReportCartography';
import {
  buildAoiReportFilename,
  formatReportInteger,
  formatReportNumber,
  generateDeterministicInterpretation,
} from './aoiReportSnapshot';
import {
  formatCategoryLabelWithCode,
  formatThematicCodeCell,
} from '../utils/thematicCode';

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Generación del informe PDF cancelada por el usuario.');
    err.name = 'AbortError';
    throw err;
  }
}

function yieldAsync(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    return new Promise((resolve) => window.setTimeout(resolve, 0));
  }
  return Promise.resolve();
}

function mapPaperFormat(size: AoiReportPaperSize): 'a4' | 'letter' | 'a3' {
  if (size === 'letter') return 'letter';
  if (size === 'a3') return 'a3';
  return 'a4';
}

/**
 * Generates the complete, multi-page, native-text & native-table scientific
 * and cartographic AOI PDF report strictly from an immutable `AoiReportSnapshot`.
 */
export async function generateAoiScientificPdfReport(params: {
  snapshot: AoiReportSnapshot;
  config: AoiReportConfig;
  disableExternalBasemap?: boolean;
  overrideMunicipalities?: InegiMunicipalityFeature[];
  onProgress?: (stage: string, percent: number) => void;
  signal?: AbortSignal;
}): Promise<AoiReportGenerationResult> {
  const {
    snapshot,
    config,
    disableExternalBasemap = false,
    overrideMunicipalities,
    onProgress,
    signal,
  } = params;

  checkAborted(signal);
  onProgress?.('Inicializando documento PDF y congelando datos del AOI…', 5);
  await yieldAsync();

  const paperFormat = mapPaperFormat(config.paperSize);
  const doc = new jsPDF({
    orientation: config.orientation,
    unit: 'mm',
    format: paperFormat,
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = config.paperSize === 'a3' ? 18 : 14;
  const headerGuardTop = 18;
  const footerGuardBottom = 15;
  const contentW = pageW - margin * 2;
  let y = margin;

  const effectiveAoiName =
    config.studyAreaName.trim() || snapshot.studyAreaName;
  const effectiveTitle =
    config.title.trim() ||
    'Informe científico y cartográfico de vegetación y uso del suelo';
  const now = new Date();
  const elaborationDateLabel = new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);
  const elaborationDateShort = new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const isRasterSource = snapshot.methodology.dataNature === 'raster-zonal';

  doc.setProperties({
    title: effectiveTitle,
    subject: `Análisis espacial de vegetación y uso del suelo — ${effectiveAoiName}`,
    author: config.author.trim() || 'GeoCOVER',
    creator: 'GeoCOVER',
  });

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageH - footerGuardBottom) {
      doc.addPage();
      y = headerGuardTop;
    }
  };

  let sectionCounter = 0;
  const addSectionHeader = (title: string) => {
    sectionCounter += 1;
    ensureSpace(16);
    y += 3;
    doc.setFillColor(230, 240, 234);
    doc.rect(margin, y, contentW, 7.2, 'F');
    doc.setDrawColor(27, 67, 50);
    doc.setLineWidth(0.35);
    doc.line(margin, y + 7.2, margin + contentW, y + 7.2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(27, 67, 50);
    doc.text(`${sectionCounter}. ${title}`, margin + 2.5, y + 5.0);
    y += 10.5;
    doc.setTextColor(23, 35, 27);
  };

  const addParagraph = (
    text: string,
    fontSize = 8.6,
    color: [number, number, number] = [48, 63, 53],
    italic = false
  ) => {
    doc.setFont('helvetica', italic ? 'italic' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(text, contentW) as string[];
    const lineH = fontSize * 0.44;
    for (const ln of lines) {
      ensureSpace(lineH + 1.5);
      doc.text(ln, margin, y);
      y += lineH;
    }
    y += 2.2;
  };

  const getLastTableY = (): number => {
    const internal = doc as unknown as { lastAutoTable?: { finalY?: number } };
    return internal.lastAutoTable?.finalY ?? y;
  };

  // =========================================================================
  // 1. HEADER & ACADEMIC IDENTITY (White background, subtle GeoCOVER accent)
  // =========================================================================
  doc.setFillColor(27, 67, 50);
  doc.rect(margin, y, contentW, 2.2, 'F');
  y += 5.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(27, 67, 50);
  doc.text('GeoCOVER · INFORME CIENTÍFICO Y CARTOGRÁFICO DEL AOI', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(108, 125, 114);
  doc.text(elaborationDateLabel, margin + contentW, y, { align: 'right' });
  y += 5.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(config.paperSize === 'a3' ? 16 : 13.5);
  doc.setTextColor(23, 35, 27);
  const titleLines = doc.splitTextToSize(effectiveTitle, contentW) as string[];
  for (const tl of titleLines.slice(0, 3)) {
    doc.text(tl, margin, y);
    y += config.paperSize === 'a3' ? 6.5 : 5.4;
  }

  // Metadata bar (AOI name, optional author/institution, series & source)
  y += 1;
  doc.setFillColor(248, 250, 248);
  doc.setDrawColor(214, 223, 216);
  doc.setLineWidth(0.25);

  const metaLines: string[] = [
    `Área de interés (AOI): ${effectiveAoiName}`,
    `Conjunto de datos: ${snapshot.moduleLabel} — ${snapshot.seriesOrVersionLabel} (Ref. ${snapshot.referenceYearOrDate})`,
  ];
  const authorParts: string[] = [];
  if (config.author.trim()) authorParts.push(`Responsable: ${config.author.trim()}`);
  if (config.institution.trim())
    authorParts.push(`Institución: ${config.institution.trim()}`);
  if (authorParts.length > 0) metaLines.push(authorParts.join('   |   '));

  const metaBoxH = metaLines.length * 4.4 + 4.5;
  doc.rect(margin, y, contentW, metaBoxH, 'FD');
  let my = y + 4.6;
  for (let i = 0; i < metaLines.length; i++) {
    doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(i === 0 ? 23 : 65, i === 0 ? 35 : 82, i === 0 ? 27 : 71);
    doc.text(metaLines[i], margin + 3, my);
    my += 4.4;
  }
  y += metaBoxH + 4;

  // =========================================================================
  // 2. CARACTERIZACIÓN GENERAL DEL AOI
  // =========================================================================
  checkAborted(signal);
  onProgress?.('Compilando caracterización espacial del área de interés…', 15);
  await yieldAsync();

  addSectionHeader('Caracterización general del área de interés (AOI)');

  const [cLat, cLng] = snapshot.centroidLatLng;
  const [bW, bS, bE, bN] = snapshot.bbox;
  const entitiesStr =
    snapshot.intersectedEntities.length > 0
      ? snapshot.intersectedEntities.join(', ')
      : 'No disponible';
  const dominantStr = snapshot.dominantCategory
    ? `${formatCategoryLabelWithCode(
        snapshot.dominantCategory.name,
        snapshot.dominantCategory.code,
        snapshot.hasThematicCodes,
        'suffix',
        { isRaster: isRasterSource }
      )} — ${formatReportNumber(
        snapshot.dominantCategory.areaHectares,
        2
      )} ha (${formatReportNumber(snapshot.dominantCategory.pctOfAoi, 2)} %)`
    : 'No disponible';

  const charRows: Array<[string, string, string, string]> = [
    [
      'Nombre del área de interés',
      effectiveAoiName,
      'Fuente cartográfica',
      snapshot.cartographicSource,
    ],
    [
      'Coordenadas del centroide (WGS84)',
      `${cLat.toFixed(5)}° N, ${cLng.toFixed(5)}° O`,
      'Serie o versión seleccionada',
      snapshot.seriesOrVersionLabel,
    ],
    [
      'Coordenadas extremas (O, S, E, N)',
      `${bW.toFixed(4)}°, ${bS.toFixed(4)}°, ${bE.toFixed(4)}°, ${bN.toFixed(4)}°`,
      'Fecha de referencia',
      snapshot.referenceYearOrDate,
    ],
    [
      'Entidades administrativas intersectadas',
      entitiesStr,
      'Escala / resolución original',
      snapshot.scaleOrResolution,
    ],
    [
      'Superficie total del AOI',
      `${formatReportNumber(snapshot.aoiAreaHectares, 2)} ha (${formatReportNumber(
        snapshot.aoiAreaSqKm,
        2
      )} km²)`,
      'Sistema de referencia (CRS)',
      snapshot.crsLabel,
    ],
    [
      'Perímetro del AOI',
      `${formatReportNumber(snapshot.aoiPerimeterKm, 2)} km`,
      'Categorías identificadas',
      formatReportInteger(snapshot.categoryCount),
    ],
    [
      'Superficie con información válida',
      `${formatReportNumber(snapshot.validAreaHectares, 2)} ha (${formatReportNumber(
        snapshot.validAreaSqKm,
        2
      )} km²)`,
      'Polígonos analizados',
      snapshot.polygonCount !== null
        ? formatReportInteger(snapshot.polygonCount)
        : 'No aplica (fuente ráster)',
    ],
    [
      'Superficie sin información',
      `${formatReportNumber(snapshot.noDataAreaHectares, 2)} ha (${formatReportNumber(
        snapshot.noDataAreaSqKm,
        2
      )} km²)`,
      'Cobertura válida del AOI',
      `${formatReportNumber(snapshot.validCoveragePct, 2)} %`,
    ],
    ['Categoría dominante', dominantStr, 'Esquema de clasificación', snapshot.classificationModeLabel],
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.6,
      cellPadding: 2,
      textColor: [23, 35, 27],
      lineColor: [214, 223, 216],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [244, 246, 244], cellWidth: contentW * 0.23 },
      1: { cellWidth: contentW * 0.27 },
      2: { fontStyle: 'bold', fillColor: [244, 246, 244], cellWidth: contentW * 0.23 },
      3: { cellWidth: contentW * 0.27 },
    },
    body: charRows,
    rowPageBreak: 'avoid',
  });
  y = getLastTableY() + 4;

  if (snapshot.overlap.note) {
    addParagraph(`Advertencia de superposición: ${snapshot.overlap.note}`, 7.8, [122, 53, 25]);
  }

  // =========================================================================
  // 3. COMPOSICIÓN CARTOGRÁFICA (MAPA PRINCIPAL + UBICACIÓN EN MÉXICO + METADATOS)
  // =========================================================================
  checkAborted(signal);
  onProgress?.(`Componiendo cartografía oficial del AOI (${config.dpi} DPI)…`, 30);
  await yieldAsync();

  // Dedicate a fresh page for the professional cartographic sheet so maps have ample space
  if (y > headerGuardTop + 20) {
    doc.addPage();
    y = headerGuardTop;
  }

  addSectionHeader('Composición cartográfica: vegetación y uso del suelo del AOI');

  const isLandscape = config.orientation === 'landscape';
  const effectiveMapMode = config.mapMode ?? 'boundaries-toponymy';
  const includeStateBoundaries = config.includeStateBoundaries ?? true;
  const includeMunicipalBoundaries = config.includeMunicipalBoundaries ?? true;
  const includeNationalLocator = config.includeLocatorMap;
  const showSideColumn = includeNationalLocator;

  // Balanced cartographic split: main thematic map on left, full-width UBICACIÓN EN MÉXICO + Metadatos on right
  const colGap = 3.5;
  const mapColW = showSideColumn
    ? contentW * (isLandscape ? 0.65 : 0.625)
    : contentW;
  const sideColW = showSideColumn ? contentW - mapColW - colGap : 0;

  const availableBodyH = pageH - footerGuardBottom - y - 16;
  const mapDisplayH = Math.max(
    96,
    Math.min(
      isLandscape ? Math.min(134, availableBodyH) : Math.min(156, availableBodyH),
      config.paperSize === 'a3' ? 210 : isLandscape ? 128 : 152
    )
  );

  // Allocate vertical slots inside right complementary column (ONLY 2 blocks: UBICACIÓN EN MÉXICO + Metadatos)
  const sideGap = 3.2;
  // Horizontal rectangular proportion matching Mexico's ~1.5:1 Equirectangular extent + title/ticks/source chrome
  const idealNationalH = Math.max(46, (sideColW - 8.2) / 1.46 + 12.6);
  const nationalLocH = includeNationalLocator
    ? Math.min(mapDisplayH * 0.54, Math.max(46, idealNationalH))
    : 0;

  const cartoBundle = await prepareAoiCartographicComposition({
    snapshot,
    thematicWidthMm: mapColW,
    thematicHeightMm: mapDisplayH,
    nationalWidthMm: Math.max(30, sideColW),
    nationalHeightMm: Math.max(24, nationalLocH),
    dpi: config.dpi,
    mapMode: effectiveMapMode,
    includeStateBoundaries,
    includeMunicipalBoundaries,
    municipalBoundaryColor: config.municipalBoundaryColor,
    municipalBoundaryWidthPt: config.municipalBoundaryWidthPt,
    municipalBoundaryOpacity: config.municipalBoundaryOpacity,
    stateBoundaryColor: config.stateBoundaryColor,
    stateBoundaryWidthPt: config.stateBoundaryWidthPt,
    stateBoundaryOpacity: config.stateBoundaryOpacity,
    includeGeographicLabels: config.includeGeographicLabels,
    includeLocatorMap: includeNationalLocator,
    disableExternalBasemap,
    overrideMunicipalities,
    signal,
    onProgress: (stage) => onProgress?.(stage, 44),
  });
  const mapAssets: AoiReportMapAssets = cartoBundle.mapAssets;

  checkAborted(signal);
  ensureSpace(mapDisplayH + 14);
  const mapTopY = y;

  // A. MAIN THEMATIC MAP: Native crisp PDF vector (Modes A/B) or High-DPI Canvas (Mode C / Raster)
  if (mapAssets.thematicMapDataUrl) {
    doc.addImage(
      mapAssets.thematicMapDataUrl,
      'PNG',
      margin,
      mapTopY,
      mapColW,
      mapDisplayH,
      undefined,
      'FAST'
    );
  } else {
    drawNativeVectorThematicMapInPdf({
      doc,
      snapshot,
      bundle: cartoBundle,
      x: margin,
      y: mapTopY,
      w: mapColW,
      h: mapDisplayH,
    });
  }

  // B. COMPLEMENTARY RIGHT COLUMN: Block 1 (UBICACIÓN EN MÉXICO) + Block 2 (Metadatos cartográficos)
  if (showSideColumn) {
    const sideX = margin + mapColW + colGap;
    let curSideY = mapTopY;

    if (includeNationalLocator) {
      drawNativeVectorNationalLocatorInPdf({
        doc,
        snapshot,
        bundle: cartoBundle,
        x: sideX,
        y: curSideY,
        w: sideColW,
        h: nationalLocH,
      });
      curSideY += nationalLocH + sideGap;
    }

    // Block 2: Enlarged, clean, structured Cartographic Metadata Card filling remaining column height
    const specH = Math.max(32, mapTopY + mapDisplayH - curSideY);
    doc.setFillColor(248, 250, 249);
    doc.setDrawColor(178, 194, 204);
    doc.setLineWidth(0.24);
    doc.rect(sideX, curSideY, sideColW, specH, 'FD');

    const metaHeaderH = 5.6;
    doc.setFillColor(235, 242, 246);
    doc.rect(sideX, curSideY, sideColW, metaHeaderH, 'F');
    doc.setDrawColor(178, 194, 204);
    doc.setLineWidth(0.18);
    doc.line(sideX, curSideY + metaHeaderH, sideX + sideColW, curSideY + metaHeaderH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(38, 56, 69);
    doc.text('METADATOS CARTOGRÁFICOS', sideX + 2.4, curSideY + 3.9);

    const specItems: Array<[string, string]> = [
      ['Fuente temática', snapshot.cartographicSource],
      [
        'Serie / referencia',
        `${snapshot.seriesOrVersionLabel} (${snapshot.referenceYearOrDate})`,
      ],
      ['CRS de datos', 'EPSG:4326 (WGS 84)'],
      ['Proy. mapa principal', cartoBundle.thematicProjectionSpec.shortLabel],
      ['Proy. mapa nacional', cartoBundle.nationalProjectionSpec.shortLabel],
      [
        'Escala original',
        snapshot.scaleOrResolution.split('(')[0].trim(),
      ],
      [
        'Escala mapa principal',
        `${mapAssets.thematicRepresentativeScale} (barra ${mapAssets.scaleBarLabel})`,
      ],
      ['Cálculo de superficies', 'Geodésico sobre elipsoide WGS 84'],
      ['Marco Geoestadístico', 'INEGI, edición dic. 2025 (EPSG:6365)'],
      ...(mapAssets.intersectedEntityNames.length > 0
        ? ([
            [
              'Entidades del AOI',
              mapAssets.intersectedEntityNames.join(', '),
            ],
          ] as Array<[string, string]>)
        : []),
      ...(mapAssets.basemapIncluded && mapAssets.basemapProviderName
        ? ([['Mapa base', mapAssets.basemapProviderName]] as Array<[string, string]>)
        : []),
      ['Fecha de elaboración', elaborationDateShort],
    ];

    // Adapt typography smoothly to available card height so there is zero cramping and zero dead void
    const availListH = specH - metaHeaderH - 3.2;
    const targetRowStep = availListH / Math.max(1, specItems.length);
    const isSpacious = targetRowStep >= 6.4;
    const labelFontPt = isSpacious ? 6.0 : 5.8;
    const valueFontPt = isSpacious ? 6.0 : 5.8;
    const lineStepMm = isSpacious ? 2.85 : Math.min(3.35, Math.max(2.65, targetRowStep * 0.62));
    const itemGapMm = isSpacious
      ? 1.7
      : Math.min(2.1, Math.max(0.9, targetRowStep - lineStepMm - 0.3));
    const innerPadX = 2.4;
    const innerW = Math.max(24, sideColW - innerPadX * 2);

    let sy = curSideY + metaHeaderH + (isSpacious ? 4.0 : 3.6);
    for (let idx = 0; idx < specItems.length; idx++) {
      const [lbl, val] = specItems[idx];
      if (sy > curSideY + specH - 1.6) break;

      if (isSpacious) {
        // Two-line crisp academic key/value stack when column has ample height (portrait)
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(labelFontPt);
        doc.setTextColor(52, 74, 88);
        doc.text(`${lbl}:`, sideX + innerPadX, sy);
        sy += lineStepMm;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(valueFontPt);
        doc.setTextColor(32, 46, 38);
        const wrappedVal = doc.splitTextToSize(val, innerW) as string[];
        for (const wv of wrappedVal.slice(0, 2)) {
          if (sy > curSideY + specH - 1.4) break;
          doc.text(wv, sideX + innerPadX, sy);
          sy += lineStepMm;
        }
      } else {
        // Fixed two-column key/value alignment (immune to viewer font-metric substitution)
        const labelColW = Math.min(34, innerW * 0.40);
        const valX = sideX + innerPadX + labelColW + 1.4;
        const valW = Math.max(20, innerW - labelColW - 1.4);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(labelFontPt);
        doc.setTextColor(52, 74, 88);
        doc.text(`${lbl}:`, sideX + innerPadX, sy);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(valueFontPt);
        doc.setTextColor(32, 46, 38);
        const wrappedVal = doc.splitTextToSize(val, valW) as string[];
        for (let wi = 0; wi < Math.min(2, wrappedVal.length); wi++) {
          if (sy > curSideY + specH - 1.4) break;
          doc.text(wrappedVal[wi], valX, sy);
          sy += lineStepMm;
        }
      }

      // Subtle hairline divider between items
      if (idx < specItems.length - 1 && sy + 0.4 < curSideY + specH - 1.8) {
        doc.setDrawColor(220, 229, 234);
        doc.setLineWidth(0.12);
        doc.line(
          sideX + innerPadX,
          sy - lineStepMm * 0.45,
          sideX + sideColW - innerPadX,
          sy - lineStepMm * 0.45
        );
      }
      sy += itemGapMm;
    }
  }

  y = mapTopY + mapDisplayH + 3.2;

  // Cartographic caption & separated CRS attribution
  const modeLabel =
    effectiveMapMode === 'white-background'
      ? 'Modalidad A (fondo blanco)'
      : effectiveMapMode === 'full-basemap' && mapAssets.basemapIncluded
        ? 'Modalidad C (mapa base OpenFreeMap)'
        : 'Modalidad B (límites oficiales INEGI y toponimia)';

  const mapCaptionParts = [
    `Fuente temática: ${snapshot.cartographicSource} · ${snapshot.seriesOrVersionLabel} (${snapshot.referenceYearOrDate}) · ${modeLabel}.`,
    `Proyecciones: datos en ${mapAssets.originalDataCrs}; mapa temático en ${mapAssets.thematicMapCrs}; ubicación nacional en ${mapAssets.nationalMapCrs}.`,
    `Límites administrativos: ${mapAssets.marcoGeoestadisticoSource}.`,
  ];
  if (mapAssets.basemapIncluded && mapAssets.basemapAttribution) {
    mapCaptionParts.push(`Mapa base: ${mapAssets.basemapAttribution}.`);
  }
  addParagraph(mapCaptionParts.join(' '), 7.1, [68, 86, 74]);

  if (mapAssets.basemapFallbackReason) {
    addParagraph(
      `Nota cartográfica: ${mapAssets.basemapFallbackReason}`,
      7.2,
      [122, 74, 24],
      true
    );
  }

  if (mapAssets.administrativeBoundaryWarning) {
    addParagraph(
      `Aviso de límites administrativos: ${mapAssets.administrativeBoundaryWarning}`,
      7.1,
      [122, 74, 24],
      true
    );
  }

  // Thematic Legend (EXCLUSIVELY categories present inside the AOI).
  // Automatically moves to a fresh page when numerous categories exist or vertical space is tight
  // so text is NEVER shrunk excessively or overlapped.
  onProgress?.('Componiendo leyenda temática del AOI…', 56);
  await yieldAsync();

  const legendCols = config.paperSize === 'a3' || isLandscape ? 3 : 2;
  const colW = contentW / legendCols;
  const legendItems: Array<{
    color: string;
    code: string;
    name: string;
    pct: number;
    isNoData?: boolean;
  }> = snapshot.categories.map((c) => ({
    color: c.color,
    code: c.code,
    name: c.name,
    pct: c.pctOfAoi,
  }));
  if (snapshot.noDataAreaHectares >= 0.01) {
    legendItems.push({
      color: '#CBD5CE',
      code: 'S/D',
      name: 'Sin información dentro del AOI',
      pct: (snapshot.noDataAreaHectares / snapshot.aoiAreaHectares) * 100,
      isNoData: true,
    });
  }

  const legendRowH = 5.0;
  const legendRowsCount = Math.ceil(legendItems.length / legendCols);
  const estimatedLegendH = 10 + legendRowsCount * legendRowH;
  const remainingPageH = pageH - footerGuardBottom - y;

  if (legendItems.length > 10 || estimatedLegendH > remainingPageH) {
    doc.addPage();
    y = headerGuardTop;
  } else {
    y += 1.5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.4);
  doc.setTextColor(27, 67, 50);
  doc.text(
    `Leyenda temática — Categorías presentes en el AOI (${legendItems.length})`,
    margin,
    y
  );
  y += 4.5;

  for (let i = 0; i < legendItems.length; i += legendCols) {
    ensureSpace(legendRowH + 2);
    for (let col = 0; col < legendCols; col++) {
      const item = legendItems[i + col];
      if (!item) continue;
      const lx = margin + col * colW;
      const [r, g, b] = hexToRgb(item.color);
      doc.setFillColor(r, g, b);
      doc.setDrawColor(95, 108, 100);
      doc.setLineWidth(0.16);
      doc.rect(lx, y - 2.8, 3.2, 3.2, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(23, 35, 27);
      const maxChars = Math.max(22, Math.floor((colW - 15) / 1.52));
      const fullTxt = item.isNoData
        ? snapshot.hasThematicCodes
          ? `[${item.code}] ${item.name}`
          : item.name
        : formatCategoryLabelWithCode(
            item.name,
            item.code,
            snapshot.hasThematicCodes,
            'prefix',
            { isRaster: isRasterSource }
          );
      const clipped =
        fullTxt.length > maxChars
          ? `${fullTxt.slice(0, maxChars - 1)}…`
          : fullTxt;
      doc.text(clipped, lx + 4.4, y - 0.1);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(75, 93, 81);
      doc.text(`${item.pct.toFixed(1)}%`, lx + colW - 2.5, y - 0.1, {
        align: 'right',
      });
    }
    y += legendRowH;
  }
  y += 3.5;

  // =========================================================================
  // 4. GRÁFICAS DE RESULTADOS (Pure vector charts matching map & table)
  // =========================================================================
  checkAborted(signal);
  onProgress?.('Generando gráficas vectoriales de resultados…', 65);
  await yieldAsync();

  // Avoid leaving the charts section title orphaned at the bottom of the cartographic page
  ensureSpace(88);
  addSectionHeader('Gráficas de composición territorial');

  const getY = () => y;
  const setY = (nextY: number) => {
    y = nextY;
  };

  if (config.chartSelection === 'donut' || config.chartSelection === 'both') {
    drawVectorDonutChartInPdf({
      doc,
      snapshot,
      x: margin,
      y,
      widthMm: contentW,
      ensureSpace,
      getCurrentY: getY,
      setCurrentY: setY,
    });
  }

  if (config.chartSelection === 'bar' || config.chartSelection === 'both') {
    drawVectorHorizontalBarChartInPdf({
      doc,
      snapshot,
      x: margin,
      widthMm: contentW,
      ensureSpace,
      getCurrentY: getY,
      setCurrentY: setY,
    });
  }

  // =========================================================================
  // 5. TABLA COMPLETA DE RESULTADOS (Native multi-page AutoTable, dynamic 8/9 columns)
  // =========================================================================
  checkAborted(signal);
  onProgress?.('Construyendo tabla cuantitativa multipágina…', 76);
  await yieldAsync();

  addSectionHeader('Tabla de resultados cuantitativos por categoría');

  const showClaveCol = snapshot.hasThematicCodes;
  const rowColorsByIndex = new Map<number, string>();
  const tableBody: Array<Array<string>> = snapshot.categories.map((cat, idx) => {
    rowColorsByIndex.set(idx, cat.color);
    const codeCell = formatThematicCodeCell(cat.code, {
      isRaster: isRasterSource,
    });
    return [
      String(cat.rank),
      '', // Color swatch rendered via didDrawCell
      ...(showClaveCol ? [codeCell] : []),
      cat.name,
      cat.formation ?? 'No disponible',
      cat.polygonCount !== null ? formatReportInteger(cat.polygonCount) : 'N/A',
      formatReportNumber(cat.areaHectares, 2),
      formatReportNumber(cat.areaSqKm, 2),
      `${formatReportNumber(cat.pctOfAoi, 2)} %`,
    ];
  });

  // Final summary rows (never artificially rescaled to 100%)
  const sumOverlapIdx = snapshot.overlap.hasOverlap ? tableBody.length : -1;
  if (snapshot.overlap.hasOverlap) {
    const rawSumHa = snapshot.categories.reduce(
      (acc, c) => acc + c.areaHectares,
      0
    );
    tableBody.push([
      '',
      '',
      ...(showClaveCol ? ['SUMA'] : []),
      'Suma de polígonos por categoría',
      `Partición no excluyente (+${formatReportNumber(snapshot.overlap.excessAreaHectares, 2)} ha)`,
      snapshot.polygonCount !== null
        ? formatReportInteger(snapshot.polygonCount)
        : 'N/A',
      formatReportNumber(rawSumHa, 2),
      formatReportNumber(rawSumHa / 100, 2),
      `${formatReportNumber(snapshot.overlap.sumCategoryPctOfAoi, 2)} %`,
    ]);
  }

  const validSummaryIdx = tableBody.length;
  tableBody.push([
    '',
    '',
    ...(showClaveCol ? ['—'] : []),
    snapshot.topologyQc
      ? 'Superficie cubierta (unión geométrica válida)'
      : 'Superficie con información válida',
    snapshot.overlap.hasOverlap
      ? 'Cobertura neta sin doble conteo'
      : 'Cobertura válida',
    snapshot.polygonCount !== null
      ? formatReportInteger(snapshot.polygonCount)
      : 'N/A',
    formatReportNumber(snapshot.validAreaHectares, 2),
    formatReportNumber(snapshot.validAreaSqKm, 2),
    `${formatReportNumber(snapshot.validCoveragePct, 2)} %`,
  ]);

  const noDataSummaryIdx = tableBody.length;
  rowColorsByIndex.set(noDataSummaryIdx, '#CBD5CE');
  tableBody.push([
    '',
    '',
    ...(showClaveCol ? ['S/D'] : []),
    'Superficie sin información',
    'Sin cobertura en AOI',
    '—',
    formatReportNumber(snapshot.noDataAreaHectares, 2),
    formatReportNumber(snapshot.noDataAreaSqKm, 2),
    `${formatReportNumber(
      snapshot.aoiAreaHectares > 0
        ? (snapshot.noDataAreaHectares / snapshot.aoiAreaHectares) * 100
        : 0,
      2
    )} %`,
  ]);

  const totalSummaryIdx = tableBody.length;
  tableBody.push([
    '',
    '',
    ...(showClaveCol ? ['TOTAL'] : []),
    'Superficie total del AOI',
    'Polígono de referencia',
    '—',
    formatReportNumber(snapshot.aoiAreaHectares, 2),
    formatReportNumber(snapshot.aoiAreaSqKm, 2),
    '100.00 %',
  ]);

  const tableHead = [
    '#',
    'Color',
    ...(showClaveCol ? ['Clave'] : []),
    'Tipo de vegetación o uso del suelo',
    'Formación vegetal',
    'Polígonos',
    'Sup. (ha)',
    'Sup. (km²)',
    '% AOI',
  ];

  const tableColumnStyles: Record<
    number,
    {
      halign?: 'left' | 'center' | 'right';
      fontStyle?: 'normal' | 'bold' | 'italic';
      cellWidth?: number | 'auto';
    }
  > = showClaveCol
    ? {
        0: { halign: 'center', cellWidth: 7 },
        1: { halign: 'center', cellWidth: 11 },
        2: { fontStyle: 'bold', cellWidth: 15 },
        3: { cellWidth: 'auto' },
        4: { cellWidth: contentW * 0.16 },
        5: { halign: 'right', cellWidth: 17 },
        6: { halign: 'right', cellWidth: 21.5 },
        7: { halign: 'right', cellWidth: 18.5 },
        8: { halign: 'right', cellWidth: 16.5 },
      }
    : {
        0: { halign: 'center', cellWidth: 7 },
        1: { halign: 'center', cellWidth: 11 },
        2: { cellWidth: 'auto' },
        3: { cellWidth: contentW * 0.20 },
        4: { halign: 'right', cellWidth: 17 },
        5: { halign: 'right', cellWidth: 22 },
        6: { halign: 'right', cellWidth: 19 },
        7: { halign: 'right', cellWidth: 17 },
      };

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, top: headerGuardTop, bottom: footerGuardBottom },
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: 1.8,
      textColor: [23, 35, 27],
      lineColor: [214, 223, 216],
      lineWidth: 0.2,
      overflow: 'linebreak',
      valign: 'middle',
    },
    headStyles: {
      fillColor: [27, 67, 50],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.2,
    },
    columnStyles: tableColumnStyles,
    head: [tableHead],
    body: tableBody,
    didParseCell: (hookData) => {
      if (hookData.section !== 'body') return;
      const idx = hookData.row.index;
      if (
        idx === sumOverlapIdx ||
        idx === validSummaryIdx ||
        idx === noDataSummaryIdx ||
        idx === totalSummaryIdx
      ) {
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.fillColor =
          idx === totalSummaryIdx ? [230, 240, 234] : [244, 246, 244];
      }
    },
    didDrawCell: (hookData) => {
      if (hookData.section !== 'body' || hookData.column.index !== 1) return;
      const hex = rowColorsByIndex.get(hookData.row.index);
      if (!hex) return;
      const [r, g, b] = hexToRgb(hex);
      const sw = 3.8;
      const sh = 3.2;
      const sx = hookData.cell.x + (hookData.cell.width - sw) / 2;
      const sy = hookData.cell.y + (hookData.cell.height - sh) / 2;
      doc.setFillColor(r, g, b);
      doc.setDrawColor(80, 95, 86);
      doc.setLineWidth(0.15);
      doc.rect(sx, sy, sw, sh, 'FD');
    },
  });
  y = getLastTableY() + 4;

  if (snapshot.thematicCodeNote) {
    addParagraph(
      `Nota sobre claves temáticas: ${snapshot.thematicCodeNote}`,
      7.6,
      [68, 86, 74],
      true
    );
  }

  if (snapshot.overlap.note) {
    addParagraph(snapshot.overlap.note, 7.6, [122, 53, 25]);
  }

  // Control de calidad topológica del AOI (exact union, gaps, physical overlaps, validation & repairs)
  if (snapshot.topologyQc) {
    const qc = snapshot.topologyQc;
    const uncoveredPct =
      qc.aoiAreaHectares > 0
        ? (qc.uncoveredAreaHectares / qc.aoiAreaHectares) * 100
        : 0;
    const qcRows: Array<[string, string, string, string]> = [
      [
        'Superficie total del AOI',
        `${formatReportNumber(qc.aoiAreaHectares, 2)} ha`,
        'Suma de polígonos individuales',
        `${formatReportNumber(qc.sumPolygonAreaHectares, 2)} ha`,
      ],
      [
        'Unión geométrica válida',
        `${formatReportNumber(qc.unionCoverageAreaHectares, 2)} ha`,
        'Porcentaje de cobertura efectiva',
        `${formatReportNumber(qc.effectiveCoveragePct, 2)} %`,
      ],
      [
        'Superficie sin cobertura (AOI \\ Unión)',
        `${formatReportNumber(qc.uncoveredAreaHectares, 2)} ha (${formatReportNumber(uncoveredPct, 2)} %)`,
        'Superficie con superposición física',
        `${formatReportNumber(qc.physicalOverlapAreaHectares, 2)} ha`,
      ],
      [
        'Exceso por superposición múltiple',
        `${formatReportNumber(qc.multiplicityExcessAreaHectares, 2)} ha`,
        'Geometrías inválidas / reparadas',
        `${formatReportInteger(qc.invalidGeometryCount)} / ${formatReportInteger(qc.repairedGeometryCount)}`,
      ],
      [
        'Polígonos duplicados descartados',
        formatReportInteger(qc.duplicatePolygonCount),
        'Polígonos fuera del AOI descartados',
        formatReportInteger(qc.outsideAoiCount),
      ],
    ];

    ensureSpace(44);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(27, 67, 50);
    doc.text('Control de calidad topológica del AOI', margin, y);
    y += 3.2;

    autoTable(doc, {
      startY: y,
      margin: {
        left: margin,
        right: margin,
        top: headerGuardTop,
        bottom: footerGuardBottom,
      },
      theme: 'grid',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: 7.2,
        cellPadding: 1.7,
        textColor: [23, 35, 27],
        lineColor: [214, 223, 216],
        lineWidth: 0.2,
        overflow: 'linebreak',
      },
      columnStyles: {
        0: {
          fontStyle: 'bold',
          fillColor: [244, 246, 244],
          cellWidth: contentW * 0.28,
        },
        1: { cellWidth: contentW * 0.22 },
        2: {
          fontStyle: 'bold',
          fillColor: [244, 246, 244],
          cellWidth: contentW * 0.28,
        },
        3: { cellWidth: contentW * 0.22 },
      },
      body: qcRows,
    });
    y = getLastTableY() + 3.5;

    if (qc.warningNote) {
      addParagraph(qc.warningNote, 7.4, [122, 53, 25]);
    }
  }

  // =========================================================================
  // 6. INTERPRETACIÓN DE LA COMPOSICIÓN TERRITORIAL (Deterministic, optional)
  // =========================================================================
  let interpretation = null;
  if (config.includeInterpretation) {
    checkAborted(signal);
    onProgress?.('Generando interpretación objetiva de la composición territorial…', 85);
    await yieldAsync();

    interpretation = generateDeterministicInterpretation(snapshot);
    addSectionHeader('Interpretación de la composición territorial');

    for (const para of interpretation.paragraphs) {
      addParagraph(para, 8.4, [35, 50, 40]);
    }

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, top: headerGuardTop, bottom: footerGuardBottom },
      theme: 'grid',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: 7.6,
        cellPadding: 1.9,
        textColor: [23, 35, 27],
        lineColor: [214, 223, 216],
        lineWidth: 0.2,
      },
      headStyles: { fillColor: [244, 246, 244], textColor: [27, 67, 50], fontStyle: 'bold' },
      head: [['Indicador territorial resumido', 'Resultado calculado']],
      body: interpretation.summaryBullets.map((b) => [b.label, b.value]),
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: contentW * 0.42 },
        1: { cellWidth: contentW * 0.58 },
      },
    });
    y = getLastTableY() + 3;

    for (const caveat of interpretation.scientificCaveats) {
      addParagraph(`Precisiones científicas: ${caveat}`, 7.5, [110, 69, 24], true);
    }
  }

  // =========================================================================
  // 7. METODOLOGÍA Y RIGOR CIENTÍFICO (Optional, enabled by default)
  // =========================================================================
  if (config.includeMethodology) {
    checkAborted(signal);
    onProgress?.('Documentando metodología y rigor científico…', 91);
    await yieldAsync();

    addSectionHeader('Metodología y rigor científico');

    const m = snapshot.methodology;
    const methRows: Array<[string, string]> = [
      ['Fuente original y serie', `${snapshot.cartographicSource} — ${snapshot.seriesOrVersionLabel} (${snapshot.referenceYearOrDate}).`],
      ['Escala o resolución original', m.originalScaleOrResolution],
      ['Escala de representación', `Mapa temático principal: ${mapAssets.thematicRepresentativeScale} (barra gráfica ${mapAssets.scaleBarLabel}).`],
      ['Recuperación de geometrías', m.geometryRetrievalMethod],
      ['Validación del AOI', m.aoiValidationSummary],
      ['Intersección espacial real vs WMS', m.spatialOperationSummary],
      ['Cálculo de superficies', m.areaCalculationMethod],
      ['CRS de los datos originales', mapAssets.originalDataCrs],
      [
        'CRS de los mapas exportados',
        `Mapa temático principal: ${mapAssets.thematicMapCrs}. Mapa de ubicación en México: ${mapAssets.nationalMapCrs}. Todas las geometrías comparten exactamente la misma transformación proyectada en cada panel sin deformación de relación de aspecto.`,
      ],
      [
        'Marco Geoestadístico y coherencia de límites',
        mapAssets.stateBoundariesDerivedFromMunicipalities
          ? `${mapAssets.marcoGeoestadisticoSource}. Los límites estatales del mapa principal se obtuvieron por disolución exacta de las geometrías municipales oficiales agrupadas por clave de entidad federativa, garantizando coincidencia geométrica sin simplificaciones independientes.`
          : `${mapAssets.marcoGeoestadisticoSource}. Cuando los límites municipales de la misma edición no están disponibles en línea para garantizar coincidencia geométrica exacta, la capa estatal se omite en el mapa temático principal y se emplea únicamente en el mapa nacional de ubicación.`,
      ],
      ...(mapAssets.basemapIncluded && mapAssets.basemapProviderName
        ? ([
            [
              'Fuente del mapa base',
              `${mapAssets.basemapProviderName}${mapAssets.basemapProviderUrl ? ` (${mapAssets.basemapProviderUrl})` : ''}.`,
            ],
          ] as Array<[string, string]>)
        : []),
      ['Agrupación y porcentajes', `Se empleó «${snapshot.classificationModeLabel}». Todos los porcentajes se calculan respecto a la superficie geodésica total del AOI conservando precisión flotante completa durante el cómputo y redondeando a dos decimales al mostrar.`],
      ...(snapshot.thematicCodeNote
        ? ([['Claves temáticas', snapshot.thematicCodeNote]] as Array<[string, string]>)
        : []),
      [
        'Validación topológica y control de huecos/superposiciones',
        'Cada polígono vectorial se valida antes del análisis (cierre de anillos, eliminación de vértices duplicados consecutivos, corrección de orientación RFC 7946 y resolución no destructiva de autointersecciones sin operaciones buffer arbitrarias), preservando anillos interiores (huecos) y polígonos multiparte. La cobertura efectiva se evalúa mediante la unión geométrica de los polígonos recortados al AOI; las áreas sin cobertura (AOI \\ Unión) y las superposiciones físicas se cuantifican por separado sin reescalar artificialmente los porcentajes al 100 %.',
      ],
      ['Limitaciones de escala', m.scaleLimitationsNote],
      ['Fecha de elaboración', elaborationDateLabel],
    ];

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, top: headerGuardTop, bottom: footerGuardBottom },
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.4,
        cellPadding: 1.9,
        textColor: [23, 35, 27],
        lineColor: [214, 223, 216],
        lineWidth: 0.2,
      },
      headStyles: { fillColor: [27, 67, 50], textColor: [255, 255, 255], fontStyle: 'bold' },
      head: [['Etapa metodológica', 'Descripción técnica']],
      body: methRows,
      columnStyles: {
        0: { fontStyle: 'bold', fillColor: [244, 246, 244], cellWidth: contentW * 0.28 },
        1: { cellWidth: contentW * 0.72 },
      },
    });
    y = getLastTableY() + 4;
  }

  // =========================================================================
  // 8. FUENTES Y REFERENCIAS (Strictly tied to real datasets used)
  // =========================================================================
  checkAborted(signal);
  onProgress?.('Compilando fuentes, atribuciones y paginación…', 95);
  await yieldAsync();

  addSectionHeader('Fuentes y referencias');

  const todayFormatted = new Intl.DateTimeFormat('es-MX', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

  const refRows: Array<Array<string>> = snapshot.references.map((ref) => [
    ref.institution,
    ref.datasetName,
    `${ref.seriesOrVersion} (${ref.referenceDate})`,
    ref.accessUrl,
    ref.consultedAt,
  ]);

  // Always cite official INEGI Marco Geoestadístico (Dec 2025) when national locator or administrative boundaries are used
  if (mapAssets.stateBoundariesIncluded || mapAssets.municipalBoundariesIncluded || includeNationalLocator) {
    refRows.push([
      'INEGI',
      'Marco Geoestadístico — Límites estatales y municipales de México',
      'Edición diciembre de 2025 (EPSG:6365)',
      mapAssets.marcoGeoestadisticoUrl,
      todayFormatted,
    ]);
  }

  // Cite external basemap provider ONLY if genuinely incorporated into the PDF
  if (
    mapAssets.basemapIncluded &&
    mapAssets.basemapProviderName &&
    mapAssets.basemapProviderUrl
  ) {
    refRows.push([
      mapAssets.basemapProviderName,
      'Mapa base vectorial abierto de referencia (sin clave API)',
      'Estilo Positron (EPSG:3857)',
      mapAssets.basemapProviderUrl,
      todayFormatted,
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, top: headerGuardTop, bottom: footerGuardBottom },
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.0,
      cellPadding: 1.8,
      textColor: [23, 35, 27],
      lineColor: [214, 223, 216],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: { fillColor: [27, 67, 50], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [['Institución', 'Conjunto de datos', 'Serie / versión', 'URL de acceso', 'Consulta']],
    body: refRows,
    columnStyles: {
      0: { cellWidth: contentW * 0.20 },
      1: { cellWidth: contentW * 0.24 },
      2: { cellWidth: contentW * 0.18 },
      3: { cellWidth: contentW * 0.28 },
      4: { halign: 'center', cellWidth: contentW * 0.10 },
    },
  });
  y = getLastTableY() + 3;

  const attributions = snapshot.references.map((r) => r.attribution);
  if (mapAssets.stateBoundariesIncluded || mapAssets.municipalBoundariesIncluded || includeNationalLocator) {
    attributions.push(
      `Límites político-administrativos: ${mapAssets.marcoGeoestadisticoSource}.`
    );
  }
  if (mapAssets.basemapIncluded && mapAssets.basemapAttribution) {
    attributions.push(`Atribución del mapa base: ${mapAssets.basemapAttribution}.`);
  }
  addParagraph(`Atribuciones cartográficas: ${attributions.join(' ')}`, 7.2, [75, 93, 81]);

  // =========================================================================
  // 9. CONSISTENT HEADER/FOOTER & PAGE NUMBERING ON EVERY PAGE
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    // Subtle running header on pages 2..N
    if (p > 1) {
      doc.setDrawColor(214, 223, 216);
      doc.setLineWidth(0.2);
      doc.line(margin, 12.5, pageW - margin, 12.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(108, 125, 114);
      doc.text(
        `${effectiveTitle.slice(0, 72)} — ${effectiveAoiName.slice(0, 36)}`,
        margin,
        10.5
      );
      doc.text(snapshot.seriesOrVersionLabel, pageW - margin, 10.5, {
        align: 'right',
      });
    }

    // Running footer on ALL pages
    doc.setDrawColor(214, 223, 216);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 11.5, pageW - margin, pageH - 11.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(27, 67, 50);
    doc.text('GeoCOVER', margin, pageH - 7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(108, 125, 114);
    doc.text(
      ` · Vegetación, uso del suelo y cobertura terrestre (${elaborationDateLabel})`,
      margin + 15,
      pageH - 7.5
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 7.5, {
      align: 'right',
    });
  }

  checkAborted(signal);
  onProgress?.('Empaquetando archivo PDF final…', 99);
  const pdfArrayBuffer = doc.output('arraybuffer');
  const pdfBlob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
  const filename = buildAoiReportFilename(
    effectiveAoiName,
    snapshot.datasetFilenameTag,
    now
  );

  onProgress?.('Informe PDF listo.', 100);

  return {
    pdfBlob,
    filename,
    pageCount: totalPages,
    mapAssets,
    interpretation,
    generatedAtIso: now.toISOString(),
  };
}
