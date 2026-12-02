import math


def estimate_token_count(text: str) -> int:
    return max(1, math.ceil(len(text.split()) * 1.3))


def chunk_text(text: str, chunk_size: int = 500, chunk_overlap: int = 80) -> list[str]:
    """
    Split text into overlapping character-bounded chunks preferring sentence/word boundaries.
    """
    if not text.strip():
        return []

    effective_overlap = min(chunk_overlap, max(0, chunk_size // 2))
    chunks: list[str] = []
    start = 0
    length = len(text)

    while start < length:
        end = min(length, start + chunk_size)
        if end < length:
            # Prefer breaking on paragraph, sentence, or whitespace
            for sep in ("\n\n", ". ", "\n", " "):
                pos = text.rfind(sep, start + max(1, chunk_size // 2), end)
                if pos != -1:
                    end = pos + len(sep)
                    break

        piece = text[start:end].strip()
        if piece:
            chunks.append(piece)

        if end >= length:
            break
        next_start = end - effective_overlap
        start = next_start if next_start > start else end

    return chunks
