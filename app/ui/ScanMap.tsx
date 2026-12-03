"use client";

import { geoNaturalEarth1, geoPath, type GeoPermissibleObjects } from "d3-geo";
import { select } from "d3-selection";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import countries from "i18n-iso-countries";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { Icon } from "./common";

export type MapPoint = {
  lat: number;
  lon: number;
  country: string;
  region: string;
  city: string;
  count: number;
};
export type MapData = {
  countries: { key: string; count: number }[];
  points: MapPoint[];
  located: number;
};

type Country = Feature<Geometry, { name: string }> & { alpha2: string | null };
type Mode = "cities" | "countries";
type Hover = { x: number; y: number; title: string; lines: string[] } | null;

const nf = new Intl.NumberFormat();
const REGION_NAMES = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(undefined, { type: "region" }) : null;
const countryName = (code: string, fallback = code) => {
  try {
    return REGION_NAMES?.of(code) ?? fallback;
  } catch {
    return fallback;
  }
};
const place = (p: MapPoint) =>
  [p.city, p.region].filter((s) => s && s !== "Unknown").join(", ") || (p.country !== "Unknown" ? countryName(p.country) : "Unknown location");

/** Sequential single-hue ramp (light → dark in light mode; dim → bright in dark mode). Index 0 = no scans. */
const STEPS = [
  "fill-zinc-200/70 dark:fill-zinc-800/80",
  "fill-indigo-100 dark:fill-indigo-950",
  "fill-indigo-200 dark:fill-indigo-900",
  "fill-indigo-300 dark:fill-indigo-700",
  "fill-indigo-500 dark:fill-indigo-500",
  "fill-indigo-700 dark:fill-indigo-300",
];
const SWATCH = [
  "bg-indigo-100 dark:bg-indigo-950",
  "bg-indigo-200 dark:bg-indigo-900",
  "bg-indigo-300 dark:bg-indigo-700",
  "bg-indigo-500 dark:bg-indigo-500",
  "bg-indigo-700 dark:bg-indigo-300",
];

/** 5 classes on a square-root scale so a few large countries don't wash everything else out. */
function classBreaks(max: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < 5; i++) out.push(Math.max(i, Math.ceil(max * (i / 5) ** 2)));
  return [...new Set(out)];
}
const stepFor = (count: number, breaks: number[]) => (count <= 0 ? 0 : 1 + breaks.filter((b) => count >= b).length);

/* ------------------------------------------------------------------ World shapes (lazy) */

let worldPromise: Promise<Country[]> | null = null;
function loadWorld() {
  return (worldPromise ??= import("world-atlas/countries-50m.json").then((m) => {
    const topo = (m.default ?? m) as unknown as Topology<{
      countries: GeometryCollection<{ name: string }>;
    }>;
    const fc = feature(topo, topo.objects.countries) as FeatureCollection<Geometry, { name: string }>;
    return fc.features
      .filter((f) => f.id !== "010") // Antarctica: lots of space, no scans
      .map((f) => ({
        ...f,
        alpha2: f.id != null ? (countries.numericToAlpha2(String(f.id)) ?? null) : null,
      }));
  }));
}

/* ------------------------------------------------------------------ Component */

export default function ScanMap({ data, total, nouns = ["scan", "scans"] }: { data: MapData; total: number; nouns?: [string, string] }) {
  const noun = nouns[1];
  const one = nouns[0];
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [world, setWorld] = useState<Country[] | null>(null);
  const [width, setWidth] = useState(0);
  const [k, setK] = useState(1);
  const [mode, setMode] = useState<Mode>("cities");
  const [hover, setHover] = useState<Hover>(null);

  useEffect(() => {
    let live = true;
    loadWorld().then(
      (w) => live && setWorld(w),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    if (!world || !width) return null;
    const fc = {
      type: "FeatureCollection",
      features: world,
    } as GeoPermissibleObjects;
    const projection = geoNaturalEarth1().fitWidth(width, fc);
    const path = geoPath(projection);
    const height = Math.ceil(path.bounds(fc)[1][1]);
    return { projection, path, height };
  }, [world, width]);

  // Zoom & pan: drag to pan, Ctrl/⌘ + wheel or the buttons to zoom, two fingers on touch (one finger still scrolls the page).
  useEffect(() => {
    if (!geo || !svg.current) return;
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 16])
      .translateExtent([
        [0, 0],
        [width, geo.height],
      ])
      .filter((e: Event) => {
        if (e.type === "wheel") return (e as WheelEvent).ctrlKey || (e as WheelEvent).metaKey;
        if (e.type === "touchstart") return (e as TouchEvent).touches.length >= 2;
        return !(e as MouseEvent).button;
      })
      .on("zoom", (e) => {
        layer.current?.setAttribute("transform", e.transform.toString());
        setK(e.transform.k);
        setHover(null);
      });
    const sel = select(svg.current);
    sel.call(z);
    zoomRef.current = z;
    return () => {
      sel.on(".zoom", null);
    };
  }, [geo, width]);

  const by = (f: number) => svg.current && zoomRef.current?.scaleBy(select(svg.current), f);
  const reset = () => svg.current && zoomRef.current?.transform(select(svg.current), zoomIdentity);

  const countryCounts = useMemo(() => new Map(data.countries.map((c) => [c.key, c.count])), [data.countries]);
  const maxCountry = Math.max(0, ...data.countries.filter((c) => c.key !== "Unknown").map((c) => c.count));
  const breaks = useMemo(() => classBreaks(Math.max(1, maxCountry)), [maxCountry]);
  const maxPoint = Math.max(1, ...data.points.map((p) => p.count));
  // Bubbles shrink on narrow maps so they don't swallow whole continents on a phone.
  const sizeFactor = Math.min(1, Math.max(0.45, width / 800));
  const radius = (n: number) => (3 + 17 * Math.sqrt(n / maxPoint)) * sizeFactor;

  /** Frame every located scan (cities) or every country with scans. */
  const focus = () => {
    if (!geo || !svg.current || !zoomRef.current) return;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    const grow = (x: number, y: number) => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    };
    if (mode === "cities") {
      for (const p of data.points) {
        const xy = geo.projection([p.lon, p.lat]);
        if (xy) grow(xy[0], xy[1]);
      }
    } else {
      for (const c of world ?? []) {
        if (!c.alpha2 || !countryCounts.get(c.alpha2)) continue;
        const [[a, b], [cx, d]] = geo.path.bounds(c);
        grow(a, b);
        grow(cx, d);
      }
    }
    if (!Number.isFinite(x0)) return;
    const pad = 40;
    const k = Math.min(16, Math.max(1, 0.9 / Math.max((x1 - x0 + pad) / width, (y1 - y0 + pad) / geo.height)));
    const t = zoomIdentity
      .translate(width / 2, geo.height / 2)
      .scale(k)
      .translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    zoomRef.current.transform(select(svg.current), t);
  };

  const hoverAt = (e: React.MouseEvent, title: string, lines: string[]) => {
    const r = wrap.current!.getBoundingClientRect();
    setHover({ x: e.clientX - r.left, y: e.clientY - r.top, title, lines });
  };
  const pct = (n: number) => (total ? `${((n / total) * 100).toFixed(n / total < 0.01 ? 1 : 0)}% of ${noun}` : "");
  const unlocated = total - (mode === "cities" ? data.located : data.countries.filter((c) => c.key !== "Unknown").reduce((n, c) => n + c.count, 0));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-0.5 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900" role="tablist" aria-label="Map view">
          {(["cities", "countries"] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => {
                setMode(m);
                setHover(null);
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                mode === m ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <Legend mode={mode} breaks={breaks} maxCountry={maxCountry} maxPoint={maxPoint} radius={radius} />
      </div>

      <div ref={wrap} className="relative overflow-hidden rounded-xl border border-zinc-100 bg-sky-50/40 dark:border-zinc-800 dark:bg-zinc-900/40">
        {!geo ? (
          <div className="aspect-[2/1] w-full animate-pulse bg-zinc-100 dark:bg-zinc-900" />
        ) : (
          <svg
            ref={svg}
            width={width}
            height={geo.height}
            className="block cursor-grab touch-pan-y select-none active:cursor-grabbing"
            role="img"
            aria-label={`Map of scan locations: ${data.countries
              .slice(0, 10)
              .map((c) => `${c.key === "Unknown" ? "Unknown" : countryName(c.key)} ${c.count}`)
              .join(", ")}`}
            onMouseLeave={() => setHover(null)}
          >
            <g ref={layer}>
              <Countries
                world={world!}
                d={geo.path}
                mode={mode}
                counts={countryCounts}
                breaks={breaks}
                onHover={(e, c) => {
                  const n = (c.alpha2 && countryCounts.get(c.alpha2)) || 0;
                  hoverAt(e, c.alpha2 ? countryName(c.alpha2, c.properties.name) : c.properties.name, [
                    `${nf.format(n)} ${n === 1 ? one : noun}`,
                    ...(n ? [pct(n)] : []),
                  ]);
                }}
              />
              {mode === "cities" &&
                [...data.points]
                  .sort((a, b) => b.count - a.count) // big first, so small bubbles stay on top and hoverable
                  .map((p) => {
                    const xy = geo.projection([p.lon, p.lat]);
                    if (!xy) return null;
                    return (
                      <circle
                        key={`${p.lat},${p.lon},${p.city}`}
                        cx={xy[0]}
                        cy={xy[1]}
                        r={radius(p.count) / Math.sqrt(k)}
                        strokeWidth={1.5 / k}
                        className="fill-indigo-500/70 stroke-white hover:fill-indigo-600 dark:stroke-zinc-950 dark:hover:fill-indigo-400"
                        onMouseMove={(e) =>
                          hoverAt(
                            e,
                            place(p),
                            [
                              p.country !== "Unknown" ? countryName(p.country) : "",
                              `${nf.format(p.count)} ${p.count === 1 ? one : noun}`,
                              pct(p.count),
                            ].filter(Boolean),
                          )
                        }
                      />
                    );
                  })}
            </g>
          </svg>
        )}

        {hover && (
          <div
            className="pointer-events-none absolute z-10 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs whitespace-nowrap shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
            style={{
              left: hover.x,
              top: hover.y,
              transform: `translate(${hover.x > width - 180 ? "calc(-100% - 12px)" : "12px"}, -50%)`,
            }}
          >
            <p className="font-medium">{hover.title}</p>
            {hover.lines.map((l) => (
              <p key={l} className="text-zinc-500">
                {l}
              </p>
            ))}
          </div>
        )}

        {geo && (
          <div className="absolute right-2 bottom-2 flex flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white/90 shadow-sm backdrop-blur dark:border-zinc-700 dark:bg-zinc-900/90">
            <MapButton label="Zoom to scans" onClick={focus}>
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M12 12h.01" />
              </svg>
            </MapButton>
            <MapButton label="Zoom in" onClick={() => by(1.6)}>
              <Icon name="plus" className="h-4 w-4" />
            </MapButton>
            <MapButton label="Zoom out" onClick={() => by(1 / 1.6)}>
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
                <path d="M5 12h14" />
              </svg>
            </MapButton>
            <MapButton label="Reset view" onClick={reset} disabled={k === 1}>
              <Icon name="retry" className="h-3.5 w-3.5" />
            </MapButton>
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-zinc-500">
        <span>Drag to pan · Ctrl/⌘ + scroll or the buttons to zoom · pinch on touch screens</span>
        {unlocated > 0 && (
          <span>
            {nf.format(unlocated)} {unlocated === 1 ? one : noun} without a {mode === "cities" ? "city" : "country"} location not shown
          </span>
        )}
      </div>
    </div>
  );
}

/** Country shapes are memoised so zooming (which re-renders bubbles for their size) doesn't re-render ~240 paths. */
const Countries = memo(function Countries({
  world,
  d,
  mode,
  counts,
  breaks,
  onHover,
}: {
  world: Country[];
  d: (o: GeoPermissibleObjects) => string | null;
  mode: Mode;
  counts: Map<string, number>;
  breaks: number[];
  onHover: (e: React.MouseEvent, c: Country) => void;
}) {
  return (
    <>
      {world.map((c, i) => {
        const n = (c.alpha2 && counts.get(c.alpha2)) || 0;
        const fill = mode === "countries" ? STEPS[stepFor(n, breaks)] : n ? "fill-zinc-300/80 dark:fill-zinc-700" : STEPS[0];
        return (
          <path
            key={`${c.id ?? "x"}-${i}`}
            d={d(c) ?? undefined}
            className={`${fill} stroke-white transition-colors hover:brightness-95 dark:stroke-zinc-950`}
            strokeWidth={0.5}
            vectorEffect="non-scaling-stroke"
            onMouseMove={mode === "countries" ? (e) => onHover(e, c) : undefined}
          />
        );
      })}
    </>
  );
});

function MapButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="grid h-8 w-8 place-items-center border-b border-zinc-200 text-zinc-600 transition last:border-b-0 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
    >
      {children}
    </button>
  );
}

function Legend({
  mode,
  breaks,
  maxCountry,
  maxPoint,
  radius,
}: {
  mode: Mode;
  breaks: number[];
  maxCountry: number;
  maxPoint: number;
  radius: (n: number) => number;
}) {
  if (mode === "countries") {
    if (!maxCountry) return null;
    const edges = [1, ...breaks];
    const labels = edges.map((lo, i) => {
      const hi = i + 1 < edges.length ? edges[i + 1] - 1 : maxCountry;
      return hi > lo ? `${nf.format(lo)}–${nf.format(hi)}` : nf.format(lo);
    });
    return (
      <div className="flex items-center gap-2 text-[11px] text-zinc-500">
        <span>Scans</span>
        <div className="flex gap-0.5">
          {labels.map((l, i) => (
            <div key={l} className="flex flex-col items-center gap-0.5">
              <span className={`h-2.5 w-9 rounded-sm ${SWATCH[i]}`} />
              <span className="tabular-nums">{l}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  const refs = [...new Set([1, Math.max(1, Math.round(maxPoint / 4)), maxPoint])];
  return (
    <div className="flex items-end gap-3 text-[11px] text-zinc-500">
      <span className="pb-0.5">Per place</span>
      {refs.map((n) => {
        const r = radius(n);
        return (
          <span key={n} className="flex flex-col items-center gap-0.5">
            <svg width={r * 2 + 2} height={r * 2 + 2} aria-hidden>
              <circle cx={r + 1} cy={r + 1} r={r} className="fill-indigo-500/70 stroke-white dark:stroke-zinc-950" strokeWidth={1.5} />
            </svg>
            <span className="tabular-nums">{nf.format(n)}</span>
          </span>
        );
      })}
    </div>
  );
}
