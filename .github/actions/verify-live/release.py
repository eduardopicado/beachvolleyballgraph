"""Identify a static build and check what the CDN actually serves."""

import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.request import Request, urlopen


def digest(data):
    return hashlib.sha256(data).hexdigest()


def stamp(root):
    # Include deep prerenders even when the home page and JS are unchanged.
    files = {
        path.relative_to(root).as_posix(): digest(path.read_bytes())
        for path in sorted(root.rglob("*"))
        if path.is_file() and path.name != "release.json" and ".vite" not in path.parts
    }
    home = (root / "index.html").read_text()
    probes = ["index.html", "v1/manifest.json"]
    for pattern in ("assets/index-*.js", "assets/style-*.css"):
        (asset,) = root.glob(pattern)
        name = asset.relative_to(root).as_posix()
        if name not in home:
            raise ValueError(f"Home page does not reference {name}")
        probes.append(name)
    release = json.dumps({
        "tree": digest(json.dumps(files, sort_keys=True).encode()),
        "probes": {name: files[name] for name in probes},
    }, sort_keys=True).encode()
    (root / "release.json").write_bytes(release)
    return digest(release)


TYPES = {
    ".html": {"text/html"},
    ".json": {"application/json"},
    ".css": {"text/css"},
    ".js": {"text/javascript", "application/javascript"},
}


def fetch(url):
    request = Request(url, headers={"Cache-Control": "no-cache"})
    with urlopen(request, timeout=15) as response:
        return response.headers.get_content_type(), response.read()


def verify(base, expected, get=fetch):
    if not re.fullmatch("[a-f0-9]{64}", expected):
        raise ValueError("Missing or invalid release fingerprint")
    base = base.rstrip("/") + "/"

    def check(name, fingerprint):
        # Check the root URL readers use, also on project Pages under /repo/.
        url = base if name == "index.html" else base + name
        mime, data = get(url)
        if mime not in TYPES[Path(name).suffix]:
            raise ValueError(f"{url} returned {mime}")
        if digest(data) != fingerprint:
            raise ValueError(f"{url} differs from the build")
        return data

    release = json.loads(check("release.json", expected))
    for name, fingerprint in release["probes"].items():
        check(name, fingerprint)


if __name__ == "__main__":
    if sys.argv[1] == "stamp":
        print("release=" + stamp(Path("dist")))
    elif sys.argv[1] == "verify":
        verify(*sys.argv[2:])
    else:
        raise SystemExit("Expected stamp or verify")
