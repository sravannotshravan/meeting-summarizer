"""
Turn a meeting into LangChain Documents for the search index.

A meeting gives two kinds of documents:

* transcript chunks: the speaker-labelled transcript ("[m:ss] Name: text"
  per line) split with RecursiveCharacterTextSplitter. The splitter prefers
  to break between lines, then sentences, then words, and neighbouring
  chunks share CHUNK_OVERLAP characters so a thought that crosses a chunk
  boundary is still found whole in one of them. Each chunk records the
  time range and speakers of the lines it covers, so a search hit can
  jump straight to that moment in the recording.
* the summary: overview, key points, decisions and action items, so
  questions like "what did we decide about X" can match the summary too.

Every chunk starts with a one-line header naming the meeting, which helps
both keyword search (titles) and the model (which meeting a passage is from).
"""

from bisect import bisect_right
from datetime import datetime

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter

from ai.rag.config import CHUNK_OVERLAP, CHUNK_SIZE

SEPARATORS = ["\n", ". ", "? ", "! ", "; ", ", ", " ", ""]


def make_splitter(
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
) -> RecursiveCharacterTextSplitter:
    return RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=SEPARATORS,
        keep_separator="end",
        add_start_index=True,
        strip_whitespace=False,
    )


def format_clock(seconds: float) -> str:
    total = int(seconds)
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)

    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"

    return f"{minutes}:{secs:02d}"


def speaker_name(speaker: str, names: dict[str, str]) -> str:
    if names.get(speaker):
        return names[speaker]

    if speaker == "UNKNOWN":
        return "Unknown speaker"

    digits = "".join(ch for ch in speaker if ch.isdigit())
    return f"Speaker {int(digits) + 1}" if digits else speaker


def meeting_header(title: str, created_at: str) -> str:
    try:
        date = datetime.fromisoformat(created_at).strftime("%d %b %Y")
    except ValueError:
        date = created_at[:10]

    return f"Meeting: {title} ({date})"


def transcript_documents(
    meeting_id: str,
    title: str,
    created_at: str,
    segments: list[dict],
    names: dict[str, str],
) -> list[Document]:
    lines: list[str] = []
    line_segments: list[dict] = []

    for segment in segments:
        text = (segment.get("text") or "").strip()
        if not text:
            continue

        name = speaker_name(segment.get("speaker", "UNKNOWN"), names)
        lines.append(f"[{format_clock(segment.get('start', 0))}] {name}: {text}")
        line_segments.append({**segment, "name": name})

    if not lines:
        return []

    # Character offset where each line starts in the joined text.
    offsets: list[int] = []
    position = 0
    for line in lines:
        offsets.append(position)
        position += len(line) + 1

    full_text = "\n".join(lines)
    header = meeting_header(title, created_at)
    pieces = make_splitter().create_documents([full_text])

    documents = []

    for number, piece in enumerate(pieces):
        start_char = piece.metadata["start_index"]
        end_char = start_char + max(1, len(piece.page_content.rstrip()))

        first = max(0, bisect_right(offsets, start_char) - 1)
        last = max(first, bisect_right(offsets, end_char - 1) - 1)
        covered = line_segments[first : last + 1]

        speakers = list(dict.fromkeys(item["name"] for item in covered))
        excerpt = piece.page_content.strip()

        documents.append(
            Document(
                id=f"{meeting_id}:transcript:{number}",
                page_content=f"{header}\n{excerpt}",
                metadata={
                    "meeting_id": meeting_id,
                    "title": title,
                    "created_at": created_at,
                    "kind": "transcript",
                    "chunk": number,
                    "start": float(covered[0].get("start", 0)),
                    "end": float(covered[-1].get("end", covered[-1].get("start", 0))),
                    "speakers": speakers,
                    "excerpt": excerpt,
                },
            )
        )

    return documents


def summary_text(summary: dict) -> str:
    parts = [summary.get("summary", "").strip()]

    if summary.get("key_points"):
        parts.append("Key points:\n" + "\n".join(f"- {p}" for p in summary["key_points"]))

    if summary.get("decisions"):
        parts.append("Decisions:\n" + "\n".join(f"- {d}" for d in summary["decisions"]))

    if summary.get("action_items"):
        parts.append(
            "Action items:\n"
            + "\n".join(
                f"- {item.get('task')} (who: {item.get('assignee')}, when: {item.get('deadline')})"
                for item in summary["action_items"]
            )
        )

    return "\n\n".join(part for part in parts if part)


def summary_documents(
    meeting_id: str,
    title: str,
    created_at: str,
    summary: dict,
) -> list[Document]:
    text = summary_text(summary)
    if not text:
        return []

    header = meeting_header(title, created_at)
    pieces = make_splitter().split_text(text)

    return [
        Document(
            id=f"{meeting_id}:summary:{number}",
            page_content=f"{header}\nSummary of the meeting:\n{piece.strip()}",
            metadata={
                "meeting_id": meeting_id,
                "title": title,
                "created_at": created_at,
                "kind": "summary",
                "chunk": number,
                "start": 0.0,
                "end": 0.0,
                "speakers": [],
                "excerpt": piece.strip(),
            },
        )
        for number, piece in enumerate(pieces)
    ]


def meeting_documents(
    meeting_id: str,
    title: str,
    created_at: str,
    segments: list[dict],
    names: dict[str, str],
    summary: dict | None,
) -> list[Document]:
    documents = transcript_documents(meeting_id, title, created_at, segments, names)

    if summary:
        documents += summary_documents(meeting_id, title, created_at, summary)

    return documents
