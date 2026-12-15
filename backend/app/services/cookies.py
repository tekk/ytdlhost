"""Cookie parsing, normalization (Netscape & JSON), domain matching, and ephemeral file handling."""

from __future__ import annotations

import json
import os
import re
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator
from urllib.parse import urlparse

from app.security import decrypt_secret, mask_cookie_name

# Map shortened / mobile domains to canonical parent cookie domains
DOMAIN_ALIASES: dict[str, list[str]] = {
    "youtu.be": ["youtube.com", "google.com"],
    "m.youtube.com": ["youtube.com", "google.com"],
    "music.youtube.com": ["youtube.com", "google.com"],
    "studio.youtube.com": ["youtube.com", "google.com"],
    "x.com": ["x.com", "twitter.com"],
    "twitter.com": ["twitter.com", "x.com"],
    "mobile.twitter.com": ["twitter.com", "x.com"],
    "fxtwitter.com": ["x.com", "twitter.com"],
    "vxtwitter.com": ["x.com", "twitter.com"],
    "instagr.am": ["instagram.com"],
    "www.instagram.com": ["instagram.com"],
    "vm.tiktok.com": ["tiktok.com"],
    "vt.tiktok.com": ["tiktok.com"],
    "m.tiktok.com": ["tiktok.com"],
    "redd.it": ["reddit.com"],
    "old.reddit.com": ["reddit.com"],
    "v.redd.it": ["reddit.com"],
    "fb.watch": ["facebook.com"],
    "m.facebook.com": ["facebook.com"],
    "m.twitch.tv": ["twitch.tv"],
    "on.soundcloud.com": ["soundcloud.com"],
    "b23.tv": ["bilibili.com"],
}

AUTH_COOKIE_HINTS = {
    "sid",
    "hsid",
    "ssid",
    "apisid",
    "sapisid",
    "__secure-1psid",
    "__secure-3psid",
    "__secure-3papisid",
    "login_info",
    "sessionid",
    "session_id",
    "auth_token",
    "ct0",
    "csrftoken",
    "ds_user_id",
    "sessdata",
    "bili_jct",
    "reddit_session",
    "twid",
    "c_user",
    "xs",
    "auth-token",
}


@dataclass
class ParsedCookie:
    domain: str
    flag: str
    path: str
    secure: bool
    expires: int
    name: str
    value: str
    http_only: bool = False

    def to_netscape_line(self) -> str:
        prefix = "#HttpOnly_" if self.http_only and not self.domain.startswith("#HttpOnly_") else ""
        sec = "TRUE" if self.secure else "FALSE"
        flag = self.flag.upper() if self.flag else ("TRUE" if self.domain.startswith(".") else "FALSE")
        return f"{prefix}{self.domain}\t{flag}\t{self.path or '/'}\t{sec}\t{self.expires}\t{self.name}\t{self.value}"


@dataclass
class ParsedCookieBundle:
    netscape_text: str
    domains: list[str]
    primary_domain: str
    cookie_count: int
    cookie_names_preview: list[str]
    earliest_expiry: datetime | None
    latest_expiry: datetime | None
    has_auth_cookies: bool


def normalize_domain(domain: str) -> str:
    d = domain.strip().lower()
    if d.startswith("#httponly_"):
        d = d[len("#httponly_") :]
    d = d.lstrip(".")
    if ":" in d:
        d = d.split(":", 1)[0]
    return d


def _root_domain(host: str) -> str:
    host = normalize_domain(host)
    parts = [p for p in host.split(".") if p]
    if len(parts) <= 2:
        return host
    # Handle common 2-level ccTLDs like co.uk, com.br, co.jp
    if parts[-2] in {"co", "com", "org", "net", "gov", "ac"} and len(parts) >= 3:
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


def _parse_netscape(raw: str) -> list[ParsedCookie]:
    cookies: list[ParsedCookie] = []
    for raw_line in raw.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        http_only = False
        if line.startswith("#HttpOnly_"):
            http_only = True
            line = line[len("#HttpOnly_") :]
        elif line.startswith("#"):
            continue

        parts = line.split("\t")
        if len(parts) < 7:
            # Handle whitespace-separated lines gracefully if tabs were converted to spaces
            parts = re.split(r"\s+", line, maxsplit=6)
        if len(parts) < 7:
            continue

        domain, flag, path, secure_str, exp_str, name, value = parts[:7]
        domain = domain.strip()
        if not domain or not name:
            continue
        try:
            expires = int(float(exp_str.strip() or "0"))
        except ValueError:
            expires = 0

        secure = secure_str.strip().upper() in {"TRUE", "1", "YES"}
        cookies.append(
            ParsedCookie(
                domain=domain,
                flag="TRUE" if flag.strip().upper() == "TRUE" or domain.startswith(".") else "FALSE",
                path=path.strip() or "/",
                secure=secure,
                expires=max(0, expires),
                name=name.strip(),
                value=value,
                http_only=http_only,
            )
        )
    return cookies


def _parse_json_cookies(raw: str) -> list[ParsedCookie]:
    data = json.loads(raw)
    if isinstance(data, dict) and isinstance(data.get("cookies"), list):
        data = data["cookies"]
    if not isinstance(data, list):
        raise ValueError("JSON cookie export must be an array of cookie objects")

    cookies: list[ParsedCookie] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        domain = str(item.get("domain") or item.get("host") or "").strip()
        name = str(item.get("name") or "").strip()
        value = str(item.get("value") or "")
        if not domain or not name:
            continue
        path = str(item.get("path") or "/")
        secure = bool(item.get("secure", False))
        http_only = bool(item.get("httpOnly", item.get("httponly", False)))
        exp_raw = item.get("expirationDate", item.get("expires", item.get("expiry", 0)))
        try:
            expires = int(float(exp_raw or 0))
        except (TypeError, ValueError):
            expires = 0
        flag = "TRUE" if domain.startswith(".") or item.get("hostOnly") is False else "FALSE"
        if flag == "TRUE" and not domain.startswith("."):
            domain = f".{domain}"
        cookies.append(
            ParsedCookie(
                domain=domain,
                flag=flag,
                path=path,
                secure=secure,
                expires=max(0, expires),
                name=name,
                value=value,
                http_only=http_only,
            )
        )
    return cookies


def _parse_header_string(raw: str, fallback_domain: str | None) -> list[ParsedCookie]:
    if not fallback_domain:
        raise ValueError(
            "Cookie header strings require a target domain (e.g. youtube.com)"
        )
    dom = normalize_domain(fallback_domain)
    if not dom:
        raise ValueError("Invalid fallback domain")
    dot_domain = f".{dom}"
    cookies: list[ParsedCookie] = []
    for segment in raw.split(";"):
        part = segment.strip()
        if not part or "=" not in part:
            continue
        name, value = part.split("=", 1)
        name = name.strip()
        if not name:
            continue
        cookies.append(
            ParsedCookie(
                domain=dot_domain,
                flag="TRUE",
                path="/",
                secure=True,
                expires=0,
                name=name,
                value=value,
                http_only=False,
            )
        )
    return cookies


def parse_and_normalize_cookies(
    raw_content: str, fallback_domain: str | None = None
) -> ParsedCookieBundle:
    """Parse Netscape cookies.txt, Cookie-Editor JSON, or raw Cookie header into normalized Netscape format."""
    text = raw_content.strip()
    if not text:
        raise ValueError("Cookie content is empty")

    parsed: list[ParsedCookie] = []
    if text.startswith("[") or text.startswith("{"):
        try:
            parsed = _parse_json_cookies(text)
        except json.JSONDecodeError:
            parsed = []

    if not parsed:
        parsed = _parse_netscape(text)

    if not parsed and "=" in text and "\t" not in text:
        parsed = _parse_header_string(text, fallback_domain)

    if not parsed:
        raise ValueError(
            "Could not detect valid cookies. Paste Netscape cookies.txt, JSON array export, or name=value pairs with a domain."
        )

    lines = [
        "# Netscape HTTP Cookie File",
        "# Normalized by ytdlhost",
        "",
    ]
    domain_counts: dict[str, int] = {}
    expiries: list[int] = []
    masked_names: list[str] = []
    seen_masked: set[str] = set()
    has_auth = False

    for c in parsed:
        lines.append(c.to_netscape_line())
        root = _root_domain(c.domain)
        if root:
            domain_counts[root] = domain_counts.get(root, 0) + 1
        if c.expires > 0:
            expiries.append(c.expires)
        if c.http_only or c.name.lower() in AUTH_COOKIE_HINTS:
            has_auth = True
        masked = mask_cookie_name(c.name)
        if masked not in seen_masked and len(masked_names) < 8:
            seen_masked.add(masked)
            masked_names.append(masked)

    sorted_domains = [
        d for d, _ in sorted(domain_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    primary_domain = sorted_domains[0] if sorted_domains else normalize_domain(fallback_domain or "unknown")

    earliest_expiry = (
        datetime.fromtimestamp(min(expiries), tz=timezone.utc) if expiries else None
    )
    latest_expiry = (
        datetime.fromtimestamp(max(expiries), tz=timezone.utc) if expiries else None
    )

    return ParsedCookieBundle(
        netscape_text="\n".join(lines) + "\n",
        domains=sorted_domains,
        primary_domain=primary_domain,
        cookie_count=len(parsed),
        cookie_names_preview=masked_names,
        earliest_expiry=earliest_expiry,
        latest_expiry=latest_expiry,
        has_auth_cookies=has_auth,
    )


def match_cookie_profile_for_url(profiles: list, url: str):
    """Select the best matching CookieProfile for a target URL, considering domain aliases."""
    if not profiles or not url:
        return None
    parsed = urlparse(url)
    host = normalize_domain(parsed.netloc)
    if not host:
        return None

    candidate_domains: list[str] = [host, _root_domain(host)]
    for alias_key, targets in DOMAIN_ALIASES.items():
        if host == alias_key or host.endswith(f".{alias_key}"):
            candidate_domains.extend(targets)

    # Deduplicate while preserving priority order
    ordered_candidates: list[str] = []
    for d in candidate_domains:
        if d and d not in ordered_candidates:
            ordered_candidates.append(d)

    best_score = 0
    best_profile = None
    for profile in profiles:
        p_domains = [normalize_domain(d) for d in (profile.domains or [profile.primary_domain])]
        score = 0
        for idx, cand in enumerate(ordered_candidates):
            weight = max(1, 20 - idx * 3)
            for pd in p_domains:
                if cand == pd:
                    score = max(score, weight * 10 + (5 if profile.has_auth_cookies else 0))
                elif cand.endswith(f".{pd}") or pd.endswith(f".{cand}"):
                    score = max(score, weight * 5 + (5 if profile.has_auth_cookies else 0))
        if score > best_score:
            best_score = score
            best_profile = profile

    return best_profile


@contextmanager
def ephemeral_cookie_file(
    encrypted_payload: str | None,
    encryption_key: str,
    temp_dir: Path,
) -> Iterator[Path | None]:
    """Decrypt cookies to a 0600 temp file for yt-dlp and wipe immediately afterward."""
    if not encrypted_payload:
        yield None
        return

    temp_dir.mkdir(parents=True, exist_ok=True)
    plaintext = decrypt_secret(encrypted_payload, encryption_key)
    fd, path_str = tempfile.mkstemp(prefix="ytdl_ck_", suffix=".txt", dir=str(temp_dir))
    cookie_path = Path(path_str)
    try:
        os.chmod(cookie_path, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(plaintext)
        yield cookie_path
    finally:
        try:
            if cookie_path.exists():
                # Overwrite bytes before unlinking
                size = cookie_path.stat().st_size
                with open(cookie_path, "wb") as fh:
                    fh.write(b"\x00" * min(size, 65536))
                cookie_path.unlink(missing_ok=True)
        except OSError:
            pass
