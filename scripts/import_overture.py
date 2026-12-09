"""Download a bounded Overture release, then compile a reproducible town dataset.

Run: python -m scripts.import_overture --town teaneck-nj
Raw Parquet is cached by release, town, bounding box and feature type.
"""
import argparse
import hashlib
import json
from pathlib import Path

import pyarrow.parquet as pq
from overturemaps.core import get_latest_release, record_batch_reader

ROOT = Path(__file__).resolve().parents[1]


def download(town, kind, release, bbox):
    fingerprint = hashlib.sha256(json.dumps(bbox).encode()).hexdigest()[:10]
    target = ROOT / "data" / "raw" / release / town["id"] / f"{kind}-{fingerprint}.parquet"
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {town['id']} {kind} ({release})", flush=True)
        reader = record_batch_reader(kind, bbox=bbox, release=release,
                                     connect_timeout=30, request_timeout=120)
        if reader is None:
            raise RuntimeError(f"Overture returned no reader for {kind}")
        temp = target.with_suffix(".partial")
        count = 0
        with pq.ParquetWriter(temp, reader.schema) as writer:
            for batch in reader:
                writer.write_batch(batch)
                count += batch.num_rows
        temp.replace(target)
        print(f"Cached {count:,} {kind} features", flush=True)
    return pq.read_table(target).to_pylist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--town", required=True, help="Town ID from config/towns.json, or all")
    parser.add_argument("--release", help="Overture release; default: current STAC release")
    args = parser.parse_args()
    towns = json.loads((ROOT / "config/towns.json").read_text())
    chosen = [t for t in towns if args.town in ("all", t["id"])]
    if not chosen:
        parser.error("Unknown town. Add its bounding box to config/towns.json first.")
    release = args.release or get_latest_release()
    from scripts.compile_town import compile_town
    for town in chosen:
        west, south, east, north = town["bbox"]
        # A two-kilometre buffer lets routes leave and re-enter the displayed area.
        buffered = [west - .024, south - .018, east + .024, north + .018]
        rows = {kind: download(town, kind, release, buffered if kind in ("segment", "place")
                              else town["bbox"])
                for kind in ("segment", "place", "building", "address")}
        compile_town(town, release, rows, ROOT / "data" / "compiled")


if __name__ == "__main__":
    main()
