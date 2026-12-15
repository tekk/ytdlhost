from pathlib import Path
from types import SimpleNamespace

import pytest

from app.security import decrypt_secret, encrypt_secret
from app.services.cookies import (
    ephemeral_cookie_file,
    match_cookie_profile_for_url,
    parse_and_normalize_cookies,
)


def test_parse_netscape_with_httponly():
    raw = """# Netscape HTTP Cookie File
.youtube.com\tTRUE\t/\tTRUE\t1893456000\tPREF\tf6=40000000
#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tsecret_sapisid_val
"""
    bundle = parse_and_normalize_cookies(raw)
    assert bundle.primary_domain == "youtube.com"
    assert bundle.cookie_count == 2
    assert bundle.has_auth_cookies is True
    assert "#HttpOnly_.youtube.com" in bundle.netscape_text
    assert bundle.earliest_expiry is not None


def test_parse_cookie_editor_json():
    raw = """[
      {"domain": ".instagram.com", "name": "sessionid", "value": "abc123", "path": "/", "secure": true, "httpOnly": true, "expirationDate": 1893456000},
      {"domain": ".instagram.com", "name": "csrftoken", "value": "xyz789", "path": "/", "secure": true, "httpOnly": false, "expirationDate": 1893456000}
    ]"""
    bundle = parse_and_normalize_cookies(raw)
    assert bundle.primary_domain == "instagram.com"
    assert bundle.cookie_count == 2
    assert bundle.has_auth_cookies is True
    assert "#HttpOnly_.instagram.com" in bundle.netscape_text
    assert "sessionid\tabc123" in bundle.netscape_text


def test_parse_header_string_requires_domain():
    with pytest.raises(ValueError):
        parse_and_normalize_cookies("foo=bar; baz=qux")
    bundle = parse_and_normalize_cookies("foo=bar; auth_token=secret", fallback_domain="x.com")
    assert bundle.primary_domain == "x.com"
    assert bundle.cookie_count == 2
    assert bundle.has_auth_cookies is True


def test_encrypt_decrypt_roundtrip():
    key = "super-strong-test-key-for-aes-gcm"
    secret = "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tvalue123"
    token = encrypt_secret(secret, key)
    assert "value123" not in token
    assert decrypt_secret(token, key) == secret


def test_domain_alias_matching():
    yt = SimpleNamespace(
        primary_domain="youtube.com",
        domains=["youtube.com", "google.com"],
        has_auth_cookies=True,
    )
    tw = SimpleNamespace(
        primary_domain="x.com",
        domains=["x.com"],
        has_auth_cookies=True,
    )
    assert match_cookie_profile_for_url([tw, yt], "https://youtu.be/dQw4w9WgXcQ") is yt
    assert match_cookie_profile_for_url([tw, yt], "https://twitter.com/user/status/123") is tw
    assert match_cookie_profile_for_url([tw, yt], "https://vimeo.com/123") is None


def test_ephemeral_cookie_file_permissions_and_wipe(tmp_path: Path):
    key = "test-key"
    enc = encrypt_secret("cookie-secret-payload", key)
    captured_path = None
    try:
        with ephemeral_cookie_file(enc, key, tmp_path) as p:
            assert p is not None and p.exists()
            captured_path = p
            assert (p.stat().st_mode & 0o777) == 0o600
            assert p.read_text(encoding="utf-8") == "cookie-secret-payload"
            raise RuntimeError("Simulated yt-dlp error")
    except RuntimeError:
        pass
    assert captured_path is not None
    assert not captured_path.exists()
