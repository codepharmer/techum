"""One small key/value interface: SQLite locally, DynamoDB in production.

    Private sessions are indexed by SHA-256 token hashes. Only immutable public
    shares can be read without the bearer token. TTL is checked on every read.
"""
import json
import os
import sqlite3
import time
from pathlib import Path


class Conflict(Exception):
    pass


def connection():
    path = Path(os.environ.get("TECHUM_DB", "data/techum.sqlite"))
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10)
    db.execute("CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, body TEXT, expires INTEGER, version INTEGER)")
    return db


def table():
    import boto3
    return boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])


def get(key):
    if os.environ.get("STATE_TABLE"):
        item = table().get_item(Key={"pk": key}, ConsistentRead=True).get("Item")
        if not item or item["expires"] <= time.time():
            return None
        return json.loads(item["body"]), int(item["version"])
    with connection() as db:
        item = db.execute("SELECT body, version FROM items WHERE key=? AND expires>?", (key, int(time.time()))).fetchone()
    return (json.loads(item[0]), item[1]) if item else None


def put(key, body, lifetime, expected=None):
    version = (expected or 0) + 1
    expires = int(time.time()) + lifetime
    encoded = json.dumps(body, separators=(",", ":"))
    if os.environ.get("STATE_TABLE"):
        from botocore.exceptions import ClientError
        condition = {"ConditionExpression": "attribute_not_exists(pk)"} if expected == 0 else {}
        if expected is not None and expected > 0:
            condition = {"ConditionExpression": "#v = :v AND expires > :now",
                         "ExpressionAttributeNames": {"#v": "version"},
                         "ExpressionAttributeValues": {":v": expected, ":now": int(time.time())}}
        try:
            table().put_item(Item={"pk": key, "body": encoded, "expires": expires, "version": version}, **condition)
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                raise Conflict() from error
            raise
    else:
        with connection() as db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute("SELECT version, expires FROM items WHERE key=?", (key,)).fetchone()
            if expected is not None:
                actual = existing[0] if existing and existing[1] > time.time() else 0
                if actual != expected:
                    raise Conflict()
            db.execute("INSERT OR REPLACE INTO items VALUES (?, ?, ?, ?)", (key, encoded, expires, version))
    return version


def take_rate_limit(key, maximum, window=60):
    """Atomic shared counter; persists across Lambda instances, expires automatically."""
    bucket = int(time.time()) // window
    key = f"rate:{key}:{bucket}"
    expires = (bucket + 2) * window
    if os.environ.get("STATE_TABLE"):
        result = table().update_item(Key={"pk": key},
            UpdateExpression="SET expires = :expiry ADD hits :one",
            ExpressionAttributeValues={":expiry": expires, ":one": 1}, ReturnValues="UPDATED_NEW")
        return int(result["Attributes"]["hits"]) <= maximum
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT version FROM items WHERE key=?", (key,)).fetchone()
        count = (existing[0] if existing else 0) + 1
        db.execute("INSERT OR REPLACE INTO items VALUES (?, '{}', ?, ?)", (key, expires, count))
        db.execute("DELETE FROM items WHERE expires < ?", (int(time.time()),))
    return count <= maximum
