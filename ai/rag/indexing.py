"""Keeping the search index in step with the meetings database."""

import json
from pathlib import Path

from ai.rag.chunking import meeting_documents
from ai.rag.store import index
from backend.storage import get_meeting

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _load_json(relative_path: str | None) -> dict | None:
    if not relative_path:
        return None

    path = PROJECT_ROOT / relative_path
    if not path.exists():
        return None

    return json.loads(path.read_text(encoding="utf-8"))


def index_meeting(meeting_id: str) -> int:
    """(Re)index one meeting. Returns the number of chunks stored."""

    meeting = get_meeting(meeting_id)

    if meeting is None:
        index.remove_meeting(meeting_id)
        return 0

    transcript = _load_json(meeting.speaker_transcript_path)

    if not transcript:
        index.remove_meeting(meeting_id)
        return 0

    documents = meeting_documents(
        meeting_id=meeting.id,
        title=meeting.title,
        created_at=meeting.created_at,
        segments=transcript.get("segments", []),
        names=meeting.speaker_names or {},
        summary=_load_json(meeting.summary_path),
    )

    count = index.replace_meeting(meeting_id, documents)
    print(f"Indexed meeting {meeting_id}: {count} chunks", flush=True)
    return count


def remove_meeting(meeting_id: str) -> None:
    index.remove_meeting(meeting_id)


def index_missing(meeting_ids: list[str]) -> int:
    """Index completed meetings that aren't in the index yet."""

    done = 0

    for meeting_id in meeting_ids:
        if not index.is_indexed(meeting_id):
            try:
                index_meeting(meeting_id)
                done += 1
            except Exception as error:
                print(f"Indexing failed for {meeting_id}: {error}", flush=True)

    return done
