"""Load immutable, versioned town files from disk or the deployment's S3 bucket."""
import gzip
import json
import os
import time
from functools import lru_cache
from pathlib import Path

DATA_DIR = Path(os.environ.get("TECHUM_DATA_DIR", "data/compiled"))
_manifest = (0, [])


def read_file(name):
    if "/" in name or "\\" in name or ".." in name:
        raise ValueError("Invalid dataset filename")
    bucket = os.environ.get("DATA_BUCKET")
    if bucket:
        import boto3
        data = boto3.client("s3").get_object(Bucket=bucket, Key=f"data/{name}")["Body"].read()
    else:
        data = (DATA_DIR / name).read_bytes()
    if name.endswith(".gz"):
        data = gzip.decompress(data)
    return json.loads(data)


def towns():
    global _manifest
    if time.monotonic() - _manifest[0] > 60 or not _manifest[1]:
        _manifest = (time.monotonic(), read_file("towns.json"))
    return _manifest[1]


def town(town_id):
    return next((t for t in towns() if t["id"] == town_id), None)


@lru_cache(maxsize=4)
def city(filename):
    return read_file(filename + ".gz")


@lru_cache(maxsize=4)
def graph(filename):
    from backend.routing import WalkingGraph
    return WalkingGraph(read_file(filename))


def get_city(meta):
    return city(meta["dataUrl"].rsplit("/", 1)[1])
