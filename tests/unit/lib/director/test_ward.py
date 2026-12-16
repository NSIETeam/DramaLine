"""WARD-001 造型区间、优先级与冲突处理的单元测试。"""

import copy

import pytest

from lib.director.ward import DirectorError, resolve_wardrobe


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "role": "岚",
        "range": ["E2S02", "E2S04"],
        "look": "青衣",
        "shots": ["E2S01", "E2S02", "E2S04", "E2S05"],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = resolve_wardrobe(_payload())

    assert result["looks"] == ["雨披", "青衣", "青衣", "雨披"]
    assert all(isinstance(look, str) for look in result["looks"])
    assert result["role"] == "岚"
    assert result["baseLook"] == "雨披"
    assert result["resolved"][1] == {"shotId": "E2S02", "look": "青衣", "source": "range"}


def test_inserted_shot_between_anchors_inherits_look() -> None:
    result = resolve_wardrobe(_payload(shots=["E2S01", "E2S02", "E2S03", "E2S04", "E2S05"], range=["E2S02", "E2S04"]))

    assert result["looks"] == ["雨披", "青衣", "青衣", "青衣", "雨披"]


def test_removing_start_anchor_requires_reselection_and_never_extends_to_whole_series() -> None:
    with pytest.raises(DirectorError) as caught:
        resolve_wardrobe(_payload(shots=["E2S01", "E2S04", "E2S05"]))

    assert caught.value.code == "missing_anchor"
    assert caught.value.path == "range[0]"
    assert caught.value.affected_ids == ["E2S02"]
    assert "E2S02" in caught.value.message


def test_reversed_range_and_missing_end_anchor_rejected() -> None:
    with pytest.raises(DirectorError) as reversed_error:
        resolve_wardrobe(_payload(range=["E2S04", "E2S02"]))
    assert reversed_error.value.code == "reversed_range"
    assert reversed_error.value.affected_ids == ["E2S04", "E2S02"]

    with pytest.raises(DirectorError) as missing_end:
        resolve_wardrobe(_payload(range=["E2S02", "E2S09"]))
    assert missing_end.value.code == "missing_anchor"
    assert missing_end.value.path == "range[1]"
    assert missing_end.value.affected_ids == ["E2S09"]


def test_shot_level_override_beats_scene_range() -> None:
    result = resolve_wardrobe(_payload(overrides=[{"shotId": "E2S02", "look": "战袍"}]))

    assert result["looks"] == ["雨披", "战袍", "青衣", "雨披"]
    assert result["resolved"][1]["source"] == "override"
    assert result["resolved"][2]["source"] == "range"


def test_same_priority_overlapping_different_looks_requires_adjudication() -> None:
    with pytest.raises(DirectorError) as caught:
        resolve_wardrobe(
            _payload(overrides=[{"shotId": "E2S04", "look": "战袍"}, {"shotId": "E2S04", "look": "夜行衣"}])
        )
    assert caught.value.code == "conflict"
    assert caught.value.affected_ids == ["E2S04"]

    with pytest.raises(DirectorError) as scene_conflict:
        resolve_wardrobe(_payload(ranges=[{"range": ["E2S04", "E2S05"], "look": "夜行衣", "priority": "scene"}]))
    assert scene_conflict.value.code == "conflict"
    assert scene_conflict.value.affected_ids == ["E2S04"]


def test_same_priority_same_look_or_distinct_priorities_do_not_conflict() -> None:
    same = resolve_wardrobe(
        _payload(
            overrides=[
                {"shotId": "E2S02", "look": "战袍"},
                {"shotId": "E2S02", "look": "战袍"},
            ]
        )
    )
    assert same["looks"] == ["雨披", "战袍", "青衣", "雨披"]

    layered = resolve_wardrobe(
        _payload(
            range=["E2S05", "E2S05"],
            look="青衣",
            ranges=[{"range": ["E2S01", "E2S04"], "look": "夜行衣", "priority": "scene"}],
            overrides=[{"shotId": "E2S02", "look": "战袍"}],
        )
    )
    assert layered["looks"] == ["夜行衣", "战袍", "夜行衣", "青衣"]


def test_missing_fields_invalid_shots_and_immutability() -> None:
    with pytest.raises(DirectorError) as missing:
        resolve_wardrobe({"role": "岚", "shots": ["E2S01"], "look": "青衣"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "range"

    with pytest.raises(DirectorError) as duplicate:
        resolve_wardrobe(_payload(shots=["E2S01", "E2S01"]))
    assert duplicate.value.code == "duplicate_shot"
    assert duplicate.value.path == "shots"

    with pytest.raises(DirectorError) as bad_look:
        resolve_wardrobe(_payload(look=" "))
    assert bad_look.value.code == "invalid_look"
    assert bad_look.value.path == "look"

    payload = _payload()
    snapshot = copy.deepcopy(payload)
    first = resolve_wardrobe(payload)
    second = resolve_wardrobe(payload)
    assert payload == snapshot
    assert first == second
    first["looks"].append("篡改")
    assert resolve_wardrobe(payload)["looks"] == ["雨披", "青衣", "青衣", "雨披"]
