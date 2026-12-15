#!/usr/bin/env python3
"""Fetch one random real sample image per Hub-hosted RGB dataset via streaming.

Avoids downloading full datasets by using `datasets.load_dataset(..., streaming=True)`
and picking one deterministic random row from the first STREAM_WINDOW rows (seed=42).
Saves resized RGB JPEGs and a manifest.json into the output directory (default under
$AGML_ROOT/.cache/image_search_samples so home quota is never touched).
"""

import argparse
import concurrent.futures
import json
import os
import random
import sys
from pathlib import Path

from datasets import ClassLabel, load_dataset
from PIL import Image

STREAM_WINDOW = 5
IMAGE_COLS = ("image", "img", "rgb", "picture")
LABEL_COLS = ("label", "labels", "category", "class_id", "disease_label")


def pick_one_image(name: str, out_dir: Path, seed: int) -> tuple[dict | None, dict | None]:
    """Returns (sample_entry, failure_entry). Exactly one is non-None."""
    ds_id = f"Project-AgML/{name}"
    out_img = out_dir / f"{name}.jpg"
    if out_img.exists() and out_img.stat().st_size > 0:
        return {"dataset": name, "path": str(out_img), "cached": True}, None

    ds = None
    split_used = "train"
    errors = []
    for split in ("train", "test", "validation"):
        try:
            ds = load_dataset(ds_id, split=split, streaming=True)
            split_used = split
            break
        except Exception as exc:
            errors.append(f"{split}: {type(exc).__name__}: {str(exc)[:220]}")
            continue
    if ds is None:
        combined = " | ".join(errors)
        kind = "rate_limit_429" if "429" in combined else "load_error"
        return None, {"dataset": name, "hf_id": ds_id, "kind": kind, "error": combined}

    rows = []
    stream_err = None
    try:
        for i, row in enumerate(ds):
            rows.append((i, row))
            if len(rows) >= STREAM_WINDOW:
                break
    except Exception as exc:
        stream_err = f"{type(exc).__name__}: {str(exc)[:220]}"
        if not rows:
            kind = "rate_limit_429" if "429" in stream_err else "stream_error"
            return None, {"dataset": name, "hf_id": ds_id, "kind": kind, "error": stream_err}

    if not rows:
        return None, {"dataset": name, "hf_id": ds_id, "kind": "empty_split", "error": f"Split {split_used!r} yielded 0 rows"}

    rng = random.Random(f"{seed}:{name}")
    rng.shuffle(rows)

    features = getattr(ds, "features", None) or {}
    for idx, row in rows:
        img_val = None
        for col in IMAGE_COLS:
            if col in row and row[col] is not None:
                img_val = row[col]
                break
        if img_val is None:
            for v in row.values():
                if isinstance(v, Image.Image):
                    img_val = v
                    break
        if img_val is None or not isinstance(img_val, Image.Image):
            continue

        try:
            rgb = img_val.convert("RGB")
            # Resize longest side to 512px so disk cache stays tiny while preserving quality
            rgb.thumbnail((512, 512), Image.Resampling.LANCZOS)
            rgb.save(out_img, format="JPEG", quality=90)
        except Exception:
            continue

        label_text = None
        for lcol in LABEL_COLS:
            if lcol in row and isinstance(row[lcol], int):
                feat = features.get(lcol)
                if isinstance(feat, ClassLabel) and 0 <= row[lcol] < len(feat.names):
                    label_text = feat.names[row[lcol]]
                break

        return {
            "dataset": name,
            "path": str(out_img),
            "split": split_used,
            "index": idx,
            **({"label": label_text} if label_text else {}),
        }, None

    return None, {
        "dataset": name,
        "hf_id": ds_id,
        "kind": "no_pil_image",
        "error": f"Columns {list(rows[0][1].keys())} had no decodable PIL image" + (f" (stream_err={stream_err})" if stream_err else ""),
    }


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument(
        "--catalog",
        default="/group/jmearlesgrp/lars/agml_models/project-agml.github.io/static/data/hf_datasets.json",
    )
    p.add_argument(
        "--out-dir",
        default="/group/jmearlesgrp/lars/agml_models/.cache/image_search_samples",
    )
    p.add_argument(
        "--failures-out",
        default="/group/jmearlesgrp/lars/agml_models/project-agml.github.io/private/hf_load_failures.json",
    )
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--workers", type=int, default=4)
    p.add_argument("--limit", type=int, default=None)
    args = p.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    catalog = json.loads(Path(args.catalog).read_text())
    names = []
    for d in catalog:
        name = d.get("name")
        if not name or name.startswith("synthetic_cowpea_"):
            continue
        if d.get("source") and d.get("source") != "huggingface":
            continue
        mod = str(d.get("modality") or "rgb").lower()
        if mod and "rgb" not in mod:
            continue
        task = d.get("machine_learning_task") or ""
        if task in ("point_cloud", "point_cloud_segmentation", "image_text_to_text"):
            continue
        names.append(name)

    names = sorted(set(names))
    if args.limit:
        names = names[: args.limit]

    print(f"Fetching 1 random real image for {len(names)} Hub RGB datasets (workers={args.workers})...", flush=True)

    results = []
    failures = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(pick_one_image, n, out_dir, args.seed): n for n in names}
        for done_idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            name = futs[fut]
            try:
                res, fail = fut.result()
                if res:
                    results.append(res)
                elif fail:
                    failures.append(fail)
            except Exception as exc:
                failures.append({"dataset": name, "hf_id": f"Project-AgML/{name}", "kind": "exception", "error": str(exc)[:220]})
            if done_idx % 25 == 0 or done_idx == len(names):
                print(f"  [{done_idx}/{len(names)}] ok={len(results)} failed={len(failures)}", flush=True)

    results.sort(key=lambda r: r["dataset"])
    failures.sort(key=lambda r: (r["kind"], r["dataset"]))
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(results, indent=2))
    failures_path = Path(args.failures_out)
    failures_path.parent.mkdir(parents=True, exist_ok=True)
    failures_path.write_text(json.dumps({
        "total_checked": len(names),
        "succeeded": len(results),
        "failed": len(failures),
        "non_rate_limit_failures": [f for f in failures if f["kind"] != "rate_limit_429"],
        "rate_limit_429": [f for f in failures if f["kind"] == "rate_limit_429"],
    }, indent=2))
    print(f"Wrote {manifest_path} ({len(results)} samples)", flush=True)
    print(f"Wrote {failures_path} ({len(failures)} failures: {sum(1 for f in failures if f['kind'] != 'rate_limit_429')} load errors, {sum(1 for f in failures if f['kind'] == 'rate_limit_429')} rate-limited)", flush=True)


if __name__ == "__main__":
    main()
