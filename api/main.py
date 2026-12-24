import json
import os
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from ai.pipeline import (
    default_speaker_label,
    load_speaker_segments,
    process_existing_meeting,
    retry_meeting,
    summarize_meeting,
)
from backend.database import get_connection, initialize_database
from backend.storage import create_meeting, update_meeting


PROJECT_ROOT = Path(__file__).resolve().parent.parent
MEETINGS_DIR = PROJECT_ROOT / "data" / "meetings"

executor = ThreadPoolExecutor(max_workers=1)


def run_pipeline(meeting_id: str, audio_path: Path) -> None:
    """Run a meeting pipeline and make worker failures visible in logs."""
    try:
        process_existing_meeting(meeting_id, audio_path)
    except Exception:
        print(
            f"Pipeline failed for meeting {meeting_id}",
            flush=True,
        )
        raise


def run_retry_pipeline(meeting_id: str, audio_path: Path) -> None:
    """Clear previous artifacts and run a retry with visible failures."""
    try:
        retry_meeting(meeting_id, audio_path)
    except Exception:
        print(
            f"Retry pipeline failed for meeting {meeting_id}",
            flush=True,
        )
        raise


def run_summary(meeting_id: str) -> None:
    """Summarize with the saved speaker names; failures go to the logs."""
    try:
        summarize_meeting(meeting_id)
    except Exception:
        print(
            f"Summary failed for meeting {meeting_id}",
            flush=True,
        )
        raise


def run_index(meeting_id: str) -> None:
    """Re-index a meeting for search if it is already searchable."""
    from ai.rag.indexing import index_meeting
    from ai.rag.store import index

    try:
        if index.is_indexed(meeting_id):
            index_meeting(meeting_id)
    except Exception as error:
        print(f"Re-indexing failed for {meeting_id}: {error}", flush=True)


def run_unindex(meeting_ids: list[str]) -> None:
    from ai.rag.indexing import remove_meeting

    for meeting_id in meeting_ids:
        try:
            remove_meeting(meeting_id)
        except Exception as error:
            print(f"Removing {meeting_id} from search failed: {error}", flush=True)


def run_index_missing() -> None:
    """Index completed meetings that are not searchable yet."""
    from ai.rag.indexing import index_missing

    connection = get_connection()
    rows = connection.execute(
        "SELECT id FROM meetings WHERE status = 'completed'"
    ).fetchall()
    connection.close()

    try:
        added = index_missing([row["id"] for row in rows])
        if added:
            print(f"Indexed {added} meeting(s) for search", flush=True)
    except Exception as error:
        print(f"Search backfill failed: {error}", flush=True)


def run_reindex_all() -> None:
    from ai.rag.indexing import index_meeting

    connection = get_connection()
    rows = connection.execute(
        "SELECT id FROM meetings WHERE status = 'completed'"
    ).fetchall()
    connection.close()

    for row in rows:
        try:
            index_meeting(row["id"])
        except Exception as error:
            print(f"Re-indexing failed for {row['id']}: {error}", flush=True)


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    meeting_id: str | None = None
    history: list[ChatMessage] = Field(default_factory=list)


class SpeakerNamesUpdate(BaseModel):
    names: dict[str, str] = Field(default_factory=dict)


class MeetingTitleUpdate(BaseModel):
    title: str


class BulkDeleteRequest(BaseModel):
    ids: list[str] = Field(default_factory=list)


app = FastAPI(
    title="CharchaNotes API",
    description="Local AI meeting transcription and summarization API",
    version="0.1.0",
)


cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def meeting_row_dict(row) -> dict:
    result = dict(row)

    try:
        result["speaker_names"] = json.loads(
            result.get("speaker_names") or "{}"
        )
    except json.JSONDecodeError:
        result["speaker_names"] = {}

    return result


def get_meeting_row(meeting_id: str):
    connection = get_connection()

    row = connection.execute(
        """
        SELECT *
        FROM meetings
        WHERE id = ?
        """,
        (meeting_id,),
    ).fetchone()

    connection.close()
    return row


def resolve_meeting_path(relative_path: str | None) -> Path | None:
    if not relative_path:
        return None

    path = (PROJECT_ROOT / relative_path).resolve()

    if PROJECT_ROOT not in path.parents:
        raise HTTPException(
            status_code=400,
            detail="Invalid meeting file path",
        )

    return path


def delete_meeting_files(meeting_id: str) -> None:
    meeting_dir = (MEETINGS_DIR / meeting_id).resolve()

    if MEETINGS_DIR not in meeting_dir.parents:
        return

    if meeting_dir.exists():
        shutil.rmtree(meeting_dir)


@app.on_event("startup")
def startup() -> None:
    initialize_database()
    # Make meetings from before search existed (or a lost index) searchable.
    executor.submit(run_index_missing)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/meetings")
def list_meetings() -> list[dict]:
    connection = get_connection()

    rows = connection.execute(
        """
        SELECT *
        FROM meetings
        ORDER BY created_at DESC
        """
    ).fetchall()

    connection.close()

    return [
        meeting_row_dict(row)
        for row in rows
    ]


@app.post("/meetings", status_code=202)
async def upload_meeting(
    file: UploadFile = File(...),
    title: str | None = Form(None),
) -> dict:
    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="No filename provided",
        )

    allowed_extensions = {
        ".mp3",
        ".mp4",
        ".m4a",
        ".wav",
        ".webm",
        ".ogg",
        ".flac",
    }

    extension = Path(file.filename).suffix.lower()

    if extension not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type: {extension}",
        )

    meeting_title = (
        title.strip()
        if title and title.strip()
        else Path(file.filename).stem
    )

    meeting = create_meeting(
        title=meeting_title,
        original_filename=file.filename,
    )

    meeting_id = meeting.id
    meeting_dir = MEETINGS_DIR / meeting_id
    meeting_dir.mkdir(parents=True, exist_ok=True)

    audio_path = meeting_dir / f"recording{extension}"

    try:
        with audio_path.open("wb") as destination:
            while True:
                chunk = await file.read(1024 * 1024)

                if not chunk:
                    break

                destination.write(chunk)

    except Exception as error:
        update_meeting(
            meeting_id,
            status="failed",
        )

        raise HTTPException(
            status_code=500,
            detail=f"Failed to save recording: {error}",
        ) from error

    finally:
        await file.close()

    relative_audio_path = audio_path.relative_to(PROJECT_ROOT)

    update_meeting(
        meeting_id,
        audio_path=str(relative_audio_path),
        status="queued",
    )

    # Submit the normal pipeline only.
    # retry_meeting is used by the retry endpoint below.
    executor.submit(
        run_pipeline,
        meeting_id,
        audio_path,
    )

    return {
        "id": meeting_id,
        "title": meeting_title,
        "filename": file.filename,
        "status": "queued",
    }


@app.get("/meetings/{meeting_id}")
def get_meeting(meeting_id: str) -> dict:
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    return meeting_row_dict(row)


@app.patch("/meetings/{meeting_id}")
def rename_meeting(
    meeting_id: str,
    payload: MeetingTitleUpdate,
) -> dict:
    title = payload.title.strip()

    if not title:
        raise HTTPException(
            status_code=400,
            detail="Meeting title cannot be empty",
        )

    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    update_meeting(
        meeting_id,
        title=title,
    )

    executor.submit(run_index, meeting_id)

    return {
        "id": meeting_id,
        "title": title,
    }


@app.post("/meetings/{meeting_id}/retry", status_code=202)
def retry_failed_meeting(meeting_id: str) -> dict:
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    if row["status"] not in {"failed", "queued"}:
        raise HTTPException(
            status_code=409,
            detail="Only failed or queued meetings can be retried",
        )

    audio_path = resolve_meeting_path(row["audio_path"])

    if audio_path is None or not audio_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Recording file not found",
        )

    update_meeting(
        meeting_id,
        status="queued",
    )

    executor.submit(
        run_retry_pipeline,
        meeting_id,
        audio_path,
    )

    return {
        "id": meeting_id,
        "status": "queued",
    }


@app.get("/meetings/{meeting_id}/transcript")
def get_transcript(meeting_id: str):
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    transcript_path = resolve_meeting_path(
        row["transcript_path"]
    )

    if transcript_path is None or not transcript_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Transcript not available",
        )

    with transcript_path.open(
        "r",
        encoding="utf-8",
    ) as file:
        return json.load(file)


@app.get("/meetings/{meeting_id}/speaker-transcript")
def get_speaker_transcript(meeting_id: str):
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    transcript_path = resolve_meeting_path(
        row["speaker_transcript_path"]
    )

    if transcript_path is None or not transcript_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Speaker transcript not available",
        )

    with transcript_path.open(
        "r",
        encoding="utf-8",
    ) as file:
        return json.load(file)


def merge_speaker_turns(
    segments: list[dict],
    max_gap: float = 1.0,
) -> list[dict]:
    """Join consecutive segments by the same speaker into turns."""

    turns: list[dict] = []

    for segment in segments:
        speaker = segment.get("speaker", "UNKNOWN")
        start = float(segment.get("start", 0))
        end = float(segment.get("end", start))
        text = (segment.get("text") or "").strip()

        previous = turns[-1] if turns else None

        if (
            previous
            and previous["speaker"] == speaker
            and start - previous["end"] <= max_gap
        ):
            previous["end"] = max(previous["end"], end)
            previous["text"] = f"{previous['text']} {text}".strip()
        else:
            turns.append({
                "speaker": speaker,
                "start": start,
                "end": end,
                "text": text,
            })

    return turns


def pick_speaker_clips(
    turns: list[dict],
    count: int = 3,
    clip_length: float = 10.0,
) -> list[dict]:
    """
    Choose clips where one speaker talks on their own long enough
    to recognise: prefer turns of 4-12 s, then longer ones, spread
    across the meeting.
    """

    def score(turn: dict) -> float:
        length = turn["end"] - turn["start"]

        if 4.0 <= length <= 12.0:
            return 100 + length

        if length > 12.0:
            return 90

        return length

    chosen: list[dict] = []

    for turn in sorted(turns, key=score, reverse=True):
        if turn["end"] - turn["start"] < 1.0:
            continue

        # Clips from different parts of the meeting are more useful.
        if any(abs(turn["start"] - clip["start"]) < 20 for clip in chosen):
            continue

        chosen.append({
            "start": round(turn["start"], 2),
            "end": round(min(turn["end"], turn["start"] + clip_length), 2),
            "text": turn["text"],
        })

        if len(chosen) == count:
            break

    if not chosen and turns:
        longest = max(turns, key=lambda turn: turn["end"] - turn["start"])
        chosen.append({
            "start": round(longest["start"], 2),
            "end": round(min(longest["end"], longest["start"] + clip_length), 2),
            "text": longest["text"],
        })

    return sorted(chosen, key=lambda clip: clip["start"])


def apply_speaker_names(
    meeting_id: str,
    row,
    raw_names: dict[str, str],
) -> dict[str, str]:
    """Save speaker names and write them into the speaker transcript."""

    names = {
        speaker.strip(): label.strip()
        for speaker, label in raw_names.items()
        if speaker.strip() and label.strip()
    }

    update_meeting(
        meeting_id,
        speaker_names=names,
    )

    transcript_path = resolve_meeting_path(
        row["speaker_transcript_path"]
    )

    if transcript_path and transcript_path.exists():
        with transcript_path.open(
            "r",
            encoding="utf-8",
        ) as file:
            transcript = json.load(file)

        for segment in transcript.get("segments", []):
            speaker = segment.get("speaker", "UNKNOWN")
            segment["speaker_label"] = names.get(
                speaker,
                speaker,
            )

        with transcript_path.open(
            "w",
            encoding="utf-8",
        ) as file:
            json.dump(
                transcript,
                file,
                indent=2,
                ensure_ascii=False,
            )

    return names


@app.get("/meetings/{meeting_id}/speaker-samples")
def get_speaker_samples(meeting_id: str) -> list[dict]:
    """
    For each detected speaker: talk time and a few short clips
    (time ranges in the recording) the user can play to tell
    who is who.
    """

    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    transcript_path = resolve_meeting_path(
        row["speaker_transcript_path"]
    )

    if transcript_path is None or not transcript_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Speaker transcript not available",
        )

    turns = merge_speaker_turns(
        load_speaker_segments(transcript_path)
    )

    speakers: list[str] = []

    for turn in turns:
        if turn["speaker"] != "UNKNOWN" and turn["speaker"] not in speakers:
            speakers.append(turn["speaker"])

    samples = []

    for speaker in speakers:
        own_turns = [
            turn for turn in turns
            if turn["speaker"] == speaker
        ]

        samples.append({
            "speaker": speaker,
            "default_label": default_speaker_label(speaker),
            "talk_time": round(
                sum(turn["end"] - turn["start"] for turn in own_turns),
                1,
            ),
            "turns": len(own_turns),
            "clips": pick_speaker_clips(own_turns),
        })

    return samples


@app.post("/meetings/{meeting_id}/summarize", status_code=202)
def summarize_with_names(
    meeting_id: str,
    payload: SpeakerNamesUpdate,
) -> dict:
    """Save the speaker names, then (re)generate the summary with them."""

    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    if row["status"] not in {"awaiting_speakers", "completed", "failed"}:
        raise HTTPException(
            status_code=409,
            detail="This meeting is still being processed",
        )

    transcript_path = resolve_meeting_path(
        row["speaker_transcript_path"]
    )

    if transcript_path is None or not transcript_path.exists():
        raise HTTPException(
            status_code=409,
            detail="Speakers have not been detected for this meeting yet",
        )

    names = apply_speaker_names(
        meeting_id,
        row,
        payload.names,
    )

    update_meeting(
        meeting_id,
        status="summarizing",
    )

    executor.submit(
        run_summary,
        meeting_id,
    )

    return {
        "id": meeting_id,
        "status": "summarizing",
        "speaker_names": names,
    }


@app.put("/meetings/{meeting_id}/speakers")
def update_speaker_names(
    meeting_id: str,
    payload: SpeakerNamesUpdate,
) -> dict:
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    names = apply_speaker_names(
        meeting_id,
        row,
        payload.names,
    )

    executor.submit(run_index, meeting_id)

    return {
        "speaker_names": names,
    }


@app.get("/meetings/{meeting_id}/summary")
def get_summary(meeting_id: str):
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    summary_path = resolve_meeting_path(
        row["summary_path"]
    )

    if summary_path is None or not summary_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Summary not available",
        )

    with summary_path.open(
        "r",
        encoding="utf-8",
    ) as file:
        return json.load(file)


@app.get("/meetings/{meeting_id}/audio")
def get_audio(meeting_id: str):
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    audio_path = resolve_meeting_path(row["audio_path"])

    if audio_path is None or not audio_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Recording not available",
        )

    return FileResponse(audio_path)


@app.delete("/meetings/{meeting_id}")
def delete_meeting(meeting_id: str) -> dict:
    row = get_meeting_row(meeting_id)

    if row is None:
        raise HTTPException(
            status_code=404,
            detail="Meeting not found",
        )

    connection = get_connection()

    connection.execute(
        """
        DELETE FROM meetings
        WHERE id = ?
        """,
        (meeting_id,),
    )

    connection.commit()
    connection.close()

    delete_meeting_files(meeting_id)
    executor.submit(run_unindex, [meeting_id])

    return {
        "message": "Meeting deleted",
        "id": meeting_id,
    }


@app.delete("/meetings")
def delete_multiple_meetings(
    payload: BulkDeleteRequest,
) -> dict:
    meeting_ids = list(
        dict.fromkeys(
            meeting_id.strip()
            for meeting_id in payload.ids
            if meeting_id.strip()
        )
    )

    if not meeting_ids:
        raise HTTPException(
            status_code=400,
            detail="No meeting IDs provided",
        )

    connection = get_connection()

    deleted_ids = []

    for meeting_id in meeting_ids:
        row = connection.execute(
            """
            SELECT id
            FROM meetings
            WHERE id = ?
            """,
            (meeting_id,),
        ).fetchone()

        if row is None:
            continue

        connection.execute(
            """
            DELETE FROM meetings
            WHERE id = ?
            """,
            (meeting_id,),
        )

        deleted_ids.append(meeting_id)

    connection.commit()
    connection.close()

    for meeting_id in deleted_ids:
        delete_meeting_files(meeting_id)

    executor.submit(run_unindex, deleted_ids)

    return {
        "message": "Meetings deleted",
        "ids": deleted_ids,
        "count": len(deleted_ids),
    }


# ============================================================
# Search and chat (RAG) - see docs/rag.md
# ============================================================


@app.get("/search")
def search_meetings(
    q: str,
    meeting_id: str | None = None,
    limit: int = 10,
) -> dict:
    """Hybrid keyword + vector search. Returns matching moments, best first."""
    from ai.rag.chat import search

    query = q.strip()

    if not query:
        raise HTTPException(status_code=400, detail="Type something to search for")

    if meeting_id and get_meeting_row(meeting_id) is None:
        raise HTTPException(status_code=404, detail="Meeting not found")

    return {
        "query": query,
        "results": search(query, meeting_id, max(1, min(limit, 30))),
    }


@app.post("/chat")
def chat(payload: ChatRequest) -> StreamingResponse:
    """
    Answer a question about one meeting (meeting_id) or all of them.
    Streams JSON lines: sources, then tokens, then done (or error).
    """
    from ai.rag.chat import stream_answer

    title = None

    if payload.meeting_id:
        row = get_meeting_row(payload.meeting_id)

        if row is None:
            raise HTTPException(status_code=404, detail="Meeting not found")

        title = row["title"]

    def events():
        try:
            for event in stream_answer(
                payload.question.strip(),
                [message.model_dump() for message in payload.history],
                payload.meeting_id,
                title,
            ):
                yield json.dumps(event, ensure_ascii=False) + "\n"
        except Exception:
            import traceback

            traceback.print_exc()

    return StreamingResponse(
        events(),
        media_type="application/x-ndjson",
        # Ask nginx to pass each line on immediately instead of buffering.
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )


@app.get("/search/status")
def search_status() -> dict:
    from ai.rag.config import CHUNK_OVERLAP, CHUNK_SIZE, EMBEDDING_MODEL
    from ai.rag.store import index

    return {
        "indexed_meetings": index.meeting_ids(),
        "chunks": index.count(),
        "embedding_model": EMBEDDING_MODEL,
        "chunk_size": CHUNK_SIZE,
        "chunk_overlap": CHUNK_OVERLAP,
    }


@app.post("/search/reindex", status_code=202)
def reindex_all() -> dict:
    """Rebuild the search index for every completed meeting."""
    executor.submit(run_reindex_all)
    return {"status": "reindexing"}
