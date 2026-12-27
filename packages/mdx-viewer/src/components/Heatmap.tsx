import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { collectText } from "../collectText";
import { explainError, loadText } from "../DataBlock";
import { visualProps, type AssetResolver } from "@filemark/core";
import { HoverSave } from "./HoverSave";

/**
 * Heatmap — GitHub-style activity grid (53 weeks × 7 days).
 *
 *     <Heatmap src="./activity.csv" date="day" value="commits" title="2026 contributions" />
 *
 * CSV: at minimum a date column + a value column; pass `date=` and
 * `value=` to map. Year defaults to the latest year present; pass
 * `year="2025"` to pin.
 *
 * Inline data via children (one `date,value` line per row, with or
 * without a header):
 *
 *     <Heatmap title="Streak">
 *     2026-01-01,3
 *     2026-01-02,5
 *     …
 *     </Heatmap>
 */
export function Heatmap(
  props: Record<string, unknown> & { children?: ReactNode; assets?: AssetResolver }
) {
  const box = useRef<HTMLElement>(null);
  const src = asString(props.src);
  const dateKey = asString(props.date) || "date";
  const valueKey = asString(props.value) || "value";
  const title = asString(props.title);
  const yearProp = asString(props.year);

  const [loaded, setLoaded] = useState<{ date: Date; value: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Rows written inside the tag are read right away, so the first draw
  // already shows them. Blank lines between rows are fine.
  const inline = collectText(props.children).trim();
  const inlineRows = useMemo(
    () => parseCsv(inline, dateKey, valueKey),
    [inline, dateKey, valueKey]
  );

  // `src=` is read after the first draw, relative to the document's folder.
  useEffect(() => {
    if (inline || !src) return;
    let cancelled = false;
    loadText(src, props.assets)
      .then((text) => {
        if (!cancelled) setLoaded(parseCsv(text, dateKey, valueKey));
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(explainError(e, src));
      });
    return () => {
      cancelled = true;
    };
  }, [src, inline, props.assets, dateKey, valueKey]);

  const rows = inline ? inlineRows : (loaded ?? []);

  if (error) {
    return (
      <div {...visualProps({ kind: "chart", state: "error", title, name: "heatmap" })} className="bg-muted/30 my-4 rounded-md border p-4 text-sm text-rose-600">
        <strong>Heatmap</strong> — {error}
      </div>
    );
  }
  if (!inline && src && !loaded) {
    return (
      <div {...visualProps({ kind: "chart", state: "loading", title, name: "heatmap" })} className="bg-muted/30 my-4 rounded-md border p-4 text-sm italic">
        <strong>Heatmap</strong> — loading {src}…
      </div>
    );
  }
  if (rows.length === 0) {
    // There is text, but no row in it could be read: say what a row is.
    const hasText = Boolean(inline) || loaded !== null;
    return (
      <div className="bg-muted/30 my-4 rounded-md border p-4 text-sm">
        <strong>Heatmap</strong> —{" "}
        {hasText ? (
          <>
            no rows found. Write one row per line under the header, a date
            and a number, like <code>2026-01-05,3</code>.
          </>
        ) : (
          "no data; pass `src=` or inline rows."
        )}
      </div>
    );
  }

  // Pick year: explicit `year=` prop, else most recent year in data.
  const year = yearProp
    ? Number(yearProp)
    : Math.max(...rows.map((r) => r.date.getFullYear()));
  const grid = buildGrid(rows, year);
  const max = Math.max(1, ...rows.map((r) => r.value));

  return (
    <figure
      ref={box}
      {...visualProps({ kind: "chart", state: "ready", title, name: "heatmap" })}
      className="group/visual relative fv-heatmap bg-card my-6 overflow-hidden rounded-lg border p-4"
    >
      <HoverSave of={box} />
      {title && (
        <figcaption className="text-foreground mb-2 text-[13px] font-semibold">
          {title} <span className="text-muted-foreground font-normal">· {year}</span>
        </figcaption>
      )}
      <div className="overflow-x-auto">
        <svg
          width={53 * 13 + 30}
          height={7 * 13 + 16}
          className="block"
          aria-label={title || `Heatmap for ${year}`}
        >
          {/* Day-of-week labels on the left. */}
          {["Mon", "Wed", "Fri"].map((label, i) => (
            <text
              key={label}
              x={2}
              y={(i * 2 + 2) * 13 + 10}
              className="fill-muted-foreground"
              fontSize="9"
            >
              {label}
            </text>
          ))}
          <g transform="translate(28, 12)">
            {grid.map((week, w) =>
              week.map((cell, d) => (
                <rect
                  key={`${w}-${d}`}
                  x={w * 13}
                  y={d * 13}
                  width={11}
                  height={11}
                  rx={2}
                  ry={2}
                  fill={cellColor(cell.value, max)}
                >
                  <title>{`${cell.dateLabel} — ${cell.value}`}</title>
                </rect>
              ))
            )}
          </g>
        </svg>
      </div>
      <div className="text-muted-foreground mt-1 flex items-center justify-end gap-1 text-[10px]">
        Less
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span
            key={f}
            className="inline-block size-2.5 rounded-sm"
            style={{ backgroundColor: cellColor(f * max, max) }}
          />
        ))}
        More
      </div>
    </figure>
  );
}

function cellColor(v: number, max: number): string {
  if (v <= 0) return "var(--muted)";
  const t = Math.min(1, v / max);
  // 5-step scale from primary/15 → primary/100 alpha.
  if (t < 0.25) return "color-mix(in oklab, var(--primary) 25%, transparent)";
  if (t < 0.5) return "color-mix(in oklab, var(--primary) 45%, transparent)";
  if (t < 0.75) return "color-mix(in oklab, var(--primary) 65%, transparent)";
  if (t < 1) return "color-mix(in oklab, var(--primary) 85%, transparent)";
  return "var(--primary)";
}

function buildGrid(
  rows: { date: Date; value: number }[],
  year: number
): { value: number; dateLabel: string }[][] {
  const map = new Map<string, number>();
  for (const r of rows) {
    if (r.date.getFullYear() !== year) continue;
    const key = isoDate(r.date);
    map.set(key, (map.get(key) ?? 0) + r.value);
  }
  // Build a 53-column × 7-row grid, columns = ISO weeks, rows = day-of-week.
  const start = new Date(year, 0, 1, 12);
  // Shift to the most recent Monday on or before Jan 1.
  const dayShift = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - dayShift);
  const weeks: { value: number; dateLabel: string }[][] = [];
  for (let w = 0; w < 53; w++) {
    const col: { value: number; dateLabel: string }[] = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime());
      date.setDate(start.getDate() + w * 7 + d);
      const key = isoDate(date);
      col.push({
        value: map.get(key) ?? 0,
        dateLabel: date.toLocaleDateString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      });
    }
    weeks.push(col);
  }
  return weeks;
}

function parseCsv(
  text: string,
  dateKey: string,
  valueKey: string
): { date: Date; value: number }[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return [];
  const headerCells = lines[0].split(",").map((c) => c.trim().toLowerCase());
  const looksLikeHeader =
    headerCells.includes(dateKey.toLowerCase()) ||
    headerCells.some((c) => c === "date" || c === "day");
  let dateIdx = 0;
  let valueIdx = 1;
  let dataStart = 0;
  if (looksLikeHeader) {
    dateIdx = headerCells.indexOf(dateKey.toLowerCase());
    valueIdx = headerCells.indexOf(valueKey.toLowerCase());
    if (dateIdx < 0) dateIdx = 0;
    if (valueIdx < 0) valueIdx = 1;
    dataStart = 1;
  }
  const out: { date: Date; value: number }[] = [];
  for (let i = dataStart; i < lines.length; i++) {
    const cells = lines[i].split(",").map((c) => c.trim());
    const ds = cells[dateIdx];
    const vs = cells[valueIdx];
    if (!ds) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ds);
    if (!m) continue;
    const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
    const v = Number(vs);
    if (Number.isNaN(v)) continue;
    out.push({ date, value: v });
  }
  return out;
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function asString(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}
