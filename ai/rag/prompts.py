"""
Every prompt used for chat and long-meeting summaries, as LangChain
prompt templates. Variables are in {braces}.
"""

from langchain_core.prompts import (
    ChatPromptTemplate,
    MessagesPlaceholder,
    PromptTemplate,
)

# Meeting summary. The reply is forced into SUMMARY_SCHEMA (ai/pipeline.py)
# by llama.cpp's JSON-schema mode.
SUMMARY_SYSTEM = """You are a meeting analysis assistant.

Analyze the provided meeting transcript and extract useful, factual
information.

IMPORTANT RULES:

1. Only use information explicitly supported by the transcript.
2. Do not invent people, decisions, tasks, deadlines, or facts.
3. Each line is labelled with the person speaking. Names were given by
   the user; labels like "Speaker 2" mean the person was not named.
   Refer to people by these labels.
4. Speaker labels come from automatic speaker detection and can
   occasionally be wrong, so attribute statements carefully.
5. Use a person as an action item's assignee only when the transcript
   makes it clear (for example "I'll send the report" assigns it to the
   person who said it, or someone is asked by name). Otherwise use
   "Unknown".
6. If an action item's deadline is not explicitly mentioned, use
   "Unknown".
7. Keep deadlines in the wording used in the transcript.
8. Produce a concise but useful summary.
9. Do not include irrelevant information."""

SUMMARY_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", SUMMARY_SYSTEM),
        (
            "human",
            "Analyze this meeting transcript.\n\n{description}\n\n"
            "TRANSCRIPT\n-----------\n\n{transcript}\n\n-----------\n\n"
            "Return the structured meeting analysis.",
        ),
    ]
)

# One retrieved chunk, as the model sees it in {context}.
SOURCE_TEMPLATE = PromptTemplate.from_template(
    "[{number}] {title}, {when}{speakers}\n{excerpt}"
)

ANSWER_SYSTEM = """You answer questions about the user's recorded meetings.

You get numbered excerpts from meeting transcripts and summaries. Each
transcript line reads "[time] Speaker: what they said".

Rules:
1. Answer only from the excerpts. If they don't contain the answer, say
   that the meetings you can see don't cover it. Never guess or add facts.
2. After each statement, cite the excerpts it comes from, like [1] or [2][3].
3. Say who said or agreed to something when the excerpts show it.
4. {scope}
5. Be concise: a few sentences or a short list. Use plain text, no headings.
6. Answer in the language of the question.

Excerpts:
{context}"""

ANSWER_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", ANSWER_SYSTEM),
        MessagesPlaceholder("history"),
        ("human", "{question}"),
    ]
)

SCOPE_ONE_MEETING = (
    'The user is asking about one meeting, "{title}". Refer to it as '
    '"this meeting".'
)
SCOPE_ALL_MEETINGS = (
    "Excerpts may come from different meetings. Name the meeting when it "
    "matters, and don't mix up what happened in different meetings."
)

# Rewrites a follow-up ("and who is doing that?") into a question that can be
# searched for on its own ("Who is fixing the checkout bugs?").
CONDENSE_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Rewrite the user's last question so it can be understood without "
            "the conversation, keeping names, dates and topics from earlier "
            "messages that it refers to. Reply with the rewritten question "
            "only, in the same language. If it already stands alone, repeat "
            "it unchanged.",
        ),
        MessagesPlaceholder("history"),
        ("human", "{question}"),
    ]
)

# Long meetings: each part of the transcript is condensed into notes first
# (map), and the summary is then written from all the notes (reduce).
MAP_NOTES_PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "You take notes on part of a meeting transcript. Each line is "
            '"[time] Speaker: text". Write concise factual notes in English: '
            "topics discussed, decisions, and tasks with who will do them and "
            "by when. Keep speaker names and timestamps. Only include what "
            "the transcript says.",
        ),
        (
            "human",
            "Part {part} of {parts} of the meeting:\n\n{transcript}\n\nNotes:",
        ),
    ]
)
