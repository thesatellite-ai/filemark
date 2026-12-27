/** Told when what is kept for reviews and changes is different now. */
type Listener = (projectId: string) => void;

const listeners = new Set<Listener>();

export function onReviewChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function changed(projectId: string): void {
  for (const listen of [...listeners]) listen(projectId);
}
