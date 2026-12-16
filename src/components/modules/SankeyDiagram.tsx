import { useMemo, useState } from 'react';
import type { CommonClassDef, TransitionFlow } from '../../types/analysis';
import { formatMetricNumber } from '../../utils/coordinates';

interface SankeyDiagramProps {
  classes: CommonClassDef[];
  flows: TransitionFlow[];
  t1Label: string;
  t2Label: string;
}

interface PositionedNode {
  code: number;
  nameEs: string;
  color: string;
  totalHa: number;
  y: number;
  height: number;
}

interface PositionedLink {
  flow: TransitionFlow;
  path: string;
  thickness: number;
  key: string;
}

function truncateLabel(text: string, maxLen = 15): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

export function SankeyDiagram({
  classes,
  flows,
  t1Label,
  t2Label,
}: SankeyDiagramProps) {
  const [onlyTransitions, setOnlyTransitions] = useState(true);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const visibleFlows = useMemo(() => {
    const filtered = onlyTransitions
      ? flows.filter((f) => !f.isPersistence && f.areaHa > 0)
      : flows.filter((f) => f.areaHa > 0);
    return [...filtered].sort((a, b) => b.areaHa - a.areaHa);
  }, [flows, onlyTransitions]);

  const { leftNodes, rightNodes, links, svgHeight } = useMemo(() => {
    const W = 280;
    const NODE_W = 12;
    const LEFT_X = 88;
    const RIGHT_X = W - 88 - NODE_W;
    const TOP_PAD = 22;
    const BOT_PAD = 12;
    const NODE_GAP = 7;

    if (visibleFlows.length === 0) {
      return {
        leftNodes: [] as PositionedNode[],
        rightNodes: [] as PositionedNode[],
        links: [] as PositionedLink[],
        svgHeight: 160,
      };
    }

    const classByCode = new Map(classes.map((c) => [c.code, c]));
    const leftTotals = new Map<number, number>();
    const rightTotals = new Map<number, number>();

    for (const f of visibleFlows) {
      leftTotals.set(f.fromCode, (leftTotals.get(f.fromCode) ?? 0) + f.areaHa);
      rightTotals.set(f.toCode, (rightTotals.get(f.toCode) ?? 0) + f.areaHa);
    }

    const leftOrder = Array.from(leftTotals.entries()).sort((a, b) => b[1] - a[1]);
    const rightOrder = Array.from(rightTotals.entries()).sort((a, b) => b[1] - a[1]);

    const totalFlowHa = visibleFlows.reduce((acc, f) => acc + f.areaHa, 0);
    const maxNodeCount = Math.max(leftOrder.length, rightOrder.length);
    const drawableH = Math.max(175, maxNodeCount * 28);
    const height = TOP_PAD + drawableH + BOT_PAD;

    const scaleLeft =
      totalFlowHa > 0
        ? (drawableH - Math.max(0, leftOrder.length - 1) * NODE_GAP) / totalFlowHa
        : 1;
    const scaleRight =
      totalFlowHa > 0
        ? (drawableH - Math.max(0, rightOrder.length - 1) * NODE_GAP) / totalFlowHa
        : 1;
    const scale = Math.min(scaleLeft, scaleRight);

    const buildColumn = (entries: Array<[number, number]>): PositionedNode[] => {
      let cursorY = TOP_PAD;
      return entries.map(([code, ha]) => {
        const cls = classByCode.get(code);
        const h = Math.max(5, ha * scale);
        const node: PositionedNode = {
          code,
          nameEs: cls?.nameEs ?? `Clase ${code}`,
          color: cls?.color ?? '#6C7D72',
          totalHa: ha,
          y: cursorY,
          height: h,
        };
        cursorY += h + NODE_GAP;
        return node;
      });
    };

    const lNodes = buildColumn(leftOrder);
    const rNodes = buildColumn(rightOrder);

    const leftCursor = new Map<number, number>();
    lNodes.forEach((n) => leftCursor.set(n.code, n.y));
    const rightCursor = new Map<number, number>();
    rNodes.forEach((n) => rightCursor.set(n.code, n.y));

    const lNodeMap = new Map(lNodes.map((n) => [n.code, n]));
    const rNodeMap = new Map(rNodes.map((n) => [n.code, n]));

    const builtLinks: PositionedLink[] = [];
    for (const f of visibleFlows) {
      const ln = lNodeMap.get(f.fromCode);
      const rn = rNodeMap.get(f.toCode);
      if (!ln || !rn) continue;

      const rawThick = f.areaHa * scale;
      const thick = Math.max(1.2, Math.min(rawThick, ln.height, rn.height));

      const y0Top = leftCursor.get(f.fromCode) ?? ln.y;
      const y1Top = rightCursor.get(f.toCode) ?? rn.y;
      const y0 = Math.min(ln.y + ln.height - thick / 2, y0Top + thick / 2);
      const y1 = Math.min(rn.y + rn.height - thick / 2, y1Top + thick / 2);

      leftCursor.set(f.fromCode, y0Top + rawThick);
      rightCursor.set(f.toCode, y1Top + rawThick);

      const x0 = LEFT_X + NODE_W;
      const x1 = RIGHT_X;
      const cx = (x0 + x1) / 2;
      const path = `M ${x0} ${y0} C ${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;

      builtLinks.push({
        flow: f,
        path,
        thickness: thick,
        key: `${f.fromCode}->${f.toCode}`,
      });
    }

    return {
      leftNodes: lNodes,
      rightNodes: rNodes,
      links: builtLinks,
      svgHeight: Math.max(height, (lNodes[lNodes.length - 1]?.y ?? 0) + 24, (rNodes[rNodes.length - 1]?.y ?? 0) + 24),
    };
  }, [classes, visibleFlows]);

  const hoveredLink = useMemo(
    () => links.find((l) => l.key === hoveredKey) ?? null,
    [links, hoveredKey]
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#17231B]">
          Diagrama Sankey (T1 → T2)
        </span>
        <div className="flex border border-[#D6DFD8] bg-[#F4F6F4] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setOnlyTransitions(true)}
            className={`px-1.5 py-0.5 font-medium transition-colors ${
              onlyTransitions
                ? 'bg-white text-[#1B4332] shadow-2xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Solo cambios
          </button>
          <button
            type="button"
            onClick={() => setOnlyTransitions(false)}
            className={`px-1.5 py-0.5 font-medium transition-colors ${
              !onlyTransitions
                ? 'bg-white text-[#1B4332] shadow-2xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            Todo
          </button>
        </div>
      </div>

      {visibleFlows.length === 0 ? (
        <div className="border border-[#E5ECE7] bg-[#FAFBF9] p-3 text-[11px] text-[#4B5D51]">
          No se registraron transiciones de cambio entre T1 y T2 (100% de
          persistencia). Seleccione «Todo» para visualizar la persistencia.
        </div>
      ) : (
        <div className="border border-[#D6DFD8] bg-white p-2">
          <svg
            viewBox={`0 0 280 ${svgHeight}`}
            className="h-auto w-full select-none"
            role="img"
            aria-label={`Diagrama Sankey de transiciones entre ${t1Label} y ${t2Label}`}
          >
            {/* Column Headers */}
            <text
              x={88}
              y={12}
              textAnchor="start"
              fontSize={9}
              fontWeight={600}
              fill="#1B4332"
            >
              T1 · {truncateLabel(t1Label, 14)}
            </text>
            <text
              x={192}
              y={12}
              textAnchor="end"
              fontSize={9}
              fontWeight={600}
              fill="#7A542E"
            >
              T2 · {truncateLabel(t2Label, 14)}
            </text>

            {/* Flow ribbons */}
            {links.map((link) => {
              const isHovered = hoveredKey === link.key;
              const isDimmed = hoveredKey !== null && !isHovered;
              return (
                <path
                  key={link.key}
                  d={link.path}
                  fill="none"
                  stroke={link.flow.fromColor}
                  strokeWidth={link.thickness}
                  strokeOpacity={isHovered ? 0.85 : isDimmed ? 0.14 : 0.48}
                  className="cursor-pointer transition-opacity"
                  onMouseEnter={() => setHoveredKey(link.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                />
              );
            })}

            {/* Left T1 nodes */}
            {leftNodes.map((n) => (
              <g key={`l-${n.code}`}>
                <rect
                  x={88}
                  y={n.y}
                  width={12}
                  height={n.height}
                  fill={n.color}
                  stroke="#17231B"
                  strokeWidth={0.4}
                />
                <text
                  x={84}
                  y={n.y + n.height / 2 + 3}
                  textAnchor="end"
                  fontSize={8.5}
                  fill="#17231B"
                >
                  {truncateLabel(n.nameEs, 14)}
                </text>
              </g>
            ))}

            {/* Right T2 nodes */}
            {rightNodes.map((n) => (
              <g key={`r-${n.code}`}>
                <rect
                  x={180}
                  y={n.y}
                  width={12}
                  height={n.height}
                  fill={n.color}
                  stroke="#17231B"
                  strokeWidth={0.4}
                />
                <text
                  x={196}
                  y={n.y + n.height / 2 + 3}
                  textAnchor="start"
                  fontSize={8.5}
                  fill="#17231B"
                >
                  {truncateLabel(n.nameEs, 14)}
                </text>
              </g>
            ))}
          </svg>

          {/* Interactive hover readout */}
          <div className="mt-1.5 border-t border-[#EDF1EE] pt-1.5 text-[11px]">
            {hoveredLink ? (
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-semibold text-[#17231B]">
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 border border-[#17231B]/30"
                    style={{ backgroundColor: hoveredLink.flow.fromColor }}
                  />
                  <span className="truncate">{hoveredLink.flow.fromName}</span>
                  <span className="text-[#6C7D72]">→</span>
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 border border-[#17231B]/30"
                    style={{ backgroundColor: hoveredLink.flow.toColor }}
                  />
                  <span className="truncate">{hoveredLink.flow.toName}</span>
                </div>
                <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[#4B5D51]">
                  <span>
                    {formatMetricNumber(hoveredLink.flow.areaHa, 2)} ha (
                    {formatMetricNumber(hoveredLink.flow.areaSqKm, 3)} km²)
                  </span>
                  <span>
                    {hoveredLink.flow.pctOfValidIntersection.toFixed(2)}% área
                    común
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-[10px] text-[#6C7D72]">
                Pase el cursor sobre cualquier flujo del diagrama para inspeccionar
                la superficie exacta de la transformación.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
