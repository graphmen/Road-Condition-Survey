"""scrypt password hashing — byte-compatible with lib/auth/password.ts (Node crypto)."""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets

SCRYPT_KEYLEN = 64
# Node crypto.scryptSync defaults
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_MAXMEM = 64 * 1024 * 1024


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_KEYLEN,
        maxmem=SCRYPT_MAXMEM,
    )
    return f"scrypt:{salt}:{digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored or not stored.startswith("scrypt:"):
        return False
    parts = stored.split(":")
    if len(parts) != 3:
        return False
    _, salt, expected_hex = parts
    try:
        expected = bytes.fromhex(expected_hex)
    except ValueError:
        return False
    actual = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_KEYLEN,
        maxmem=SCRYPT_MAXMEM,
    )
    if len(actual) != len(expected):
        return False
    return hmac.compare_digest(actual, expected)


def unknown_user_hash() -> str:
    """Stable dummy hash so unknown logins still pay for scrypt."""
    return hash_password(os.urandom(16).hex())


def generate_temp_password() -> str:
    """Readable temporary password — mirrors lib/auth/password.ts."""
    chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#"
    out = "Zim"
    for _ in range(9):
        out += chars[secrets.randbelow(len(chars))]
    return out
