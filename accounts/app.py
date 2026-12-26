"""Saved designs. API Gateway checks the sign-in token first, so every request here comes with a verified user ID."""
from __future__ import annotations

import base64
import json
import os
import re
import time

import boto3
from boto3.dynamodb.conditions import Key

MAX_DESIGNS = 100
MAX_BYTES = 100_000
FIELDS = {"title": 40, "lab": 20, "object": 20, "finish": 20}  # longest allowed text in each
table = boto3.resource("dynamodb").Table(os.environ["DESIGNS_TABLE"])


class Refused(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def read(event) -> dict:
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    if len(raw.encode()) > MAX_BYTES:
        raise Refused(413, "This design is too large to save.")
    try:
        d = json.loads(raw)
    except ValueError:
        raise Refused(400, "Send the design as JSON.") from None
    if not isinstance(d, dict) or not isinstance(d.get("pattern"), dict):
        raise Refused(400, "A design needs a pattern.")
    for name, longest in FIELDS.items():
        if not isinstance(d.get(name, ""), str) or len(d.get(name, "")) > longest:
            raise Refused(400, f"The {name} is not valid.")
    return d


def show(item) -> dict:
    return {**{k: item.get(k, "") for k in FIELDS}, "id": item["id"], "updated": int(item["updated"]),
            "pattern": json.loads(item["pattern"])}


def rows(user: str, **options):
    """Every row a user has, a page at a time."""
    while True:
        page = table.query(KeyConditionExpression=Key("user").eq(user), **options)
        yield from page["Items"]
        if "LastEvaluatedKey" not in page:
            return
        options["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def listing(user, _id, _event):
    return {"designs": sorted(map(show, rows(user)), key=lambda d: -d["updated"])}


def save(user, design_id, event):
    d = read(event)
    item = {k: d.get(k, "") for k in FIELDS} | {
        "user": user, "id": design_id, "updated": int(time.time() * 1000),
        "pattern": json.dumps(d["pattern"], separators=(",", ":"))}  # as text: DynamoDB has no floating-point numbers
    ids = {r["id"] for r in rows(user, ProjectionExpression="id")}
    if design_id not in ids and len(ids) >= MAX_DESIGNS:
        raise Refused(409, f"You can save up to {MAX_DESIGNS} designs. Delete one to make room.")
    table.put_item(Item=item)
    return show(item)


def delete(user, design_id, _event):
    table.delete_item(Key={"user": user, "id": design_id})
    return {}


def delete_all(user, _id, _event):
    ids = [r["id"] for r in rows(user, ProjectionExpression="id")]
    with table.batch_writer() as batch:
        for i in ids:
            batch.delete_item(Key={"user": user, "id": i})
    return {}


ROUTES = {"GET /designs": listing, "PUT /designs/{id}": save, "DELETE /designs/{id}": delete, "DELETE /designs": delete_all}


def handler(event, _context=None):
    user = event["requestContext"]["authorizer"]["jwt"]["claims"]["sub"]
    design_id = (event.get("pathParameters") or {}).get("id", "")
    try:
        if "{id}" in event["routeKey"] and not re.fullmatch(r"[a-z0-9-]{8,40}", design_id):
            raise Refused(400, "That design ID is not valid.")
        status, body = 200, ROUTES[event["routeKey"]](user, design_id, event)
    except Refused as e:
        status, body = e.status, {"error": str(e)}
    return {"statusCode": status, "headers": {"content-type": "application/json", "cache-control": "no-store"},
            "body": json.dumps(body, ensure_ascii=False)}
