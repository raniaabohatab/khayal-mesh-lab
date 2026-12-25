"""The AWS side, against moto's stand-in for S3."""
import importlib
import json

import boto3
import pytest
import trimesh
from moto import mock_aws


@pytest.fixture
def aws(monkeypatch):
    for k, v in {"AWS_ACCESS_KEY_ID": "test", "AWS_SECRET_ACCESS_KEY": "test", "AWS_DEFAULT_REGION": "us-east-1",
                 "AWS_REGION": "us-east-1",
                 "UPLOADS_BUCKET": "uploads-test"}.items():
        monkeypatch.setenv(k, v)
    with mock_aws():
        boto3.client("s3").create_bucket(Bucket="uploads-test")
        import checker.aws
        yield importlib.reload(checker.aws)


def call(aws, method, path, body=None):
    r = aws.handler({"requestContext": {"http": {"method": method}}, "rawPath": path, "body": json.dumps(body or {})})
    return r["statusCode"], r["body"]


def test_upload_and_check_through_s3(aws):
    data = trimesh.creation.box((20, 20, 2)).export(file_type="stl")
    status, body = call(aws, "POST", "/uploads", {"size": len(data)})
    up = json.loads(body)
    assert up["url"].startswith("https://uploads-test.s3.us-east-1.")
    assert status == 200 and up["fields"]["key"] == up["key"] and "policy" in up["fields"]
    boto3.client("s3").put_object(Bucket="uploads-test", Key=up["key"], Body=data)
    status, body = call(aws, "POST", "/checks", {"key": up["key"], "material": "pla"})
    assert status == 200 and json.loads(body)["verdict"] == "ready"


def test_a_missing_file_is_explained(aws):
    status, body = call(aws, "POST", "/checks", {"key": "uploads/" + "a" * 32 + ".stl", "material": "pla"})
    assert status == 400 and "expired" in body


def test_the_page_is_served(aws):
    assert "Will it print?" in call(aws, "GET", "/")[1]
