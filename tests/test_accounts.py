import json
import sys
from pathlib import Path

import boto3
import pytest

pytest.importorskip("moto")
from moto import mock_aws  # noqa: E402

DESIGN = {"title": "Star", "lab": "jewelry", "object": "pendant", "finish": "brass", "pattern": {"kind": "eightfold", "theta": 67.5}}


@pytest.fixture
def call(monkeypatch):
    for k, v in {"AWS_DEFAULT_REGION": "us-east-2", "AWS_ACCESS_KEY_ID": "x", "AWS_SECRET_ACCESS_KEY": "x", "DESIGNS_TABLE": "designs"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.syspath_prepend(str(Path(__file__).parents[1] / "accounts"))
    with mock_aws():
        boto3.client("dynamodb").create_table(
            TableName="designs", BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[{"AttributeName": "user", "AttributeType": "S"}, {"AttributeName": "id", "AttributeType": "S"}],
            KeySchema=[{"AttributeName": "user", "KeyType": "HASH"}, {"AttributeName": "id", "KeyType": "RANGE"}])
        sys.modules.pop("app", None)
        import app

        def go(user, route, design_id=None, body=None):
            r = app.handler({"routeKey": route, "pathParameters": {"id": design_id} if design_id else None,
                             "body": body if body is None or isinstance(body, str) else json.dumps(body),
                             "requestContext": {"authorizer": {"jwt": {"claims": {"sub": user}}}}})
            return r["statusCode"], json.loads(r["body"])
        yield go


def test_save_update_and_delete(call):
    assert call("a", "PUT /designs/{id}", "design-0001", DESIGN)[0] == 200
    call("a", "PUT /designs/{id}", "design-0001", {**DESIGN, "title": "قلادة"})
    designs = call("a", "GET /designs")[1]["designs"]
    assert [(d["title"], d["pattern"]) for d in designs] == [("قلادة", DESIGN["pattern"])]
    call("a", "DELETE /designs/{id}", "design-0001")
    assert call("a", "GET /designs")[1]["designs"] == []


def test_people_only_reach_their_own_designs(call):
    call("a", "PUT /designs/{id}", "design-0001", DESIGN)
    assert call("b", "GET /designs")[1]["designs"] == []
    call("b", "DELETE /designs/{id}", "design-0001")
    call("b", "PUT /designs/{id}", "design-0001", {**DESIGN, "title": "Other"})
    call("b", "DELETE /designs")
    assert [d["title"] for d in call("a", "GET /designs")[1]["designs"]] == ["Star"]


@pytest.mark.parametrize("design_id, body, status", [
    ("design-0001", "not json", 400), ("design-0001", {"title": "x"}, 400), ("design-0001", {**DESIGN, "title": "x" * 41}, 400),
    ("design-0001", {**DESIGN, "lab": 3}, 400), ("design-0001", {**DESIGN, "pattern": {"x": "y" * 100_001}}, 413), ("../x", DESIGN, 400)])
def test_bad_designs_are_refused(call, design_id, body, status):
    code, answer = call("a", "PUT /designs/{id}", design_id, body)
    assert code == status and answer["error"]


def test_limit_counts_new_designs_only(call):
    for i in range(100):
        call("a", "PUT /designs/{id}", f"design-{i:04}", DESIGN)
    assert call("a", "PUT /designs/{id}", "design-9999", DESIGN)[0] == 409
    assert call("a", "PUT /designs/{id}", "design-0000", DESIGN)[0] == 200
    assert call("a", "DELETE /designs")[0] == 200
    assert call("a", "GET /designs")[1]["designs"] == []
