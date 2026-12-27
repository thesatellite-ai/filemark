import type { ChartRenderer } from "../types";
import { registerChartType } from "../core/registry";
import { transformPie } from "./shared/transforms";
import { validatePie } from "./shared/validators";
import { CustomTooltip } from "./shared/CustomTooltip";

interface PieDatum {
  name: string;
  value: number;
}

/** Label renderer for pie slices: truncates long names + skips labels
 *  for tiny slices to avoid overlap. Recharts calls this per-slice. */
function pieSliceLabel(props: {
  name?: string;
  percent?: number;
}): string | null {
  const { name = "", percent = 0 } = props;
  if (percent < 0.04) return null; // skip < 4% — too crowded
  const pct = Math.round(percent * 100);
  const truncated = name.length > 14 ? `${name.slice(0, 12)}…` : name;
  return `${truncated} ${pct}%`;
}

const LEGEND_FONT = 11;
/** The legend stands this far above the edge of the chart. */
const LEGEND_LIFT = 4;
/** From the edge of the pie to the middle of its labels (Recharts), and half a line of text. */
const LABEL_ROOM = 20 + 10;
/** Wide enough for a letter of a label, on average. */
const LETTER = 6.5;
const MAX_SIDE_ROOM = 80;

/** Room around the pie for its labels: the legend is measured by Recharts and
 *  comes below this room, however many lines it has. */
export function pieMargin(rows: readonly PieDatum[], total: number): { top: number; right: number; bottom: number; left: number } {
  const longest = Math.max(0, ...rows.map((r) => pieSliceLabel({ name: r.name, percent: total ? r.value / total : 0 })?.length ?? 0));
  if (!longest) return { top: 5, right: 5, bottom: 5, left: 5 };
  const side = Math.min(MAX_SIDE_ROOM, Math.ceil(LABEL_ROOM + longest * LETTER));
  return { top: LABEL_ROOM, right: side, bottom: LABEL_ROOM + LEGEND_LIFT, left: side };
}

export const pieRenderer: ChartRenderer<PieDatum[]> = {
  type: "pie",
  transform: transformPie as ChartRenderer<PieDatum[]>["transform"],
  validate: validatePie,
  defaultOptions: {
    showLegend: true,
  },
  render: ({ data, options, recharts, palette, formatter }) => {
    const R = recharts;
    const rows = data.data;
    const total = rows.reduce((sum, r) => sum + r.value, 0);

    return (
      <R.ResponsiveContainer width="100%" height={options.height ?? 260}>
        <R.PieChart margin={pieMargin(rows, total)}>
          <R.Tooltip
            content={
              <CustomTooltip
                series={data.series}
                formatter={formatter}
                active
              />
            }
          />
          {(options.showLegend ?? true) && (
            <R.Legend wrapperStyle={{ fontSize: LEGEND_FONT, color: "currentColor", left: 0, bottom: LEGEND_LIFT, width: "100%" }} />
          )}
          <R.Pie
            data={rows}
            dataKey="value"
            nameKey="name"
            outerRadius="100%"
            innerRadius={options.donut ? "55%" : 0}
            isAnimationActive={false}
            label={pieSliceLabel}
          >
            {rows.map((_row, i) => (
              <R.Cell
                key={i}
                fill={palette.series(i)}
                stroke="var(--color-card)"
                strokeWidth={1.5}
              />
            ))}
            {options.donut && options.showTotal && (
              <R.Label
                position="center"
                value={formatter.format(total, data.series[0]?.format ?? { kind: "auto" })}
                className="fill-foreground"
                style={{ fontSize: 14, fontWeight: 600 }}
              />
            )}
          </R.Pie>
        </R.PieChart>
      </R.ResponsiveContainer>
    );
  },
};

registerChartType(pieRenderer);
