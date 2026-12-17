"""MKT-001 题材标签词表：四类词表、labelVersion 版本化与 AI 建议词人工确认。"""

import copy

import pytest

from lib.drama_market.labels import (
    CONFIRMED,
    DEFAULT_LIBRARY,
    LABEL_CATEGORIES,
    PENDING,
    SEED_TERMS,
    LabelError,
    LabelLibrary,
    active_labels,
    confirm_term,
)
from lib.drama_market.snapshot import validate_snapshot

_ENTRY_KEYS = {"id", "term", "category", "status", "source", "labelVersion"}
_CATEGORY_RANK = {category: index for index, category in enumerate(LABEL_CATEGORIES)}


def test_seed_vocabulary_covers_four_categories_with_expected_entry_shape() -> None:
    library = LabelLibrary()
    assert library.current_label_version == 1
    active = library.active_labels(1)
    assert {entry["category"] for entry in active} == set(LABEL_CATEGORIES)
    for entry in SEED_TERMS:
        assert set(entry) == _ENTRY_KEYS
        assert entry["category"] in LABEL_CATEGORIES
        assert entry["labelVersion"] >= 1
    assert active == library.active_labels(1)


def test_ai_suggestions_stay_pending_until_manually_confirmed() -> None:
    library = LabelLibrary()
    ai_ids = {entry["id"] for entry in SEED_TERMS if entry["source"] == "ai"}
    assert ai_ids == {"term-0010", "term-0011", "term-0012"}
    for entry in SEED_TERMS:
        if entry["source"] == "ai":
            assert entry["status"] == PENDING
    active_ids = {entry["id"] for entry in library.active_labels(1)}
    assert ai_ids.isdisjoint(active_ids)
    confirmed = library.confirm_term("term-0010")
    assert confirmed["status"] == CONFIRMED
    assert confirmed["source"] == "ai"
    assert confirmed["id"] == "term-0010"


def test_confirm_term_enters_new_version_without_rewriting_history() -> None:
    library = LabelLibrary()
    version_before = library.current_label_version
    history_before = copy.deepcopy(library.active_labels(1))
    confirmed = library.confirm_term("term-0010")
    assert confirmed["labelVersion"] == version_before + 1
    assert library.current_label_version == version_before + 1
    assert library.active_labels(1) == history_before
    assert "term-0010" not in {entry["id"] for entry in library.active_labels(1)}
    assert "term-0010" in {entry["id"] for entry in library.active_labels(version_before + 1)}
    assert {entry["id"] for entry in history_before} <= {
        entry["id"] for entry in library.active_labels(version_before + 1)
    }


def test_confirm_term_is_idempotent() -> None:
    library = LabelLibrary()
    first = library.confirm_term("term-0011")
    version_after = library.current_label_version
    active_after = copy.deepcopy(library.active_labels(version_after))
    second = library.confirm_term("term-0011")
    assert second == first
    assert library.current_label_version == version_after
    assert library.active_labels(version_after) == active_after


def test_confirm_unknown_term_reports_object_id_and_field_path() -> None:
    library = LabelLibrary()
    with pytest.raises(LabelError) as unknown:
        library.confirm_term("term-9999")
    assert unknown.value.object_id == "term-9999"
    assert unknown.value.field_path == "termId"
    with pytest.raises(LabelError) as empty:
        library.confirm_term("")
    assert empty.value.field_path == "termId"


def test_active_labels_rejects_unknown_versions_without_guessing() -> None:
    library = LabelLibrary()
    for bad in (0, -1, library.current_label_version + 1):
        with pytest.raises(LabelError) as caught:
            library.active_labels(bad)
        assert caught.value.field_path == "labelVersion"
    with pytest.raises(LabelError) as text_version:
        library.active_labels("1")
    assert text_version.value.field_path == "labelVersion"
    with pytest.raises(LabelError) as bool_version:
        library.active_labels(True)
    assert bool_version.value.field_path == "labelVersion"


def test_module_level_api_operates_the_default_vocabulary() -> None:
    version_before = DEFAULT_LIBRARY.current_label_version
    active_before = copy.deepcopy(active_labels(version_before))
    entry = confirm_term("term-0012")
    assert entry["status"] == CONFIRMED
    assert DEFAULT_LIBRARY.current_label_version == version_before + 1
    assert active_labels(version_before) == active_before
    assert entry["id"] in {item["id"] for item in active_labels(version_before + 1)}
    assert confirm_term("term-0012") == entry
    assert DEFAULT_LIBRARY.current_label_version == version_before + 1


def test_entries_reject_invalid_shape_category_status_and_versions() -> None:
    template = {
        "id": "t-1",
        "term": "逆袭",
        "category": "genre",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    }
    with pytest.raises(LabelError) as category_error:
        LabelLibrary([{**template, "category": "题材"}])
    assert category_error.value.field_path == "entries[0].category"
    with pytest.raises(LabelError) as status_error:
        LabelLibrary([{**template, "status": "active"}])
    assert status_error.value.field_path == "entries[0].status"
    with pytest.raises(LabelError) as source_error:
        LabelLibrary([{**template, "source": "机器"}])
    assert source_error.value.field_path == "entries[0].source"
    with pytest.raises(LabelError) as version_error:
        LabelLibrary([{**template, "labelVersion": 0}])
    assert version_error.value.field_path == "entries[0].labelVersion"
    with pytest.raises(LabelError) as unknown_key:
        LabelLibrary([{**template, "extra": 1}])
    assert unknown_key.value.field_path == "entries[0]"
    with pytest.raises(LabelError) as missing_key:
        LabelLibrary([{"id": "t-1", "term": "逆袭"}])
    assert missing_key.value.field_path == "entries[0]"
    with pytest.raises(LabelError) as duplicate:
        LabelLibrary([template, dict(template)])
    assert duplicate.value.field_path == "entries[].id"
    assert duplicate.value.object_id == "t-1"


def test_active_labels_returns_copies_in_stable_category_order() -> None:
    library = LabelLibrary()
    first = library.active_labels(1)
    first[0]["term"] = "篡改只影响副本"
    second = library.active_labels(1)
    assert second != first
    assert second == library.active_labels(1)
    order = [(_CATEGORY_RANK[entry["category"]], entry["id"]) for entry in second]
    assert order == sorted(order)


def test_snapshots_record_the_label_version_active_at_ingest() -> None:
    library = LabelLibrary()
    snapshot = validate_snapshot(
        {
            "source": "csvImport",
            "chart": "hotSearch",
            "seriesId": "og-1024",
            "title": "灯河",
            "observedAt": "2026-12-17T10:00:00+08:00",
            "labelVersion": library.current_label_version,
        }
    )
    assert snapshot["labelVersion"] == library.current_label_version
    assert library.active_labels(snapshot["labelVersion"]) == library.active_labels(1)
