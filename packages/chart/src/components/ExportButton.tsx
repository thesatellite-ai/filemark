import { browserSaver, drawingFile, getImageSaver, SaveMenu } from "@filemark/core";

const Icon = () => (
  <svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">
    <path
      d="M7 2 L7 9 M4 6.5 L7 9.5 L10 6.5 M2.5 11.5 L11.5 11.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Saves the chart. Where the app offers no way to save images, it stays the
 *  plain SVG download it always was. */
export function ExportButton({ target, className }: { target: () => Element | null; className: string }) {
  if (getImageSaver()) {
    return (
      <SaveMenu target={target} className={className}>
        <Icon />
        Export
      </SaveMenu>
    );
  }
  const download = async (): Promise<void> => {
    const el = target();
    if (el) await browserSaver.save([await drawingFile(el, "svg")], "chart");
  };
  return (
    <button
      type="button"
      onClick={() => void download().catch((e: unknown) => console.warn("[@filemark/chart]", e))}
      title="Download this chart as SVG"
      aria-label="Download chart as SVG"
      className={className}
    >
      <Icon />
      SVG
    </button>
  );
}
