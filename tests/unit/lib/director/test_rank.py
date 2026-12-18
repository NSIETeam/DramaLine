"""RANK-001 候选加权排名、硬错剔除与人工选择保留的单元测试。"""

import copy
import json

import pytest

from lib.director.rank import DirectorError, rank_takes


def _detailed(*takes: dict[str, object], **extra: object) -> dict[str, object]:
    payload: dict[str, object] = {"takes": list(takes)}
    payload.update(extra)
    return payload


def test_sample_expected_fields_and_types() -> None:
    result = rank_takes({"A": [90, 80, 80, 100], "B": [80, 80, 80, 80]})

    assert result["scores"] == {"A": 86.5, "B": 80}
    assert isinstance(result["scores"]["A"], float)
    assert isinstance(result["scores"]["B"], (int, float))
    assert result["recommended"] == "A"
    assert isinstance(result["recommended"], str)
    assert result["ranking"] == ["A", "B"]
    assert result["formalVersionModified"] is False
    assert result["selectionChanged"] is False
    assert result["providerCalls"] == 0
    assert result["paidRequests"] == {"image": 0, "video": 0, "audio": 0}


def test_weights_are_35_25_25_15_and_two_decimal_display() -> None:
    result = rank_takes({"X": [100, 0, 0, 0], "Y": [0, 100, 0, 0], "Z": [0, 0, 100, 0], "W": [0, 0, 0, 100]})
    assert result["scores"] == {"X": 35.0, "Y": 25.0, "Z": 25.0, "W": 15.0}
    assert result["ranking"] == ["X", "Y", "Z", "W"]

    fractional = rank_takes({"T": [83, 77, 61, 99]})
    expected = round(83 * 0.35 + 77 * 0.25 + 61 * 0.25 + 99 * 0.15, 2)
    assert fractional["scores"]["T"] == expected
    assert fractional["breakdowns"]["T"]["clarity"] == 14.85


def test_confirmed_wrong_person_excludes_highest_and_recommends_next() -> None:
    result = rank_takes(
        _detailed(
            {
                "id": "A",
                "scores": {"emotion": 100, "action": 100, "continuity": 100, "clarity": 100},
                "evidence": True,
                "confirmedError": "wrong_person",
            },
            {"id": "B", "scores": {"emotion": 80, "action": 80, "continuity": 80, "clarity": 80}, "evidence": True},
        )
    )
    assert result["scores"]["A"] == 100.0
    assert result["excluded"] == {"A": "confirmed_wrong_person"}
    assert result["ranking"] == ["B"]
    assert result["recommended"] == "B"
    assert result["manualReview"] == []

    wrong_line = rank_takes(
        _detailed(
            {"id": "A", "scores": [90, 90, 90, 90], "evidence": True, "confirmedError": "wrong_line"},
            {"id": "B", "scores": [70, 70, 70, 70], "evidence": True},
        )
    )
    assert wrong_line["excluded"] == {"A": "confirmed_wrong_line"}
    assert wrong_line["recommended"] == "B"


def test_missing_evidence_lists_for_manual_review_and_blocks_auto_recommendation() -> None:
    one_missing = rank_takes(
        _detailed(
            {"id": "A", "scores": [95, 95, 95, 95], "evidence": []},
            {"id": "B", "scores": [60, 60, 60, 60], "evidence": ["frame:0"]},
        )
    )
    assert one_missing["manualReview"] == ["A"]
    assert one_missing["excluded"] == {"A": "missing_evidence"}
    assert one_missing["recommended"] == "B"
    assert one_missing["ranking"] == ["B"]

    both_missing = rank_takes(
        _detailed(
            {"id": "A", "scores": [95, 95, 95, 95]},
            {"id": "B", "scores": [60, 60, 60, 60], "evidence": False},
        )
    )
    assert both_missing["recommended"] is None
    assert both_missing["ranking"] == []
    assert both_missing["manualReview"] == ["A", "B"]
    assert both_missing["recommendationReason"] == "needs_manual_review"
    assert both_missing["excluded"] == {"A": "missing_evidence", "B": "missing_evidence"}


def test_ties_break_by_stable_id_and_input_order_swap_keeps_same_ranking() -> None:
    first = rank_takes({"B": [80, 80, 80, 80], "A": [80, 80, 80, 80], "C": [81, 80, 80, 80]})
    second = rank_takes({"C": [81, 80, 80, 80], "A": [80, 80, 80, 80], "B": [80, 80, 80, 80]})
    assert first["ranking"] == ["C", "A", "B"]
    assert second["ranking"] == ["C", "A", "B"]
    assert first["recommended"] == "C"
    assert first["ranks"] == {"C": 1, "A": 2, "B": 3}


def test_locked_or_current_selection_is_preserved_and_never_modified() -> None:
    payload = _detailed(
        {"id": "A", "scores": [90, 80, 80, 100], "evidence": True},
        {"id": "B", "scores": [80, 80, 80, 80], "evidence": True},
        locked="B",
    )
    result = rank_takes(payload)
    assert result["recommended"] == "A"
    assert result["locked"] == "B"
    assert result["selected"] == "B"
    assert result["selectionChanged"] is False
    assert result["formalVersionModified"] is False
    assert result["recommendedChangesFormalVersion"] is False
    assert "locked_differs_from_recommendation" in result["warnings"]
    assert payload["locked"] == "B"

    current = rank_takes(
        _detailed(
            {"id": "A", "scores": [90, 80, 80, 100], "evidence": True},
            {"id": "B", "scores": [80, 80, 80, 80], "evidence": True},
            currentSelected="B",
        )
    )
    assert current["recommended"] == "A"
    assert current["selected"] == "B"
    assert current["selectionChanged"] is False
    assert current["rationale"]


def test_missing_fields_duplicates_out_of_range_and_unknown_locks_raise() -> None:
    original = {"A": [90, 80, 80, 100], "B": [80, 80, 80, 80]}
    before = copy.deepcopy(original)
    rank_takes(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_scores:
        rank_takes(_detailed({"id": "A"}))
    assert missing_scores.value.code == "missing_field"
    assert missing_scores.value.path == "takes[0].scores"

    with pytest.raises(DirectorError) as missing_dim:
        rank_takes(_detailed({"id": "A", "scores": {"emotion": 80, "action": 80, "continuity": 80}}))
    assert missing_dim.value.code == "missing_field"
    assert missing_dim.value.path == "takes[0].scores.clarity"

    with pytest.raises(DirectorError) as duplicate:
        rank_takes(_detailed({"id": "A", "scores": [80, 80, 80, 80]}, {"id": "A", "scores": [90, 90, 90, 90]}))
    assert duplicate.value.code == "duplicate_take"
    assert duplicate.value.path == "takes[1].id"
    assert duplicate.value.affected_ids == ["A"]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as wrong_len:
        rank_takes({"A": [80, 80, 80]})
    assert wrong_len.value.code == "invalid_field"
    assert wrong_len.value.path == "A"
    assert wrong_len.value.affected_ids == ["A"]

    for bad in (-1, 101, "80", True):
        with pytest.raises(DirectorError) as out_of_range:
            rank_takes({"A": [bad, 80, 80, 80]})
        assert out_of_range.value.code in ("score_out_of_range", "invalid_field")
        assert out_of_range.value.affected_ids == ["A"]

    with pytest.raises(DirectorError) as bad_error:
        rank_takes(_detailed({"id": "A", "scores": [80, 80, 80, 80], "confirmedError": "oops"}))
    assert bad_error.value.code == "invalid_field"
    assert bad_error.value.path == "takes[0].confirmedError"

    with pytest.raises(DirectorError) as unknown_lock:
        rank_takes(_detailed({"id": "A", "scores": [80, 80, 80, 80]}, locked="ghost"))
    assert unknown_lock.value.code == "unknown_take"
    assert unknown_lock.value.path == "locked"
    assert unknown_lock.value.affected_ids == ["ghost"]

    with pytest.raises(DirectorError) as empty:
        rank_takes({})
    assert empty.value.code == "missing_field"
    assert empty.value.path == "takes"


def test_immutable_deterministic_and_new_object() -> None:
    original = {"A": [90, 80, 80, 100], "B": [80, 80, 80, 80]}
    before = copy.deepcopy(original)
    first = rank_takes(original)
    second = rank_takes(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["ranking"].append("tampered")
    first["scores"]["A"] = -1
    assert rank_takes(original) == second
    assert original == before
