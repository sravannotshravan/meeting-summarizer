# Python dependencies

The backend image installs Python packages in three hash-checked steps
(`Dockerfile.backend`):

| Step | Source | File |
|---|---|---|
| 1. `torch`, `torchaudio` 2.9.1 (CUDA 12.8 build), without dependencies | PyTorch index (`TORCH_INDEX`) | pinned in the Dockerfile |
| 2. CUDA libraries for torch (NVIDIA wheels, `triton`) | PyTorch index | `requirements-gpu.lock` |
| 3. Everything else | PyPI (`PYPI_INDEX`) | `requirements.lock` |

Steps 2 and 3 use `--require-hashes --no-deps`: every file must match a
SHA-256 in the lock, and nothing unlisted is installed. `requirements.txt`
lists only the direct dependencies, as loose ranges; the lock is what
actually gets installed.

`requirements-gpu.lock` holds PyPI's hashes plus, for `triton`, the hash
PyTorch's index publishes for its own build of the same version. That file
differs from PyPI's.

## Adding or updating a package

1. Add it to `requirements.txt`.
2. Resolve the lock in a Linux Python 3.12 container, keeping torch at the
   version the image installs, and preferring the versions already locked
   (uv keeps existing pins from the output file unless they must change):

   ```bash
   mkdir lock && cp requirements.txt lock/ && cp requirements.lock lock/new.lock
   printf 'torch==2.9.1\ntorchaudio==2.9.1\n' > lock/torch.txt
   docker run --rm -v "$PWD/lock:/w" python:3.12-slim sh -c '
     pip install -q uv && cd /w &&
     uv pip compile requirements.txt -c torch.txt --generate-hashes \
       --python-version 3.12 --python-platform x86_64-manylinux_2_28 \
       --index-url https://pypi.org/simple -o new.lock'
   ```

3. Remove `torch`, `torchaudio`, `triton` and every `nvidia-*` entry from
   `lock/new.lock`. Steps 1 and 2 install those, and PyPI's torch would
   replace the CUDA build. Then copy it over `requirements.lock`.
4. Check what changed (`git diff requirements.lock`) and look up any package
   you don't recognise before building.
5. `docker compose build backend`.

## Search and chat packages

Added for [search and chat](rag.md):

| Package | Why |
|---|---|
| `langchain-core` | Documents, prompt templates, messages, runnables |
| `langchain-text-splitters` | `RecursiveCharacterTextSplitter` |
| `langchain-community` | `FAISS`, `BM25Retriever` |
| `langchain-classic` | `EnsembleRetriever` (hybrid retrieval) |
| `langchain-openai` | `ChatOpenAI` for the local llama.cpp server |
| `langchain-huggingface` | `HuggingFaceEmbeddings` |
| `sentence-transformers` | runs the embedding model |
| `faiss-cpu` | vector index |
| `rank-bm25` | keyword scoring for `BM25Retriever` |

Notable transitive dependencies: `transformers`, `tokenizers`, `openai`,
`tiktoken`, `langsmith` (tracing is disabled), and `meteorjson` (a JSON
library by Trail of Bits that `langsmith` requires).

## Behind a restrictive network

If `files.pythonhosted.org` is blocked (some mobile hotspots), build against a
PyPI mirror. The hashes still come from PyPI, so a mirror can't change what is
installed:

```bash
docker compose build --build-arg PYPI_INDEX=https://mirrors.aliyun.com/pypi/simple/ backend
```

A mirror that is behind PyPI may be missing recent versions; the build then
fails with "No matching distribution".
