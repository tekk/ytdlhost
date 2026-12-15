"""384-dimensional semantic embeddings for pgvector hybrid search."""

from __future__ import annotations

import hashlib
import logging
import re
from typing import Sequence

import httpx
import numpy as np

logger = logging.getLogger(__name__)

EMBEDDING_DIM = 384
_TOKEN_RE = re.compile(r"[a-z0-9]{2,}")


def _signed_bucket(feature: str) -> tuple[int, float]:
    digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
    raw = int.from_bytes(digest, "little")
    idx = raw % EMBEDDING_DIM
    sign = 1.0 if ((raw >> 16) & 1) == 0 else -1.0
    return idx, sign


def compute_local_embedding(text: str) -> list[float]:
    """Deterministic zero-dependency 384-d subword + token semantic projection."""
    vec = np.zeros(EMBEDDING_DIM, dtype=np.float32)
    normalized = text.lower().strip()
    if not normalized:
        return vec.tolist()

    tokens = _TOKEN_RE.findall(normalized)
    for pos, tok in enumerate(tokens):
        # Earlier tokens (title/uploader) carry slightly stronger weight
        pos_weight = 1.5 if pos < 12 else 1.0
        idx, sign = _signed_bucket(f"w:{tok}")
        vec[idx] += sign * (2.0 * pos_weight)

        # Bigram token context
        if pos + 1 < len(tokens):
            bidx, bsign = _signed_bucket(f"bg:{tok}_{tokens[pos + 1]}")
            vec[bidx] += bsign * 1.25

        # Character 3-grams and 4-grams for typo/morphology resilience
        padded = f"<{tok}>"
        for n in (3, 4):
            if len(padded) >= n:
                for i in range(len(padded) - n + 1):
                    gram = padded[i : i + n]
                    gidx, gsign = _signed_bucket(f"g{n}:{gram}")
                    vec[gidx] += gsign * 0.45

    norm = float(np.linalg.norm(vec))
    if norm > 0.0:
        vec /= norm
    return [float(x) for x in vec]


def _fold_to_384(values: Sequence[float]) -> list[float]:
    arr = np.asarray(values, dtype=np.float32)
    if arr.shape[0] == EMBEDDING_DIM:
        out = arr
    elif arr.shape[0] > EMBEDDING_DIM:
        # Fold extra dimensions orthogonally via chunk summation so arbitrary OpenAI/Ollama models fit vector(384)
        out = np.zeros(EMBEDDING_DIM, dtype=np.float32)
        for i, v in enumerate(arr):
            out[i % EMBEDDING_DIM] += v
    else:
        out = np.zeros(EMBEDDING_DIM, dtype=np.float32)
        out[: arr.shape[0]] = arr

    norm = float(np.linalg.norm(out))
    if norm > 0.0:
        out /= norm
    return [float(x) for x in out]


async def generate_embedding(
    text: str,
    provider: str = "local",
    api_url: str = "",
    api_key: str = "",
    model: str = "text-embedding-3-small",
) -> list[float]:
    """Generate a 384-d normalized embedding via local projection or OpenAI/Ollama-compatible API."""
    cleaned = text.strip()
    if not cleaned:
        return [0.0] * EMBEDDING_DIM

    if provider == "openai" and api_url:
        endpoint = api_url.rstrip("/")
        if not endpoint.endswith("/embeddings"):
            endpoint = f"{endpoint}/embeddings"
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        payload: dict = {"input": cleaned[:8000], "model": model}
        if "openai.com" in endpoint and "text-embedding-3" in model:
            payload["dimensions"] = EMBEDDING_DIM
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(endpoint, json=payload, headers=headers)
                resp.raise_for_status()
                body = resp.json()
                emb = body["data"][0]["embedding"]
                return _fold_to_384(emb)
        except Exception as exc:
            logger.warning("External embedding call failed, falling back to local: %s", exc)

    return compute_local_embedding(cleaned)


def build_media_search_text(
    title: str,
    uploader: str = "",
    channel: str = "",
    extractor: str = "",
    description: str = "",
    tags: Sequence[str] = (),
) -> str:
    parts = [
        title or "",
        uploader or "",
        channel or "",
        extractor or "",
        " ".join(tags or ()),
        (description or "")[:1200],
    ]
    return " | ".join(p.strip() for p in parts if p and p.strip())
