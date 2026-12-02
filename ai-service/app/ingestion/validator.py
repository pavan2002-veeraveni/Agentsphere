import base64
import hashlib
from pathlib import Path
from fastapi import HTTPException, status
from app.core.config import get_settings

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".csv"}
ALLOWED_MIME_TYPES = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
    "text/markdown",
    "text/x-markdown",
    "text/csv",
    "application/csv",
    "application/octet-stream",
}

BLOCKED_EXEC_SIGNATURES = [
    b"MZ",       # Windows PE/EXE/DLL
    b"\x7fELF",  # Linux ELF
    b"#!",       # Shell script shebang
    b"\xca\xfe\xba\xbe",  # Mach-O / Java class
]


def decode_and_validate_upload(filename: str, mime_type: str, content_base64: str) -> tuple[bytes, str, str]:
    """
    Validate extension, MIME type, file size, and binary signatures.
    Rejects executable binaries and malformed payloads.
    Returns (raw_bytes, normalized_ext, sha256_hex).
    """
    settings = get_settings()
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file extension '{ext}'. Allowed: {sorted(ALLOWED_EXTENSIONS)}",
        )

    normalized_mime = mime_type.split(";")[0].strip().lower()
    if normalized_mime not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported MIME type '{normalized_mime}'",
        )

    try:
        raw_bytes = base64.b64decode(content_base64, validate=True)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid base64 document payload",
        ) from exc

    if len(raw_bytes) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty document is not allowed")

    if len(raw_bytes) > settings.ai_max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Document exceeds maximum upload size of {settings.ai_max_upload_bytes} bytes",
        )

    for sig in BLOCKED_EXEC_SIGNATURES:
        if raw_bytes.startswith(sig):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Executable files are strictly prohibited",
            )

    if ext == ".pdf" and not raw_bytes.lstrip().startswith(b"%PDF-"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file signature")

    if ext == ".docx" and not raw_bytes.startswith(b"PK"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid DOCX ZIP signature")

    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    return raw_bytes, ext, sha256_hex
