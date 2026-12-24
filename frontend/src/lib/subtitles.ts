import type { SpeakerTranscriptSegment } from "../types/meeting";

function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rest = ms % 1000;
  const pad = (value: number, size = 2) => value.toString().padStart(size, "0");

  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(rest, 3)}`;
}

/** SubRip subtitles with the speaker's name in front of each line. */
export function buildSrt(
  segments: SpeakerTranscriptSegment[],
  nameOf: (speaker: string) => string,
): string {
  return segments
    .filter((segment) => segment.text.trim())
    .map(
      (segment, index) =>
        `${index + 1}\n${srtTime(segment.start)} --> ${srtTime(segment.end)}\n` +
        `${nameOf(segment.speaker)}: ${segment.text.trim()}\n`,
    )
    .join("\n");
}

export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
