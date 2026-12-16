"""TAKE-001 多候选选片、回退与历史版本保留的单元测试。"""

import copy
import json

import pytest

from lib.director.take import DirectorError, choose_take


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"selected": "A", "choose": "B", "lateArrival": "C"}
    data.update(extra)
    return data


def _candidates() -> list[dict[str, object]]:
    return [
        {
            "id": "A",
            "fileExists": True,
            "fileHash": "hash-a",
            "contentVersion": "v1",
            "durationMs": 5000,
            "clipRange": [0, 4000],
        },
        {
            "id": "B",
            "fileExists": True,
            "fileHash": "hash-b",
            "contentVersion": "v1",
            "durationMs": 4500,
            "clipRange": [0, 4000],
        },
    ]


def test_sample_expected_fields_and_types() -> None:
    result = choose_take(_payload())

    assert result["selected"] == "B"
    assert isinstance(result["selected"], str)
    assert result["available"] == ["A", "B", "C"]
    assert isinstance(result["available"], list)
    assert result["newVideoRequests"] == 0
    assert isinstance(result["newVideoRequests"], int)
    assert result["previousSelected"] == "A"
    assert result["action"] == "switched"
    assert result["lateArrival"] == "C"
    assert result["lateArrivalExcludedFromSelection"] is True
    assert result["rolledBack"] is False
    assert result["providerCalls"] == 0


def test_late_arrival_only_joins_history_and_never_overrides_selection() -> None:
    result = choose_take(_payload(lateArrival="C", lateArrivals=["D"]))
    assert result["selected"] == "B"
    assert result["available"] == ["A", "B", "C", "D"]
    assert result["lateArrivals"] == ["C", "D"]
    assert result["takeHistory"] == ["A", "B", "C", "D"]
    assert result["lateArrivalExcludedFromSelection"] is True

    late_obj = choose_take(
        _payload(lateArrival={"id": "L", "fileHash": "hash-l", "contentVersion": "v9", "durationMs": 9000})
    )
    assert late_obj["selected"] == "B"
    assert "L" in late_obj["available"]
    assert late_obj["newVideoRequests"] == 0


def test_corrupt_file_rolls_back_all_pointers_and_keeps_old_selection() -> None:
    candidates = _candidates()
    candidates[1]["fileExists"] = False  # B 文件损坏
    result = choose_take(
        {
            "selected": "A",
            "choose": "B",
            "candidates": candidates,
            "shotId": "E1S3",
            "contentVersion": "v1",
            "deliveries": [{"takeId": "A", "path": "/out/a.mp4"}],
        }
    )
    assert result["selected"] == "A"
    assert result["retainedSelection"] == "A"
    assert result["selectedHash"] == "hash-a"
    assert result["rolledBack"] is True
    assert result["rollbackReason"] == "file_missing"
    assert result["action"] == "rolled_back"
    assert result["rolledBackPointers"] == ["selected", "selectedHash", "scriptPointer", "artifactManifest"]
    assert "file_missing" in result["warnings"]
    assert result["available"] == ["A", "B"]
    assert result["newVideoRequests"] == 0
    assert result["deliveries"] == [{"takeId": "A", "path": "/out/a.mp4"}]
    assert result["historicalDownloadsAvailable"] is True


def test_version_change_during_selection_and_stale_candidate_roll_back() -> None:
    candidates = _candidates()
    result = choose_take(
        {
            "selected": "A",
            "choose": "B",
            "candidates": candidates,
            "contentVersion": "v1",
            "expectedVersion": "v1",
            "currentVersion": "v2",
        }
    )
    assert result["selected"] == "A"
    assert result["rolledBack"] is True
    assert result["rollbackReason"] == "version_changed"
    assert result["selectedHash"] == "hash-a"
    assert "B" in result["available"]

    stale = _candidates()
    stale[1]["stale"] = True
    stale_result = choose_take({"selected": "A", "choose": "B", "candidates": stale})
    assert stale_result["rolledBack"] is True
    assert stale_result["rollbackReason"] == "stale_candidate"
    assert stale_result["selected"] == "A"

    changed_content = choose_take({"selected": "A", "choose": "B", "candidates": _candidates(), "contentVersion": "v2"})
    assert changed_content["rollbackReason"] == "version_changed"
    assert changed_content["selected"] == "A"

    conflict = choose_take({"selected": "A", "choose": "B", "candidates": _candidates(), "expectedSelected": "B"})
    assert conflict["rolledBack"] is True
    assert conflict["rollbackReason"] == "selection_conflict"
    assert conflict["selected"] == "A"


def test_a_to_b_to_a_restores_original_hash_and_delivery_history_survives() -> None:
    candidates = [
        {"id": "A", "fileHash": "hash-a", "durationMs": 5000, "clipRange": [0, 4000]},
        {"id": "B", "fileHash": "hash-b", "durationMs": 5000, "clipRange": [0, 4000]},
    ]
    deliveries = [{"takeId": "A", "deliveredAt": "t1"}]
    to_b = choose_take({"selected": "A", "choose": "B", "candidates": candidates, "deliveries": deliveries})
    assert to_b["selected"] == "B"
    assert to_b["selectedHash"] == "hash-b"
    assert to_b["previousHash"] == "hash-a"

    back_to_a = choose_take(
        {
            "selected": "B",
            "choose": "A",
            "candidates": candidates,
            "deliveries": deliveries,
            "lateArrival": {"id": "C", "fileHash": "hash-c", "contentVersion": "v2"},
        }
    )
    assert back_to_a["selected"] == "A"
    assert back_to_a["selectedHash"] == "hash-a"
    assert back_to_a["previousHash"] == "hash-b"
    assert "C" in back_to_a["available"]
    assert back_to_a["takeHistory"] == ["A", "B", "C"]
    assert back_to_a["deliveries"] == deliveries
    assert back_to_a["historicalDownloadsAvailable"] is True
    assert back_to_a["historyPreserved"] is True
    # 候选 C 仍可审阅：再次选择 C 可成功
    review_c = choose_take(
        {"selected": "A", "choose": "C", "candidates": candidates + [{"id": "C", "fileHash": "hash-c"}]}
    )
    assert review_c["selected"] == "C"
    assert review_c["selectedHash"] == "hash-c"


def test_short_duration_flags_gap_but_still_selects() -> None:
    candidates = _candidates()
    candidates[1]["durationMs"] = 3200
    result = choose_take({"selected": "A", "choose": "B", "candidates": candidates})
    assert result["selected"] == "B"
    assert result["durationGapMs"] == 800
    assert "duration_gap" in result["warnings"]
    assert result["rolledBack"] is False

    long_enough = choose_take({"selected": "A", "choose": "B", "candidates": _candidates()})
    assert long_enough["durationGapMs"] == 0
    assert long_enough["warnings"] == []


def test_missing_fields_duplicates_and_unknown_takes_raise_without_mutation() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    choose_take(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_selected:
        choose_take({"choose": "B"})
    assert missing_selected.value.code == "missing_field"
    assert missing_selected.value.path == "selected"

    with pytest.raises(DirectorError) as missing_choose:
        choose_take({"selected": "A"})
    assert missing_choose.value.code == "missing_field"
    assert missing_choose.value.path == "choose"

    with pytest.raises(DirectorError) as duplicate:
        choose_take({"selected": "A", "choose": "B", "candidates": [{"id": "A"}, {"id": "A"}]})
    assert duplicate.value.code == "duplicate_take"
    assert duplicate.value.path == "candidates[1].id"
    assert duplicate.value.affected_ids == ["A"]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as duplicate_late:
        choose_take({"selected": "A", "choose": "B", "lateArrivals": ["C", "C"]})
    assert duplicate_late.value.code == "duplicate_take"
    assert duplicate_late.value.path == "lateArrivals[1]"

    with pytest.raises(DirectorError) as unknown:
        choose_take({"selected": "A", "choose": "ghost", "candidates": [{"id": "A"}]})
    assert unknown.value.code == "unknown_take"
    assert unknown.value.path == "choose"
    assert unknown.value.affected_ids == ["ghost"]

    with pytest.raises(DirectorError) as bad_candidate:
        choose_take({"selected": "A", "choose": "B", "candidates": [{"id": "A"}, {"id": "B", "clipRange": [5, 5]}]})
    assert bad_candidate.value.code == "invalid_field"
    assert bad_candidate.value.path == "candidates[1].clipRange"

    with pytest.raises(DirectorError) as bad_deliveries:
        choose_take(_payload(deliveries="nope"))
    assert bad_deliveries.value.code == "invalid_field"
    assert bad_deliveries.value.path == "deliveries"


def test_immutable_deterministic_and_new_object() -> None:
    original = _payload(candidates=_candidates(), deliveries=[{"takeId": "A"}])
    before = copy.deepcopy(original)
    first = choose_take(original)
    second = choose_take(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["available"].append("tampered")
    first["deliveries"].clear()
    assert choose_take(original) == second
    assert original == before
