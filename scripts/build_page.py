"""Make the copy of the checker page that sits on Khayal's own site.

usage: python scripts/build_page.py https://abc123.execute-api.us-east-1.amazonaws.com path/to/khayal/check/index.html
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from checker.api import respond  # noqa: E402

api, out = sys.argv[1].rstrip("/"), Path(sys.argv[2])
if not api.startswith("https://"):
    sys.exit("The address must start with https://")
page = respond(None, "GET", "/", None)[2]
slot = '<meta name="api" content="">'
assert page.count(slot) == 1
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(page.replace(slot, f'<meta name="api" content="{api}">'), "utf-8")
print(f"wrote {out}")
