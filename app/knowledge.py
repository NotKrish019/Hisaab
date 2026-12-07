"""Reads Hisaab's domain knowledge from the OKF bundle in `knowledge/`.

The bundle follows Google's Open Knowledge Format (OKF v0.3): one Markdown
file per concept, with a YAML frontmatter block whose only required key is
`type`. People and tools read the same files; this module is the consumer
the bill parser uses. Our own frontmatter keys carry the `x-hisaab-` prefix,
as the spec asks.

Today the parser takes its column vocabulary (which header words mean Qty,
Net rate, MRP, Disc % ...) from `knowledge/bill-columns/`. Teaching it a new
supplier's headers means editing a Markdown file, not a regex.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import yaml

BUNDLE_ROOT = Path(__file__).resolve().parent.parent / "knowledge"
RESERVED = {"index.md", "log.md"}  # OKF §3.1: never concepts
COLUMN_TYPE = "Bill Column"
_TOKEN = re.compile(r"[a-z0-9]+|%")


class KnowledgeError(ValueError):
    """The bundle is missing or a file breaks the OKF frontmatter rules."""


@dataclass(frozen=True)
class Concept:
    """One Markdown concept from the knowledge bundle: its path, type and front matter."""

    path: str  # relative to the bundle root, with forward slashes
    type: str
    meta: dict = field(repr=False)
    body: str = field(repr=False)

    @property
    def title(self) -> str:
        """The front-matter title, or one made from the file name."""
        return str(self.meta.get("title") or Path(self.path).stem.replace("-", " "))


def split_frontmatter(text: str) -> tuple[dict | None, str]:
    """OKF §4: the file starts with a line `---`; the block ends at the next `---` line."""
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None, text
    for end in range(1, len(lines)):
        if lines[end].strip() == "---":
            data = yaml.safe_load("\n".join(lines[1:end])) or {}
            if not isinstance(data, dict):
                raise KnowledgeError("Frontmatter must be a YAML mapping.")
            return data, "\n".join(lines[end + 1 :])
    raise KnowledgeError("Frontmatter has no closing '---' line.")


def read_bundle(root: Path = BUNDLE_ROOT) -> list[Concept]:
    """Every concept in the bundle (OKF §3.2): a non-reserved .md file with a `type`."""
    if not root.is_dir():
        raise KnowledgeError(f"Knowledge bundle not found at {root}.")
    concepts = []
    for path in sorted(root.rglob("*.md")):
        relative = path.relative_to(root)
        if path.name in RESERVED or any(part.startswith(".") for part in relative.parts):
            continue
        try:
            meta, body = split_frontmatter(path.read_text(encoding="utf-8"))
        except (KnowledgeError, yaml.YAMLError) as error:
            raise KnowledgeError(f"{relative.as_posix()}: {error}") from error
        if meta and str(meta.get("type") or "").strip():
            concepts.append(Concept(relative.as_posix(), str(meta["type"]).strip(), meta, body))
    return concepts


def tokens(text: str) -> tuple[str, ...]:
    """Header text as comparable tokens: "N.RATE" -> ("n", "rate"), "Disc %" -> ("disc", "%")."""
    return tuple(_TOKEN.findall(str(text).lower()))


def _as_list(value: object) -> list:
    """OKF §11.2: a single value is a list of one; null or empty is absent."""
    if value in (None, "", []):
        return []
    return value if isinstance(value, list) else [value]


@dataclass(frozen=True)
class ColumnRule:
    """How one kind of bill column is recognised from its header."""

    kind: str
    priority: int
    whole_header: bool  # True: the header must be exactly an alias ("DIS"); False: contain one
    aliases: tuple[tuple[str, ...], ...]
    source: str

    def matches(self, header: str) -> bool:
        """True when a printed column header names this column."""
        words = tokens(header)
        if self.whole_header:
            return words in self.aliases
        return any(_contains(words, alias) for alias in self.aliases)


def _contains(words: tuple[str, ...], alias: tuple[str, ...]) -> bool:
    size = len(alias)
    return any(words[i : i + size] == alias for i in range(len(words) - size + 1))


@lru_cache(maxsize=4)
def column_rules(root: Path = BUNDLE_ROOT) -> tuple[ColumnRule, ...]:
    """The parser's column vocabulary, in the order the rules must be tried."""
    rules = []
    for concept in read_bundle(root):
        if concept.type != COLUMN_TYPE:
            continue
        meta = concept.meta
        kind = str(meta.get("x-hisaab-column") or "").strip()
        aliases = tuple(t for t in (tokens(a) for a in _as_list(meta.get("x-hisaab-header-aliases"))) if t)
        if not kind or not aliases:
            raise KnowledgeError(f"{concept.path}: a Bill Column needs x-hisaab-column and header aliases.")
        rules.append(
            ColumnRule(
                kind=kind,
                priority=int(meta.get("x-hisaab-priority", 1000)),
                whole_header=meta.get("x-hisaab-match") == "whole-header",
                aliases=aliases,
                source=concept.path,
            )
        )
    if not rules:
        raise KnowledgeError("The knowledge bundle defines no bill columns.")
    return tuple(sorted(rules, key=lambda rule: (rule.priority, rule.kind)))


def classify_column(header: str, root: Path = BUNDLE_ROOT) -> str | None:
    """The column kind a header names ("N.RATE" -> "net_rate"), or None."""
    return next((rule.kind for rule in column_rules(root) if rule.matches(header)), None)
