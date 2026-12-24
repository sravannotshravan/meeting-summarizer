# Configuration

Set these in `.env` next to `docker-compose.yml` (Docker), or in the shell
for local development. Restart with `docker compose up -d` after changes.

## Docker / ports

| Variable | Default | Meaning |
|---|---|---|
| `HF_TOKEN` | required | Hugging Face token with access to `pyannote/speaker-diarization-community-1` |
| `FRONTEND_PORT` | `5173` | Web UI on the host |
| `BACKEND_PORT` | `8000` | FastAPI on the host |
| `LLAMA_PORT` | `8080` | llama.cpp on the host |
| `LLAMA_N_GPU_LAYERS` | `99` | Layers of Qwen on the GPU; `0` runs it on the CPU (slow) |

## Language model

| Variable | Default | Meaning |
|---|---|---|
| `LLAMA_TEMPERATURE` | `0.1` | Used for summaries and chat, and as llama-server's own default (`--temp`). Low keeps answers close to the transcript |
| `LLAMA_URL` | `http://llama-server:8080/v1/chat/completions` | Chat completions endpoint |
| `LLAMA_MODEL` | `Qwen3-8B` | Model name sent in requests |
| `SUMMARY_DIRECT_CHARS` | `18000` | Transcripts longer than this are summarized in parts (map-reduce) |
| `SUMMARY_PART_CHARS` | `12000` | Size of each part for long meetings |
| `SUMMARY_PART_OVERLAP` | `800` | Characters shared between neighbouring parts |

## Speech and speakers

| Variable | Default | Meaning |
|---|---|---|
| `WHISPER_CLI_PATH` | `/usr/local/bin/whisper-cli` | whisper.cpp binary |
| `WHISPER_MODEL_PATH` | `/models/whisper/ggml-small.bin` | Whisper model, downloaded on first start |
| `HF_HOME` | `/root/.cache/huggingface` | Where pyannote and the embedding model are cached |

## Search and chat

See [rag.md](rag.md).

| Variable | Default | Meaning |
|---|---|---|
| `EMBEDDING_MODEL` | `intfloat/multilingual-e5-small` | sentence-transformers model for vector search. Changing it needs `data/rag` removed (vector sizes differ) |
| `EMBEDDING_DEVICE` | `cpu` | `cuda` to embed on the GPU (uses video memory Qwen also needs) |
| `RAG_DIR` | `data/rag` | Vector index and manifest |
| `RAG_CHUNK_SIZE` | `1200` | Characters per chunk |
| `RAG_CHUNK_OVERLAP` | `250` | Characters shared between neighbouring chunks |
| `RAG_TOP_K` | `6` | Chunks given to the model per answer |
| `RAG_KEYWORD_WEIGHT` | `0.4` | Weight of BM25 in rank fusion |
| `RAG_VECTOR_WEIGHT` | `0.6` | Weight of vector search in rank fusion |
| `RAG_HISTORY_MESSAGES` | `6` | Earlier chat messages sent with a follow-up |
| `RAG_MAX_TOKENS` | `900` | Longest chat answer, in tokens |

After changing chunking or the embedding model, rebuild the index with
`POST /search/reindex` (see [rag.md](rag.md#keeping-the-index-up-to-date)).

## Privacy switches

Set in `docker-compose.yml` for the backend:

| Variable | Value | Why |
|---|---|---|
| `LANGSMITH_TRACING`, `LANGCHAIN_TRACING_V2` | `false` | LangChain never sends traces to LangSmith |
| `HF_HUB_DISABLE_TELEMETRY` | `1` | No Hugging Face usage telemetry |

## Other

| Variable | Default | Meaning |
|---|---|---|
| `CORS_ORIGINS` | `*` in Docker | Allowed browser origins for direct API calls |
| `VITE_API_URL` | empty in Docker, `http://127.0.0.1:8000` in dev | Where the web app sends API requests (build time) |

## Browser preferences

The Settings page stores these in the browser (`localStorage`), not on the
server: show captions, follow playback in the transcript, default playback
speed, ask before deleting.
