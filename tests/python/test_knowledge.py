"""The OKF knowledge bundle: conformant with OKF v0.3, and the parser really uses it."""

import datetime as dt
import re
from pathlib import Path, PurePosixPath

import pytest
import yaml

from app.knowledge import (
    BUNDLE_ROOT,
    COLUMN_TYPE,
    KnowledgeError,
    classify_column,
    column_rules,
    read_bundle,
    split_frontmatter,
    tokens,
)
from app.parser import classify_header

REPO = BUNDLE_ROOT.parent
ALL_MARKDOWN = sorted(BUNDLE_ROOT.rglob("*.md"))
CONCEPTS = read_bundle()
LINK = re.compile(r"\]\(([^)\s]+)\)")
ACTOR = re.compile(r"^([a-z][a-z0-9_-]*:[^\s]+|[\w.-]+/[\w.-]+)$")


def frontmatter(path: Path):
    return split_frontmatter(path.read_text(encoding="utf-8"))


def resolve(link: str, from_file: Path) -> Path | None:
    """OKF §6: scheme = external; leading "/" = bundle root; otherwise relative to the file."""
    if re.match(r"^[a-z][a-z0-9+.-]*:", link) or link.startswith("#"):
        return None
    target = link.split("#")[0]
    base = BUNDLE_ROOT if target.startswith("/") else from_file.parent
    return (base / target.lstrip("/")).resolve()


def as_instant(value) -> dt.datetime:
    if isinstance(value, dt.datetime):
        return value
    if isinstance(value, dt.date):
        return dt.datetime(value.year, value.month, value.day, tzinfo=dt.UTC)
    return dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))


# --- OKF v0.3 conformance ----------------------------------------------------


def test_bundle_root_declares_okf_v0_3():
    meta, _ = frontmatter(BUNDLE_ROOT / "index.md")
    assert meta["okf_version"] == "0.3"  # quoted string, as §8.1 asks
    assert meta["description"] and meta["license"]


@pytest.mark.parametrize("path", ALL_MARKDOWN, ids=lambda p: p.relative_to(BUNDLE_ROOT).as_posix())
def test_every_frontmatter_block_is_a_yaml_mapping(path):
    meta, _ = frontmatter(path)  # raises on a non-mapping or unclosed block (§4, §11.1)
    if path.name in ("index.md", "log.md") and path.parent != BUNDLE_ROOT:
        assert meta is None, "sub-directory index.md and log.md carry no frontmatter (§8, §9)"
    if path.name not in ("index.md", "log.md"):
        assert meta and str(meta.get("type", "")).strip(), "every concept has a type (§4.1)"


def test_log_dates_are_iso_and_newest_first():
    dates = re.findall(r"^## (.+)$", (BUNDLE_ROOT / "log.md").read_text(encoding="utf-8"), re.M)
    assert dates
    for value in dates:
        dt.date.fromisoformat(value)
    assert dates == sorted(dates, reverse=True)


@pytest.mark.parametrize("path", ALL_MARKDOWN, ids=lambda p: p.relative_to(BUNDLE_ROOT).as_posix())
def test_links_inside_the_bundle_resolve(path):
    for link in LINK.findall(path.read_text(encoding="utf-8")):
        target = resolve(link, path)
        if target is None:
            continue
        assert BUNDLE_ROOT.resolve() in (target, *target.parents), f"{link} leaves the bundle"
        assert target.exists(), f"{link} does not resolve from {path.name}"


@pytest.mark.parametrize("concept", CONCEPTS, ids=lambda c: c.path)
def test_trust_and_provenance_fields_follow_the_spec(concept):
    meta = concept.meta
    events = meta.get("verified") or []
    for event in events if isinstance(events, list) else [events]:
        assert ACTOR.match(event["by"]), event
        assert as_instant(event["at"]) <= dt.datetime.now(dt.UTC)
    for source in meta.get("sources") or []:
        assert source.get("resource"), "a sources entry needs a resource (§5.1)"
        if str(source["resource"]).startswith("/"):
            assert (BUNDLE_ROOT / source["resource"].lstrip("/")).exists(), source["resource"]
    for path in meta.get("x-hisaab-tested-by") or []:
        assert (REPO / PurePosixPath(path)).exists(), f"{concept.path}: {path} does not exist"
    assert all(key in _SPEC_KEYS or key.startswith("x-hisaab-") for key in meta), "own keys use x-hisaab-"


_SPEC_KEYS = {"type", "title", "description", "resource", "tags", "sources", "usage_window", "generated", "verified"}
_SPEC_KEYS |= {"status", "superseded_by", "stale_after"}


def test_files_without_a_type_are_not_concepts(tmp_path):
    (tmp_path / "index.md").write_text("---\ntype: Trap\n---\nreserved name\n", encoding="utf-8")
    (tmp_path / "README.md").write_text("# no frontmatter\n", encoding="utf-8")
    (tmp_path / "note.md").write_text("---\ntitle: no type\n---\n", encoding="utf-8")
    (tmp_path / "real.md").write_text("---\ntype: Rule\n---\nbody\n", encoding="utf-8")
    assert [c.path for c in read_bundle(tmp_path)] == ["real.md"]


@pytest.mark.parametrize(
    "text", ["---\n- a list\n---\n", "---\ntype: Rule\nno closing line\n", "---\ntype: [unclosed\n---\n"]
)
def test_broken_frontmatter_is_reported_with_its_file(tmp_path, text):
    (tmp_path / "bad.md").write_text(text, encoding="utf-8")
    with pytest.raises(KnowledgeError, match=r"bad\.md"):
        read_bundle(tmp_path)


def test_a_missing_bundle_fails_loudly(tmp_path):
    with pytest.raises(KnowledgeError):
        column_rules(tmp_path / "nowhere")


# --- The parser uses the bundle ------------------------------------------------

COLUMN_CONCEPTS = [c for c in CONCEPTS if c.type == COLUMN_TYPE]


@pytest.mark.parametrize("concept", COLUMN_CONCEPTS, ids=lambda c: c.path)
def test_every_alias_in_the_bundle_is_recognised_as_its_column(concept):
    kind = concept.meta["x-hisaab-column"]
    rules = {rule.kind: rule for rule in column_rules()}
    for alias in concept.meta["x-hisaab-header-aliases"]:
        found = classify_column(alias)
        if found != kind:
            # Only an exact, higher-priority whole-header rule may claim it: "Disc" alone is
            # Disc %, while "Disc" inside "Disc Rs" is skipped as not a value.
            winner = rules[found]
            assert winner.whole_header and winner.priority < rules[kind].priority, f"{alias!r} -> {found}"
            alias = f"{alias} Rs"
        assert classify_column(alias) == kind, f"{alias!r} should be {kind}"
        assert classify_column(f"  {alias.lower()}. ") == kind  # case and punctuation don't matter


def test_the_column_kinds_the_parser_needs_are_all_defined():
    kinds = {rule.kind for rule in column_rules()}
    assert {"qty", "name", "unit", "rate", "net_rate", "mrp", "disc_pct", "sch_pct", "amount", "ignore"} <= kinds


@pytest.mark.parametrize(
    ("header", "kind"),
    [
        ("Description of Goods", "name"),
        ("Disc Amt", "ignore"),  # rupees, not the whole-header Disc % column
        ("GST Amount", "ignore"),  # tax, tried before amount
        ("N/RATE", "net_rate"),
        ("Rate (Rs)", "rate"),
        ("Batch", None),
    ],
)
def test_priority_and_whole_header_rules(header, kind):
    assert classify_column(header) == kind


def test_parser_reads_a_net_rate_header_as_the_rate():
    assert classify_header("N.RATE") == "rate"


def test_tokens_ignore_case_and_punctuation():
    assert tokens("M.R.P.") == ("m", "r", "p")
    assert tokens("Disc %") == ("disc", "%")


def test_yaml_values_that_look_like_numbers_are_quoted():
    """§4: okf_version and timestamps are quoted so every YAML reader agrees on them."""
    raw = (BUNDLE_ROOT / "index.md").read_text(encoding="utf-8")
    assert 'okf_version: "0.3"' in raw
    assert yaml.safe_load(raw.split("---")[1])["okf_version"] == "0.3"
