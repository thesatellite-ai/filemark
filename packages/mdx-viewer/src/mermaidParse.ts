import mermaid from "mermaid";

/** For hosts that check diagrams without drawing them (the desktop app's
 *  document check): reads one as the viewer does. Throws mermaid's own error. */
export async function parseDiagram(source: string): Promise<void> {
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
  await mermaid.parse(source);
}
