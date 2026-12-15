#!/usr/bin/env python3
"""Fetch one license-permitted sample thumbnail for externally hosted datasets.

Only processes datasets with clearly permissive redistribution licenses
(CC-BY*, CC0, MIT, Apache-2.0, CC-BY-SA, CDLA-Permissive, Etalab-2.0).
Skips NC, ND, unknown, and other restricted licenses.

Strategy (avoids downloading multi-GB archives):
  1. Resolve repository file list via AgML's resolve_repository_files().
  2. If a loose image file (.jpg/.jpeg/.png/.webp/.bmp, <=25 MB) exists, fetch it.
  3. Otherwise, if a .zip exists and the host supports HTTP Range requests,
     read only the ZIP central directory via Range requests and extract a
     single small image entry without downloading the full archive.
  4. Save resized (<=640px) WebP to static/img/agml/sample_images/<name>_sample.webp
     and set examples_image_url in static/data/hf_datasets.json.
"""

from __future__ import annotations

import concurrent.futures
import importlib.util
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
HF_PATH = ROOT / "static" / "data" / "hf_datasets.json"
OUT_DIR = ROOT / "static" / "img" / "agml" / "sample_images"
REPORT_PATH = ROOT / "private" / "external_sample_images_report.json"

ext_mod_path = ROOT.parent / "AgML" / "agml" / "data" / "external.py"
spec = importlib.util.spec_from_file_location("agml_external", ext_mod_path)
agml_external = importlib.util.module_from_spec(spec)
sys.modules["agml_external"] = agml_external
spec.loader.exec_module(agml_external)

USER_AGENT = "agml-sample-fetcher/1.0 (https://project-agml.github.io)"
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp")
MAX_LOOSE_BYTES = 25 * 1024 * 1024
MAX_ZIP_ENTRY_BYTES = 15 * 1024 * 1024
MAX_DIM = 640

PERMITTED_LICENSES = {
    "cc-by-4.0",
    "cc-by-3.0",
    "cc-by-2.0",
    "cc0-1.0",
    "mit",
    "apache-2.0",
    "cc-by-sa-4.0",
    "cdla-permissive-1.0",
    "etalab-2.0",
}


def is_license_permitted(lic: str | None) -> bool:
    if not lic:
        return False
    low = lic.strip().lower()
    if "-nc" in low or "-nd" in low or low in ("unknown", "other"):
        return False
    return low in PERMITTED_LICENSES


class HTTPRangeFile(io.RawIOBase):
    """Seekable read-only file backed by HTTP Range requests (for remote ZIPs)."""

    def __init__(self, url: str, size: int):
        self.url = url
        self.size = size
        self.pos = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            self.pos = offset
        elif whence == io.SEEK_CUR:
            self.pos += offset
        elif whence == io.SEEK_END:
            self.pos = self.size + offset
        self.pos = max(0, min(self.pos, self.size))
        return self.pos

    def tell(self) -> int:
        return self.pos

    def read(self, n: int = -1) -> bytes:
        if self.pos >= self.size:
            return b""
        end = self.size - 1 if n < 0 else min(self.size - 1, self.pos + n - 1)
        req = urllib.request.Request(
            self.url,
            headers={"User-Agent": USER_AGENT, "Range": f"bytes={self.pos}-{end}"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 206):
                raise IOError(f"HTTP {resp.status} for range request")
            if resp.status == 200 and self.size > MAX_LOOSE_BYTES:
                raise IOError("Server ignored Range header on large archive")
            data = resp.read()
        self.pos += len(data)
        return data


def _fetch_bytes(url: str, max_bytes: int = MAX_LOOSE_BYTES) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError("File exceeds max_bytes")
        return data


def _save_webp(raw_bytes: bytes, out_path: Path) -> None:
    with Image.open(io.BytesIO(raw_bytes)) as im:
        im = im.convert("RGB")
        im.thumbnail((MAX_DIM, MAX_DIM), Image.Resampling.LANCZOS)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        im.save(out_path, format="WEBP", quality=82, method=4)


def _is_good_image_name(name: str) -> bool:
    low = name.lower()
    if not low.endswith(IMAGE_EXTS):
        return False
    base = Path(low).name
    if base.startswith("._") or "__macosx" in low:
        return False
    if any(k in base for k in ("mask", "label", "seg", "gt", "depth", "binary")):
        return False
    return True


def fetch_one(entry: dict) -> tuple[str, str, str]:
    name = entry["name"]
    out_path = OUT_DIR / f"{name}_sample.webp"
    if out_path.exists() and out_path.stat().st_size > 0:
        return name, "already_exists", str(out_path)

    lic = entry.get("license")
    if not is_license_permitted(lic):
        return name, "skipped_license", f"license={lic}"

    url = entry.get("data_link") or entry.get("documentation") or ""
    if not url:
        return name, "no_url", ""

    try:
        manifest = agml_external.resolve_repository_files(url)
    except Exception as exc:
        return name, "resolve_failed", f"{type(exc).__name__}: {exc}"

    files = manifest.get("files") or []
    # 1. Try loose RGB image files first
    loose_imgs = [f for f in files if _is_good_image_name(f["name"]) and 0 < (f.get("size") or 1) <= MAX_LOOSE_BYTES]
    loose_imgs.sort(key=lambda f: f.get("size") or 0)
    for f in loose_imgs[:3]:
        try:
            raw = _fetch_bytes(f["download_url"])
            _save_webp(raw, out_path)
            return name, "ok_loose", f["name"]
        except Exception:
            continue

    # 2. Try HTTP Range read on ZIP archives (smallest first)
    zips = [f for f in files if f["name"].lower().endswith(".zip") and (f.get("size") or 0) > 0]
    zips.sort(key=lambda f: f["size"])
    for f in zips[:2]:
        try:
            rf = HTTPRangeFile(f["download_url"], int(f["size"]))
            with zipfile.ZipFile(rf, "r") as zf:
                candidates = [
                    info
                    for info in zf.infolist()
                    if not info.is_dir()
                    and _is_good_image_name(info.filename)
                    and 1024 <= info.file_size <= MAX_ZIP_ENTRY_BYTES
                ]
                candidates.sort(key=lambda info: info.file_size)
                for info in candidates[:3]:
                    try:
                        raw = zf.read(info.filename)
                        _save_webp(raw, out_path)
                        return name, "ok_remote_zip", f"{f['name']}::{info.filename}"
                    except Exception:
                        continue
        except Exception:
            continue

    return name, "no_rgb_image_found", f"files={len(files)}"


def main() -> None:
    data = json.loads(HF_PATH.read_text(encoding="utf-8"))
    targets = [
        d
        for d in data
        if not d.get("parent_dataset")
        and not d.get("examples_image_url")
    ]
    print(f"Checking {len(targets)} datasets missing examples_image_url...")

    outcomes: dict[str, tuple[str, str]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(fetch_one, d): d["name"] for d in targets}
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            done += 1
            name, status, detail = fut.result()
            outcomes[name] = (status, detail)
            if done % 30 == 0 or done == len(targets):
                ok = sum(1 for s, _ in outcomes.values() if s.startswith("ok_") or s == "already_exists")
                print(f"  [{done}/{len(targets)}] fetched_ok={ok}")

    updated = 0
    for d in data:
        res = outcomes.get(d["name"])
        if res and (res[0].startswith("ok_") or res[0] == "already_exists"):
            d["examples_image_url"] = f"/img/agml/sample_images/{d['name']}_sample.webp"
            updated += 1

    HF_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    counts: dict[str, int] = {}
    for s, _ in outcomes.values():
        counts[s] = counts.get(s, 0) + 1
    report = {
        "total_checked": len(targets),
        "updated_examples_image_url": updated,
        "status_counts": counts,
        "details": {k: {"status": v[0], "detail": v[1]} for k, v in sorted(outcomes.items())},
    }
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print("Summary:", json.dumps(counts, indent=2))


if __name__ == "__main__":
    main()
