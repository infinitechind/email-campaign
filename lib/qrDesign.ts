import QRCode from "qrcode";

/**
 * QR code design: module ("dot") shapes, finder-eye shapes, colors, quiet zone, centre logo, export size.
 * Pure + isomorphic (no DOM): used by the editor preview, thumbnails, downloads and the API validation.
 */

export const DOT_STYLES = ["square", "rounded", "dots", "classy", "diamond"] as const;
export const EYE_FRAMES = ["square", "rounded", "circle"] as const;
export const EYE_BALLS = ["square", "rounded", "circle"] as const;
export const SIZES = [256, 512, 1024, 2048, 4096] as const;
/** Largest logo (fraction of code width) that decoded with every style at every size we tested. */
export const MAX_LOGO_SIZE = 0.28;

export type DotStyle = (typeof DOT_STYLES)[number];
export type EyeFrame = (typeof EYE_FRAMES)[number];
export type EyeBall = (typeof EYE_BALLS)[number];

export type QrDesign = {
  fg: string; // #rrggbb
  bg: string; // #rrggbb or "transparent"
  eyeColor: string | null; // null = same as fg
  dots: DotStyle;
  eyeFrame: EyeFrame;
  eyeBall: EyeBall;
  margin: number; // quiet zone in modules, 0–8 (4 is the spec recommendation)
  size: number; // default PNG export size in px
  logoSize: number; // logo width as a fraction of the code width, 0.1–0.28 (bigger stops some scanners)
  logoClear: boolean; // remove dots behind the logo (recommended)
};

export const DEFAULT_DESIGN: QrDesign = {
  fg: "#18181b",
  bg: "#ffffff",
  eyeColor: null,
  dots: "square",
  eyeFrame: "square",
  eyeBall: "square",
  margin: 2,
  size: 1024,
  logoSize: 0.22,
  logoClear: true,
};

const HEX = /^#[0-9a-f]{6}$/i;
const oneOf = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === "string" && (list as readonly string[]).includes(v);
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/** Validate an untrusted (partial) design. Returns the clean fields, or an error message. */
export function cleanDesign(input: unknown): { ok: true; value: Partial<QrDesign> } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: true, value: {} };
  const b = input as Record<string, unknown>;
  const out: Partial<QrDesign> = {};
  if ("fg" in b) {
    if (typeof b.fg !== "string" || !HEX.test(b.fg)) return { ok: false, error: "Foreground color must be #rrggbb" };
    out.fg = b.fg.toLowerCase();
  }
  if ("bg" in b) {
    if (b.bg !== "transparent" && (typeof b.bg !== "string" || !HEX.test(b.bg))) return { ok: false, error: "Background must be #rrggbb or transparent" };
    out.bg = (b.bg as string).toLowerCase();
  }
  if ("eyeColor" in b) {
    if (b.eyeColor !== null && (typeof b.eyeColor !== "string" || !HEX.test(b.eyeColor))) return { ok: false, error: "Eye color must be #rrggbb" };
    out.eyeColor = b.eyeColor ? (b.eyeColor as string).toLowerCase() : null;
  }
  if ("dots" in b) {
    if (!oneOf(DOT_STYLES, b.dots)) return { ok: false, error: "Unknown dot style" };
    out.dots = b.dots;
  }
  if ("eyeFrame" in b) {
    if (!oneOf(EYE_FRAMES, b.eyeFrame)) return { ok: false, error: "Unknown eye frame style" };
    out.eyeFrame = b.eyeFrame;
  }
  if ("eyeBall" in b) {
    if (!oneOf(EYE_BALLS, b.eyeBall)) return { ok: false, error: "Unknown eye ball style" };
    out.eyeBall = b.eyeBall;
  }
  if ("margin" in b) {
    const m = num(b.margin, 0, 8);
    if (m === null) return { ok: false, error: "Margin must be a number" };
    out.margin = Math.round(m);
  }
  if ("size" in b) {
    if (!SIZES.includes(b.size as (typeof SIZES)[number])) return { ok: false, error: `Size must be one of ${SIZES.join(", ")}` };
    out.size = b.size as number;
  }
  if ("logoSize" in b) {
    const s = num(b.logoSize, 0.1, MAX_LOGO_SIZE);
    if (s === null) return { ok: false, error: "Logo size must be a number" };
    out.logoSize = Math.round(s * 100) / 100;
  }
  if ("logoClear" in b) out.logoClear = !!b.logoClear;
  return { ok: true, value: out };
}

export const withDefaults = (d: Partial<QrDesign> | undefined | null): QrDesign => ({ ...DEFAULT_DESIGN, ...(d ?? {}) });

/* ------------------------------------------------------------------ Geometry */

export type QrModel = {
  dim: number; // viewBox width/height in modules (incl. margin)
  bg: string;
  layers: { d: string; fill: string; rule: "nonzero" | "evenodd" }[];
  logo: { x: number; y: number; size: number } | null;
};

const f = (n: number) => +n.toFixed(3);

/** Rectangle with independently rounded corners (tl, tr, br, bl radii). */
function roundRect(x: number, y: number, w: number, h: number, [tl, tr, br, bl]: number[]) {
  return (
    `M${f(x + tl)} ${f(y)}H${f(x + w - tr)}` +
    (tr ? `A${tr} ${tr} 0 0 1 ${f(x + w)} ${f(y + tr)}` : "") +
    `V${f(y + h - br)}` +
    (br ? `A${br} ${br} 0 0 1 ${f(x + w - br)} ${f(y + h)}` : "") +
    `H${f(x + bl)}` +
    (bl ? `A${bl} ${bl} 0 0 1 ${f(x)} ${f(y + h - bl)}` : "") +
    `V${f(y + tl)}` +
    (tl ? `A${tl} ${tl} 0 0 1 ${f(x + tl)} ${f(y)}` : "") +
    "Z"
  );
}
const circle = (cx: number, cy: number, r: number) => `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${f(2 * r)} 0a${r} ${r} 0 1 0 ${f(-2 * r)} 0Z`;

function eyeFrame(x: number, y: number, style: EyeFrame) {
  // 7×7 ring, 1 module thick; inner hole drawn reversed via even-odd fill.
  if (style === "circle") return circle(x + 3.5, y + 3.5, 3.5) + circle(x + 3.5, y + 3.5, 2.5);
  const [ro, ri] = style === "rounded" ? [2.2, 1.3] : [0, 0];
  return roundRect(x, y, 7, 7, [ro, ro, ro, ro]) + roundRect(x + 1, y + 1, 5, 5, [ri, ri, ri, ri]);
}
function eyeBall(x: number, y: number, style: EyeBall, frame: EyeFrame) {
  if (style === "circle") return circle(x + 3.5, y + 3.5, 1.5);
  // A full 3×3 square's corners almost touch a circular frame, which blurs into one blob when printed small;
  // shrink it a little inside circles so scanners still see the 1:1:3:1:1 finder pattern.
  const s = frame === "circle" ? 2.5 : 3;
  const o = (7 - s) / 2;
  const r = style === "rounded" ? 0.9 * (s / 3) : 0;
  return roundRect(x + o, y + o, s, s, [r, r, r, r]);
}

/** Path for every module where `on(r, c)`, drawn in `style`, offset by `m` modules. */
function dotsPath(n: number, m: number, on: (r: number, c: number) => boolean, style: DotStyle): string {
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!on(r, c)) continue;
      const x = c + m;
      const y = r + m;
      const up = on(r - 1, c), down = on(r + 1, c), left = on(r, c - 1), right = on(r, c + 1);
      switch (style) {
        case "dots":
          d += circle(x + 0.5, y + 0.5, 0.45);
          break;
        case "diamond":
          d += `M${f(x + 0.5)} ${f(y - 0.02)}L${f(x + 1.02)} ${f(y + 0.5)}L${f(x + 0.5)} ${f(y + 1.02)}L${f(x - 0.02)} ${f(y + 0.5)}Z`;
          break;
        case "rounded": {
          // Corners round off only where the module has no neighbour, so runs merge into smooth shapes.
          const R = 0.5;
          d += roundRect(x, y, 1, 1, [!up && !left ? R : 0, !up && !right ? R : 0, !down && !right ? R : 0, !down && !left ? R : 0]);
          break;
        }
        case "classy": {
          const R = 0.55;
          d += roundRect(x, y, 1, 1, [!up && !left ? R : 0, 0, !down && !right ? R : 0, 0]);
          break;
        }
        default:
          d += `M${x} ${y}h1v1h-1Z`;
      }
    }
  }
  return d;
}

/** A fixed 6×6 sample of modules (runs, corners and singles) for the dot-style picker. */
const SAMPLE = ["110101", "100111", "011100", "010011", "111010", "001011"];
export function dotSample(style: DotStyle): string {
  return dotsPath(6, 0, (r, c) => SAMPLE[r]?.[c] === "1", style);
}

/**
 * Build the vector model for `text`. Logos force error-correction level H (30% recoverable),
 * which is what lets a centre image cover part of the code and still scan.
 */
export function buildQr(text: string, design: QrDesign, hasLogo: boolean): QrModel {
  const qr = QRCode.create(text, { errorCorrectionLevel: hasLogo ? "H" : "M" });
  const n = qr.modules.size;
  const m = design.margin;
  const dark = (r: number, c: number) => r >= 0 && c >= 0 && r < n && c < n && !!qr.modules.get(r, c);
  const inEye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);

  // Logo box (in module coords), snapped so it's centred; dots under it are optionally cleared.
  let logo: QrModel["logo"] = null;
  let cleared: (r: number, c: number) => boolean = () => false;
  if (hasLogo) {
    const size = Math.max(3, n * design.logoSize);
    const start = (n - size) / 2;
    logo = { x: f(start + m), y: f(start + m), size: f(size) };
    if (design.logoClear) {
      const pad = 0.6;
      cleared = (r, c) => r + 1 > start - pad && r < start + size + pad && c + 1 > start - pad && c < start + size + pad;
    }
  }

  const keep = (r: number, c: number) => dark(r, c) && !inEye(r, c) && !cleared(r, c);
  const d = dotsPath(n, m, keep, design.dots);

  let eyes = "";
  for (const [r, c] of [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ]) {
    eyes += eyeFrame(c + m, r + m, design.eyeFrame) + eyeBall(c + m, r + m, design.eyeBall, design.eyeFrame);
  }

  return {
    dim: n + 2 * m,
    bg: design.bg,
    layers: [
      { d, fill: design.fg, rule: "nonzero" }, // dots may touch/overlap slightly — never punch holes
      { d: eyes, fill: design.eyeColor ?? design.fg, rule: "evenodd" }, // rings: inner square is a hole
    ],
    logo,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** Standalone SVG document. `logoHref` must be a data: URL so the file is self-contained. */
export function toSvgString(model: QrModel, logoHref: string | null, px?: number): string {
  const { dim, bg, layers, logo } = model;
  const size = px ? ` width="${px}" height="${px}"` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${dim} ${dim}"${size} shape-rendering="geometricPrecision">` +
    (bg !== "transparent" ? `<rect width="${dim}" height="${dim}" fill="${esc(bg)}"/>` : "") +
    layers.map((l) => (l.d ? `<path d="${l.d}" fill="${esc(l.fill)}" fill-rule="${l.rule}"/>` : "")).join("") +
    (logo && logoHref
      ? `<image x="${logo.x}" y="${logo.y}" width="${logo.size}" height="${logo.size}" href="${esc(logoHref)}" xlink:href="${esc(logoHref)}" preserveAspectRatio="xMidYMid meet"/>`
      : "") +
    `</svg>`
  );
}
