"""Cryptographic primitives: Argon2id passwords, HMAC session tokens, AES-256-GCM vault."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
from typing import Tuple

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_password_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=65536,
    parallelism=2,
    hash_len=32,
    salt_len=16,
)


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _password_hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def generate_token(prefix: str = "ytdl", nbytes: int = 32) -> str:
    return f"{prefix}_{secrets.token_urlsafe(nbytes)}"


def hash_token(token: str, secret_key: str) -> str:
    return hmac.new(
        secret_key.encode("utf-8"),
        token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _derive_aes_key(encryption_key: str) -> bytes:
    """Derive a deterministic 256-bit key from arbitrary-length secret string."""
    return hashlib.sha256(f"ytdlhost-vault:{encryption_key}".encode("utf-8")).digest()


def encrypt_secret(plaintext: str, encryption_key: str) -> str:
    key = _derive_aes_key(encryption_key)
    nonce = os.urandom(12)
    aesgcm = AESGCM(key)
    ciphertext = aesgcm.encrypt(nonce, plaintext.encode("utf-8"), None)
    blob = nonce + ciphertext
    return base64.urlsafe_b64encode(blob).decode("ascii")


def decrypt_secret(token: str, encryption_key: str) -> str:
    key = _derive_aes_key(encryption_key)
    raw = base64.urlsafe_b64decode(token.encode("ascii"))
    if len(raw) < 13:
        raise ValueError("Invalid encrypted payload")
    nonce, ciphertext = raw[:12], raw[12:]
    aesgcm = AESGCM(key)
    plaintext = aesgcm.decrypt(nonce, ciphertext, None)
    return plaintext.decode("utf-8")


def parse_device_label(user_agent: str | None) -> str:
    if not user_agent:
        return "Unknown Device"
    ua = user_agent.lower()
    os_name = "Desktop"
    if "android" in ua:
        os_name = "Android"
    elif "iphone" in ua or "ipad" in ua:
        os_name = "iOS"
    elif "linux" in ua:
        os_name = "Linux"
    elif "mac os" in ua or "macintosh" in ua:
        os_name = "macOS"
    elif "windows" in ua:
        os_name = "Windows"

    browser = "Browser"
    if "firefox" in ua or "fxios" in ua:
        browser = "Firefox"
    elif "edg" in ua:
        browser = "Edge"
    elif "chrome" in ua or "crios" in ua:
        browser = "Chrome"
    elif "safari" in ua:
        browser = "Safari"
    elif "curl" in ua:
        browser = "CLI/curl"

    return f"{os_name} · {browser}"


def generate_short_slug(length: int = 10) -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return "".join(secrets.choice(alphabet) for _ in range(length))


def mask_cookie_name(name: str) -> str:
    if len(name) <= 4:
        return name[0] + "*" * (len(name) - 1)
    return name[:3] + "…" + name[-2:]


def parse_basic_auth_token(header: str | None) -> Tuple[str | None, str | None]:
    if not header:
        return None, None
    parts = header.strip().split(" ", 1)
    if len(parts) != 2:
        return None, None
    return parts[0].lower(), parts[1].strip()
