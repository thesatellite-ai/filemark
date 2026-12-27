import { BookOpen, PencilLine } from "lucide-react";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import { commandById, runCommand, titleOf } from "../commands";
import { keysOf } from "../keys";
import { useSplit } from "../split";
import { editorParts } from "./index";

/** The top bar's button for ⌘E: a pencil while reading, a book while editing. */
export function EditButton() {
  const id = useLibrary((s) => s.activeFileId);
  const side = useSplit((s) => s.split?.side ?? "left");
  const editing = editorParts.useEditing(id, side);
  const command = commandById("edit");
  if (!id || !command || !(command.when?.() ?? true)) return null;
  const keys = keysOf(command);
  const title = `${titleOf(command)}${keys[0] ? ` (${keys[0]})` : ""}`;
  const Icon = editing ? BookOpen : PencilLine;
  return (
    <Button variant="ghost" size="sm" className="size-7 p-0" title={title} aria-label={title} aria-pressed={editing} data-edit-button onClick={() => runCommand(command)}>
      <Icon className="size-4" />
    </Button>
  );
}
