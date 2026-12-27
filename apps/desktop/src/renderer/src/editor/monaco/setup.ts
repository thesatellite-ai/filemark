/*
 * Monaco with only what Filemark uses. Loaded on the first edit (load.ts), so
 * reading never pays for it. Its one worker comes from the app's own scheme,
 * as a file next to the page; nothing loads from the web.
 */
import * as monaco from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

// Editing, as in VS Code.
import "monaco-editor/features/codicon/register";
import "monaco-editor/features/find/register";
import "monaco-editor/features/multicursor/register";
import "monaco-editor/features/linesOperations/register";
import "monaco-editor/features/folding/register";
import "monaco-editor/features/gotoLine/register";
import "monaco-editor/features/quickCommand/register";
import "monaco-editor/features/contextmenu/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/comment/register";
import "monaco-editor/features/bracketMatching/register";
import "monaco-editor/features/wordHighlighter/register";
import "monaco-editor/features/wordOperations/register";
import "monaco-editor/features/wordPartOperations/register";
import "monaco-editor/features/cursorUndo/register";
import "monaco-editor/features/indentation/register";
import "monaco-editor/features/smartSelect/register";
import "monaco-editor/features/caretOperations/register";
import "monaco-editor/features/lineSelection/register";
import "monaco-editor/features/suggest/register";
// The suggest and caret feature entries above leave out their main parts, which
// only the full editor.main bundle pulls in.
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import "monaco-editor/editor/contrib/caretOperations/browser/caretOperations.js";
import "monaco-editor/features/snippet/register";
// Hover shows what a settings.jsonc name means and the text of a JSON error.
import "monaco-editor/features/hover/register";
import "monaco-editor/features/links/register";
import "monaco-editor/features/dnd/register";
import "monaco-editor/features/readOnlyMessage/register";
import "monaco-editor/features/unicodeHighlighter/register";
import "monaco-editor/features/unusualLineTerminators/register";
import "monaco-editor/features/longLinesHelper/register";
import "monaco-editor/features/toggleTabFocusMode/register";
import "monaco-editor/features/diffEditor/register";

// Colours for the files people keep next to their documents. Each one's rules
// load only when a file of that kind opens.
import "monaco-editor/languages/definitions/markdown/register";
import "monaco-editor/languages/definitions/mdx/register";
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/typescript/register";
import "monaco-editor/languages/definitions/css/register";
import "monaco-editor/languages/definitions/scss/register";
import "monaco-editor/languages/definitions/less/register";
import "monaco-editor/languages/definitions/html/register";
import "monaco-editor/languages/definitions/xml/register";
import "monaco-editor/languages/definitions/yaml/register";
import "monaco-editor/languages/definitions/ini/register";
import "monaco-editor/languages/definitions/shell/register";
import "monaco-editor/languages/definitions/python/register";
import "monaco-editor/languages/definitions/go/register";
import "monaco-editor/languages/definitions/rust/register";
import "monaco-editor/languages/definitions/java/register";
import "monaco-editor/languages/definitions/kotlin/register";
import "monaco-editor/languages/definitions/swift/register";
import "monaco-editor/languages/definitions/ruby/register";
import "monaco-editor/languages/definitions/php/register";
import "monaco-editor/languages/definitions/cpp/register";
import "monaco-editor/languages/definitions/csharp/register";
import "monaco-editor/languages/definitions/sql/register";
import "monaco-editor/languages/definitions/dockerfile/register";
import "monaco-editor/languages/definitions/graphql/register";
import "monaco-editor/languages/definitions/protobuf/register";
import "monaco-editor/languages/definitions/lua/register";
import "monaco-editor/languages/definitions/perl/register";
import "monaco-editor/languages/definitions/r/register";
import "monaco-editor/languages/definitions/scala/register";
import "monaco-editor/languages/definitions/dart/register";
import "monaco-editor/languages/definitions/hcl/register";
import "monaco-editor/languages/definitions/bat/register";
import "monaco-editor/languages/definitions/powershell/register";

import { registerJson } from "./json";
import { bridge } from "../../bridge";
import { registerSettingsHelp } from "../../settingsHelp";

self.MonacoEnvironment = {
  // Every language here colours without a worker; the one worker computes
  // differences, links and word completions.
  getWorker: () => new EditorWorker({ name: "editor" }),
};

registerJson(monaco);
// settings.jsonc: names and values from the schema main makes from the list of settings.
void bridge
  .settingsFile()
  .then(({ schema }) => registerSettingsHelp(monaco, schema as Parameters<typeof registerSettingsHelp>[1]))
  .catch(() => {});

// ⌘E reads and edits in Filemark; Monaco's own use of it (find with the
// selection) would take the key away.
monaco.editor.addKeybindingRules([{ keybinding: monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyE, command: "-actions.findWithSelection" }]);

export { monaco };
export type Monaco = typeof monaco;
