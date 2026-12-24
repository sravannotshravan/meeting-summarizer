# CharchaNotes

CharchaNotes is a local-first meeting transcription and notes application. It accepts audio/video recordings, creates a timestamped transcript, identifies speakers, aligns speakers to transcript segments, asks you who each voice belongs to, generates a structured summary with a local Qwen model, and lets you watch, read, search and chat with your meetings in one web UI.

No meeting audio, transcript, or summary is sent to a hosted AI API. The application runs FastAPI, whisper.cpp, pyannote, llama.cpp, LangChain, and React locally or in Docker.

**Documentation:** [docs/](docs/README.md): [architecture](docs/architecture.md), [search and chat (RAG)](docs/rag.md), [API](docs/api.md), [configuration](docs/configuration.md), [frontend](docs/frontend.md), [dependencies](docs/dependencies.md).

![A meeting in CharchaNotes: video with captions, a seek bar coloured by speaker, and the transcript following playback](docs/images/meeting-light.png)

## Screenshots

**Name the speakers.** Play a clip of each voice and type who it is before the summary is written.

![The "Who's speaking?" panel with a voice clip and a name box for each speaker](docs/images/naming.png)

**Ask your meetings.** Answers cite the moments they came from, with the best matches alongside.

![The Ask page answering "When is the launch?" with a citation, its sources and matching moments](docs/images/ask.png)

**Summary with owners and deadlines.**

![A summary with key points, decisions and a table of action items](docs/images/summary.png)

**Dark mode.** Light, dark, or follow the system.

![The meeting page in dark mode](docs/images/meeting-dark.png)

## Demo Video

Recorded before the redesign, so it shows the earlier interface.

https://github.com/user-attachments/assets/7758476e-ba4f-434e-8f06-6089b796b38f

## What CharchaNotes does

- Uploads MP3, MP4, M4A, WAV, WebM, OGG, and FLAC recordings.
- Transcribes with whisper.cpp (`ggml-small`) and detects speakers with `pyannote/speaker-diarization-community-1`.
- **Asks who is who before summarizing**: plays a short clip of each voice and lets you type their name.
- Writes a structured summary (overview, key points, decisions, action items with owners and deadlines) with Qwen3-8B, using the names. Long meetings are summarized in parts first (map-reduce).
- **Video player with captions**: the line being spoken with the speaker's name, a seek bar coloured by speaker, keyboard shortcuts, `.srt` subtitle download.
- Line-by-line transcript that follows playback; click a line to play from there; find in transcript.
- **Ask your meetings** (RAG with LangChain): questions across all meetings or about one meeting, answered with citations that play the moment they came from. Hybrid keyword (BM25) + vector (FAISS) retrieval, chunking with overlap, prompt templates. See [docs/rag.md](docs/rag.md).
- Rename speakers or meetings at any time; rewrite the summary with new names.
- Retries the pipeline after a failure; deletes one or several meetings with their files.

## Architecture

```
Browser
  React 19 + TypeScript + Vite
        |
        | REST / audio streaming
        v
FastAPI + Uvicorn
  upload, status, artifacts, retry, delete, speaker names, search, chat
        |
        +--> Background pipeline
        |      whisper.cpp -> pyannote -> alignment -> (you name speakers)
        |      -> llama.cpp summary -> search index
        |
        +--> Search and chat (LangChain)
        |      chunks -> e5 embeddings -> FAISS + BM25 -> prompt -> Qwen3
        |      data/rag/
        |
        +--> SQLite: data/meetings.db
        +--> Files: data/meetings/{uuid}/
        |
        +--> llama-server:8080
               Qwen3-8B-GGUF:Q4_K_M
```

In Docker, Nginx serves the compiled React application and proxies `/health`, `/meetings...`, `/search` and `/chat` requests to FastAPI (page loads of `/meetings/<id>` get the app; see [docs/architecture.md](docs/architecture.md#one-url-two-meanings)). The browser therefore uses one origin: `http://localhost:5173`.

## Docker setup

### Requirements

- Docker Desktop or Docker Engine with Docker Compose v2.
- A Hugging Face account and token.
- Docker configured for GPU access if you want GPU inference/diarization.
- Enough disk space for:
  - the Python/PyTorch/pyannote image,
  - the Whisper model,
  - the Qwen3-8B GGUF model downloaded by llama.cpp,
  - meeting recordings and artifacts.

### One-command setup

Run this from the repository root:

```bash
chmod +x docker-setup.sh
./docker-setup.sh
```

The script:

1. Checks that Docker is available.
2. Prompts for `HF_TOKEN` without echoing it.
3. Writes the token to the local `.env` file.
4. Builds the backend and frontend images.
5. Starts all services in the background.
6. Prints service status and local URLs.

The token is passed at runtime. It is not copied into a Docker image layer.

### Windows PowerShell setup

Start Docker Desktop with Linux containers enabled. From the repository folder, run:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\docker-setup.ps1
```

The script securely prompts for your Hugging Face token, writes it to .env, builds the images, and starts the complete stack. It uses the same docker-compose.yml as the Bash setup.

If PowerShell blocks script execution, run:

```powershell
powershell.exe -ExecutionPolicy Bypass -File .\docker-setup.ps1
```

Windows service URLs:

- Web UI: http://localhost:5173
- FastAPI Swagger UI: http://localhost:8000/docs
- FastAPI health: http://localhost:8000/health
- llama.cpp health: http://localhost:8080/health

Useful Windows commands:

```powershell
docker compose ps
docker compose logs -f
docker compose logs -f backend
docker compose logs -f llama-server
docker compose down
```

To start again without rebuilding:

```powershell
docker compose up -d
```

### What downloads on first start

The backend entrypoint downloads:

```
ggerganov/whisper.cpp/ggml-small.bin
```

using the Hugging Face token and stores it in the named volume `charchanotes-whisper-models`.

The llama.cpp container uses the exact model reference:

```
Qwen/Qwen3-8B-GGUF:Q4_K_M
```

with the equivalent of your local command:

```bash
llama-server \
  -hf Qwen/Qwen3-8B-GGUF:Q4_K_M \
  -ngl 99 \
  -c 8192 \
  --host 0.0.0.0 \
  --port 8080
```

The llama.cpp cache is stored in `charchanotes-llama-cache`, so the model is not downloaded again after the volume is populated.

### Docker services

| Service | Container | Host URL | Responsibility |
|---|---|---:|---|
| `llama-server` | `charchanotes-llama-server` | `localhost:8080` | Qwen3-8B inference via llama.cpp |
| `backend` | `charchanotes-backend` | `localhost:8000` | FastAPI, pipeline, SQLite, artifact storage |
| `frontend` | `charchanotes-frontend` | `localhost:5173` | Nginx, React SPA, API reverse proxy |

Open:

- Web UI: http://localhost:5173
- FastAPI Swagger UI: http://localhost:8000/docs
- FastAPI ReDoc: http://localhost:8000/redoc
- Backend health: http://localhost:8000/health
- llama.cpp health: http://localhost:8080/health

Useful commands:

```bash
docker compose ps
docker compose logs -f
docker compose logs -f backend
docker compose logs -f llama-server
docker compose restart
docker compose down
```

`docker compose down` keeps named model volumes. To remove downloaded model caches too:

```bash
docker compose down -v
```

### GPU and CPU settings

The default is `LLAMA_N_GPU_LAYERS=99`, matching your local command. If the Docker host has no usable GPU, set this in `.env`:

```env
LLAMA_N_GPU_LAYERS=0
```

The same Docker image can then run llama.cpp on CPU, although Qwen3-8B will be substantially slower.

Pyannote automatically selects CUDA when PyTorch can see a GPU and otherwise uses CPU.

### Docker environment variables

```env
HF_TOKEN=hf_your_token_here
FRONTEND_PORT=5173
BACKEND_PORT=8000
LLAMA_PORT=8080
LLAMA_N_GPU_LAYERS=99
```

The application-side defaults are:

```env
WHISPER_CLI_PATH=/usr/local/bin/whisper-cli
WHISPER_MODEL_PATH=/models/whisper/ggml-small.bin
LLAMA_URL=http://llama-server:8080/v1/chat/completions
LLAMA_MODEL=Qwen3-8B
LLAMA_TEMPERATURE=0.1
EMBEDDING_MODEL=intfloat/multilingual-e5-small
CORS_ORIGINS=*
```

Every variable, including search and chat settings: [docs/configuration.md](docs/configuration.md).

## Local development

Docker is the recommended reproducible deployment. For local development, the equivalent workflow is:

### Start llama.cpp

```bash
cd ~/meeting-summarizer

~/llama.cpp/build/bin/llama-server \
  -hf Qwen/Qwen3-8B-GGUF:Q4_K_M \
  -ngl 99 \
  -c 8192 \
  --host 127.0.0.1 \
  --port 8080
```

### Start FastAPI

```bash
cd ~/meeting-summarizer
source .venv/bin/activate

uvicorn api.main:app \
  --host 0.0.0.0 \
  --port 8000 \
  --reload
```

### Start React/Vite

```bash
cd ~/meeting-summarizer/frontend
npm run dev -- --host 0.0.0.0
```

For local development, the frontend defaults to `http://127.0.0.1:8000`. Set `VITE_API_URL` if the backend runs elsewhere.

## Backend specification

### FastAPI application

The API entrypoint is `api.main:app`.

FastAPI provides:

- Typed request and response handling.
- Multipart file uploads.
- OpenAPI schema and interactive Swagger/ReDoc documentation.
- CORS configuration through `CORS_ORIGINS`.
- Background scheduling of the long-running pipeline.
- Health checks for Docker Compose.

The current local worker uses a single `ThreadPoolExecutor` worker. This is appropriate for a local privacy-first application because GPU/model work is serialized and two large meetings do not compete for the same model resources.

### Pipeline states

```
uploaded -> queued -> transcribing -> transcribed -> diarizing
         -> awaiting_speakers (you name the voices) -> summarizing -> completed
```

Any failing step sets `failed`. Details: [docs/architecture.md](docs/architecture.md#processing-a-recording).

Retrying a failed meeting removes generated files (keeping the recording) and runs everything again.

### API endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | API health |
| GET / POST | `/meetings` | List meetings / upload a recording |
| GET / PATCH / DELETE | `/meetings/{id}` | Details / rename / delete |
| POST | `/meetings/{id}/retry` | Process again |
| GET | `/meetings/{id}/audio` | The recording (seekable) |
| GET | `/meetings/{id}/transcript`, `/speaker-transcript`, `/summary` | Results |
| GET | `/meetings/{id}/speaker-samples` | Clips of each voice for naming |
| POST | `/meetings/{id}/summarize` | Save speaker names and write the summary |
| PUT | `/meetings/{id}/speakers` | Save speaker names only |
| GET | `/search` | Hybrid search over all meetings or one |
| POST | `/chat` | Streamed answer with sources |
| GET / POST | `/search/status`, `/search/reindex` | Index status / rebuild |

Full reference with examples: [docs/api.md](docs/api.md).

### Storage

SQLite database:

```
data/meetings.db
```

Per-meeting files:

```
data/meetings/{uuid}/
  recording.<extension>
  transcript.json
  diarization.json
  speaker_transcript.json
  summary.json
data/rag/
  faiss/              search index (vectors)
  manifest.json       which chunks belong to which meeting
```

The Docker Compose backend mounts `./data:/app/data`, so recordings and generated artifacts remain on the host.

## LLM integration

llama.cpp exposes an OpenAI-compatible endpoint at:

```
http://llama-server:8080/v1/chat/completions
```

The backend sends:

- Model: `Qwen3-8B`
- Temperature: `0.1` (`LLAMA_TEMPERATURE`, also llama-server's default via `--temp`)
- Maximum output tokens: `1200`
- Thinking disabled through `chat_template_kwargs.enable_thinking=false`
- JSON schema response format

The model server itself is started with:

```
-hf Qwen/Qwen3-8B-GGUF:Q4_K_M
-ngl 99
-c 8192
--temp 0.1
--host 0.0.0.0
--port 8080
```

### Prompts

All prompts are LangChain prompt templates in `ai/rag/prompts.py`: the summary prompt (`SUMMARY_PROMPT`), notes for long meetings (`MAP_NOTES_PROMPT`), and the chat prompts (`CONDENSE_PROMPT`, `ANSWER_PROMPT`). The summary tells Qwen that each line is `[timestamp] Speaker: text`, that names came from the user, and to assign action items only when the transcript makes the owner clear.

Summaries are constrained by `SUMMARY_SCHEMA` (llama.cpp JSON-schema mode) to:

```json
{
  "summary": "string",
  "key_points": ["string"],
  "decisions": ["string"],
  "action_items": [
    {
      "task": "string",
      "assignee": "string",
      "deadline": "string"
    }
  ]
}
```

## Frontend specification

React 19 + TypeScript + Vite. Pages: meetings list (`/`), meeting (`/meetings/:id`), Ask (`/ask`), Settings (`/settings`).

- **Meeting page**: video/audio player with speaker captions and a speaker-coloured seek bar, synchronized transcript, "Who's speaking?" naming step, summary, and **Ask about this meeting** chat.
- **Ask page**: chat across all meetings with matching moments beside it.

Details, keyboard shortcuts and design notes: [docs/frontend.md](docs/frontend.md).

### Frontend configuration

Vite uses:

```env
VITE_API_URL=http://127.0.0.1:8000
```

In Docker, `VITE_API_URL` is empty because Nginx proxies the API paths to the backend service.

## Troubleshooting

### Backend exits because HF_TOKEN is missing

Run:

```bash
./docker-setup.sh
```

or add a valid token to `.env`:

```env
HF_TOKEN=hf_...
```

The token must have access to `pyannote/speaker-diarization-community-1`.

### llama-server is unhealthy

Inspect:

```bash
docker compose logs llama-server
```

Confirm that the host can access Hugging Face and that the model reference is exactly:

```
Qwen/Qwen3-8B-GGUF:Q4_K_M
```

If the host has no GPU, set `LLAMA_N_GPU_LAYERS=0`.

### Backend is unhealthy

Inspect:

```bash
docker compose logs backend
```

The first backend start may take time because it downloads `ggml-small.bin` and initializes the Python dependencies/model cache.

### Frontend loads but API calls fail

Confirm:

```bash
docker compose ps
curl http://localhost:8000/health
curl http://localhost:5173/health
```

The Nginx container must be running and its upstream service must be named `backend`.

### Reset only application data

Stop the stack, then remove the host data directory contents you no longer need. This deletes recordings and meeting results, so back them up first.

## Repository structure

```
CharchaNotes/
  ai/                  Whisper, diarization, alignment, summarization pipeline
  ai/rag/              Search and chat: chunking, retrieval, prompts (LangChain)
  docs/                Documentation
  api/                 FastAPI application and routes
  backend/             SQLite and filesystem storage
  frontend/            React/Vite application and Nginx configuration
  data/                Runtime database and meeting artifacts
  docker/              Container entrypoint scripts
  Dockerfile.backend   Whisper + FastAPI runtime image
  Dockerfile.frontend  Vite build + Nginx image
  docker-compose.yml   llama.cpp, backend, and frontend services
  docker-setup.sh      HF token prompt and Docker startup helper
```

## License

This project is for personal use.
