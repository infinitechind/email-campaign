"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  buildQr,
  DOT_STYLES,
  dotSample,
  EYE_BALLS,
  EYE_FRAMES,
  MAX_LOGO_SIZE,
  SIZES,
  toSvgString,
  withDefaults,
  type DotStyle,
  type EyeBall,
  type EyeFrame,
  type QrDesign,
} from "@/lib/qrDesign";
import { QR_TYPES, staticPayload } from "@/lib/qrTypes";
import type { QrType } from "@/lib/db";
import { api, Button, Callout, Field, Icon, inputCls, json, Modal } from "./common";

export type Qr = {
  id: string;
  name: string;
  code: string;
  short_url: string;
  target_url: string;
  active: boolean;
  fg: string;
  bg: string;
  design: QrDesign;
  logo_url: string | null;
  encoded: string;
  type: QrType;
  content: Record<string, unknown> | null;
  utm: Record<string, string> | null;
  group: string | null;
  created_at: string;
  updated_at: string;
  scans?: number;
  unique?: number;
  scans_7d?: number;
  last_scan?: string | null;
};

/* ------------------------------------------------------------------ Rendering */

/**
 * Inline SVG (not an <img>), so a logo can be referenced by URL and loaded with the session cookie.
 * `crop` = [col, row, size] shows only that square of modules — used by the style pickers so shapes are legible.
 */
export function QrImage({
  text,
  design,
  logoHref,
  className = "",
  title,
  crop,
}: {
  text: string;
  design: QrDesign;
  logoHref: string | null;
  className?: string;
  title?: string;
  crop?: [number, number, number];
}) {
  const model = useMemo(() => {
    try {
      return buildQr(text, design, !!logoHref);
    } catch {
      return null;
    }
  }, [text, design, logoHref]);
  if (!model) return null;
  const vb = crop ? `${design.margin + crop[0] - 0.5} ${design.margin + crop[1] - 0.5} ${crop[2]} ${crop[2]}` : `0 0 ${model.dim} ${model.dim}`;
  return (
    <svg viewBox={vb} className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} shapeRendering="geometricPrecision">
      {model.bg !== "transparent" && <rect x={-1} y={-1} width={model.dim + 2} height={model.dim + 2} fill={model.bg} />}
      {model.layers.map((l, i) => l.d && <path key={i} d={l.d} fill={l.fill} fillRule={l.rule} />)}
      {model.logo && logoHref && !crop && (
        <image x={model.logo.x} y={model.logo.y} width={model.logo.size} height={model.logo.size} href={logoHref} preserveAspectRatio="xMidYMid meet" />
      )}
    </svg>
  );
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "qr";

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

/** Self-contained SVG (logo inlined as a data URL) at `px` size. */
async function svgFor(qr: Qr, px: number) {
  const logo = qr.logo_url ? await blobToDataUrl(await (await fetch(qr.logo_url)).blob()) : null;
  return toSvgString(buildQr(qr.encoded ?? qr.short_url, qr.design, !!logo), logo, px);
}

/** PNG bytes of a QR code at `px` (used by downloads and bulk ZIP export). */
export async function qrPng(qr: Qr, px: number): Promise<Blob> {
  const svg = await svgFor(qr, px);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = px;
    canvas.getContext("2d")!.drawImage(img, 0, 0, px, px);
    const png = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (!png) throw new Error("Could not render PNG");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadQr(qr: Qr, kind: "png" | "svg", px = qr.design.size) {
  const svg = await svgFor(qr, px);
  if (kind === "svg") return saveBlob(new Blob([svg], { type: "image/svg+xml" }), `qr-${slug(qr.name)}.svg`);

  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, px, px);
    const png = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (!png) throw new Error("Could not render PNG");
    saveBlob(png, `qr-${slug(qr.name)}-${px}px.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const printCm = (px: number) => ((px / 300) * 2.54).toFixed(1);

export function DownloadControls({ qr }: { qr: Qr }) {
  // Parent keys this by id + default size, so the picker resets when either changes.
  const [px, setPx] = useState<number>(qr.design.size);
  const [busy, setBusy] = useState<"png" | "svg" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (kind: "png" | "svg") => {
    setBusy(kind);
    setErr(null);
    try {
      await downloadQr(qr, kind, px);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-3 space-y-2">
      <select
        className={`${inputCls} py-1.5 text-xs`}
        value={px}
        onChange={(e) => setPx(Number(e.target.value))}
        aria-label="PNG size"
        title="PNG size — print size shown at 300 dpi"
      >
        {SIZES.map((s) => (
          <option key={s} value={s}>
            {s} px · {printCm(s)} cm
          </option>
        ))}
      </select>
      <div className="flex justify-center gap-2">
        <Button variant="secondary" icon="download" loading={busy === "png"} onClick={() => void run("png")}>
          PNG
        </Button>
        <Button variant="secondary" icon="download" loading={busy === "svg"} onClick={() => void run("svg")} title="Vector — sharp at any print size">
          SVG
        </Button>
      </div>
      {err && <p className="text-center text-xs text-rose-600">{err}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Editor */

/** Relative luminance-based contrast; transparent backgrounds are judged against white paper. */
function contrast(fg: string, bg: string) {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(fg);
  const b = lum(bg === "transparent" ? "#ffffff" : bg);
  return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), inverted: a > b };
}

/** Normalise any uploaded image (PNG/JPG/WebP/SVG/GIF) to a PNG data URL ≤ 512 px and ≤ ~300 KB. */
async function normaliseLogo(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (PNG, JPG, WebP or SVG)");
  if (file.size > 10 * 1024 * 1024) throw new Error("That image is over 10 MB");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error("That image couldn't be read");
    });
    const w0 = img.naturalWidth || 512;
    const h0 = img.naturalHeight || 512;
    for (const max of [512, 384, 256, 160]) {
      const scale = Math.min(1, max / Math.max(w0, h0));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w0 * scale));
      canvas.height = Math.max(1, Math.round(h0 * scale));
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/png");
      if (data.length * 0.75 < 290 * 1024) return data;
    }
    throw new Error("That image is too detailed — try a simpler logo");
  } finally {
    URL.revokeObjectURL(url);
  }
}

type LogoState = { mode: "keep" } | { mode: "new"; data: string } | { mode: "none" };

export function QrEditor({ initial, onClose, onSaved }: { initial: Qr | null; onClose: () => void; onSaved: (qr: Qr) => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [url, setUrl] = useState(initial?.target_url ?? "");
  const [design, setDesign] = useState<QrDesign>(() => withDefaults(initial?.design));
  const [logo, setLogo] = useState<LogoState>(initial?.logo_url ? { mode: "keep" } : { mode: "none" });
  const [type, setType] = useState<QrType>(initial?.type ?? "url");
  const [content, setContent] = useState<Record<string, unknown>>(initial?.content ?? {});
  const [utm, setUtm] = useState<Record<string, string>>(initial?.utm ?? {});
  const [utmOn, setUtmOn] = useState(!!initial?.utm);
  const [group, setGroup] = useState(initial?.group ?? "");
  const [logoErr, setLogoErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof QrDesign>(k: K, v: QrDesign[K]) => setDesign((d) => ({ ...d, [k]: v }));
  const logoHref = logo.mode === "new" ? logo.data : logo.mode === "keep" ? initial!.logo_url : null;
  // New codes don't have a short link yet; preview a same-length placeholder so the pattern density is realistic.
  const previewText = staticPayload(type, type === "wifi" ? content : null) ?? initial?.short_url ?? `${typeof window !== "undefined" ? window.location.origin : ""}/q/xxxxxxx`;
  const c = contrast(design.fg, design.bg);
  const eyeC = design.eyeColor ? contrast(design.eyeColor, design.bg) : c;

  async function pickLogo(file: File | undefined) {
    if (!file) return;
    setLogoErr(null);
    try {
      setLogo({ mode: "new", data: await normaliseLogo(file) });
    } catch (e) {
      setLogoErr((e as Error).message);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body = {
        name,
        type,
        ...(type === "url" ? { targetUrl: url } : { content }),
        utm: utmOn ? utm : null,
        group,
        design,
        ...(logo.mode === "new" ? { logo: logo.data } : logo.mode === "none" && initial?.logo_url ? { logo: null } : {}),
      };
      const qr = initial ? await api<Qr>(`/api/qr/${initial.id}`, json("PATCH", body)) : await api<Qr>("/api/qr", json("POST", body));
      onSaved(qr);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const warnings: string[] = [];
  if (c.inverted || eyeC.inverted) warnings.push("The code is lighter than its background — many scanners can't read inverted codes.");
  else if (c.ratio < 3 || eyeC.ratio < 3) warnings.push("Low contrast between the colors — some phones may fail to scan this code.");
  if (design.margin < 2) warnings.push("A margin under 2 can stop scanners finding the code when it's printed on a busy background.");
  if (logoHref && !design.logoClear) warnings.push("The logo sits on top of dots — use an opaque logo, or turn on “Clear dots behind logo”.");

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      title={initial ? "Edit QR code" : "New QR code"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button icon={initial ? "check" : "qr"} loading={saving} onClick={() => void save()} disabled={!name.trim() || (type === "url" && !url.trim())}>
            {initial ? "Save changes" : "Create QR code"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-6 md:grid-cols-[1fr_15rem]"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="min-w-0 space-y-6">
          <Section title="Type">
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="QR type">
              {QR_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={type === t.id}
                  onClick={() => setType(t.id)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${type === t.id ? "bg-indigo-600 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300"}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {type === "wifi" && <Callout tone="amber"><span className="text-xs">Wi-Fi codes hold the network details directly (phones require it), so they can&apos;t be tracked or edited after printing.</span></Callout>}
          </Section>

          <Section title="Details">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" hint="Only you see this.">
                <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Spring flyer" autoFocus maxLength={120} />
              </Field>
              {type === "url" ? (
                <Field label="Destination URL" hint="Change it any time without reprinting.">
                  <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/offer" inputMode="url" />
                </Field>
              ) : (
                <Field label="Group (optional)" hint="Organise related codes, e.g. “Store windows”.">
                  <input className={inputCls} value={group} onChange={(e) => setGroup(e.target.value)} />
                </Field>
              )}
            </div>
            {type !== "url" && <ContentFields type={type} value={content} onChange={setContent} />}
            {type === "url" && (
              <Field label="Group (optional)" hint="Organise related codes, e.g. “Store windows”.">
                <input className={inputCls} value={group} onChange={(e) => setGroup(e.target.value)} />
              </Field>
            )}
            {["url", "app", "page"].includes(type) && (
              <div>
                <Toggle checked={utmOn} onChange={setUtmOn}>
                  Add UTM tags (track scans in Google Analytics)
                </Toggle>
                {utmOn && (
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    {(["source", "medium", "campaign"] as const).map((k) => (
                      <input key={k} className={inputCls} value={utm[k] ?? ""} placeholder={`utm_${k}${k === "medium" ? " (e.g. qr)" : ""}`} onChange={(e) => setUtm((u) => ({ ...u, [k]: e.target.value }))} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </Section>

          <Section title="Shape">
            <Picker<DotStyle>
              label="Dots"
              options={DOT_STYLES}
              value={design.dots}
              onChange={(v) => set("dots", v)}
              render={(v) => (
                <svg viewBox="-0.6 -0.6 7.2 7.2" className="h-full w-full" aria-hidden>
                  <path d={dotSample(v)} fill={design.fg} />
                </svg>
              )}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Picker<EyeFrame>
                label="Eye frame"
                options={EYE_FRAMES}
                value={design.eyeFrame}
                onChange={(v) => set("eyeFrame", v)}
                render={(v) => <QrImage text={previewText} design={{ ...design, eyeFrame: v, margin: 0 }} logoHref={null} crop={[0, 0, 8]} className="h-full w-full" />}
              />
              <Picker<EyeBall>
                label="Eye centre"
                options={EYE_BALLS}
                value={design.eyeBall}
                onChange={(v) => set("eyeBall", v)}
                render={(v) => <QrImage text={previewText} design={{ ...design, eyeBall: v, margin: 0 }} logoHref={null} crop={[0, 0, 8]} className="h-full w-full" />}
              />
            </div>
          </Section>

          <Section title="Colors">
            <div className="grid gap-4 sm:grid-cols-3">
              <ColorField label="Dots" value={design.fg} onChange={(v) => set("fg", v)} />
              <div>
                <ColorField label="Background" value={design.bg === "transparent" ? "#ffffff" : design.bg} onChange={(v) => set("bg", v)} disabled={design.bg === "transparent"} />
                <Toggle checked={design.bg === "transparent"} onChange={(on) => set("bg", on ? "transparent" : "#ffffff")}>
                  Transparent
                </Toggle>
              </div>
              <div>
                <ColorField label="Eyes" value={design.eyeColor ?? design.fg} onChange={(v) => set("eyeColor", v)} disabled={!design.eyeColor} />
                <Toggle checked={!!design.eyeColor} onChange={(on) => set("eyeColor", on ? design.fg : null)}>
                  Custom eye color
                </Toggle>
              </div>
            </div>
          </Section>

          <Section title="Centre logo">
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void pickLogo(e.dataTransfer.files[0]);
                }}
                className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50 text-zinc-400 transition hover:border-indigo-400 hover:text-indigo-500 dark:border-zinc-700 dark:bg-zinc-900"
                aria-label={logoHref ? "Replace logo" : "Upload logo"}
              >
                {logoHref ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoHref} alt="" className="h-full w-full object-contain p-1.5" />
                ) : (
                  <Icon name="upload" className="h-6 w-6" />
                )}
              </button>
              <div className="min-w-0 flex-1 space-y-2 text-sm">
                <p className="text-zinc-500">PNG, JPG, WebP or SVG — drop it on the box or click to choose. Square logos with a transparent background look best.</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" icon="upload" onClick={() => fileRef.current?.click()}>
                    {logoHref ? "Replace" : "Upload logo"}
                  </Button>
                  {logoHref && (
                    <Button type="button" variant="ghost" icon="trash" onClick={() => setLogo({ mode: "none" })} className="text-rose-600 dark:text-rose-400">
                      Remove
                    </Button>
                  )}
                </div>
                {logoErr && <p className="text-xs text-rose-600">{logoErr}</p>}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                hidden
                onChange={(e) => {
                  void pickLogo(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
            {logoHref && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Slider label="Logo size" value={design.logoSize} min={0.1} max={MAX_LOGO_SIZE} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set("logoSize", v)} />
                <div className="pt-6">
                  <Toggle checked={design.logoClear} onChange={(on) => set("logoClear", on)}>
                    Clear dots behind logo (recommended)
                  </Toggle>
                </div>
              </div>
            )}
          </Section>

          <Section title="Size">
            <div className="grid gap-4 sm:grid-cols-2">
              <Slider
                label="Margin (quiet zone)"
                value={design.margin}
                min={0}
                max={8}
                step={1}
                format={(v) => `${v} module${v === 1 ? "" : "s"}`}
                onChange={(v) => set("margin", v)}
              />
              <Field label="Default download size" hint="SVG downloads are vector and print sharp at any size.">
                <select className={inputCls} value={design.size} onChange={(e) => set("size", Number(e.target.value))}>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} × {s} px · {printCm(s)} cm @ 300 dpi
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Section>

          {error && <Callout tone="red">{error}</Callout>}
          <button type="submit" hidden />
        </div>

        {/* preview */}
        <div className="order-first md:order-none">
          <div className="space-y-3 md:sticky md:top-0">
            <div
              className={`mx-auto aspect-square w-52 overflow-hidden rounded-2xl border border-zinc-200 shadow-sm md:w-full dark:border-zinc-800 ${
                design.bg === "transparent" ? "bg-[repeating-conic-gradient(#e4e4e7_0_25%,#fff_0_50%)] bg-[length:16px_16px]" : "bg-white"
              }`}
            >
              <QrImage text={previewText} design={design} logoHref={logoHref} className="h-full w-full" title="QR code preview" />
            </div>
            <p className="text-center text-xs text-zinc-500">{initial ? "Live preview — scan it with your phone to test" : "Preview — your short link is created on save"}</p>
            {warnings.map((w) => (
              <Callout key={w} tone="amber">
                <span className="text-xs">{w}</span>
              </Callout>
            ))}
            {logoHref && warnings.length === 0 && (
              <p className="text-center text-xs text-zinc-500">With a logo the code uses maximum error correction (30%) so it still scans.</p>
            )}
            <Button type="button" variant="ghost" className="w-full text-xs" onClick={() => setDesign((d) => ({ ...withDefaults(null), size: d.size }))}>
              Reset style
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Editor pieces */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="mb-3 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function Picker<T extends string>({
  label,
  options,
  value,
  onChange,
  render,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  render: (v: T) => ReactNode;
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium tracking-wide text-zinc-600 uppercase dark:text-zinc-400">{label}</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={value === o}
            onClick={() => onChange(o)}
            className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 text-[11px] capitalize transition ${
              value === o
                ? "border-indigo-500 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300"
                : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:text-zinc-400"
            }`}
          >
            <span className="block h-12 w-12 overflow-hidden rounded-md bg-white">{render(o)}</span>
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}

function ColorField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  // Re-sync the text box when the color changes from outside (picker, reset) — during render, not in an effect.
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    setText(value);
  }
  return (
    <Field label={label}>
      <div className={`flex items-center gap-2 ${disabled ? "opacity-50" : ""}`}>
        <input
          type="color"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-zinc-200 bg-white p-0.5 disabled:cursor-not-allowed dark:border-zinc-800 dark:bg-zinc-900"
          aria-label={`${label} color`}
        />
        <input
          className={`${inputCls} font-mono`}
          value={text}
          maxLength={7}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value);
            if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value.toLowerCase());
          }}
        />
      </div>
    </Field>
  );
}

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />
      {children}
    </label>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex justify-between text-xs font-medium tracking-wide text-zinc-600 uppercase dark:text-zinc-400">
        {label}
        <span className="text-zinc-500 normal-case tabular-nums">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-indigo-600" />
    </label>
  );
}

/** Type-specific inputs (vCard, Wi-Fi, phone, app links, landing page…). */
function ContentFields({ type, value, onChange }: { type: QrType; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const v = (k: string) => String(value[k] ?? "");
  const set = (k: string, x: unknown) => onChange({ ...value, [k]: x });
  const input = (k: string, label: string, placeholder = "", hint?: string) => (
    <Field key={k} label={label} hint={hint}>
      <input className={inputCls} value={v(k)} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} />
    </Field>
  );
  switch (type) {
    case "vcard":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {input("firstName", "First name")}
          {input("lastName", "Last name")}
          {input("org", "Company")}
          {input("title", "Job title")}
          {input("phone", "Phone", "+1 555 0100")}
          {input("email", "Email")}
          {input("website", "Website")}
          {input("address", "Address")}
        </div>
      );
    case "wifi":
      return (
        <div className="grid gap-3 sm:grid-cols-3">
          {input("ssid", "Network name (SSID)")}
          <Field label="Security">
            <select className={inputCls} value={v("encryption") || "WPA"} onChange={(e) => set("encryption", e.target.value)}>
              <option value="WPA">WPA / WPA2 / WPA3</option>
              <option value="WEP">WEP</option>
              <option value="nopass">No password</option>
            </select>
          </Field>
          {v("encryption") !== "nopass" && input("password", "Password")}
        </div>
      );
    case "phone":
      return <div className="grid gap-3 sm:grid-cols-2">{input("phone", "Phone number", "+1 555 0100", "Include the country code")}</div>;
    case "sms":
    case "whatsapp":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {input("phone", "Phone number", "+1 555 0100", "Include the country code")}
          {input("message", "Pre-filled message (optional)")}
        </div>
      );
    case "email":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {input("to", "To")}
          {input("subject", "Subject (optional)")}
          <Field label="Body (optional)" className="sm:col-span-2">
            <textarea className={`${inputCls} h-20`} value={v("body")} onChange={(e) => set("body", e.target.value)} />
          </Field>
        </div>
      );
    case "app":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {input("ios", "App Store link", "https://apps.apple.com/app/…")}
          {input("android", "Google Play link", "https://play.google.com/store/apps/details?id=…")}
          {input("fallback", "Other devices (optional)", "https://example.com/app", "Desktop scans go here")}
        </div>
      );
    case "text":
      return (
        <Field label="Text shown after scanning">
          <textarea className={`${inputCls} h-24`} value={v("text")} onChange={(e) => set("text", e.target.value)} />
        </Field>
      );
    case "page": {
      const links = (Array.isArray(value.links) ? value.links : []) as { label: string; url: string }[];
      const setLinks = (l: { label: string; url: string }[]) => set("links", l);
      return (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {input("title", "Page title", "Acme Coffee")}
            {input("avatar", "Logo / photo URL (optional)", "https://…/logo.png")}
            <Field label="Description (optional)" className="sm:col-span-2">
              <textarea className={`${inputCls} h-16`} value={v("description")} onChange={(e) => set("description", e.target.value)} />
            </Field>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium tracking-wide text-zinc-600 uppercase dark:text-zinc-400">Buttons</p>
            <div className="space-y-2">
              {links.map((l, i) => (
                <div key={i} className="flex gap-2">
                  <input className={`${inputCls} w-2/5`} value={l.label} placeholder="Label" onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  <input className={inputCls} value={l.url} placeholder="https://…" onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
                  <Button type="button" variant="ghost" icon="x" aria-label="Remove button" className="px-2" onClick={() => setLinks(links.filter((_, j) => j !== i))} />
                </div>
              ))}
              {links.length < 20 && (
                <Button type="button" variant="ghost" icon="plus" className="text-xs" onClick={() => setLinks([...links, { label: "", url: "" }])}>
                  Add button
                </Button>
              )}
            </div>
          </div>
          <Field label="Button color">
            <input type="color" value={v("theme") || "#4f46e5"} onChange={(e) => set("theme", e.target.value)} className="h-9 w-12 cursor-pointer rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800" />
          </Field>
        </div>
      );
    }
    default:
      return null;
  }
}
