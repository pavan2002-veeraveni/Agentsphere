import hashlib
import math
import re
from app.embeddings.base import EmbeddingProvider

TOKEN_RE = re.compile(r"[a-z0-9]+")


class DeterministicHashEmbedder(EmbeddingProvider):
    """
    Deterministic feature-hashing embedding provider.
    Produces L2-normalized dense vectors from unigrams, bigrams, and character trigrams
    so cosine similarity behaves meaningfully offline without external API keys.
    """

    def __init__(self, dimensions: int = 384, model_name: str = "hash-384") -> None:
        self.dimensions = dimensions
        self.model_name = model_name

    def _embed_single(self, text: str) -> list[float]:
        vec = [0.0] * self.dimensions
        tokens = TOKEN_RE.findall(text.lower())
        if not tokens:
            return vec

        features: list[tuple[str, float]] = []
        for idx, tok in enumerate(tokens):
            features.append((f"u:{tok}", 1.5))
            if idx + 1 < len(tokens):
                features.append((f"b:{tok}_{tokens[idx + 1]}", 1.2))
            if len(tok) >= 3:
                for i in range(len(tok) - 2):
                    features.append((f"c:{tok[i:i+3]}", 0.4))

        for feat, weight in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            bucket = int.from_bytes(digest[:4], "little") % self.dimensions
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[bucket] += sign * weight

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0:
            vec = [round(v / norm, 6) for v in vec]
        return vec

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        return [self._embed_single(t) for t in texts]
