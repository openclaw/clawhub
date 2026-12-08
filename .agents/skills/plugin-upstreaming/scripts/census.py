#!/usr/bin/env python3
"""Snapshot the existing public ClawHub plugin catalog without credentials."""

import hashlib
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE = "https://clawhub.ai/api/v1"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError(f"Unexpected redirect from {req.full_url}; inspect it before retrying")


class Snapshot:
    def __init__(self, output):
        self.output = Path(output)
        self.output.mkdir(parents=True, exist_ok=False)
        self.requests = []
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def get(self, path, params=None):
        url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
        for attempt in range(4):
            try:
                with self.client.open(
                    urllib.request.Request(url, headers={"User-Agent": "clawhub-plugin-upstreaming"}),
                    timeout=60,
                ) as response:
                    data = response.read()
                    status = response.status
            except urllib.error.HTTPError as error:
                data, status = error.read(), error.code
                retry_after = error.headers.get("Retry-After", "5")
            filename = f"response-{len(self.requests):04d}.json"
            (self.output / filename).write_bytes(data)
            self.requests.append({
                "url": url, "status": status, "file": filename,
                "sha256": hashlib.sha256(data).hexdigest(),
                "at": datetime.now(timezone.utc).isoformat(),
            })
            if status == 200:
                return json.loads(data)
            if status not in (429, 502, 503, 504) or attempt == 3:
                raise ValueError(f"HTTP {status}: {url}")
            delay = int(retry_after) if retry_after.isdigit() else 5
            if delay > 60:
                raise ValueError(f"Retry-After exceeds this run's wait: {url}")
            time.sleep(max(1, delay))
        raise AssertionError("unreachable")


def collect(get, rows):
    cursor, seen = None, set()
    names = {}
    while True:
        params = {"isOfficial": "true", "limit": 100}
        if cursor is not None:
            params["cursor"] = cursor
        page = get("/plugins", params)
        if not isinstance(page.get("items"), list) or "nextCursor" not in page:
            raise ValueError("Catalog response has no items/nextCursor")
        for item in page["items"]:
            if (
                not isinstance(item, dict) or not isinstance(item.get("name"), str)
                or not item["name"] or item.get("family") not in ("code-plugin", "bundle-plugin")
                or item.get("isOfficial") is not True
            ):
                raise ValueError("Catalog row does not match the requested plugin cohort")
            key = item["name"].casefold()
            identity = (item["family"], item.get("latestVersion"))
            if key in names and names[key] != identity:
                raise ValueError(f"Catalog changed release/family for {item['name']}; restart census")
            if key not in names:
                names[key] = identity
                rows.append(item)
        cursor = page["nextCursor"]
        if cursor is not None and (not isinstance(cursor, str) or not cursor or cursor in seen):
            raise ValueError("Invalid or repeated catalog cursor; census is incomplete")
        if cursor is None:
            return rows
        seen.add(cursor)


def run(snapshot):
    result = {
        "startedAt": datetime.now(timezone.utc).isoformat(),
        "scope": "Official public ClawHub code-plugin and bundle-plugin listing only; no off-list or private/blocked/unpublished packages",
        "official": [], "details": [], "errors": [],
    }
    try:
        result["official"] = collect(snapshot.get, result["official"])
    except Exception as error:
        result["errors"].append({"stage": "official", "error": str(error)})
    for row in result["official"]:
        try:
            detail = snapshot.get("/packages/" + urllib.parse.quote(row["name"], safe="") + "/detail",
                                  {"version": row["latestVersion"]})
            if detail.get("package", {}).get("name") != row["name"]:
                raise ValueError("Detail identity differs from the catalog; reconcile before editing")
            if detail.get("version", {}).get("version") != row["latestVersion"]:
                raise ValueError("Detail did not resolve the catalog's exact release")
            result["details"].append({"name": row["name"], "response": detail})
        except Exception as error:
            result["errors"].append({"stage": "detail", "name": row["name"], "error": str(error)})
    result["requests"] = snapshot.requests
    result["finishedAt"] = datetime.now(timezone.utc).isoformat()
    result["complete"] = not result["errors"]
    (snapshot.output / "census.json").write_text(json.dumps(result, indent=2) + "\n")
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 census.py <new-ignored-output-directory>")
    result = run(Snapshot(sys.argv[1]))
    print(json.dumps({key: len(result[key]) for key in ("official", "details", "errors")}))
    sys.exit(0 if result["complete"] else 1)
