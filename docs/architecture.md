# Architecture

CharchaNotes turns a meeting recording into a speaker-labelled transcript, a
structured summary, and a searchable knowledge base you can chat with. All of
it runs on your computer: no audio, transcript or question is sent to an
online AI service.

## Services

```
Browser ──> frontend (nginx, :5173) ──> backend (FastAPI, :8000) ──> llama-server (:8080)
              React app                   pipeline, search, chat        Qwen3-8B (llama.cpp)
              proxies /meetings,          SQLite + files in ./data
              /search, /chat, /health
```

| Service | Container | Does |
|---|---|---|
| `frontend` | `charchanotes-frontend` | Serves the React app and proxies API paths to the backend |
| `backend` | `charchanotes-backend` | FastAPI: uploads, the processing pipeline, search and chat |
| `llama-server` | `charchanotes-llama-server` | Runs Qwen3-8B with an OpenAI-compatible API |

### One URL, two meanings

The page `/meetings/<id>` and the API endpoint `/meetings/<id>` share a path.
nginx decides by the request's `Accept` header: a browser loading a page asks
for `text/html` and gets the React app; the app's own requests ask for JSON
and go to FastAPI. Responses carry `Vary: Accept`, and the app's requests use
`cache: "no-store"`, so the browser never serves one in place of the other.
See `frontend/nginx.conf`.

## Models

| Job | Model | Runs on |
|---|---|---|
| Speech to text | whisper.cpp `ggml-small` | GPU (CUDA build) |
| Telling voices apart (diarization) | `pyannote/speaker-diarization-community-1` | GPU if PyTorch sees one |
| Summaries and chat answers | Qwen3-8B, Q4_K_M GGUF, via llama.cpp | GPU |
| Search embeddings | `intfloat/multilingual-e5-small` (sentence-transformers) | CPU |

All language model calls use temperature 0.1 (`LLAMA_TEMPERATURE`) so answers
stay close to what was said. Qwen3's "thinking" mode is turned off.

## Processing a recording

```
upload ─> queued ─> transcribing ─> transcribed ─> diarizing ─> awaiting_speakers
                                                                     │  user names the speakers
                                                                     ▼  (or skips)
                                         completed <─ summarizing <──┘
                                             │
                                             └─> indexed for search and chat
```

Any step that raises an error sets the status to `failed`.

1. **Normalize audio** (`ai/pipeline.py: prepare_audio`): ffmpeg converts the
   upload (audio or video) to 16 kHz mono WAV.
2. **Transcribe** (`transcribe`): whisper.cpp writes `transcript.json` with
   timestamped segments and the detected language.
3. **Find speakers** (`create_speaker_transcript`): pyannote splits the audio by
   voice (`diarization.json`); `ai/alignment.py` gives each Whisper segment the
   speaker who talks most during it (`speaker_transcript.json`).
4. **Wait for names** (`awaiting_speakers`): the pipeline stops. The meeting
   page plays a short clip of each voice and asks who it is. If no separate
   voices were found, this step is skipped.
5. **Summarize** (`summarize_meeting`): the transcript, with the names, goes to
   Qwen as `[m:ss] Name: text` lines. Long meetings are condensed in parts
   first (see below). The answer is forced into a JSON schema:
   overview, key points, decisions, action items (task, who, when).
6. **Index** (`ai/rag/indexing.py`): the transcript and summary are chunked,
   embedded and added to the search index. See [rag.md](rag.md).

### Long meetings

Qwen runs with an 8,192-token context. A transcript longer than
`SUMMARY_DIRECT_CHARS` (18,000 characters, roughly 45 minutes of talk) would
not fit with the prompt and the answer, so `summarize_any_length` uses
map-reduce:

* **map**: the transcript is split into overlapping parts
  (`SUMMARY_PART_CHARS` 12,000, `SUMMARY_PART_OVERLAP` 800) with LangChain's
  `RecursiveCharacterTextSplitter`, breaking between lines. Each part is
  turned into notes with `MAP_NOTES_PROMPT`, one part at a time.
* **reduce**: the notes, in order, go through the normal summary prompt.

### Renaming and re-summarizing

Speakers can be renamed at any time. "Save names" updates the transcript,
captions and search index straight away; "Save and rewrite summary" also
writes a new summary with the new names.

### Retrying

`POST /meetings/{id}/retry` deletes the generated files (not the recording)
and runs the whole pipeline again.

## Concurrency

The backend runs pipeline work on a single worker thread
(`ThreadPoolExecutor(max_workers=1)`): transcription, diarization, summaries
and indexing run one at a time, so two long jobs never fight over GPU memory.
Search and chat requests are answered directly, in parallel with that worker.
The search index is guarded by a lock so a chat never reads it half-updated.

## Where data lives

Everything is under `./data` on the host (mounted at `/app/data`):

```
data/
  meetings.db                 SQLite: one row per meeting (title, status, paths, speaker names)
  meetings/<id>/
    recording.<ext>           the original upload
    audio_normalized.wav      16 kHz mono copy used by the models
    transcript.json           Whisper output
    diarization.json          who spoke when
    speaker_transcript.json   transcript segments with speaker IDs and names
    summary.json              the structured summary
  rag/
    faiss/                    vector index (index.faiss, index.pkl)
    manifest.json             which index entries belong to which meeting
```

Model downloads are kept in Docker volumes (`charchanotes-llama-cache`,
`charchanotes-hf-cache`, `charchanotes-whisper-models`) so they survive
container rebuilds.

## Code map

```
ai/
  pipeline.py      the processing steps, summary prompt call, map-reduce for long meetings
  alignment.py     matching transcript segments to speakers
  diarization.py   pyannote wrapper
  rag/             search and chat, see rag.md
api/main.py        every HTTP endpoint
backend/           SQLite schema and storage helpers
frontend/src/      React app, see frontend.md
```
