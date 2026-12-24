import type { SearchSource } from "../types/meeting";
import { formatClock } from "./format";

/** "3:05 to 3:40" for a transcript moment, "Summary" for the summary. */
export function sourceWhen(source: SearchSource): string {
  return source.kind === "summary"
    ? "Summary"
    : `${formatClock(source.start)} to ${formatClock(source.end)}`;
}
