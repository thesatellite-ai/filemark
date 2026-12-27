/** Room below the axis line for the ticks (24) and a title under them (14).
 *  The title used to hang below the axis, where the legend is. */
const HEIGHT_WITH_TITLE = 38;

/** Props for an x axis that has a title, and none for one that has not. */
export function xAxisTitle(title: string | undefined) {
  if (!title) return {};
  return {
    height: HEIGHT_WITH_TITLE,
    label: { value: title, position: "insideBottom" as const, offset: 0, fill: "currentColor", fontSize: 11 },
  };
}
