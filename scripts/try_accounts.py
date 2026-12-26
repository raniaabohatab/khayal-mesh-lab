"""Check the deployed accounts: sign in as a temporary user, save a design, read it back, delete it and the user."""
import json
import secrets
import sys
import urllib.error
import urllib.request

import boto3

stack = boto3.client("cloudformation").describe_stacks(StackName=sys.argv[1])["Stacks"][0]
out = {o["OutputKey"]: o["OutputValue"] for o in stack["Outputs"]}
print("site/config.js needs client", out["WebClientId"], "and api", out["AccountsUrl"])
cognito = boto3.client("cognito-idp")


def call(method, path, token=None, body=None):
    r = urllib.request.Request(out["AccountsUrl"] + path, method=method, data=body and json.dumps(body).encode(),
                               headers={"content-type": "application/json", **({"authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(r, timeout=20) as answer:
            return answer.status, json.load(answer)
    except urllib.error.HTTPError as e:
        return e.code, None


email, password = f"check-{secrets.token_hex(6)}@example.com", secrets.token_urlsafe(24)
name = cognito.admin_create_user(UserPoolId=out["UserPool"], Username=email, MessageAction="SUPPRESS")["User"]["Username"]
try:
    cognito.admin_set_user_password(UserPoolId=out["UserPool"], Username=name, Password=password, Permanent=True)
    token = cognito.initiate_auth(ClientId=out["WebClientId"], AuthFlow="USER_AUTH", AuthParameters={
        "USERNAME": email, "PREFERRED_CHALLENGE": "PASSWORD", "PASSWORD": password})["AuthenticationResult"]["AccessToken"]
    assert call("GET", "/designs")[0] == 401, "designs must not open without signing in"
    assert call("GET", "/designs", token + "x")[0] == 401, "a changed token must be refused"
    design = {"title": "Check", "lab": "jewelry", "object": "pendant", "finish": "brass", "pattern": {"kind": "eightfold", "theta": 67.5}}
    assert call("PUT", "/designs/check-design", token, design)[0] == 200
    saved = call("GET", "/designs", token)[1]["designs"]
    assert [(d["title"], d["pattern"]) for d in saved] == [("Check", design["pattern"])], saved
    assert call("DELETE", "/designs", token)[0] == 200
    assert call("GET", "/designs", token)[1]["designs"] == []
finally:
    cognito.admin_delete_user(UserPoolId=out["UserPool"], Username=name)
print("Accounts work.")
