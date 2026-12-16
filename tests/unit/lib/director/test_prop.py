"""PROP-001 道具状态折叠、幂等与冲突的单元测试。"""

import copy

import pytest

from lib.director.prop import DirectorError, fold_props


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "item": "铜铃",
        "owner": "岚",
        "events": [
            ["E1S03", "give", "白砚"],
            ["E2S02", "place", "柜台"],
        ],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = fold_props(_payload())

    assert result["owner"] is None
    assert result["location"] == "柜台"
    assert result["lastHolder"] == "白砚"
    assert result["itemCount"] == 1
    assert result["applied"] == 2
    assert result["conflicts"] == []
    assert result["history"][0]["before"]["owner"] == "岚"
    assert result["history"][0]["after"]["owner"] == "白砚"
    assert result["history"][1]["after"]["owner"] is None
    assert result["history"][1]["after"]["lastHolder"] == "白砚"


def test_reappearing_in_previous_owners_hand_conflicts_with_give_event() -> None:
    events = [
        {"eventId": "e1", "shotId": "E1S03", "kind": "give", "target": "白砚"},
        {"eventId": "e2", "shotId": "E1S04", "kind": "give", "actor": "岚", "target": "白砚"},
    ]
    result = fold_props(_payload(events=events))

    assert result["applied"] == 1
    assert result["owner"] == "白砚"
    assert result["location"] is None
    assert len(result["conflicts"]) == 1
    conflict = result["conflicts"][0]
    assert conflict["eventId"] == "e2"
    assert conflict["shotId"] == "E1S04"
    assert conflict["reason"] == "holder_conflict"
    assert conflict["expectedHolder"] == "白砚"
    assert conflict["actualHolder"] == "岚"
    assert conflict["afterEvent"] == "e1"
    assert conflict["state"]["owner"] == "白砚"


def test_pick_by_non_holder_reports_conflict_and_stops_before_it() -> None:
    result = fold_props(
        _payload(
            events=[
                ["E1S03", "give", "白砚"],
                {"shotId": "E1S04", "kind": "pick", "actor": "岚"},
                ["E2S02", "place", "柜台"],
            ]
        )
    )

    assert result["applied"] == 1
    assert result["owner"] == "白砚"
    assert result["location"] is None
    assert result["conflicts"][0]["reason"] == "holder_conflict"
    assert result["conflicts"][0]["shotId"] == "E1S04"


def test_duplicate_event_id_is_idempotent() -> None:
    event = {"eventId": "give-1", "shotId": "E1S03", "kind": "give", "target": "白砚"}
    result = fold_props(_payload(events=[event, dict(event)]))

    assert result["applied"] == 1
    assert result["itemCount"] == 1
    assert result["duplicateEvents"] == 1
    assert len(result["history"]) == 1
    assert result["owner"] == "白砚"


def test_place_then_pick_returns_to_holder_and_respects_numeric_episode_order() -> None:
    result = fold_props(
        _payload(
            owner="岚",
            events=[
                ["E10S01", "place", "柜台"],
                ["E2S01", "give", "白砚"],
            ],
        )
    )

    assert [entry["shotId"] for entry in result["history"]] == ["E2S01", "E10S01"]
    assert result["owner"] is None
    assert result["location"] == "柜台"
    assert result["lastHolder"] == "白砚"

    picked = fold_props(_payload(owner="岚", events=[["E1S01", "place", "柜台"], ["E1S02", "pick", "岚"]]))
    assert picked["owner"] == "岚"
    assert picked["location"] is None
    assert picked["lastHolder"] == "岚"


def test_custom_shot_order_recomputes_downstream_state() -> None:
    events = [
        ["A", "give", "白砚"],
        ["B", "place", "柜台"],
    ]
    forward = fold_props(_payload(events=events, shotOrder=["A", "B"]))
    swapped = fold_props(_payload(events=events, shotOrder=["B", "A"]))
    event_order = fold_props(_payload(events=[events[1], events[0]], shotOrder=["A", "B"]))

    assert forward["owner"] is None
    assert forward["lastHolder"] == "白砚"
    assert forward["location"] == "柜台"
    assert swapped["applied"] == 1
    assert swapped["conflicts"][0]["reason"] == "missing_holder"
    assert swapped["location"] == "柜台"
    assert event_order["owner"] is None
    assert event_order["lastHolder"] == "白砚"


def test_damage_keeps_holder_and_missing_holder_give_conflicts() -> None:
    result = fold_props(
        _payload(
            owner=None,
            events=[
                ["E1S01", "give", "白砚"],
                ["E1S02", "damage", "裂"],
            ],
        )
    )

    assert result["conflicts"][0]["reason"] == "missing_holder"
    assert result["applied"] == 0
    damaged = fold_props(_payload(owner="岚", events=[["E1S01", "damage", "裂"]]))
    assert damaged["damaged"] is True
    assert damaged["owner"] == "岚"


def test_missing_fields_unknown_event_and_immutability() -> None:
    with pytest.raises(DirectorError) as missing:
        fold_props({"item": "铜铃"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "events"

    with pytest.raises(DirectorError) as unknown:
        fold_props(_payload(events=[["E1S01", "burn", "白砚"]]))
    assert unknown.value.code == "unknown_event"
    assert unknown.value.path == "events[0].kind"

    with pytest.raises(DirectorError) as bad_shot:
        fold_props(_payload(events=[["第一镜", "give", "白砚"]]))
    assert bad_shot.value.code == "invalid_event"
    assert bad_shot.value.path == "events[0].shotId"

    payload = _payload()
    snapshot = copy.deepcopy(payload)
    first = fold_props(payload)
    second = fold_props(payload)
    assert payload == snapshot
    assert first == second
    first["history"].clear()
    assert len(fold_props(payload)["history"]) == 2
