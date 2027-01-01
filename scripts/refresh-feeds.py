#!/usr/bin/env python3
"""Refresh the embedded network lists, without starting the server.

Python 3.11+ and curl 7.83+. Use --check to validate live responses without
changing the snapshot. No network requests are made on the visitor path.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import tomllib


WORKER = Path(__file__).resolve().parents[1] / "src/gate.mjs"
SAIL = "https://claude.com/.well-known/sail"
SOURCES = {
    "GPTBot": "https://openai.com/gptbot.json",
    "OAI-SearchBot": "https://openai.com/searchbot.json",
    "ChatGPT-User": "https://openai.com/chatgpt-user.json",
    "OAI-AdsBot": "https://openai.com/adsbot.json",
    "PerplexityBot": "https://www.perplexity.ai/perplexitybot.json",
    "Perplexity-User": "https://www.perplexity.ai/perplexity-user.json",
    "Claude-User": "https://claude.com/crawling/bots.json",
    "AnthropicCrawlers": SAIL,
    "Claude-Agent": SAIL,
    "MistralAI-User": "https://mistral.ai/mistralai-user-ips.json",
    "MistralAI-Index": "https://mistral.ai/mistralai-index-ips.json",
}
MAX_BYTES = 2 * 1024 * 1024
MAX_PREFIXES = 10_000
MAX_TTL = 48 * 3600


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate key")
        result[key] = value
    return result


def now_ms():
    return time.time_ns() // 1_000_000


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def fetch(url):
    # Pin the destination, ignore personal curl config and never follow redirects.
    # Keep response headers (which may include cookies) in memory only.
    require(url in SOURCES.values(), "unapproved feed URL")
    start = now_ms()
    result = subprocess.run([
        "curl", "-q", "--silent", "--proto", "=https", "--max-redirs", "0",
        "--connect-timeout", "8", "--max-time", "25", "--max-filesize", str(MAX_BYTES),
        "--write-out", "\nGATE_META:%{response_code} %{header_json}", url,
    ], capture_output=True, timeout=30)
    require(result.returncode == 0, f"curl error {result.returncode}")
    body, separator, meta = result.stdout.rpartition(b"\nGATE_META:")
    code, _, info = meta.partition(b" ")
    require(separator and code == b"200", f"HTTP {code[:3].decode('ascii', 'replace')}")
    require(0 < len(body) <= MAX_BYTES, "empty or oversized feed")
    headers = json.loads(info, object_pairs_hook=unique)

    def single(name, default=None):
        values = headers.get(name, [default])
        require(isinstance(values, list) and len(values) == 1, f"ambiguous {name}")
        return values[0]

    received = now_ms()
    date = parsedate_to_datetime(single("date", ""))
    require(date.tzinfo is not None and date.timestamp() * 1000 <= received, "invalid or future HTTP Date")
    age = single("age", "0")
    require(re.fullmatch(r"[0-9]{1,10}", age), "invalid HTTP Age")
    # Anchor freshness at request start. A long transfer must not buy extra TTL.
    seconds = max(int(age), start // 1000 - int(date.timestamp()))
    content_type = single("content-type", "").split(";")[0].strip().lower()
    allowed = {"application/sail+toml"} if url == SAIL else {"application/json", "application/octet-stream"}
    require(content_type in allowed, "unexpected media type")
    return body, start, seconds


def timestamp(value):
    require(isinstance(value, str) and re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)?", value
    ), "invalid publication time")
    date = datetime.fromisoformat(value)
    return date if date.tzinfo else date.replace(tzinfo=UTC)


def cidr(value, version, bare=False):
    require(isinstance(value, str) and len(value) <= 49, "invalid prefix")
    if bare and "/" not in value:
        value += "/32" if version == 4 else "/128"
    require(re.fullmatch(r"[0-9a-fA-F:.]+/[1-9][0-9]{0,2}", value), "invalid CIDR syntax")
    net = ipaddress.ip_network(value, strict=True)
    require(net.version == version and net.prefixlen >= (8 if version == 4 else 16), "wrong family or broad range")
    require(net.is_global and not net.is_multicast and not net.is_reserved, "non-public range")
    require(version != 6 or net.network_address.ipv4_mapped is None, "mapped IPv4 prefix")
    return str(net)


def json_feed(body):
    obj = json.loads(body.decode("utf-8"), object_pairs_hook=unique)
    require(isinstance(obj, dict) and set(obj) == {"creationTime", "prefixes"}, "invalid JSON schema")
    entries = obj["prefixes"]
    require(isinstance(entries, list) and 0 < len(entries) <= MAX_PREFIXES, "invalid prefix count")
    prefixes = []
    for entry in entries:
        require(isinstance(entry, dict) and len(entry) == 1, "invalid prefix entry")
        field, value = next(iter(entry.items()))
        require(field in {"ipv4Prefix", "ipv6Prefix"}, "unknown address family")
        prefixes.append(cidr(value, 4 if field == "ipv4Prefix" else 6))
    return obj["creationTime"], prefixes, MAX_TTL


def sail_feed(body, name):
    obj = tomllib.loads(body.decode("utf-8"))
    require(obj.get("schema") == "draft-kelley-webbotauth-sail-00", "unsupported SAIL schema")
    modified, ttl = obj.get("modified"), obj.get("expires_after")
    require(isinstance(modified, datetime) and modified.tzinfo is not None, "invalid SAIL modification time")
    require(type(ttl) is int and ttl > 0, "invalid SAIL expires_after")
    groups, services = {}, {}
    for field in ("prefix_sets", "services"):
        require(isinstance(obj.get(field), list) and 0 < len(obj[field]) <= 256, "invalid SAIL table")
        for item in obj[field]:
            require(isinstance(item, dict) and isinstance(item.get("name"), str) and item["name"], "invalid SAIL name")
    for item in obj["prefix_sets"]:
        key = item["name"]
        require(key not in groups and type(item.get("exclusive")) is bool, "invalid SAIL prefix set")
        groups[key] = []
        for version in (4, 6):
            values = item.get(f"ipv{version}_prefixes")
            require(isinstance(values, list) and len(values) <= MAX_PREFIXES, "invalid SAIL prefixes")
            groups[key].extend(cidr(v, version, bare=True) for v in values)
    for item in obj["services"]:
        key, refs = item["name"], item.get("prefix_sets")
        require(key not in services and type(item.get("exhaustive")) is bool, "invalid SAIL service")
        require(isinstance(refs, list) and 0 < len(refs) <= len(groups)
                and all(isinstance(r, str) and r in groups for r in refs)
                and len(set(refs)) == len(refs), "invalid SAIL service references")
        services[key] = set(refs)
    if name == "AnthropicCrawlers":
        # These two providers share one range table in the monitor.
        require(services["ClaudeBot"] == services["Claude-SearchBot"], "crawler ranges diverged")
        name = "ClaudeBot"
    prefixes = [p for ref in services[name] for p in groups[ref]]
    return modified.astimezone(UTC).isoformat().replace("+00:00", "Z"), prefixes, min(ttl, 3600)


def refresh(old):
    feeds, results = {}, {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        tasks = {url: pool.submit(fetch, url) for url in dict.fromkeys(SOURCES.values())}
        for name, url in SOURCES.items():
            row = results[name] = {"source": url, "ok": False}
            try:
                body, fetched, age = tasks[url].result()
                row.update(sha256=hashlib.sha256(body).hexdigest(), fetchedAt=fetched, ageSeconds=age)
                publication, prefixes, ttl = sail_feed(body, name) if url == SAIL else json_feed(body)
                expires = fetched + (ttl - age) * 1000
                row.update(published=publication, count=len(prefixes), ttlSeconds=ttl, expiresAt=iso(expires))
                require(0 < len(prefixes) <= MAX_PREFIXES and len(set(prefixes)) == len(prefixes),
                        "empty, oversized or duplicate prefixes")
                require(timestamp(publication) <= datetime.now(UTC) and (not old or timestamp(old[name]["published"]) <= timestamp(publication)),
                        "future or rolled-back publication time")
                require(not old or fetched >= old[name]["fetchedAt"], "clock moved backwards")
                require(age < ttl and expires > now_ms(), "stale feed")
                feeds[name] = dict(source=url, fetchedAt=fetched, ageSeconds=age, published=publication,
                                   prefixes=sorted(prefixes), ttlSeconds=ttl)
                row["ok"] = True
            except Exception as error:
                row["error"] = f"{type(error).__name__}: {str(error)[:180]}"
    return feeds, results


def write_atomic(path, data, original=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        tmp = Path(handle.name)
        try:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            handle.close()
            if original is not None:
                require(path.read_bytes() == original, "worker changed during refresh")
                tmp.chmod(path.stat().st_mode & 0o777)
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate only, leave the worker untouched")
    parser.add_argument("--report", type=Path, help="write JSON results including source SHA-256 and expiry")
    args = parser.parse_args()
    if args.report:
        require(args.report.resolve() not in {WORKER, Path(__file__).resolve()}, "invalid report path")
        require(args.report.parent.is_dir(), "report directory missing")
    original = WORKER.read_bytes()
    source = original.decode("utf-8")
    marker = "const feeds = "
    require(source.count(marker) == 1, "ambiguous feed table")
    start = source.index(marker) + len(marker)
    old, end = json.JSONDecoder(object_pairs_hook=unique).raw_decode(source, start)
    require(not old or {k: v["source"] for k, v in old.items()} == SOURCES, "feed source pins changed")
    feeds, rows = refresh(old)
    for name, feed in feeds.items():
        if feed["fetchedAt"] + (feed["ttlSeconds"] - feed["ageSeconds"]) * 1000 <= now_ms():
            rows[name].update(ok=False, error="expired during refresh")
    ok = all(row["ok"] for row in rows.values())
    applied = ok and not args.check
    if applied:
        updated = (source[:start] + json.dumps(feeds, indent=2) + source[end:]).encode("utf-8")
        write_atomic(WORKER, updated, original)
    report = {"checkedAt": iso(now_ms()), "checkOnly": args.check, "applied": applied, "ok": ok,
              "valid": sum(r["ok"] for r in rows.values()), "sources": len(set(SOURCES.values())),
              "feeds": rows}
    output = json.dumps(report, indent=2) + "\n"
    if args.report:
        write_atomic(args.report, output.encode())
    print(output, end="")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
