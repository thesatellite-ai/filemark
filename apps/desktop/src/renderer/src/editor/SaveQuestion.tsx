import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { questionText, useQuestion } from "./closeGuard";

/** Save, Don't Save or Cancel, as a Mac app asks it. ↩ saves, ⌘D doesn't, Esc cancels. */
export function SaveQuestion() {
  const question = useQuestion((s) => s.question);
  if (!question) return null;
  const { title, detail } = questionText(question.ids);
  const answer = question.answer;
  return (
    <Dialog open onOpenChange={(open) => !open && answer("cancel")}>
      <DialogContent
        className="duration-100 sm:max-w-sm"
        showCloseButton={false}
        data-save-question
        onKeyDown={(e) => {
          // The question's keys only: nothing reaches the app or the editor below.
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            answer("cancel");
          } else if (e.metaKey && e.code === "KeyD") {
            e.preventDefault();
            answer("discard");
          }
        }}
      >
        <DialogTitle className="text-[15px]">{title}</DialogTitle>
        <DialogDescription className="text-[13px]">{detail}</DialogDescription>
        <div className="mt-2 flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={() => answer("discard")} title="⌘D" data-answer="discard">
            Don't Save
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => answer("cancel")} title="Esc" data-answer="cancel">
              Cancel
            </Button>
            <Button size="sm" autoFocus onClick={() => answer("save")} title="↩" data-answer="save">
              {question.ids.length > 1 ? "Save All" : "Save"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
