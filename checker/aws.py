"""AWS Lambda entry point. Files go straight from the browser to S3, because Lambda only accepts about 6 MB."""
from __future__ import annotations

import base64
import os

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .api import respond


class S3Store:
    def __init__(self, bucket: str):
        self.bucket = bucket
        # Name the region in the address: browsers can't follow the redirect S3 sends otherwise.
        endpoint = os.environ.get("AWS_ENDPOINT_URL_S3") or f"https://s3.{os.environ['AWS_REGION']}.amazonaws.com"
        self.s3 = boto3.client("s3", endpoint_url=endpoint, region_name=os.environ["AWS_REGION"],
                               config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}))

    def upload_form(self, key: str, max_bytes: int) -> dict:
        # The form only works for this one key, up to max_bytes, for five minutes.
        return self.s3.generate_presigned_post(
            self.bucket, key, Conditions=[["content-length-range", 1, max_bytes]], ExpiresIn=300)

    def read(self, key: str) -> bytes | None:
        try:
            return self.s3.get_object(Bucket=self.bucket, Key=key)["Body"].read()
        except ClientError as e:
            if e.response["Error"]["Code"] in ("NoSuchKey", "404", "AccessDenied"):  # S3 hides missing files this way
                return None
            raise


store = S3Store(os.environ["UPLOADS_BUCKET"])


def handler(event, _context=None):
    raw = event.get("body")
    if raw and event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    status, kind, body = respond(store, event["requestContext"]["http"]["method"], event.get("rawPath", "/"), raw)
    return {"statusCode": status, "headers": {"content-type": kind}, "body": body}
