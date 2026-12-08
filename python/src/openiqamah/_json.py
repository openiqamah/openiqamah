"""Strict parsing (SPEC 3.1): UTF-8 without a byte order mark, and I-JSON (RFC 7493) as SPEC 3.1 makes it exact."""

from __future__ import annotations

import json
import math
import re
from typing import Any

MAX_DEPTH = 64
"""How deep arrays and objects may nest: the top-level object is at depth 1 (SPEC 3.1)."""

# U+FDD0 to U+FDEF, and the last two code points of every plane: I-JSON allows none of them (RFC 7493 2.1).
_NONCHARACTER = re.compile(
    "[\ufdd0-\ufdef" + "".join(f"{chr(plane << 16 | 0xFFFE)}{chr(plane << 16 | 0xFFFF)}" for plane in range(17)) + "]"
)


# A \u escape that is not followed by four hexadecimal digits. Python's own scanner, used where the C one is missing
# (PyPy), accepts some of them, such as "\u+0a1".
_BAD_ESCAPE = re.compile(r"(?<!\\)(?:\\\\)*\\u(?![0-9a-fA-F]{4})")


def quoted(value: Any) -> str:
    """
    A value from a document as JSON in printable ASCII, for a message. Long values are cut: a message must not carry a
    megabyte of the document.
    """
    text = json.dumps(value[:60] if isinstance(value, str) else value, separators=(",", ":"))
    return text if len(text) <= 60 else text[:60] + "..."


class JsonError(ValueError):
    """A document that is not UTF-8 (rule json-utf8) or not I-JSON (rule json-ijson)."""

    def __init__(self, rule: str, message: str) -> None:
        super().__init__(message)
        self.rule = rule


def decode_utf8(data: bytes) -> str:
    """Decodes UTF-8 bytes, refusing a byte order mark and anything that is not UTF-8."""
    if data[:3] == b"\xef\xbb\xbf":
        raise JsonError("json-utf8", "The document starts with a byte order mark.")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise JsonError("json-utf8", "The document is not valid UTF-8.") from None


def _object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for name, value in pairs:
        if name in result:
            raise JsonError("json-ijson", f"The name {quoted(name)} appears twice in one object.")
        result[name] = value
    return result


def _constant(name: str) -> Any:
    raise JsonError("json-ijson", f"{name} is not JSON.")


def _ascii_digits(text: str) -> None:
    # Python's own scanner, used where the C one is missing, takes any Unicode digit for a digit.
    if not text.isascii():
        raise JsonError("json-ijson", "Not JSON: a number has a digit that is not 0 to 9.")


def _float(text: str) -> float:
    _ascii_digits(text)
    value = float(text)
    if not math.isfinite(value):
        raise JsonError("json-ijson", f"The number {text[:40]} is too large.")
    return value


def _int(text: str) -> int | float:
    _ascii_digits(text)
    try:
        value = int(text)
        nearest = float(value)  # I-JSON numbers fit in a double
    except (ValueError, OverflowError):
        raise JsonError("json-ijson", f"The number {text[:40]} is too large.") from None
    # A number with more digits than a double holds is read as the nearest double (SPEC 3.1), as other languages do.
    return value if nearest == value else nearest


def _check(value: Any, depth: int) -> None:
    """`depth`: how many arrays and objects enclose `value`."""
    if isinstance(value, str):
        _text(value)
        return
    if not isinstance(value, (dict, list)):
        return
    if depth >= MAX_DEPTH:
        raise JsonError("json-ijson", f"Nested more than {MAX_DEPTH} deep.")
    if isinstance(value, dict):
        for name, item in value.items():
            _text(name)
            _check(item, depth + 1)
    else:
        for item in value:
            _check(item, depth + 1)


def _text(text: str) -> None:
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        raise JsonError("json-ijson", "A string has an unpaired surrogate.") from None
    if _NONCHARACTER.search(text):
        raise JsonError("json-ijson", "A string has a noncharacter.")


def parse_ijson(text: str) -> Any:
    """
    Parses I-JSON as SPEC 3.1 makes it exact: unique member names, no unpaired surrogates or noncharacters, finite
    numbers, and at most MAX_DEPTH levels of arrays and objects.
    """
    if _BAD_ESCAPE.search(text):
        raise JsonError("json-ijson", "Not JSON: a \\u escape without four hexadecimal digits.")
    try:
        value = json.loads(text, object_pairs_hook=_object, parse_constant=_constant, parse_float=_float, parse_int=_int)
    except JsonError:
        raise
    except RecursionError:
        raise JsonError("json-ijson", f"Nested more than {MAX_DEPTH} deep.") from None
    except ValueError as e:
        raise JsonError("json-ijson", f"Not JSON: {e}") from None
    _check(value, 0)
    return value
