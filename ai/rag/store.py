"""
The search index: a FAISS vector store on disk plus a manifest.

    data/rag/faiss/       FAISS index and its document store (LangChain format)
    data/rag/manifest.json
        meeting_id -> {"ids": [...document ids...], "indexed_at": ..., "chunks": n}

The manifest is how one meeting's chunks are found again: to replace them
when speakers or the title change, to delete them with the meeting, and to
build the keyword (BM25) index over exactly the documents that are in the
vector index.

The FAISS document store is saved with pickle by LangChain. Loading it needs
allow_dangerous_deserialization=True; that is safe here because only this
application writes data/rag/. Do not load an index from anywhere else.
"""

import json
import threading
from datetime import datetime, timezone

import faiss
from langchain_community.docstore.in_memory import InMemoryDocstore
from langchain_community.vectorstores import FAISS
from langchain_community.vectorstores.utils import DistanceStrategy
from langchain_core.documents import Document
from langchain_huggingface import HuggingFaceEmbeddings

from ai.rag.config import (
    EMBEDDING_DEVICE,
    EMBEDDING_MODEL,
    RAG_DIR,
    uses_e5_prefixes,
)

INDEX_DIR = RAG_DIR / "faiss"
MANIFEST_PATH = RAG_DIR / "manifest.json"


class MeetingIndex:
    """Thread-safe wrapper around the FAISS store and the manifest."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self._embeddings: HuggingFaceEmbeddings | None = None
        self._store: FAISS | None = None
        self._manifest: dict[str, dict] | None = None

    # ── Loading ─────────────────────────────────────────

    @property
    def embeddings(self) -> HuggingFaceEmbeddings:
        if self._embeddings is None:
            passage = {"normalize_embeddings": True}
            query = {"normalize_embeddings": True}

            if uses_e5_prefixes():
                passage["prompt"] = "passage: "
                query["prompt"] = "query: "

            self._embeddings = HuggingFaceEmbeddings(
                model_name=EMBEDDING_MODEL,
                model_kwargs={"device": EMBEDDING_DEVICE},
                encode_kwargs=passage,
                query_encode_kwargs=query,
            )

        return self._embeddings

    @property
    def store(self) -> FAISS:
        with self.lock:
            if self._store is None:
                if (INDEX_DIR / "index.faiss").exists():
                    self._store = FAISS.load_local(
                        str(INDEX_DIR),
                        self.embeddings,
                        distance_strategy=DistanceStrategy.MAX_INNER_PRODUCT,
                        allow_dangerous_deserialization=True,
                    )
                else:
                    dimensions = len(self.embeddings.embed_query("dimension probe"))
                    self._store = FAISS(
                        embedding_function=self.embeddings,
                        index=faiss.IndexFlatIP(dimensions),
                        docstore=InMemoryDocstore({}),
                        index_to_docstore_id={},
                        distance_strategy=DistanceStrategy.MAX_INNER_PRODUCT,
                    )

            return self._store

    @property
    def manifest(self) -> dict[str, dict]:
        with self.lock:
            if self._manifest is None:
                if MANIFEST_PATH.exists():
                    self._manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
                else:
                    self._manifest = {}

            return self._manifest

    def _save(self) -> None:
        INDEX_DIR.mkdir(parents=True, exist_ok=True)
        self.store.save_local(str(INDEX_DIR))
        MANIFEST_PATH.write_text(json.dumps(self.manifest, indent=2), encoding="utf-8")

    # ── Changes ─────────────────────────────────────────

    def replace_meeting(self, meeting_id: str, documents: list[Document]) -> int:
        """Remove a meeting's old chunks and add the new ones."""

        with self.lock:
            self._remove_ids(meeting_id)

            if documents:
                ids = [document.id for document in documents]
                self.store.add_documents(documents, ids=ids)
                self.manifest[meeting_id] = {
                    "ids": ids,
                    "chunks": len(ids),
                    "indexed_at": datetime.now(timezone.utc).isoformat(),
                }

            self._save()
            return len(documents)

    def remove_meeting(self, meeting_id: str) -> None:
        with self.lock:
            if meeting_id not in self.manifest:
                return

            self._remove_ids(meeting_id)
            self._save()

    def _remove_ids(self, meeting_id: str) -> None:
        entry = self.manifest.pop(meeting_id, None)

        if entry and entry["ids"]:
            existing = [i for i in entry["ids"] if i in self.store.index_to_docstore_id.values()]
            if existing:
                self.store.delete(existing)

    # ── Reading ─────────────────────────────────────────

    def is_indexed(self, meeting_id: str) -> bool:
        return meeting_id in self.manifest

    def meeting_ids(self) -> list[str]:
        return list(self.manifest)

    def documents(self, meeting_id: str | None = None) -> list[Document]:
        """All indexed documents, or one meeting's."""

        with self.lock:
            entries = (
                [self.manifest[meeting_id]] if meeting_id in self.manifest else []
            ) if meeting_id else list(self.manifest.values())

            documents = []
            for entry in entries:
                for doc_id in entry["ids"]:
                    document = self.store.docstore.search(doc_id)
                    if isinstance(document, Document):
                        documents.append(document)

            return documents

    def count(self) -> int:
        return sum(entry["chunks"] for entry in self.manifest.values())


index = MeetingIndex()
