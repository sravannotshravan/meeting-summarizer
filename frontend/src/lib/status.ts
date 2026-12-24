export type StatusTone = "working" | "attention" | "done" | "failed";

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  uploaded: { label: "Uploaded", tone: "working" },
  queued: { label: "Queued", tone: "working" },
  transcribing: { label: "Transcribing", tone: "working" },
  transcribed: { label: "Transcribed", tone: "working" },
  diarizing: { label: "Finding speakers", tone: "working" },
  awaiting_speakers: { label: "Name the speakers", tone: "attention" },
  summarizing: { label: "Summarizing", tone: "working" },
  completed: { label: "Ready", tone: "done" },
  failed: { label: "Failed", tone: "failed" },
};

export function statusInfo(status: string): { label: string; tone: StatusTone } {
  return STATUS[status] ?? { label: status, tone: "working" };
}

/** Statuses where the backend is still working on its own. */
export function isWorking(status: string): boolean {
  return statusInfo(status).tone === "working";
}

/** The processing steps, in order, and which one a status belongs to. */
export const PIPELINE_STEPS = [
  "Transcribe the audio",
  "Find who is speaking",
  "Name the speakers",
  "Write the summary",
];

export function pipelineStep(status: string): number {
  switch (status) {
    case "uploaded":
    case "queued":
    case "transcribing":
      return 0;
    case "transcribed":
    case "diarizing":
      return 1;
    case "awaiting_speakers":
      return 2;
    case "summarizing":
      return 3;
    default:
      return 4;
  }
}
