"""
Answering questions about meetings.

    question (+ history)
      -> CONDENSE_PROMPT | llm        follow-ups become standalone questions
      -> hybrid retrieval             BM25 + vector, one meeting or all
      -> ANSWER_PROMPT | llm          streamed, citing excerpts as [n]

stream_answer() yields events the API sends to the browser as JSON lines:
    {"type": "sources", "sources": [...]}   the numbered excerpts used
    {"type": "token", "text": "..."}        answer text as it is written
    {"type": "done"}                        or {"type": "error", "message": ...}
"""

from collections.abc import Iterator
from functools import lru_cache

from langchain_core.documents import Document
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.output_parsers import StrOutputParser
from langchain_openai import ChatOpenAI

from ai.rag.chunking import format_clock
from ai.rag.config import (
    CHAT_HISTORY_MESSAGES,
    CHAT_MAX_TOKENS,
    LLAMA_BASE_URL,
    LLAMA_MODEL,
    LLAMA_TEMPERATURE,
)
from ai.rag.prompts import (
    ANSWER_PROMPT,
    CONDENSE_PROMPT,
    SCOPE_ALL_MEETINGS,
    SCOPE_ONE_MEETING,
    SOURCE_TEMPLATE,
)
from ai.rag.retrieval import retrieve


@lru_cache(maxsize=4)
def chat_model(max_tokens: int = CHAT_MAX_TOKENS) -> ChatOpenAI:
    """Qwen on the local llama.cpp server, through its OpenAI-compatible API."""

    return ChatOpenAI(
        base_url=LLAMA_BASE_URL,
        api_key="local",  # llama.cpp ignores it, the client requires one
        model=LLAMA_MODEL,
        temperature=LLAMA_TEMPERATURE,
        max_tokens=max_tokens,
        timeout=300,
        max_retries=1,
        use_responses_api=False,
        # Qwen3: answer directly instead of writing out its reasoning first.
        extra_body={"chat_template_kwargs": {"enable_thinking": False}},
    )


def to_messages(history: list[dict]) -> list[BaseMessage]:
    messages: list[BaseMessage] = []

    for item in history[-CHAT_HISTORY_MESSAGES:]:
        content = str(item.get("content", "")).strip()
        if not content:
            continue

        if item.get("role") == "assistant":
            messages.append(AIMessage(content=content))
        else:
            messages.append(HumanMessage(content=content))

    return messages


def describe(document: Document) -> dict:
    """A retrieved chunk as the browser shows it."""

    meta = document.metadata
    return {
        "meeting_id": meta["meeting_id"],
        "title": meta["title"],
        "created_at": meta["created_at"],
        "kind": meta["kind"],
        "start": meta["start"],
        "end": meta["end"],
        "speakers": meta.get("speakers", []),
        "excerpt": meta.get("excerpt", document.page_content),
    }


def format_context(sources: list[dict]) -> str:
    blocks = []

    for number, source in enumerate(sources, start=1):
        if source["kind"] == "summary":
            when = "meeting summary"
        else:
            when = f"{format_clock(source['start'])} to {format_clock(source['end'])}"

        speakers = f", speakers: {', '.join(source['speakers'])}" if source["speakers"] else ""

        blocks.append(
            SOURCE_TEMPLATE.format(
                number=number,
                title=source["title"],
                when=when,
                speakers=speakers,
                excerpt=source["excerpt"],
            )
        )

    return "\n\n".join(blocks)


def standalone_question(question: str, history: list[BaseMessage]) -> str:
    if not history:
        return question

    chain = CONDENSE_PROMPT | chat_model(200) | StrOutputParser()
    rewritten = chain.invoke({"history": history, "question": question}).strip()

    return rewritten or question


def search(query: str, meeting_id: str | None = None, k: int = 10) -> list[dict]:
    """Search without the language model: the best matching moments."""

    return [describe(document) for document in retrieve(query, meeting_id, k)]


def stream_answer(
    question: str,
    history: list[dict],
    meeting_id: str | None = None,
    meeting_title: str | None = None,
) -> Iterator[dict]:
    try:
        messages = to_messages(history)
        query = standalone_question(question, messages)
        sources = [describe(document) for document in retrieve(query, meeting_id)]

        yield {"type": "sources", "sources": sources, "query": query}

        if not sources:
            yield {
                "type": "token",
                "text": (
                    "There's nothing to search yet. Meetings can be searched "
                    "once their summary has been written."
                ),
            }
            yield {"type": "done"}
            return

        scope = (
            SCOPE_ONE_MEETING.format(title=meeting_title or "this meeting")
            if meeting_id
            else SCOPE_ALL_MEETINGS
        )

        chain = ANSWER_PROMPT | chat_model() | StrOutputParser()

        for text in chain.stream(
            {
                "scope": scope,
                "context": format_context(sources),
                "history": messages,
                "question": question,
            }
        ):
            if text:
                yield {"type": "token", "text": text}

        yield {"type": "done"}

    except Exception as error:  # reported to the browser, logged by the API
        yield {"type": "error", "message": f"{type(error).__name__}: {error}"}
        raise
