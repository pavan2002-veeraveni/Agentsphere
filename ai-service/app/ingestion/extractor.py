import csv
import io
import re
from docx import Document as DocxDocument
from fastapi import HTTPException, status
from pypdf import PdfReader


def normalize_text(text: str) -> str:
    """Normalize whitespace and strip control characters while preserving paragraph breaks."""
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def extract_text_from_bytes(raw_bytes: bytes, ext: str) -> str:
    """Extract plain text from validated PDF, DOCX, TXT, MD, or CSV bytes."""
    try:
        if ext in {".txt", ".md"}:
            return normalize_text(raw_bytes.decode("utf-8", errors="replace"))

        if ext == ".csv":
            text_stream = io.StringIO(raw_bytes.decode("utf-8", errors="replace"))
            reader = csv.reader(text_stream)
            rows = [" | ".join(cell.strip() for cell in row) for row in reader if any(cell.strip() for cell in row)]
            return normalize_text("\n".join(rows))

        if ext == ".pdf":
            pdf = PdfReader(io.BytesIO(raw_bytes))
            pages = [page.extract_text() or "" for page in pdf.pages]
            return normalize_text("\n\n".join(pages))

        if ext == ".docx":
            doc = DocxDocument(io.BytesIO(raw_bytes))
            paragraphs = [p.text for p in doc.paragraphs if p.text and p.text.strip()]
            return normalize_text("\n\n".join(paragraphs))

        raise ValueError(f"Unsupported extension {ext}")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Failed to extract text from {ext} document: {exc}",
        ) from exc
