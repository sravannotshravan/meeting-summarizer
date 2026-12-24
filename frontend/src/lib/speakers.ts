import type { SpeakerTranscriptSegment } from "../types/meeting";

// Distinct hues that stay readable on white and on the dark player stage.
const SPEAKER_COLORS = [
  "#3E63DD", // blue
  "#0E8A7D", // teal
  "#C2357A", // raspberry
  "#7A4DD8", // violet
  "#3D8A2E", // green
  "#B86E00", // amber
  "#1F86B8", // sky
  "#9A3AA8", // plum
];

export const UNKNOWN_COLOR = "#8A90A2";

export function defaultSpeakerLabel(speaker: string): string {
  if (speaker === "UNKNOWN") return "Unknown";

  const match = speaker.match(/(\d+)$/);

  if (match) return `Speaker ${parseInt(match[1], 10) + 1}`;

  return speaker;
}

/** Speakers in order of first appearance, unknown last. */
export function speakerOrder(segments: SpeakerTranscriptSegment[]): string[] {
  const order: string[] = [];

  for (const segment of segments) {
    if (!order.includes(segment.speaker)) order.push(segment.speaker);
  }

  return [
    ...order.filter((speaker) => speaker !== "UNKNOWN"),
    ...order.filter((speaker) => speaker === "UNKNOWN"),
  ];
}

export function buildSpeakerColors(speakers: string[]): Record<string, string> {
  const colors: Record<string, string> = {};
  let index = 0;

  for (const speaker of speakers) {
    if (speaker === "UNKNOWN") {
      colors[speaker] = UNKNOWN_COLOR;
    } else {
      colors[speaker] = SPEAKER_COLORS[index % SPEAKER_COLORS.length];
      index += 1;
    }
  }

  return colors;
}

/** Seconds each speaker talks. */
export function talkTimes(
  segments: SpeakerTranscriptSegment[],
): Record<string, number> {
  const totals: Record<string, number> = {};

  for (const segment of segments) {
    totals[segment.speaker] =
      (totals[segment.speaker] ?? 0) + Math.max(0, segment.end - segment.start);
  }

  return totals;
}

/** Index of the segment playing at `time`, or -1. Segments are sorted by start. */
export function segmentAt(
  segments: SpeakerTranscriptSegment[],
  time: number,
): number {
  let low = 0;
  let high = segments.length - 1;
  let found = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;

    if (segments[mid].start <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (found === -1) return -1;

  // Keep the last line up briefly across short pauses.
  return time < segments[found].end + 1.5 ? found : -1;
}
