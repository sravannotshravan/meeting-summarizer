import type {
  ChatEvent,
  ChatTurn,
  Meeting,
  SearchSource,
  Transcript,
  SpeakerSample,
  SpeakerTranscript,
  Summary,
} from "../types/meeting";

export const API_BASE_URL =
  import.meta.env.VITE_API_URL !== undefined
    ? import.meta.env.VITE_API_URL
    : "http://127.0.0.1:8000";

async function request<T>(
  endpoint: string,
  options?: RequestInit,
): Promise<T> {
  // Page URLs share paths with the API (/meetings/<id>): ask for JSON and
  // skip the HTTP cache so the browser never answers with the cached page.
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    cache: "no-store",
    ...options,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(options?.headers || {}),
    },
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;

    try {
      const body = await response.json();
      if (typeof body?.detail === "string") message = body.detail;
    } catch {
      // not JSON
    }

    throw new Error(message);
  }

  return response.json();
}

export async function getMeetings(): Promise<Meeting[]> {
  return request<Meeting[]>("/meetings");
}

export async function getMeeting(id: string): Promise<Meeting> {
  return request<Meeting>(`/meetings/${id}`);
}

export async function getTranscript(
  id: string,
): Promise<Transcript> {
  return request<Transcript>(
    `/meetings/${id}/transcript`,
  );
}

export async function getSpeakerTranscript(
  id: string,
): Promise<SpeakerTranscript> {
  return request<SpeakerTranscript>(
    `/meetings/${id}/speaker-transcript`,
  );
}

export async function getSummary(
  id: string,
): Promise<Summary> {
  return request<Summary>(
    `/meetings/${id}/summary`,
  );
}

export async function uploadMeeting(
  file: File,
  title?: string,
): Promise<{ id: string; title: string; filename: string; status: string }> {
  const formData = new FormData();
  formData.append("file", file);
  if (title && title.trim()) {
    formData.append("title", title.trim());
  }

  const response = await fetch(`${API_BASE_URL}/meetings`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    let errorMsg = `Upload failed (${response.status})`;
    try {
      const err = await response.json();
      if (err?.detail) {
        errorMsg = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
      }
    } catch {
      // ignore
    }
    throw new Error(errorMsg);
  }

  return response.json();
}
export async function deleteMeeting(id: string): Promise<void> {
  const response = await fetch(API_BASE_URL + "/meetings/" + id, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error("Delete failed (" + response.status + ")");
  }
}

export async function renameMeeting(
  id: string,
  title: string,
): Promise<{ id: string; title: string }> {
  return request<{ id: string; title: string }>(
    "/meetings/" + id,
    {
      method: "PATCH",
      body: JSON.stringify({ title }),
    },
  );
}

export async function retryMeeting(
  id: string,
): Promise<{ id: string; status: string }> {
  return request<{ id: string; status: string }>(
    "/meetings/" + id + "/retry",
    { method: "POST" },
  );
}

export async function getSearchStatus(): Promise<{
  indexed_meetings: string[];
  chunks: number;
  embedding_model: string;
  chunk_size: number;
  chunk_overlap: number;
}> {
  return request("/search/status");
}

export async function searchMeetings(
  query: string,
  meetingId?: string,
  limit = 10,
): Promise<{ query: string; results: SearchSource[] }> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  if (meetingId) params.set("meeting_id", meetingId);

  return request(`/search?${params}`);
}

/**
 * Ask a question about one meeting or all of them. The answer arrives as
 * JSON lines; each event is passed to onEvent as soon as it is read.
 */
export async function streamChat(
  body: { question: string; meeting_id?: string; history: ChatTurn[] },
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/chat`, {
    method: "POST",
    cache: "no-store",
    headers: { Accept: "application/x-ndjson", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok || !response.body) {
    let message = `Chat failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === "string") message = data.detail;
    } catch {
      // not JSON
    }
    throw new Error(message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (line.trim()) onEvent(JSON.parse(line) as ChatEvent);
    }
  }

  if (buffer.trim()) onEvent(JSON.parse(buffer) as ChatEvent);
}

export function mediaUrl(id: string): string {
  return `${API_BASE_URL}/meetings/${id}/audio`;
}

export async function getSpeakerSamples(
  id: string,
): Promise<SpeakerSample[]> {
  return request<SpeakerSample[]>(`/meetings/${id}/speaker-samples`);
}

/** Save speaker names and (re)generate the summary with them. */
export async function summarizeMeeting(
  id: string,
  names: Record<string, string>,
): Promise<{ id: string; status: string; speaker_names: Record<string, string> }> {
  return request(`/meetings/${id}/summarize`, {
    method: "POST",
    body: JSON.stringify({ names }),
  });
}

export async function updateSpeakerNames(
  id: string,
  names: Record<string, string>,
): Promise<{ speaker_names: Record<string, string> }> {
  return request<{ speaker_names: Record<string, string> }>(
    "/meetings/" + id + "/speakers",
    {
      method: "PUT",
      body: JSON.stringify({ names }),
    },
  );
}