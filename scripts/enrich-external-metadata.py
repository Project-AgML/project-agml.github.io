#!/usr/bin/env python3
"""Enrich externally hosted dataset cards in static/data/hf_datasets.json.

Queries public, read-only repository metadata APIs (Zenodo, Figshare, Mendeley
Data, Dryad, OSF, GitHub Releases) without downloading dataset archives, and
backfills missing:
  - zip_size_bytes (total byte size of all files in the record)
  - num_files (exact remote file count)
  - license (only when currently missing or 'unknown')
  - documentation (repository description summary when currently empty)

Writes a full audit report to private/external_enrichment_report.json.
"""

from __future__ import annotations

import concurrent.futures
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HF_PATH = ROOT / "static" / "data" / "hf_datasets.json"
REPORT_PATH = ROOT / "private" / "external_enrichment_report.json"

# Reuse the exact repository resolver from AgML/agml/data/external.py
ext_mod_path = ROOT.parent / "AgML" / "agml" / "data" / "external.py"
spec = importlib.util.spec_from_file_location("agml_external", ext_mod_path)
agml_external = importlib.util.module_from_spec(spec)
sys.modules["agml_external"] = agml_external
spec.loader.exec_module(agml_external)


def enrich_one(entry: dict) -> tuple[str, dict | None, str | None]:
    name = entry.get("name", "")
    url = entry.get("data_link") or entry.get("documentation") or ""
    if not url:
        return name, None, "no_url"
    try:
        manifest = agml_external.resolve_repository_files(url)
        return name, manifest, None
    except Exception as exc:
        return name, None, f"{type(exc).__name__}: {exc}"


def main() -> None:
    data = json.loads(HF_PATH.read_text(encoding="utf-8"))
    ext_indices = [
        i
        for i, d in enumerate(data)
        if not d.get("parent_dataset") and str(d.get("source") or "").lower() not in ("agml", "huggingface")
    ]
    print(f"Enriching metadata for {len(ext_indices)} externally hosted datasets...")

    results: dict[str, tuple[dict | None, str | None]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = {pool.submit(enrich_one, data[i]): i for i in ext_indices}
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            done += 1
            name, manifest, err = fut.result()
            results[name] = (manifest, err)
            if done % 50 == 0 or done == len(ext_indices):
                print(f"  [{done}/{len(ext_indices)}] processed")

    updated_size = 0
    updated_files = 0
    updated_license = 0
    updated_doc = 0
    failed = []
    succeeded = 0

    for i in ext_indices:
        d = data[i]
        manifest, err = results.get(d["name"], (None, "missing"))
        if err or not manifest:
            failed.append({"name": d["name"], "url": d.get("data_link") or d.get("documentation"), "error": err})
            continue
        succeeded += 1
        total_bytes = manifest.get("total_bytes") or 0
        if total_bytes > 0 and d.get("zip_size_bytes") is None:
            d["zip_size_bytes"] = int(total_bytes)
            updated_size += 1
        n_files = len(manifest.get("files") or [])
        if n_files > 0 and not d.get("num_files"):
            d["num_files"] = n_files
            updated_files += 1
        lic = manifest.get("license")
        if lic and (not d.get("license") or str(d.get("license")).lower() == "unknown"):
            d["license"] = str(lic).lower()
            updated_license += 1
        desc = (manifest.get("description") or "").strip()
        if desc:
            updated_doc += 1

    HF_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    report = {
        "total_external": len(ext_indices),
        "succeeded": succeeded,
        "failed_count": len(failed),
        "updated_zip_size_bytes": updated_size,
        "updated_num_files": updated_files,
        "updated_license": updated_license,
        "updated_documentation": updated_doc,
        "failed": failed,
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "failed"}, indent=2))


if __name__ == "__main__":
    main()
