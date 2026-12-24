# API reference

The backend is FastAPI (`api/main.py`). Interactive docs are at
http://localhost:8000/docs while the stack runs. Through the web UI's nginx
the same paths work on http://localhost:5173.

All bodies are JSON unless noted. Errors return `{"detail": "message"}` with
a 4xx/5xx status.

## Meetings

| Method | Path | Does |
|---|---|---|
| GET | `/health` | `{"status": "ok"}` |
| GET | `/meetings` | All meetings, newest first |
| POST | `/meetings` | Upload a recording (multipart), starts processing |
| GET | `/meetings/{id}` | One meeting's details and status |
| PATCH | `/meetings/{id}` | Rename: `{"title": "..."}` |
| POST | `/meetings/{id}/retry` | Process a `failed` or `queued` meeting again from the start |
| DELETE | `/meetings/{id}` | Delete the meeting, its files and its search index entries |
| DELETE | `/meetings` | Delete several: `{"ids": ["...", "..."]}` |

### Upload

```bash
curl -F "file=@sync.mp4" -F "title=Weekly product sync" http://localhost:8000/meetings
```

Accepted types: `.mp3 .mp4 .m4a .wav .webm .ogg .flac`. Returns `202`:

```json
{"id": "53fdbfbc-...", "title": "Weekly product sync", "filename": "sync.mp4", "status": "queued"}
```

### Meeting object

```json
{
  "id": "53fdbfbc-9f3a-4173-b653-a7a1d89a2359",
  "title": "Weekly product sync",
  "original_filename": "sync.mp4",
  "status": "completed",
  "duration": 56.4,
  "language": "en",
  "speaker_names": {"SPEAKER_00": "Zira", "SPEAKER_01": "David"},
  "audio_path": "data/meetings/.../recording.mp4",
  "transcript_path": "...", "speaker_transcript_path": "...", "summary_path": "...",
  "created_at": "2026-12-12T17:19:24+00:00",
  "updated_at": "2026-12-12T17:21:02+00:00"
}
```

`status` is one of `uploaded`, `queued`, `transcribing`, `transcribed`,
`diarizing`, `awaiting_speakers`, `summarizing`, `completed`, `failed`. See
[architecture.md](architecture.md#processing-a-recording).

## Recording, transcript and summary

| Method | Path | Returns |
|---|---|---|
| GET | `/meetings/{id}/audio` | The original recording (audio or video). Supports `Range` requests, so players can seek |
| GET | `/meetings/{id}/transcript` | Raw whisper.cpp JSON |
| GET | `/meetings/{id}/speaker-transcript` | Segments with speakers (below) |
| GET | `/meetings/{id}/summary` | The summary (below), `404` until it exists |

Speaker transcript:

```json
{
  "language": "en",
  "duration": 56.4,
  "segments": [
    {"start": 0.0, "end": 4.2, "speaker": "SPEAKER_00", "speaker_label": "Zira", "text": "Good morning everyone."}
  ]
}
```

`speaker` is the ID from diarization (`UNKNOWN` when no voice overlapped the
segment); `speaker_label` is the saved name, if any.

Summary:

```json
{
  "summary": "The meeting discussed ...",
  "key_points": ["..."],
  "decisions": ["The launch date remains on the 20th."],
  "action_items": [{"task": "Fix checkout bugs", "assignee": "David", "deadline": "Thursday"}]
}
```

## Speakers

| Method | Path | Does |
|---|---|---|
| GET | `/meetings/{id}/speaker-samples` | Each voice with talk time and clips to play |
| POST | `/meetings/{id}/summarize` | Save names, then write (or rewrite) the summary |
| PUT | `/meetings/{id}/speakers` | Save names only; transcript and search update, summary doesn't |

### Speaker samples

```json
[
  {
    "speaker": "SPEAKER_00",
    "default_label": "Speaker 1",
    "talk_time": 33.6,
    "turns": 4,
    "clips": [
      {"start": 0.0, "end": 8.08, "text": "Good morning everyone. ..."},
      {"start": 45.76, "end": 55.76, "text": "I'll ask the legal team ..."}
    ]
  }
]
```

Clips are time ranges in the recording, not separate files. Consecutive
segments by the same speaker are joined into turns; up to three clips are
chosen per speaker, preferring turns of 4-12 seconds (where one person talks
long enough to recognise) spread across the meeting, each at most 10 seconds.

### Naming speakers and summarizing

```json
POST /meetings/{id}/summarize
{"names": {"SPEAKER_00": "Zira", "SPEAKER_01": "David"}}
```

Allowed when the status is `awaiting_speakers`, `completed` or `failed` and
the speaker transcript exists. Empty names are dropped (that speaker stays
"Speaker N"); `{"names": {}}` skips naming. Returns `202` with
`"status": "summarizing"`; poll `GET /meetings/{id}` until `completed`.

`PUT /meetings/{id}/speakers` takes the same body and returns
`{"speaker_names": {...}}`.

## Search and chat

See [rag.md](rag.md) for how these work.

### Search

```
GET /search?q=privacy%20policy&meeting_id=<optional>&limit=10
```

Hybrid keyword + vector search without the language model. `limit` is 1-30.

```json
{
  "query": "privacy policy",
  "results": [
    {
      "meeting_id": "53fdbfbc-...",
      "title": "Weekly product sync",
      "created_at": "2026-12-12T17:19:24+00:00",
      "kind": "transcript",
      "start": 39.32,
      "end": 55.76,
      "speakers": ["David", "Zira"],
      "excerpt": "[0:39] David: One more thing. ..."
    }
  ]
}
```

`kind` is `transcript` (a moment; `start`/`end` in seconds) or `summary`.

### Chat

```json
POST /chat
{
  "question": "Who is fixing the checkout bugs?",
  "meeting_id": "53fdbfbc-...",
  "history": [
    {"role": "user", "content": "What was decided?"},
    {"role": "assistant", "content": "The launch date stays on the 20th [1]."}
  ]
}
```

`meeting_id` is optional (omit it to ask across all meetings). `history` is
the conversation so far; only the last 6 messages are used.

The response is `application/x-ndjson`, one JSON object per line, streamed as
the answer is written:

```
{"type": "sources", "query": "Who is fixing the checkout bugs?", "sources": [ ...same shape as search results... ]}
{"type": "token", "text": "David"}
{"type": "token", "text": " will fix the checkout bugs by Thursday [1]."}
{"type": "done"}
```

On failure the stream ends with `{"type": "error", "message": "..."}`.
Citations `[n]` refer to `sources[n-1]`.

Reading the stream in JavaScript: `frontend/src/lib/api.ts: streamChat`.
With curl:

```bash
curl -N -H "Content-Type: application/json" \
  -d '{"question": "What did we decide?", "history": []}' \
  http://localhost:8000/chat
```

### Index status and rebuilding

| Method | Path | Does |
|---|---|---|
| GET | `/search/status` | `{"indexed_meetings": [...], "chunks": 42, "embedding_model": "...", "chunk_size": 1200, "chunk_overlap": 250}` |
| POST | `/search/reindex` | Re-index every completed meeting in the background (`202`) |
