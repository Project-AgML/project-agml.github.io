#!/usr/bin/env python3
"""Populate a concise, license-safe `description` blurb for datasets lacking a sample image.

Rules:
  - Only pulls repository description text (Zenodo/Figshare/Mendeley/Dryad/GitHub)
    when the dataset carries a clearly permissive license (CC-BY*, CC0, MIT,
    Apache-2.0, CC-BY-SA, CDLA-Permissive, Etalab-2.0).
  - For all other datasets (or when no repository description is available),
    synthesizes a short factual 1-sentence metadata blurb from the bibliographic
    title, sensor modality, crop types, platform, and location — never copying
    restricted-license prose.
"""

from __future__ import annotations

import concurrent.futures
import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HF_PATH = ROOT / "static" / "data" / "hf_datasets.json"

ext_mod_path = ROOT.parent / "AgML" / "agml" / "data" / "external.py"
spec = importlib.util.spec_from_file_location("agml_external", ext_mod_path)
agml_external = importlib.util.module_from_spec(spec)
sys.modules["agml_external"] = agml_external
spec.loader.exec_module(agml_external)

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


def extract_title(d: dict) -> str:
    bib = d.get("bibtex") or d.get("citation") or ""
    m = re.search(r"title\s*=\s*[\{\"]([^\}\"]+)", bib, re.I)
    if not m:
        return ""
    return " ".join(m.group(1).replace("{", "").replace("}", "").split())


def trim_blurb(text: str, max_len: int = 320) -> str:
    clean = " ".join(text.split())
    if len(clean) <= max_len:
        return clean
    cut = clean[:max_len]
    # Prefer ending at a sentence boundary
    for sep in (". ", "! ", "? "):
        idx = cut.rfind(sep)
        if idx >= 120:
            return cut[: idx + 1]
    return cut.rsplit(" ", 1)[0] + "…"


def synthesize_factual_blurb(d: dict) -> str:
    title = extract_title(d)
    mod = (d.get("sensor_modality") or "").replace("_", " ").strip()
    task = (d.get("machine_learning_task") or "").replace("_", " ").strip()
    crops = d.get("crop_types") or []
    crop_str = ", ".join(crops[:4]) + (f" (+{len(crops) - 4} more)" if len(crops) > 4 else "")
    plat = d.get("platform")
    plat_str = ", ".join(plat) if isinstance(plat, list) else (str(plat) if plat else "")
    loc = d.get("country") or d.get("location")
    loc_str = ", ".join(loc[:3]) if isinstance(loc, list) else (str(loc) if loc else "")

    parts = []
    if title:
        parts.append(f"{title}.")
    meta_bits = []
    if mod:
        meta_bits.append(f"{mod} sensing")
    if task:
        meta_bits.append(f"task: {task}")
    if crop_str:
        meta_bits.append(f"crops/plants: {crop_str}")
    if plat_str:
        meta_bits.append(f"platform: {plat_str}")
    if loc_str:
        meta_bits.append(f"location: {loc_str}")
    if meta_bits:
        parts.append("Indexed metadata — " + "; ".join(meta_bits) + ".")
    return " ".join(parts) or "Agricultural dataset indexed in AgML."


def fetch_repo_blurb(d: dict) -> tuple[str, str | None]:
    name = d["name"]
    if not is_license_permitted(d.get("license")):
        return name, None
    url = d.get("data_link") or d.get("documentation") or ""
    if not url:
        return name, None
    try:
        manifest = agml_external.resolve_repository_files(url)
        desc = (manifest.get("description") or "").strip()
        if len(desc) >= 40:
            return name, trim_blurb(desc)
    except Exception:
        pass
    return name, None


def main() -> None:
    data = json.loads(HF_PATH.read_text(encoding="utf-8"))
    targets = [
        d
        for d in data
        if not d.get("parent_dataset")
        and not d.get("examples_image_url")
        and not d.get("description")
    ]
    print(f"Populating license-safe blurbs for {len(targets)} datasets without sample images...")

    repo_blurbs: dict[str, str | None] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = {pool.submit(fetch_repo_blurb, d): d["name"] for d in targets}
        for fut in concurrent.futures.as_completed(futs):
            name, blurb = fut.result()
            repo_blurbs[name] = blurb

    from_repo = 0
    from_meta = 0
    for d in targets:
        blurb = repo_blurbs.get(d["name"])
        if blurb:
            d["description"] = blurb
            from_repo += 1
        else:
            d["description"] = synthesize_factual_blurb(d)
            from_meta += 1

    HF_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(f"Done: {from_repo} from permissive repo descriptions, {from_meta} factual metadata blurbs.")


if __name__ == "__main__":
    main()
