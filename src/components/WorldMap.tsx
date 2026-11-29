import { useEffect, useMemo, useRef } from "react";
import { geoEqualEarth, geoPath, geoGraticule10, geoCentroid } from "d3-geo";
import { select } from "d3-selection";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import "d3-transition";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Feature, Geometry, Polygon, MultiPolygon } from "geojson";

export interface UnitProps { u: string; n: string; e?: string; o?: string }
type UnitFeature = Feature<Geometry, UnitProps>;

export interface Marker { id: string; coord: [number, number]; className?: string; title?: string }
/** A labelled point: "capital" draws a star, "city" a numbered dot (rank), default a plain dot. */
export interface Pin { coord: [number, number]; label?: string; kind?: "capital" | "city"; rank?: number; className?: string }

const STAR = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 3.4 : 8, a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(r * Math.cos(a)).toFixed(2)},${(r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
})();

interface Props {
  world: Topology;
  unitClass?: (p: UnitProps) => string | undefined;
  markers?: Marker[];
  pins?: Pin[];
  onUnitClick?: (p: UnitProps) => void;
  onMarkerClick?: (id: string) => void;
  /** Zoom to these unit ids (animated) whenever focusKey changes. Empty = whole world. */
  focusUnits?: string[];
  focusKey?: string;
  /** Extra context around the focus, as a multiple of its size. */
  focusPad?: number;
  /** Animate focus changes (false = jump straight there; used while studying). */
  animateFocus?: boolean;
  showTitles?: boolean;
  interactive?: boolean;
  className?: string;
}

const W = 960, H = 500;

/** Honour the OS "reduce motion" setting: jump instead of animating zooms. */
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const dur = (ms: number) => (reducedMotion() ? 0 : ms);

export function WorldMap({
  world, unitClass, markers = [], pins = [], onUnitClick, onMarkerClick, focusUnits, focusKey, focusPad = 1.2, animateFocus = true,
  showTitles, interactive = true, className = "",
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const kRef = useRef(1);

  const { features, path, projection, byUnit } = useMemo(() => {
    const obj = world.objects.units as GeometryCollection<UnitProps>;
    const fc = feature(world, obj) as unknown as { features: UnitFeature[] };
    const projection = geoEqualEarth().fitExtent([[2, 2], [W - 2, H - 2]], { type: "Sphere" });
    const path = geoPath(projection);
    const byUnit = new Map(fc.features.map((f) => [f.properties.u, f]));
    return { features: fc.features, path, projection, byUnit };
  }, [world]);

  const paths = useMemo(() => features.map((f) => ({ f, d: path(f) ?? "" })), [features, path]);
  const sphere = useMemo(() => path({ type: "Sphere" }) ?? "", [path]);
  const graticule = useMemo(() => path(geoGraticule10()) ?? "", [path]);

  // Markers and pins keep a constant on-screen size while zooming.
  const applyScale = (k: number) => {
    kRef.current = k;
    const g = gRef.current;
    if (!g) return;
    g.querySelectorAll<SVGCircleElement>("circle[data-r]").forEach((c) => c.setAttribute("r", String(Number(c.dataset.r) / k)));
    // Pins are drawn in screen pixels inside a group that undoes the zoom scale.
    const pinEls = [...g.querySelectorAll<SVGGElement>("g[data-pin]")];
    pinEls.forEach((el) => el.setAttribute("transform", `translate(${el.dataset.x} ${el.dataset.y}) scale(${1 / k})`));
    // Hide labels that would overlap a more important one (capital, then larger cities).
    type R = { x0: number; y0: number; x1: number; y1: number };
    const placed: R[] = [];
    const hit = (a: R, b: R) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
    for (const el of pinEls.sort((a, b) => Number(a.dataset.prio) - Number(b.dataset.prio))) {
      const sx = Number(el.dataset.x) * k, sy = Number(el.dataset.y) * k;
      placed.push({ x0: sx - 7, y0: sy - 7, x1: sx + 7, y1: sy + 7 }); // the marker itself
      const label = el.querySelector("text:last-of-type") as SVGTextElement | null;
      if (!label || label.dataset.label === undefined) continue;
      const b = label.getBBox();
      const r = { x0: sx + b.x - 2, y0: sy + b.y - 1, x1: sx + b.x + b.width + 2, y1: sy + b.y + b.height + 1 };
      const clash = placed.slice(0, -1).some((q) => hit(q, r));
      label.style.visibility = clash ? "hidden" : "visible";
      if (!clash) placed.push(r);
    }
    g.querySelectorAll<SVGTextElement>("text[data-fs]").forEach((t) => {
      t.setAttribute("font-size", String(Number(t.dataset.fs) / k));
      t.setAttribute("dy", String(-9 / k));
    });
  };

  useEffect(() => {
    const svg = svgRef.current!;
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 120])
      // A little slack around the edges so the map can be nudged even when fully zoomed out.
      .translateExtent([[-W * 0.2, -H * 0.2], [W * 1.2, H * 1.2]])
      .clickDistance(5)
      .filter((ev: Event) => interactive && (!(ev as MouseEvent).button || ev.type === "wheel"))
      .on("zoom", (ev: { transform: ZoomTransform }) => {
        gRef.current?.setAttribute("transform", ev.transform.toString());
        applyScale(ev.transform.k);
      });
    zoomRef.current = z;
    select(svg).call(z).on("dblclick.zoom", null);
    return () => { select(svg).on(".zoom", null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  // Re-apply marker sizes after React re-renders them.
  useEffect(() => applyScale(kRef.current));

  // Animated zoom to focus
  useEffect(() => {
    const svg = svgRef.current, z = zoomRef.current;
    if (!svg || !z) return;
    let t = zoomIdentity;
    if (focusUnits?.length) {
      const b = focusBounds(focusUnits.map((u) => byUnit.get(u)).filter(Boolean) as UnitFeature[], path, projection);
      if (b) {
        const [[x0, y0], [x1, y1]] = b;
        const minSpan = 26; // px at k=1: keeps microstates in context
        const bw = Math.max(x1 - x0, minSpan), bh = Math.max(y1 - y0, minSpan);
        const pw = bw * (1 + focusPad * 2), ph = bh * (1 + focusPad * 2);
        const k = Math.min(120, Math.max(1, Math.min(W / pw, H / ph)));
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        t = zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-cx, -cy);
      }
    }
    select(svg).transition().duration(animateFocus ? dur(750) : 0).call(z.transform as never, t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const zoomBy = (f: number) => {
    const svg = svgRef.current, z = zoomRef.current;
    if (svg && z) select(svg).transition().duration(dur(250)).call(z.scaleBy as never, f);
  };
  const reset = () => {
    const svg = svgRef.current, z = zoomRef.current;
    if (svg && z) select(svg).transition().duration(dur(500)).call(z.transform as never, zoomIdentity);
  };

  return (
    <div className={`relative ${className}`}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className={`map-svg block h-full w-full rounded-xl select-none ${interactive ? "cursor-grab active:cursor-grabbing" : ""}`} role="img" aria-label="World map">
        <g ref={gRef}>
          <path d={sphere} className="fill-ocean dark:fill-ocean-dark" />
          <path d={graticule} className="map-graticule" />
          {paths.map(({ f, d }) => {
            const cls = unitClass?.(f.properties) ?? "";
            return (
              <path
                key={f.properties.u}
                data-u={f.properties.u}
                d={d}
                className={`map-land ${onUnitClick ? "clickable" : ""} ${cls}`}
                onClick={onUnitClick ? () => onUnitClick(f.properties) : undefined}
              >
                {showTitles && <title>{f.properties.n}</title>}
              </path>
            );
          })}
          {markers.map((m) => {
            const p = projection(m.coord);
            if (!p) return null;
            return (
              <circle
                key={m.id}
                data-m={m.id}
                cx={p[0]}
                cy={p[1]}
                data-r={5}
                r={5}
                className={`map-marker ${m.className ?? ""}`}
                onClick={onMarkerClick ? (e) => { e.stopPropagation(); onMarkerClick(m.id); } : undefined}
              >
                {m.title && <title>{m.title}</title>}
              </circle>
            );
          })}
          {/* Cities first so the capital star draws on top */}
          {[...pins].sort((a, b) => Number(a.kind === "capital") - Number(b.kind === "capital")).map((pin, i) => {
            const p = projection(pin.coord);
            if (!p) return null;
            const halo = { paintOrder: "stroke", strokeWidth: 3, strokeLinejoin: "round" } as React.CSSProperties;
            return (
              <g key={i} data-pin data-x={p[0]} data-y={p[1]} data-prio={pin.kind === "capital" ? 0 : (pin.rank ?? 99)} transform={`translate(${p[0]} ${p[1]}) scale(${1 / kRef.current})`} className={`pointer-events-none ${pin.className ?? ""}`}>
                {pin.kind === "capital" ? (
                  <path d={STAR} fill="#dc2626" stroke="#fff" strokeWidth={1.4} strokeLinejoin="round" />
                ) : pin.kind === "city" ? (
                  <>
                    <circle r={6.5} className="fill-cyan-700 stroke-white dark:fill-cyan-500 dark:stroke-slate-900" strokeWidth={1.2} />
                    {pin.rank != null && <text y={2.6} textAnchor="middle" fontSize={8} className="fill-white font-bold">{pin.rank}</text>}
                  </>
                ) : (
                  <circle r={4} className="fill-slate-900 stroke-white dark:fill-white dark:stroke-slate-900" strokeWidth={1} />
                )}
                {pin.label && (
                  <text
                    data-label
                    x={pin.kind === "city" ? 9 : 0}
                    y={pin.kind === "city" ? 3.5 : -11}
                    textAnchor={pin.kind === "city" ? "start" : "middle"}
                    fontSize={pin.kind === "city" ? 10.5 : 12.5}
                    className={`${pin.kind === "city" ? "font-medium" : "font-bold"} fill-slate-900 stroke-white/90 dark:fill-white dark:stroke-slate-950/90`}
                    style={halo}
                  >
                    {pin.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {interactive && (
        <div className="pointer-events-none absolute bottom-2 left-2 hidden rounded-md sm:block bg-white/80 px-2 py-0.5 text-[11px] text-slate-500 dark:bg-slate-900/80 dark:text-slate-400">
          Scroll or pinch to zoom · drag to pan
        </div>
      )}
      {interactive && (
        <div className="absolute right-2 bottom-2 flex flex-col overflow-hidden rounded-lg border border-slate-300 bg-white/90 text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-200">
          <button className="h-8 w-8 text-lg hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => zoomBy(2)} aria-label="Zoom in">+</button>
          <button className="h-8 w-8 border-y border-slate-200 text-lg hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => zoomBy(0.5)} aria-label="Zoom out">−</button>
          <button className="h-8 w-8 text-xs hover:bg-slate-100 dark:hover:bg-slate-800" onClick={reset} aria-label="Reset zoom">⟲</button>
        </div>
      )}
    </div>
  );
}

/**
 * Projected bounds of the "main" part of some features. Countries like Fiji, Russia, the US
 * and Kiribati have far-flung pieces (some across the antimeridian), so we start from the
 * largest polygon and only add pieces that sit reasonably close to it.
 */
function focusBounds(
  feats: UnitFeature[],
  path: ReturnType<typeof geoPath>,
  projection: ReturnType<typeof geoEqualEarth>,
): [[number, number], [number, number]] | null {
  const polys: { b: [[number, number], [number, number]]; area: number }[] = [];
  for (const f of feats) {
    const g = f.geometry as Polygon | MultiPolygon;
    const list = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const coords of list) {
      const poly: Polygon = { type: "Polygon", coordinates: coords };
      const b = path.bounds(poly);
      if (!Number.isFinite(b[0][0])) continue;
      // A piece spanning most of the map is wrapping the antimeridian: use its centroid instead.
      if (b[1][0] - b[0][0] > W * 0.5) {
        const c = projection(geoCentroid(poly));
        if (c) polys.push({ b: [[c[0] - 2, c[1] - 2], [c[0] + 2, c[1] + 2]], area: 0 });
        continue;
      }
      polys.push({ b, area: path.area(poly) });
    }
  }
  if (!polys.length) return null;
  polys.sort((a, b) => b.area - a.area);
  const main = polys[0]!;
  const diag = Math.hypot(main.b[1][0] - main.b[0][0], main.b[1][1] - main.b[0][1]);
  const reach = diag * 1.5 + 25;
  const mc = [(main.b[0][0] + main.b[1][0]) / 2, (main.b[0][1] + main.b[1][1]) / 2];
  let [[x0, y0], [x1, y1]] = main.b;
  for (const p of polys.slice(1)) {
    const c = [(p.b[0][0] + p.b[1][0]) / 2, (p.b[0][1] + p.b[1][1]) / 2];
    if (Math.hypot(c[0]! - mc[0]!, c[1]! - mc[1]!) > reach) continue;
    x0 = Math.min(x0, p.b[0][0]); y0 = Math.min(y0, p.b[0][1]);
    x1 = Math.max(x1, p.b[1][0]); y1 = Math.max(y1, p.b[1][1]);
  }
  return [[x0, y0], [x1, y1]];
}
