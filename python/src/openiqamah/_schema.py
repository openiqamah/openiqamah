"""JSON Schema 2020-12 for the keywords the Open Iqamah schemas use.

A schema that uses any other keyword is refused when it is loaded, so that a new schema is never checked less strictly
than it says. Patterns are ECMA-262 regular expressions, as JSON Schema requires: they are searched, ASCII only, and
`$` matches only at the very end. (Python's `$` also matches before a final newline, so "06:15\\n" would pass.)
"""

from __future__ import annotations

import re
from typing import Any

ANNOTATIONS = {"$schema", "$id", "$comment", "title", "description"}
ASSERTIONS = {
    "$defs", "$ref", "type", "const", "enum", "pattern", "minLength", "maxLength", "minimum", "maximum", "items",
    "minItems", "maxItems", "properties", "patternProperties", "additionalProperties", "required",
    "dependentSchemas", "if", "then",
}
SUBSCHEMA_MAPS = {"$defs", "properties", "patternProperties", "dependentSchemas"}
SUBSCHEMAS = {"items", "additionalProperties", "if", "then"}


def ecma_pattern(pattern: str) -> re.Pattern[str]:
    """Compiles an ECMA-262 pattern of the kind these schemas use: `$` outside a class becomes `\\Z`."""
    out, escaped, in_class = [], False, False
    for c in pattern:
        if escaped:
            escaped = False
        elif c == "\\":
            escaped = True
        elif c == "[":
            in_class = True
        elif c == "]":
            in_class = False
        elif c == "$" and not in_class:
            out.append(r"\Z")
            continue
        out.append(c)
    return re.compile("".join(out), re.ASCII)


def _pointer(path: str, key: str | int) -> str:
    return f"{path}/{str(key).replace('~', '~0').replace('/', '~1')}"


def _equal(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if type(a) is not type(b):
        return False
    if isinstance(a, list):
        return len(a) == len(b) and all(_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_equal(a[k], b[k]) for k in a)
    return bool(a == b)


def _is_type(value: Any, name: str) -> bool:
    if name == "null":
        return value is None
    if name == "boolean":
        return isinstance(value, bool)
    if name == "object":
        return isinstance(value, dict)
    if name == "array":
        return isinstance(value, list)
    if name == "string":
        return isinstance(value, str)
    number = isinstance(value, (int, float)) and not isinstance(value, bool)
    if name == "number":
        return number
    if name == "integer":
        return number and float(value).is_integer()
    raise ValueError(f"Unknown type {name!r}")


class Schema:
    """A compiled schema. `errors(document)` lists (JSON Pointer, message) pairs; empty when it is valid."""

    def __init__(self, schema: dict[str, Any]) -> None:
        self.root = schema
        self._patterns: dict[str, re.Pattern[str]] = {}
        self._check_keywords(schema, "#")

    def _check_keywords(self, node: Any, where: str) -> None:
        if isinstance(node, bool):
            return
        if not isinstance(node, dict):
            raise ValueError(f"{where} is not a schema")
        for key, value in node.items():
            if key not in ANNOTATIONS and key not in ASSERTIONS:
                raise ValueError(f"{where} uses {key!r}, which this validator does not implement")
            if key in SUBSCHEMA_MAPS:
                for name, sub in value.items():
                    if key == "patternProperties":
                        self._pattern(name)
                    self._check_keywords(sub, f"{where}/{key}/{name}")
            elif key in SUBSCHEMAS:
                self._check_keywords(value, f"{where}/{key}")
            elif key == "pattern":
                self._pattern(value)
            elif key == "$ref" and not value.startswith("#/"):
                raise ValueError(f"{where} refers to {value!r}: only references inside the schema are supported")

    def _pattern(self, pattern: str) -> re.Pattern[str]:
        if pattern not in self._patterns:
            self._patterns[pattern] = ecma_pattern(pattern)
        return self._patterns[pattern]

    def _resolve(self, ref: str) -> Any:
        node: Any = self.root
        for part in ref[2:].split("/"):
            node = node[part.replace("~1", "/").replace("~0", "~")]
        return node

    def errors(self, document: Any) -> list[tuple[str, str]]:
        found: list[tuple[str, str]] = []
        self._validate(self.root, document, "", found)
        return found

    def is_valid(self, document: Any) -> bool:
        return not self.errors(document)

    def _validate(self, schema: Any, value: Any, path: str, found: list[tuple[str, str]]) -> None:
        if schema is True:
            return
        if schema is False:
            found.append((path, "is not allowed here"))
            return
        if "$ref" in schema:
            self._validate(self._resolve(schema["$ref"]), value, path, found)
        if "type" in schema:
            types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
            if not any(_is_type(value, t) for t in types):
                found.append((path, f"must be {' or '.join(types)}"))
                return
        if "const" in schema and not _equal(value, schema["const"]):
            found.append((path, f"must be {schema['const']!r}"))
        if "enum" in schema and not any(_equal(value, e) for e in schema["enum"]):
            found.append((path, f"must be one of {', '.join(repr(e) for e in schema['enum'])}"))
        if isinstance(value, str):
            if "minLength" in schema and len(value) < schema["minLength"]:
                found.append((path, f"must have at least {schema['minLength']} characters"))
            if "maxLength" in schema and len(value) > schema["maxLength"]:
                found.append((path, f"must have at most {schema['maxLength']} characters"))
            if "pattern" in schema and not self._pattern(schema["pattern"]).search(value):
                found.append((path, f"must match {schema['pattern']}"))
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            if "minimum" in schema and value < schema["minimum"]:
                found.append((path, f"must be at least {schema['minimum']}"))
            if "maximum" in schema and value > schema["maximum"]:
                found.append((path, f"must be at most {schema['maximum']}"))
        if isinstance(value, list):
            if "minItems" in schema and len(value) < schema["minItems"]:
                found.append((path, f"must have at least {schema['minItems']} items"))
            if "maxItems" in schema and len(value) > schema["maxItems"]:
                found.append((path, f"must have at most {schema['maxItems']} items"))
            if "items" in schema:
                for i, item in enumerate(value):
                    self._validate(schema["items"], item, _pointer(path, i), found)
        if isinstance(value, dict):
            for name in schema.get("required", []):
                if name not in value:
                    found.append((path, f"must have {name!r}"))
            properties = schema.get("properties", {})
            patterns = schema.get("patternProperties", {})
            for name, item in value.items():
                matched = False
                if name in properties:
                    matched = True
                    self._validate(properties[name], item, _pointer(path, name), found)
                for pattern, sub in patterns.items():
                    if self._pattern(pattern).search(name):
                        matched = True
                        self._validate(sub, item, _pointer(path, name), found)
                if not matched and "additionalProperties" in schema:
                    if schema["additionalProperties"] is False:
                        found.append((_pointer(path, name), "is not a field here"))
                    else:
                        self._validate(schema["additionalProperties"], item, _pointer(path, name), found)
            for name, sub in schema.get("dependentSchemas", {}).items():
                if name in value:
                    self._validate(sub, value, path, found)
        if "if" in schema:
            trial: list[tuple[str, str]] = []
            self._validate(schema["if"], value, path, trial)
            if not trial and "then" in schema:
                self._validate(schema["then"], value, path, found)
