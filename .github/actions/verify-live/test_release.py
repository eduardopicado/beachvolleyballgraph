import tempfile
import unittest
from pathlib import Path

from release import stamp, verify


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.site = {
            "": ("text/html", b'<script src="/repo/assets/index-a.js"></script><link href="/repo/assets/style-a.css">'),
            "assets/index-a.js": ("text/javascript", b"script"),
            "assets/style-a.css": ("text/css", b"style"),
            "v1/manifest.json": ("application/json", b'{"generatedAt":"today"}'),
            "records/index.html": ("text/html", b"records"),
        }
        for name, (_, body) in self.site.items():
            path = self.root / (name or "index.html")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        self.expected = stamp(self.root)
        self.site["release.json"] = ("application/json", (self.root / "release.json").read_bytes())

    def get(self, url):
        return self.site[url.removeprefix("https://example.org/repo/")]

    def check(self, expected):
        verify("https://example.org/repo", expected, self.get)

    def test_matching_release_under_base_path(self):
        self.check(stamp(self.root))

    def test_old_release_after_prerender_only_change(self):
        (self.root / "records/index.html").write_text("new records")
        with self.assertRaisesRegex(ValueError, "release.json"):
            self.check(stamp(self.root))

    def test_fresh_marker_with_stale_files(self):
        for path in ("", "assets/style-a.css", "assets/index-a.js", "v1/manifest.json"):
            with self.subTest(path=path):
                original = self.site[path]
                self.site[path] = (original[0], b"old")
                with self.assertRaisesRegex(ValueError, "differs"):
                    self.check(self.expected)
                self.site[path] = original

    def test_wrong_content_type(self):
        self.site["assets/index-a.js"] = ("text/html", b"script")
        with self.assertRaisesRegex(ValueError, "text/html"):
            self.check(self.expected)

    def test_missing_fingerprint(self):
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            self.check("")
