"""AXIS-001 空间白模校验、摘要稳定与视线冲突的单元测试。"""

import copy
import json
from pathlib import Path

import pytest

from lib.director.space import DirectorError, validate_layout

FIXTURE = Path(__file__).resolve().parents[4] / "docs" / "dramaline" / "fixtures" / "space.json"


def _fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def _box_index(layout: dict, box_id: str) -> int:
    return next(index for index, box in enumerate(layout["boxes"]) if box["id"] == box_id)


def test_sample_gaze_conflict_expected_fields_and_types() -> None:
    result = validate_layout({"scene": "灯铺", "pair": ["E1S01", "E1S02"], "gazes": ["右", "右"], "reverse": True})

    assert result["issues"] == ["gaze_conflict"]
    assert result["shots"] == ["E1S01", "E1S02"]
    assert result["valid"] is True


def test_opposite_gazes_or_no_reverse_do_not_conflict() -> None:
    opposite = validate_layout({"scene": "灯铺", "pair": ["E1S01", "E1S02"], "gazes": ["右", "左"], "reverse": True})
    same = validate_layout({"scene": "灯铺", "pair": ["E1S01", "E1S02"], "gazes": ["右", "右"], "reverse": False})
    assert opposite["issues"] == []
    assert same["issues"] == []


def test_offstage_speaker_skips_gaze_check() -> None:
    result = validate_layout(
        {
            "scene": "灯铺",
            "pair": ["E1S01", "E1S02"],
            "gazes": ["右", "右"],
            "reverse": True,
            "offstage": ["E1S02"],
        }
    )
    assert result["issues"] == []
    assert result["shots"] == ["E1S01", "E1S02"]


def test_fixture_room_dimensions_and_east_door_center_x() -> None:
    data = _fixture()
    result = validate_layout(data)

    assert result["valid"] is True
    assert result["layoutId"] == "shop"
    assert result["revision"] == 1
    assert result["size"] == [8, 3, 6]
    assert result["eastDoorCenterX"] == 4
    assert result["boxCount"] == 8
    assert result["openings"][0]["id"] == "east-door"
    assert result["openings"][0]["center"] == [4, 1.1, 0]
    assert len(result["digest"]) == 64


def test_same_geometry_with_reordered_lists_has_same_digest() -> None:
    original = _fixture()
    shuffled = _fixture()
    shuffled["layout"]["boxes"].reverse()
    shuffled["layout"]["openings"].reverse()
    shuffled["layout"]["lights"].reverse()
    shuffled["blocking"].reverse()

    first = validate_layout(original)
    second = validate_layout(shuffled)

    assert first["digest"] == second["digest"]
    assert second["eastDoorCenterX"] == 4


def test_negative_size_is_located_to_specific_box() -> None:
    data = _fixture()
    index = _box_index(data["layout"], "counter")
    data["layout"]["boxes"][index]["size"][0] = -2.8

    with pytest.raises(DirectorError) as caught:
        validate_layout(data)

    error = caught.value
    assert error.code == "invalid_size"
    assert error.path == f"layout.boxes[{index}].size[0]"
    assert error.affected_ids == ["counter"]


def test_nan_coordinate_is_located_to_specific_box() -> None:
    data = _fixture()
    index = _box_index(data["layout"], "west")
    data["layout"]["boxes"][index]["center"][0] = float("nan")

    with pytest.raises(DirectorError) as caught:
        validate_layout(data)

    error = caught.value
    assert error.code == "invalid_number"
    assert error.path == f"layout.boxes[{index}].center[0]"
    assert error.affected_ids == ["west"]


def test_duplicate_ids_are_located_and_reference_closure_enforced() -> None:
    duplicate = _fixture()
    duplicate["layout"]["boxes"].append(copy.deepcopy(duplicate["layout"]["boxes"][0]))
    index = len(duplicate["layout"]["boxes"]) - 1
    with pytest.raises(DirectorError) as dup:
        validate_layout(duplicate)
    assert dup.value.code == "duplicate_id"
    assert dup.value.path == f"layout.boxes[{index}].id"
    assert dup.value.affected_ids == ["floor"]

    bad_ref = _fixture()
    bad_ref["blocking"][0]["keys"][0]["gazeTargetId"] = "ghost"
    with pytest.raises(DirectorError) as ref:
        validate_layout(bad_ref)
    assert ref.value.code == "unresolved_reference"
    assert ref.value.path == "layout.blocking[0].keys[0].gazeTargetId"
    assert ref.value.affected_ids == ["ghost"]

    bad_event = _fixture()
    bad_event["events"][0]["owner"] = "stranger"
    with pytest.raises(DirectorError) as event_ref:
        validate_layout(bad_event)
    assert event_ref.value.code == "unresolved_reference"
    assert event_ref.value.path == "layout.events[0].owner"
    assert event_ref.value.affected_ids == ["stranger"]


def test_opening_bounds_zero_vector_and_axes_are_validated() -> None:
    out_of_bounds = _fixture()
    out_of_bounds["layout"]["openings"][0]["center"][0] = 5
    with pytest.raises(DirectorError) as bounds:
        validate_layout(out_of_bounds)
    assert bounds.value.code == "opening_out_of_bounds"
    assert bounds.value.path == "layout.openings[0].center[0]"
    assert bounds.value.affected_ids == ["east-door"]

    zero = _fixture()
    zero["camera"][0]["target"] = list(zero["camera"][0]["eye"])
    with pytest.raises(DirectorError) as caught:
        validate_layout(zero)
    assert caught.value.code == "zero_vector"
    assert caught.value.path == "layout.camera[0].target"

    axes = _fixture()
    axes["layout"]["axes"] = ["east", "south", "up"]
    with pytest.raises(DirectorError) as bad_axes:
        validate_layout(axes)
    assert bad_axes.value.code == "invalid_axes"
    assert bad_axes.value.path == "layout.axes"


def test_input_is_not_mutated_and_results_are_stable() -> None:
    data = _fixture()
    snapshot = copy.deepcopy(data)

    first = validate_layout(data)
    second = validate_layout(data)

    assert data == snapshot
    assert first == second
    first["openings"][0]["center"].append(9)
    assert validate_layout(data)["openings"][0]["center"] == [4, 1.1, 0]
