import json
import tempfile
import unittest
from pathlib import Path

from census import Snapshot, collect, run


def plugin(name, official=True):
    return {"name": name, "family": "code-plugin", "isOfficial": official, "latestVersion": "1.0.0"}


class CensusTests(unittest.TestCase):
    def test_complete_inventory_crosses_empty_pages_and_deduplicates(self):
        pages = iter([
            {"items": [plugin("one")], "nextCursor": "first"},
            {"items": [], "nextCursor": "second"},
            {"items": [plugin("one"), {
                **plugin("two"), "family": "bundle-plugin",
                "channel": "community", "ownerOfficial": False,
            }], "nextCursor": None},
        ])
        requests = []

        def get(path, params):
            self.assertEqual(path, "/plugins")
            self.assertEqual(params["isOfficial"], "true")
            self.assertFalse({"family", "channel", "sort"} & params.keys())
            requests.append(params)
            return next(pages)

        self.assertEqual([p["name"] for p in collect(get, [])], ["one", "two"])
        self.assertEqual([p.get("cursor") for p in requests], [None, "first", "second"])

    def test_incomplete_census_cannot_report_success(self):
        for page in (
            {"items": [], "nextCursor": "loop"},
            {"items": []},
            {"items": [plugin("wrong", False)], "nextCursor": None},
        ):
            with self.subTest(page=page), self.assertRaises(ValueError):
                collect(lambda *_: page, [])

    def test_conflicting_duplicate_release_requires_a_fresh_census(self):
        changed = {**plugin("one"), "latestVersion": "2.0.0"}
        pages = iter([
            {"items": [plugin("one")], "nextCursor": "next"},
            {"items": [changed], "nextCursor": None},
        ])
        with self.assertRaisesRegex(ValueError, "restart census"):
            collect(lambda *_: next(pages), [])

    def test_failed_detail_preserves_inventory_and_returns_incomplete(self):
        with tempfile.TemporaryDirectory() as directory:
            snapshot = Snapshot(Path(directory) / "out")

            def get(path, params=None):
                if path == "/plugins":
                    self.assertEqual(params["isOfficial"], "true")
                    return {"items": [plugin("unavailable"), plugin("available")], "nextCursor": None}
                if "unavailable" in path:
                    raise ValueError("source unavailable")
                name = path.split("/")[-2]
                return {"package": {"name": name}, "version": {"version": "1.0.0"}}

            snapshot.get = get
            result = run(snapshot)
            self.assertFalse(result["complete"])
            self.assertEqual(len(result["official"]), 2)
            self.assertEqual(len(result["details"]), 1)
            self.assertEqual(result["errors"][0]["name"], "unavailable")
            self.assertEqual(json.loads((snapshot.output / "census.json").read_text()), result)

    def test_rejects_overwriting_an_existing_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(FileExistsError):
                Snapshot(directory)


if __name__ == "__main__":
    unittest.main()
