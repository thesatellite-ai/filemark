import { formatRelativeTime } from "@/app/revision/time";

export const ago = (iso: string): string => formatRelativeTime(Date.parse(iso), Date.now());
