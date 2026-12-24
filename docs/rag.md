# Search and chat (RAG)

CharchaNotes can answer questions about your meetings, either across all of
them (the **Ask** page) or about one meeting (**Ask about this meeting** on a
meeting's page). Answers cite the moments they come from, and each citation
plays the recording from that point.

It is retrieval-augmented generation (RAG) built with LangChain:

```
                      ┌──────────── indexing (after each summary) ────────────┐
meeting ─> chunking ─>│ embeddings (multilingual-e5-small) ─> FAISS on disk   │
                      │ manifest: meeting -> chunk ids                        │
                      └───────────────────────────────────────────────────────┘

question ─> condense (follow-ups only) ─> hybrid retriever ─> answer prompt ─> Qwen ─> streamed answer + sources
                                          BM25 + vector,
                                          fused with RRF
```

| Module | Role |
|---|---|
| `ai/rag/config.py` | Settings (environment variables) |
| `ai/rag/chunking.py` | Meeting -> overlapping LangChain `Document`s |
| `ai/rag/store.py` | FAISS vector store and manifest, thread-safe |
| `ai/rag/indexing.py` | Keeps the index in step with the database |
| `ai/rag/retrieval.py` | Hybrid retriever (BM25 + vector) |
| `ai/rag/prompts.py` | Every prompt, as LangChain prompt templates |
| `ai/rag/chat.py` | Chat model, question condensing, streaming answers |

## LangChain packages used

| Package | Used for |
|---|---|
| `langchain-core` | `Document`, prompt templates, messages, output parsers, runnables (`prompt \| llm \| parser`) |
| `langchain-text-splitters` | `RecursiveCharacterTextSplitter` for chunking |
| `langchain-huggingface` | `HuggingFaceEmbeddings` (sentence-transformers) |
| `langchain-community` | `FAISS` vector store, `BM25Retriever` |
| `langchain-classic` | `EnsembleRetriever` (moved here in LangChain 1.0) |
| `langchain-openai` | `ChatOpenAI`, pointed at the local llama.cpp server |

## Chunking

`ai/rag/chunking.py` makes two kinds of documents per meeting.

### Transcript chunks

1. Every transcript segment becomes one line: `[m:ss] Name: text`, using the
   names the user gave the speakers.
2. The lines are joined and split with `RecursiveCharacterTextSplitter`:
   * `chunk_size` = **1,200** characters (`RAG_CHUNK_SIZE`), about 250-300
     tokens: enough for a short exchange between people, small enough that a
     hit points at one moment.
   * `chunk_overlap` = **250** characters (`RAG_CHUNK_OVERLAP`), about 20%:
     a question and its answer that straddle a boundary still appear together
     in one chunk.
   * separators, in order of preference: line break, sentence end
     (`. ` `? ` `! `), `; `, `, `, space. So chunks end between turns
     whenever possible and never mid-word.
   * `add_start_index=True` records where each chunk starts in the text.
3. Using those offsets, each chunk is mapped back to the transcript lines it
   covers, which gives its metadata:

| Metadata | Example | Used for |
|---|---|---|
| `meeting_id`, `title`, `created_at` | | filtering by meeting, showing the source |
| `kind` | `transcript` | |
| `start`, `end` | `45.76`, `62.1` | jumping the player to the moment |
| `speakers` | `["Zira", "David"]` | showing who is talking |
| `excerpt` | the chunk text | showing and quoting the passage |
| `chunk` | `3` | ordering |

4. The stored text starts with a header line, `Meeting: <title> (<date>)`,
   so keyword search matches meeting titles and the model knows which meeting
   a passage is from.

Document ids are stable (`<meeting>:transcript:<n>`), so re-indexing a
meeting replaces its chunks instead of duplicating them.

### Summary chunks

The summary (overview, key points, decisions, action items with owners and
deadlines) is turned into text and split the same way, with `kind` =
`summary`. Questions like "what did we decide about pricing?" often match the
summary better than the raw conversation.

## Embeddings and the vector store

* Model: `intfloat/multilingual-e5-small` (`EMBEDDING_MODEL`), 384 dimensions,
  about 470 MB, works across about 100 languages, so meetings Whisper
  transcribes in Hindi, Telugu or other languages can be searched too.
  e5 models expect `passage: ` before stored text and `query: ` before
  questions; `store.py` adds these through `encode_kwargs` /
  `query_encode_kwargs`. Vectors are normalized.
* It runs on the CPU (`EMBEDDING_DEVICE=cpu`) so it doesn't compete with Qwen
  for video memory. The model downloads once into the `charchanotes-hf-cache`
  volume.
* Store: FAISS `IndexFlatIP` (exact inner-product search, which is cosine
  similarity on normalized vectors), saved to `data/rag/faiss/`. Exact search
  is fast at meeting scale (tens of thousands of chunks).
* `data/rag/manifest.json` lists each meeting's chunk ids. It is used to
  replace or delete one meeting's chunks and to build the keyword index from
  exactly the documents in the vector store.

The FAISS document store is pickled by LangChain, and loading it requires
`allow_dangerous_deserialization=True`. That is safe because only CharchaNotes
writes `data/rag/`; never copy an index into it from elsewhere.

## Retrieval: keyword + vector

`ai/rag/retrieval.py` builds an `EnsembleRetriever` from two retrievers:

| Retriever | Good at | Weight |
|---|---|---|
| `BM25Retriever` (keyword) | exact words: names, numbers, product names, jargon | 0.4 (`RAG_KEYWORD_WEIGHT`) |
| FAISS (vector) | meaning: "when do we ship" finds "launch date" | 0.6 (`RAG_VECTOR_WEIGHT`) |

`EnsembleRetriever` merges the two ranked lists with weighted **Reciprocal
Rank Fusion**: each chunk scores `weight / (60 + rank)` from each list it
appears in. A chunk found by both rises to the top, and a strong hit from
either still makes it in. The top `RAG_TOP_K` (6) chunks are used for an
answer; the search panel shows up to 12.

BM25 tokenization (`tokenize`) lowercases, splits on Unicode word characters
(so non-Latin scripts work) and drops very common English words. The BM25
index is built per request from the manifest's documents. That is fast at
this scale and is never out of date.

**One meeting**: for "Ask about this meeting" both retrievers see only that
meeting's chunks. BM25 is built from them alone, and the vector search uses
`filter={"meeting_id": ...}` with `fetch_k` large enough to search all of
them.

## Prompt templates

All prompts are LangChain templates in `ai/rag/prompts.py`:

| Template | Type | Variables | Used for |
|---|---|---|---|
| `SUMMARY_PROMPT` | `ChatPromptTemplate` | `description`, `transcript` | Meeting summaries (JSON-schema output) |
| `MAP_NOTES_PROMPT` | `ChatPromptTemplate` | `part`, `parts`, `transcript` | Notes on each part of a long meeting |
| `CONDENSE_PROMPT` | `ChatPromptTemplate` + `MessagesPlaceholder("history")` | `history`, `question` | Turning follow-ups into standalone questions |
| `ANSWER_PROMPT` | `ChatPromptTemplate` + `MessagesPlaceholder("history")` | `scope`, `context`, `history`, `question` | The answer |
| `SOURCE_TEMPLATE` | `PromptTemplate` | `number`, `title`, `when`, `speakers`, `excerpt` | Formatting each retrieved chunk inside `context` |

The answer prompt tells the model to:

1. answer only from the excerpts, and say so when they don't cover the question;
2. cite excerpts as `[1]`, `[2][3]` after each statement;
3. say who said or agreed to something;
4. scope: refer to "this meeting" (one meeting), or name meetings and not mix
   them up (all meetings);
5. be concise, plain text;
6. answer in the language of the question.

Each chunk in `{context}` looks like:

```
[2] Weekly product sync, 0:39 to 0:56, speakers: David, Zira
[0:39] David: One more thing. We need someone to review the privacy policy...
[0:45] Zira: I'll ask the legal team to review the privacy policy by next Monday.
```

## A chat turn, step by step (`ai/rag/chat.py`)

1. The last `RAG_HISTORY_MESSAGES` (6) messages become LangChain
   `HumanMessage` / `AIMessage` objects.
2. If there is history, `CONDENSE_PROMPT | llm | StrOutputParser()` rewrites
   the question so it can be searched on its own ("and by when?" becomes "By
   when will David fix the checkout bugs?").
3. The hybrid retriever finds the top chunks for that question.
4. The API sends a `sources` event with the numbered chunks.
5. `ANSWER_PROMPT | llm | StrOutputParser()` is **streamed**; each piece of
   text is sent as a `token` event, then `done`.

The chat model is `ChatOpenAI` pointed at llama.cpp
(`base_url=http://llama-server:8080/v1`), temperature `LLAMA_TEMPERATURE`
(0.1), at most `RAG_MAX_TOKENS` (900) tokens, with
`chat_template_kwargs.enable_thinking=false` so Qwen3 answers directly.

The browser shows `[n]` as buttons. On the Ask page a citation opens the
meeting at that moment (`/meetings/<id>?t=<seconds>`); in a meeting's chat
it seeks the player directly.

Conversations live in the browser tab (`sessionStorage`), one per meeting
plus one for the Ask page. "New conversation" clears it. Nothing about chats
is stored on the server.

## Keeping the index up to date

| Event | What happens |
|---|---|
| Summary written (first time or rewritten) | Meeting indexed |
| Speakers renamed ("Save names") | Re-indexed, so search uses the new names |
| Meeting renamed | Re-indexed (titles are in every chunk) |
| Meeting deleted | Its chunks are removed |
| Backend starts | Completed meetings missing from the index are indexed |
| `POST /search/reindex` | Every completed meeting is indexed again |

Only `completed` meetings are indexed: a meeting is searchable once its
summary exists. Indexing runs on the pipeline worker thread, after the
summary, and a failure there is logged without affecting the meeting.

Re-index everything after changing `EMBEDDING_MODEL`, `RAG_CHUNK_SIZE` or
`RAG_CHUNK_OVERLAP`. A different embedding model also needs the old index
removed first, because vector sizes differ:

```powershell
docker compose stop backend
Remove-Item -Recurse -Force data\rag
docker compose start backend      # rebuilds the index on start-up
```

## Privacy

* Embeddings are computed locally; the model is only downloaded once.
* The chat model is the local llama.cpp server.
* LangSmith tracing is off (`LANGSMITH_TRACING=false`,
  `LANGCHAIN_TRACING_V2=false`) and Hugging Face telemetry is disabled
  (`HF_HUB_DISABLE_TELEMETRY=1`) in `docker-compose.yml`.

## Limits

* Retrieval quality depends on the transcript: Whisper mishearings ("products
  sink" for "product sync") are searched as written. Vector search softens
  this; keyword search does not.
* Speaker names in chunks are only as good as diarization. If two voices were
  merged, answers attribute their words to one person.
* Questions that need the whole meeting ("list everything Zira said") can only
  see the top 6 chunks. Use the summary or the transcript for those.
* The index is rebuilt per meeting, not incrementally per line; very long
  meetings take a few seconds to re-index on CPU.
