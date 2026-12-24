"""Settings for search and chat, read from environment variables."""

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _int(name: str, default: int) -> int:
    return int(os.getenv(name, str(default)))


def _float(name: str, default: float) -> float:
    return float(os.getenv(name, str(default)))


# Where the vector index and its manifest are stored.
RAG_DIR = Path(os.getenv("RAG_DIR", str(PROJECT_ROOT / "data" / "rag")))

# Embedding model (sentence-transformers). The e5 family expects
# "query: " / "passage: " prefixes, which are applied automatically.
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "intfloat/multilingual-e5-small")
EMBEDDING_DEVICE = os.getenv("EMBEDDING_DEVICE", "cpu")

# Chunking: characters per chunk and characters shared between neighbours.
CHUNK_SIZE = _int("RAG_CHUNK_SIZE", 1200)
CHUNK_OVERLAP = _int("RAG_CHUNK_OVERLAP", 250)

# Retrieval.
TOP_K = _int("RAG_TOP_K", 6)
KEYWORD_WEIGHT = _float("RAG_KEYWORD_WEIGHT", 0.4)
VECTOR_WEIGHT = _float("RAG_VECTOR_WEIGHT", 0.6)

# How many earlier chat messages are sent with a follow-up question.
CHAT_HISTORY_MESSAGES = _int("RAG_HISTORY_MESSAGES", 6)
CHAT_MAX_TOKENS = _int("RAG_MAX_TOKENS", 900)

# Chat model: the same llama.cpp server that writes summaries.
LLAMA_URL = os.getenv("LLAMA_URL", "http://127.0.0.1:8080/v1/chat/completions")
LLAMA_BASE_URL = LLAMA_URL.split("/chat/completions")[0]
LLAMA_MODEL = os.getenv("LLAMA_MODEL", "Qwen3-8B")
LLAMA_TEMPERATURE = _float("LLAMA_TEMPERATURE", 0.1)


def uses_e5_prefixes() -> bool:
    return "e5" in EMBEDDING_MODEL.lower()
