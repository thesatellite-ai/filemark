import { PencilLine } from "lucide-react";
import { AUTO_SAVE, EDITOR_RANGES, useSettings, WHITESPACE, type EditorSettings } from "@/app/settings";
import { NativeSelect, Row, SectionHeading, Toggle } from "@/options/OptionsApp";

const range = ({ min, max, step }: { min: number; max: number; step: number }): number[] => {
  const out: number[] = [];
  for (let v = min; v <= max; v += step) out.push(v);
  return out;
};

const WHITESPACE_TEXT: Record<(typeof WHITESPACE)[number], string> = { none: "None", selection: "In the selection", all: "All" };
const AUTO_SAVE_TEXT: Record<(typeof AUTO_SAVE)[number], string> = { off: "Off", pause: "After a pause", leave: "When you leave the file" };
const DELAYS = [300, 500, 1000, 2000, 5000];

/** Settings › Editor. */
export function EditorSettingsSection() {
  const s = useSettings((st) => st.settings.editor);
  const patch = useSettings((st) => st.patch);
  const set = <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => void patch({ editor: { ...s, [key]: value } });
  return (
    <section data-settings-editor>
      <SectionHeading icon={PencilLine} title="Editor" subtitle="How text looks and saves while you edit a file (⌘E)." />
      <div className="space-y-5">
        <Row label="Text size" hint="In the editor only; the page keeps its own size.">
          <NativeSelect value={s.fontSize} onChange={(e) => set("fontSize", Number(e.target.value))} aria-label="Editor text size">
            {range(EDITOR_RANGES.fontSize).map((v) => (
              <option key={v} value={v}>
                {v} px
              </option>
            ))}
          </NativeSelect>
        </Row>
        <Row label="Wrap long lines" hint="Off: long lines scroll sideways.">
          <Toggle checked={s.wordWrap} onChange={(v) => set("wordWrap", v)} label={s.wordWrap ? "On" : "Off"} />
        </Row>
        <Row label="Minimap" hint="A small map of the whole text at the right edge.">
          <Toggle checked={s.minimap} onChange={(v) => set("minimap", v)} label={s.minimap ? "On" : "Off"} />
        </Row>
        <Row label="Show spaces and tabs" hint="As dots and arrows.">
          <NativeSelect value={s.whitespace} onChange={(e) => set("whitespace", WHITESPACE.find((w) => w === e.target.value) ?? s.whitespace)} aria-label="Show spaces and tabs">
            {WHITESPACE.map((w) => (
              <option key={w} value={w}>
                {WHITESPACE_TEXT[w]}
              </option>
            ))}
          </NativeSelect>
        </Row>
        <Row label="Tab size" hint="Used when the file does not show its own indent.">
          <NativeSelect value={s.tabSize} onChange={(e) => set("tabSize", Number(e.target.value))} aria-label="Tab size">
            {range(EDITOR_RANGES.tabSize).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </NativeSelect>
        </Row>
        <Row label="Auto save" hint="Off: only ⌘S saves. Unsaved text is kept either way, also over a quit or a crash.">
          <NativeSelect value={s.autoSave} onChange={(e) => set("autoSave", AUTO_SAVE.find((a) => a === e.target.value) ?? s.autoSave)} aria-label="Auto save">
            {AUTO_SAVE.map((a) => (
              <option key={a} value={a}>
                {AUTO_SAVE_TEXT[a]}
              </option>
            ))}
          </NativeSelect>
        </Row>
        {s.autoSave === "pause" && (
          <Row label="Pause before saving">
            <NativeSelect value={s.autoSaveMs} onChange={(e) => set("autoSaveMs", Number(e.target.value))} aria-label="Pause before saving">
              {[...new Set([...DELAYS, s.autoSaveMs])]
                .sort((a, b) => a - b)
                .map((v) => (
                  <option key={v} value={v}>
                    {v < 1000 ? `${v} ms` : `${v / 1000} s`}
                  </option>
                ))}
            </NativeSelect>
          </Row>
        )}
      </div>
    </section>
  );
}
