import difflib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from manifest_loading import main, patch_loading


MANIFEST = b'''{
  "id": "example",
  "configSchema": { "minProperties": 1, "minProperties": 2 },
  "contracts": {
    "tools": ["lookup", "save", "delete"]
  },
  "version": "1.0.0"
}
'''


class ManifestLoadingTests(unittest.TestCase):
    def test_compact_insertion_preserves_every_original_byte_and_duplicate(self):
        for newline in (b"\n", b"\r\n"):
            before = MANIFEST.replace(b"\n", newline)
            after = patch_loading(before, ["lookup", "save"])
            added = newline.join([
                b'  "toolMetadata": {',
                b'    "lookup": { "loading": "always" },',
                b'    "save": { "loading": "always" }',
                b'  },', b"",
            ])
            self.assertEqual(after, before.replace(b'  "contracts": {', added + b'  "contracts": {'))
            diff = list(difflib.ndiff(before.decode().splitlines(), after.decode().splitlines()))
            self.assertEqual(sum(line.startswith("+ ") for line in diff), 4)
            self.assertFalse(any(line.startswith("- ") for line in diff))
            self.assertEqual(after.count(b'"minProperties"'), 2)
            self.assertEqual(patch_loading(after, ["lookup", "save"]), after)

    def test_existing_metadata_preserves_unrelated_fields_and_order(self):
        metadata = b'''  "toolMetadata": {
    "lookup": { "title": "Lookup", "loading": "deferred", "custom": [1, 2] },
    "save": { "optional": true },
    "delete": { "loading": "deferred" }
  },
'''
        before = MANIFEST.replace(b'  "contracts": {', metadata + b'  "contracts": {')
        after = patch_loading(before, ["lookup", "save"])
        self.assertEqual(after, before.replace(b'"loading": "deferred", "custom"', b'"loading": "always", "custom"')
                         .replace(b'{ "optional": true }', b'{ "loading": "always", "optional": true }'))
        self.assertEqual(json.loads(after)["contracts"], json.loads(before)["contracts"])
        existing = MANIFEST.replace(b'  "contracts": {', b'  "toolMetadata": {},\n  "contracts": {')
        self.assertIn(b'"toolMetadata": {"lookup": { "loading": "always" }}',
                      patch_loading(existing, ["lookup"]))

    def test_rejects_ambiguous_or_unsupported_targets(self):
        cases = [
            MANIFEST.replace(b'"contracts": {', b'"contracts": {}, "contracts": {'),
            MANIFEST.replace(b'"contracts": {', b'"toolMetadata": null, "contracts": {'),
            MANIFEST.replace(b'"contracts": {', b'"toolMetadata": {"lookup": {}, "lookup": {}}, "contracts": {'),
            MANIFEST.replace(b'"contracts": {', b'"toolMetadata": {"lookup": {"loading": "always", "loading": "deferred"}}, "contracts": {'),
            MANIFEST.replace(b'"lookup", "save"', b'"lookup", "lookup"'),
            MANIFEST.replace(b'  "contracts": {', b'"contracts": {'),
            MANIFEST.replace(b'\n', b'\r\n', 1),
            MANIFEST.replace(b'"id": "example"', b'"id": NaN'),
        ]
        for before in cases:
            with self.subTest(before=before), self.assertRaises(ValueError):
                patch_loading(before, ["lookup"])
        for names in ([], ["unknown"], ["lookup", "lookup"]):
            with self.subTest(names=names), self.assertRaises(ValueError):
                patch_loading(MANIFEST, names)

    def test_cli_never_overwrites_input_or_existing_output(self):
        with tempfile.TemporaryDirectory() as directory:
            before = Path(directory) / "before.json"
            before.write_bytes(MANIFEST)
            with patch("sys.argv", ["manifest_loading", str(before), str(before), "lookup"]):
                with self.assertRaises(FileExistsError):
                    main()
            self.assertEqual(before.read_bytes(), MANIFEST)


if __name__ == "__main__":
    unittest.main()
