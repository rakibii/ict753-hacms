"""Passwords and session tokens.

Passwords are stored as bcrypt hashes. A session token is 256 random bits handed to the
browser once; the database keeps only an HMAC-SHA-256 digest of it, keyed with
API_SECRET_KEY, so a copy of the database cannot be used to sign in.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets

import bcrypt

from .config import get_settings

BCRYPT_ROUNDS = 12
MIN_PASSWORD_LENGTH = 10
MAX_PASSWORD_BYTES = 72  # bcrypt's limit

# Checked when the email is unknown, so a wrong email takes as long as a wrong password.
_DUMMY_HASH = bcrypt.hashpw(b"not-a-real-password", bcrypt.gensalt(rounds=BCRYPT_ROUNDS))


def hash_password(plain: str, rounds: int = BCRYPT_ROUNDS) -> str:
    data = plain.encode("utf-8")
    if len(data) > MAX_PASSWORD_BYTES:
        raise ValueError("password is longer than 72 bytes")
    return bcrypt.hashpw(data, bcrypt.gensalt(rounds=rounds)).decode("ascii")


def verify_password(plain: str, hashed: str | None) -> bool:
    data = plain.encode("utf-8")
    if len(data) > MAX_PASSWORD_BYTES:
        return False
    try:
        return bcrypt.checkpw(data, (hashed or "").encode("ascii") or _DUMMY_HASH)
    except ValueError:
        return False


def burn_time() -> None:
    """Spend the same effort as a real password check."""
    bcrypt.checkpw(b"x", _DUMMY_HASH)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_digest(token: str) -> str:
    key = get_settings().secret_key.encode("utf-8")
    return hmac.new(key, token.encode("utf-8"), hashlib.sha256).hexdigest()


_WORDS = ["harbour", "wattle", "ember", "lagoon", "granite", "saltbush", "kestrel", "banksia", "coral", "ridge"]


def one_time_password() -> str:
    """A readable one-time password, shown once; the user must change it at first sign-in."""
    return f"{secrets.choice(_WORDS)}-{secrets.choice(_WORDS)}-{secrets.randbelow(9000) + 1000}"
