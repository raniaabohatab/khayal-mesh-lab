"""Run the print checker on your own computer, with no AWS account.

usage: python -m checker.local    then open http://localhost:8000
"""
from __future__ import annotations

from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .api import MAX_BYTES, respond


class MemoryStore:
    def __init__(self):
        self.files: dict[str, bytes] = {}

    def upload_form(self, key: str, max_bytes: int) -> dict:
        return {"url": "/local-upload", "fields": {"key": key}}

    def read(self, key: str) -> bytes | None:
        return self.files.get(key)


class Handler(BaseHTTPRequestHandler):
    store = MemoryStore()

    def reply(self, status: int, kind: str = "text/plain", body: str = ""):
        data = body.encode()
        self.send_response(status)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(*respond(self.store, "GET", self.path, None))

    def do_POST(self):
        length = int(self.headers.get("content-length", 0))
        if length > MAX_BYTES + 10_000:
            return self.reply(413)
        data = self.rfile.read(length)
        if self.path != "/local-upload":
            return self.reply(*respond(self.store, "POST", self.path, data.decode("utf-8", "replace")))
        form = BytesParser(policy=HTTP).parsebytes(b"content-type: " + self.headers["content-type"].encode() + b"\r\n\r\n" + data)
        parts = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in form.iter_parts()}
        self.store.files = {parts["key"].decode(): parts["file"]}  # keep only the latest file
        self.reply(204)


if __name__ == "__main__":
    print("Print checker: http://localhost:8000")
    ThreadingHTTPServer(("127.0.0.1", 8000), Handler).serve_forever()
