#!/usr/bin/env python3
"""Add loading hints without rewriting any unrelated manifest bytes."""

import argparse
import copy
import json
import re
from pathlib import Path


class Pairs(list):
    pass


def reject_constant(value):
    raise ValueError(f"Unsupported JSON constant: {value}")


DECODER = json.JSONDecoder(object_pairs_hook=Pairs, parse_constant=reject_constant)


def decode(text):
    return json.loads(text, object_pairs_hook=Pairs, parse_constant=reject_constant)


def members(text, start):
    if text[start] != "{":
        raise ValueError("Expected an object")
    result = []
    pos = start + 1
    while True:
        pos += len(text[pos:]) - len(text[pos:].lstrip())
        if text[pos] == "}":
            return result
        key_start = pos
        key, pos = DECODER.raw_decode(text, pos)
        pos += len(text[pos:]) - len(text[pos:].lstrip())
        if not isinstance(key, str) or text[pos] != ":":
            raise ValueError("Expected an object member")
        pos += 1
        pos += len(text[pos:]) - len(text[pos:].lstrip())
        value_start = pos
        value, pos = DECODER.raw_decode(text, pos)
        result.append((key, key_start, value_start, pos, value))
        pos += len(text[pos:]) - len(text[pos:].lstrip())
        if text[pos] == "}":
            return result
        if text[pos] != ",":
            raise ValueError("Expected a member separator")
        pos += 1


def unique(items, name):
    matches = [item for item in items if item[0] == name]
    if len(matches) > 1:
        raise ValueError(f"Ambiguous duplicate target key: {name}")
    return matches[0] if matches else None


def insertion(text, start, entries, newline):
    fields = members(text, start)
    encoded = [(json.dumps(name), value) for name, value in entries]
    if not fields:
        return start + 1, start + 1, ", ".join(f"{k}: {v}" for k, v in encoded)
    key_start = fields[0][1]
    line_start = text.rfind("\n", 0, key_start) + 1
    indent = text[line_start:key_start]
    if line_start > start and re.fullmatch(r"[ \t]*", indent):
        value = "".join(f"{indent}{k}: {v},{newline}" for k, v in encoded)
        return line_start, line_start, value
    return key_start, key_start, "".join(f"{k}: {v}, " for k, v in encoded)


def patch_loading(raw, names):
    text = raw.decode("utf-8")
    newline = "\r\n" if "\r\n" in text else "\n"
    if "\r" in text.replace("\r\n", "") or (newline == "\r\n" and "\n" in text.replace("\r\n", "")):
        raise ValueError("Mixed or unsupported line endings")
    before = decode(text)
    if not isinstance(before, Pairs):
        raise ValueError("Manifest must be an object")
    if not names or any(not isinstance(n, str) or not n.strip() for n in names) or len(set(names)) != len(names):
        raise ValueError("Select distinct, nonempty declared tool names")
    root = members(text, len(text) - len(text.lstrip()))
    contracts = unique(root, "contracts")
    if contracts is None:
        raise ValueError("Missing contracts")
    tools = unique(members(text, contracts[2]), "tools")
    if tools is None or not isinstance(tools[4], list) or isinstance(tools[4], Pairs):
        raise ValueError("Missing native tool declarations")
    declared = tools[4]
    if any(not isinstance(n, str) or not n.strip() for n in declared) or len(set(declared)) != len(declared):
        raise ValueError("Ambiguous tool declarations")
    if not set(names) <= set(declared):
        raise ValueError("Selected tools must be declared native tools")
    expected = copy.deepcopy(before)
    metadata = unique(root, "toolMetadata")
    edits = []
    if metadata is None:
        line_start = text.rfind("\n", 0, contracts[1]) + 1
        indent = text[line_start:contracts[1]]
        if not indent or not re.fullmatch(r"[ \t]+", indent):
            raise ValueError("Absent metadata requires indented contracts on its own line")
        block = f'{indent}"toolMetadata": {{{newline}'
        block += ("," + newline).join(
            f'{indent}{indent}{json.dumps(name)}: {{ "loading": "always" }}' for name in names
        )
        block += f"{newline}{indent}}},{newline}"
        edits.append((line_start, line_start, block))
        expected.insert(next(i for i, (k, _) in enumerate(expected) if k == "contracts"),
                        ("toolMetadata", Pairs((n, Pairs([("loading", "always")])) for n in names)))
    else:
        fields = members(text, metadata[2])
        expected_metadata = unique(expected, "toolMetadata")[1]
        pending = []
        for name in names:
            field = unique(fields, name)
            if field is None:
                pending.append((name, '{ "loading": "always" }'))
                continue
            loading = unique(members(text, field[2]), "loading")
            expected_tool = unique(expected_metadata, name)[1]
            if loading is None:
                edits.append(insertion(text, field[2], [("loading", '"always"')], newline))
                expected_tool.insert(0, ("loading", "always"))
            else:
                if loading[4] != "always":
                    edits.append((loading[2], loading[3], '"always"'))
                index = next(i for i, (k, _) in enumerate(expected_tool) if k == "loading")
                expected_tool[index] = ("loading", "always")
        if pending:
            edits.append(insertion(text, metadata[2], pending, newline))
            expected_metadata[0:0] = [(n, Pairs([("loading", "always")])) for n, _ in pending]
    edits.sort()
    cursor = 0
    chunks = []
    for start, end, replacement in edits:
        if start < cursor:
            raise ValueError("Overlapping edits")
        chunks.extend((text[cursor:start], replacement))
        cursor = end
    chunks.append(text[cursor:])
    after = "".join(chunks)
    if decode(after) != expected:
        raise ValueError("Unrelated-change check failed (including duplicate-key evidence)")
    return after.encode("utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("tools", nargs="+")
    args = parser.parse_args()
    result = patch_loading(args.before.read_bytes(), args.tools)
    with args.after.open("xb") as output:
        output.write(result)


if __name__ == "__main__":
    main()
