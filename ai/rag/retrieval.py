"""
Hybrid retrieval: keyword search (BM25) and vector search, combined.

* BM25 finds exact words: names, product codes, numbers, jargon that an
  embedding model may blur together.
* Vector search finds meaning: "when do we ship" matches "launch date".

LangChain's EnsembleRetriever runs both and merges the two ranked lists with
weighted Reciprocal Rank Fusion, so a chunk ranked well by either method
comes out near the top, and one ranked well by both comes out first.

For chat about one meeting, both retrievers only see that meeting's chunks:
BM25 is built from them alone and the vector search is filtered by
meeting_id.
"""

import re

from langchain_classic.retrievers import EnsembleRetriever
from langchain_community.retrievers import BM25Retriever
from langchain_core.documents import Document

from ai.rag.config import KEYWORD_WEIGHT, TOP_K, VECTOR_WEIGHT
from ai.rag.store import index

WORD = re.compile(r"\w+", re.UNICODE)

# Very common words carry no signal for keyword matching.
STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "but", "by", "did", "do",
    "does", "for", "from", "had", "has", "have", "he", "her", "his", "i",
    "in", "is", "it", "its", "me", "my", "of", "on", "or", "our", "she",
    "so", "that", "the", "their", "them", "they", "this", "to", "was",
    "we", "were", "what", "when", "where", "which", "who", "why", "will",
    "with", "you", "your",
}


def tokenize(text: str) -> list[str]:
    return [
        word
        for word in WORD.findall(text.lower())
        if word not in STOPWORDS
    ]


def build_retriever(
    meeting_id: str | None = None,
    k: int = TOP_K,
) -> EnsembleRetriever | None:
    documents = index.documents(meeting_id)

    if not documents:
        return None

    keyword = BM25Retriever.from_documents(
        documents,
        k=k,
        preprocess_func=tokenize,
    )

    search_kwargs: dict = {"k": k, "fetch_k": max(k * 8, len(documents))}
    if meeting_id:
        search_kwargs["filter"] = {"meeting_id": meeting_id}

    vector = index.store.as_retriever(search_kwargs=search_kwargs)

    return EnsembleRetriever(
        retrievers=[keyword, vector],
        weights=[KEYWORD_WEIGHT, VECTOR_WEIGHT],
    )


def retrieve(
    query: str,
    meeting_id: str | None = None,
    k: int = TOP_K,
) -> list[Document]:
    """Top chunks for a query, best first, at most k."""

    with index.lock:
        retriever = build_retriever(meeting_id, k)

        if retriever is None:
            return []

        return retriever.invoke(query)[:k]
