import { FolderGit2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWindow } from "../windowState";

/** Next to Add folder in the top bar. */
export function AddFromGithubButton() {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="size-7 p-0"
      title="Add from GitHub"
      aria-label="Add from GitHub"
      data-fold="narrow"
      onClick={() => useWindow.getState().show({ kind: "github" })}
    >
      <FolderGit2 className="size-4" />
    </Button>
  );
}
