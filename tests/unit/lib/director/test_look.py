"""LOOK-001 九视图定妆槽规划与母版摘要失效的单元测试。"""

import copy

import pytest

from lib.director.look import SLOTS, DirectorError, plan_looks


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "actor": "岚",
        "base": "b@3",
        "ready": ["front", "side", "back", "body", "close", "joy", "anger", "grief"],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = plan_looks(_payload())

    assert result["missing"] == ["fear"]
    assert result["newCalls"] == 1
    assert isinstance(result["newCalls"], int)
    assert result["stale"] == []
    assert result["needsReview"] is False
    assert result["complete"] is False
    assert [slot["slot"] for slot in result["slots"]] == [
        "front",
        "side",
        "back",
        "body",
        "close",
        "joy",
        "anger",
        "grief",
        "fear",
    ]
    assert result["requests"] == [{"actor": "岚", "base": "b@3", "slot": "fear"}]


def test_adding_fear_reuses_existing_slots_with_zero_new_calls() -> None:
    complete = ["front", "side", "back", "body", "close", "joy", "anger", "grief", "fear"]
    result = plan_looks(_payload(ready=complete))

    assert result["missing"] == []
    assert result["newCalls"] == 0
    assert result["complete"] is True
    assert result["requests"] == []


def test_duplicate_ready_entries_are_deduplicated() -> None:
    result = plan_looks(
        _payload(ready=["front", "front", "side", "side", "back", "body", "close", "joy", "anger", "grief"])
    )

    assert result["missing"] == ["fear"]
    assert result["newCalls"] == 1
    assert len(result["requests"]) == 1


def test_slot_from_different_base_is_stale_and_treated_as_missing() -> None:
    ready = [
        "front",
        "side",
        {"slot": "back", "base": "b@2"},
        "body",
        "close",
        "joy",
        "anger",
        "grief",
    ]
    result = plan_looks(_payload(ready=ready))

    assert result["stale"] == ["back"]
    assert result["missing"] == ["back", "fear"]
    assert result["newCalls"] == 2
    assert result["needsReview"] is True
    back = next(slot for slot in result["slots"] if slot["slot"] == "back")
    assert back["status"] == "stale"
    assert back["masterDigest"] == result["templateFingerprint"]
    assert next(slot for slot in result["slots"] if slot["slot"] == "front")["status"] == "ready"


def test_matching_base_entry_is_accepted() -> None:
    result = plan_looks(_payload(ready=[{"slot": slot, "base": "b@3"} for slot in SLOTS[:-1]]))

    assert result["missing"] == ["fear"]
    assert result["stale"] == []
    assert result["needsReview"] is False


def test_missing_fields_and_unknown_slot_report_paths() -> None:
    with pytest.raises(DirectorError) as missing:
        plan_looks({"actor": "岚", "base": "b@3"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "ready"

    with pytest.raises(DirectorError) as unknown:
        plan_looks(_payload(ready=["front", "profile"]))
    assert unknown.value.code == "unknown_slot"
    assert unknown.value.path == "ready[1]"

    with pytest.raises(DirectorError) as bad_actor:
        plan_looks({"actor": " ", "base": "b@3", "ready": []})
    assert bad_actor.value.code == "invalid_actor"
    assert bad_actor.value.path == "actor"

    with pytest.raises(DirectorError) as bad_base:
        plan_looks(_payload(ready=[{"slot": "back", "base": 3}]))
    assert bad_base.value.code == "invalid_ready"
    assert bad_base.value.path == "ready[0].base"


def test_input_is_not_mutated_and_results_are_stable() -> None:
    payload = _payload()
    snapshot = copy.deepcopy(payload)

    first = plan_looks(payload)
    second = plan_looks(payload)

    assert payload == snapshot
    assert first == second
    first["missing"].append("tampered")
    assert plan_looks(payload)["missing"] == ["fear"]
