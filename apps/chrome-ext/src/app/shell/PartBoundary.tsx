import { Component, useEffect, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Where the box sits: in a panel's place, filling a pane or dialog, or
 *  floating over the page for a part that is a dialog of its own. */
export type PartPlace = "panel" | "fill" | "float";

export interface PartBoundaryProps {
  /** The part, as the start of a sentence: "The sidebar", "Help". */
  name: string;
  /** A new value draws the part again, such as another file. */
  resetKey?: string;
  /** Closes or leaves the part, so nobody is stuck with the box. */
  onClose?: () => void;
  /** The close button's words. Without it: "Close". */
  closeLabel?: string;
  /** What happens next, under the error. */
  note?: string;
  /** More buttons, before "Try again". */
  actions?: ReactNode;
  place?: PartPlace;
  children: ReactNode;
}

/**
 * A part of the window that fails to draw shows what happened in its own
 * place; the tabs, documents and other parts go on working. It is drawn again
 * only when asked ("Try again", Close or a new `resetKey`), never by itself,
 * so a part that always fails cannot loop. The box saves nothing: closing the
 * part is the part's own close, which leaves a state that starts well.
 */
export class PartBoundary extends Component<PartBoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error): void {
    // Reaches the app's log like every other page error.
    console.error(`${this.props.name} could not be drawn`, error);
  }

  componentDidUpdate(before: PartBoundaryProps): void {
    if (this.state.error && before.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  private retry = (): void => this.setState({ error: null });

  private close = (): void => {
    this.props.onClose?.();
    // A part that stays mounted while closed draws again, now closed.
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { name, note, actions, onClose, closeLabel, place = "fill" } = this.props;
    const box = (
      <div
        role="alert"
        data-fv-part-error={name}
        className={cn(
          "text-muted-foreground flex flex-col items-center justify-center gap-3 p-6 text-center text-sm",
          place === "panel" && "bg-background h-full w-64 shrink-0",
          place === "fill" && "h-full min-h-0 flex-1",
          place === "float" && "bg-popover text-popover-foreground ring-foreground/10 fixed inset-x-0 top-[12%] z-50 mx-auto w-[min(28rem,calc(100%-2rem))] rounded-xl shadow-lg ring-1",
        )}
      >
        <AlertCircle className="text-destructive size-5" />
        <b className="text-foreground font-medium">{name} could not be shown.</b>
        <span className="max-w-md break-words">{error.message}</span>
        <span>{note ?? "The rest of the window is not affected."}</span>
        <div className="flex flex-wrap justify-center gap-2">
          {actions}
          <Button variant="ghost" size="sm" onClick={this.retry}>
            Try again
          </Button>
          {onClose && (
            <Button variant="outline" size="sm" onClick={this.close}>
              {closeLabel ?? "Close"}
            </Button>
          )}
        </div>
      </div>
    );
    return place === "float" && onClose ? <CloseOnEscape onClose={this.close}>{box}</CloseOnEscape> : box;
  }
}

/** A floating box has no dialog around it to close it with Esc. */
function CloseOnEscape({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return children;
}
