"""Verify the collab server's HS256 JWTs (same JWT_SECRET) — stdlib only.

Vision calls cost money per image; only signed-in reviewers may make them.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time


class AuthError(Exception):
    pass


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def verify_jwt(token: str, secret: str) -> dict:
    parts = token.split(".")
    if len(parts) != 3:
        raise AuthError("malformed token")
    head, body, sig = parts
    try:
        header = json.loads(_b64d(head))
        payload = json.loads(_b64d(body))
        given = _b64d(sig)
    except (ValueError, json.JSONDecodeError) as e:
        raise AuthError("malformed token") from e
    if header.get("alg") != "HS256":
        raise AuthError("unsupported alg")  # never accept "none"
    expected = hmac.new(secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    if not hmac.compare_digest(given, expected):
        raise AuthError("bad signature")
    if not isinstance(payload.get("exp"), (int, float)) or payload["exp"] < time.time():
        raise AuthError("token expired")
    return payload
