import math

import numpy as np

from app.services.embeddings import (
    EMBEDDING_DIM,
    _fold_to_384,
    build_media_search_text,
    compute_local_embedding,
)


def _cosine(a: list[float], b: list[float]) -> float:
    va = np.asarray(a, dtype=np.float32)
    vb = np.asarray(b, dtype=np.float32)
    return float(np.dot(va, vb))


def test_local_embedding_dimension_and_unit_norm():
    vec = compute_local_embedding("Adaptive Bitrate Streaming on Synology NAS")
    assert len(vec) == EMBEDDING_DIM
    norm = math.sqrt(sum(x * x for x in vec))
    assert abs(norm - 1.0) < 1e-4


def test_local_embedding_semantic_ranking():
    q = compute_local_embedding("synology nas docker tutorial")
    match = compute_local_embedding(
        build_media_search_text(
            title="How to deploy Docker containers on Synology NAS",
            uploader="TechLab",
            extractor="youtube",
        )
    )
    unrelated = compute_local_embedding(
        build_media_search_text(
            title="Sourdough Bread Baking Recipe for Beginners",
            uploader="KitchenDaily",
            extractor="vimeo",
        )
    )
    assert _cosine(q, match) > _cosine(q, unrelated)


def test_fold_to_384():
    raw = [float(i % 7) for i in range(1536)]
    folded = _fold_to_384(raw)
    assert len(folded) == EMBEDDING_DIM
    norm = math.sqrt(sum(x * x for x in folded))
    assert abs(norm - 1.0) < 1e-4
