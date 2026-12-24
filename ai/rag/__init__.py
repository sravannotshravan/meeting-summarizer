"""
Search and chat over meetings (retrieval-augmented generation).

    chunking.py   transcript + summary -> overlapping LangChain Documents
    store.py      FAISS vector index on disk, plus a manifest per meeting
    retrieval.py  hybrid retriever: BM25 keyword search + vector search
    prompts.py    every prompt, as LangChain prompt templates
    chat.py       chat model, question condensing and answer streaming
    indexing.py   keeps the index in step with the meetings database

See docs/rag.md for the design.
"""
