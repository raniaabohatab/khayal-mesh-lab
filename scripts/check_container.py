"""Run the Docker image beside a stand-in for S3, then upload a file and check it.

usage: python scripts/check_container.py print-checker
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

import boto3
from moto.server import ThreadedMotoServer

ENV = {"AWS_ACCESS_KEY_ID": "test", "AWS_SECRET_ACCESS_KEY": "test", "AWS_DEFAULT_REGION": "us-east-1", "AWS_REGION": "us-east-1"}
os.environ.update(ENV)
CUBE = [(0, 1, 2), (1, 3, 2), (4, 6, 5), (5, 6, 7), (0, 4, 1), (1, 4, 5), (2, 3, 6), (3, 7, 6), (0, 2, 4), (2, 6, 4), (1, 5, 3), (3, 5, 7)]


def cube_stl(size: float) -> bytes:
    corner = lambda i: f"vertex {size * (i >> 2 & 1)} {size * (i >> 1 & 1)} {size * (i & 1)}"
    faces = "".join(f"facet normal 0 0 0\nouter loop\n{corner(a)}\n{corner(b)}\n{corner(c)}\nendloop\nendfacet\n" for a, b, c in CUBE)
    return f"solid cube\n{faces}endsolid cube\n".encode()


def call(method, path, body=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method}}, "body": json.dumps(body or {})}
    req = urllib.request.Request("http://localhost:9000/2015-03-31/functions/function/invocations", json.dumps(event).encode())
    with urllib.request.urlopen(req, timeout=120) as r:
        out = json.load(r)
    assert "statusCode" in out, out
    return out["statusCode"], out["body"]


s3 = ThreadedMotoServer(ip_address="0.0.0.0", port=5555, verbose=False)
s3.start()
bucket = boto3.client("s3", endpoint_url="http://localhost:5555")
bucket.create_bucket(Bucket="uploads-test")
env = {**ENV, "UPLOADS_BUCKET": "uploads-test", "AWS_ENDPOINT_URL_S3": "http://s3.localhost.test:5555"}
name = "print-checker-test"
subprocess.run(["docker", "run", "-d", "--rm", "--name", name, "-p", "9000:8080", "--add-host", "uploads-test.s3.localhost.test:host-gateway",
                *[x for k, v in env.items() for x in ("-e", f"{k}={v}")], sys.argv[1]], check=True, stdout=subprocess.DEVNULL)
try:
    for _ in range(30):
        try:
            status, page = call("GET", "/")
            break
        except OSError:
            time.sleep(1)
    else:
        sys.exit("the container never answered")
    assert status == 200 and "Will it print?" in page
    data = cube_stl(10)
    status, up = call("POST", "/uploads", {"size": len(data)})
    up = json.loads(up)
    assert status == 200 and up["fields"]["key"] == up["key"], up
    bucket.put_object(Bucket="uploads-test", Key=up["key"], Body=data)
    status, report = call("POST", "/checks", {"key": up["key"], "material": "sterling_silver"})
    report = json.loads(report)
    assert status == 200 and report["verdict"] == "ready" and report["weight_g"] == 10.36, report
    print("ok", report)
except BaseException:
    subprocess.run(["docker", "logs", name])
    raise
finally:
    subprocess.run(["docker", "stop", name], stdout=subprocess.DEVNULL)
    s3.stop()
