// Takes the place of dompurify in the diagram check: mermaid only cleans labels
// with it, for a page, and there is no page. What it reads is never shown.
export default { sanitize: (text) => String(text), addHook() {}, removeHook() {}, removeAllHooks() {}, isSupported: true };
