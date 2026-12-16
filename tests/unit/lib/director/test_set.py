"""SET-001 场景母版分组、锚点与反打机位的单元测试。"""

import copy

import pytest

from lib.director.set import DirectorError, group_sets


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "locations": ["灯铺@夜", "渡口@夜", "灯铺@日"],
        "anchors": ["东门", "柜台"],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = group_sets(_payload())

    assert result["baseCount"] == 2
    assert isinstance(result["baseCount"], int)
    assert result["variants"] == 3
    assert isinstance(result["variants"], int)
    assert result["sameBase"] == [0, 2]
    assert all(isinstance(index, int) for index in result["sameBase"])
    assert result["bases"] == ["灯铺", "渡口"]


def test_duplicate_location_variants_are_deduplicated() -> None:
    result = group_sets(_payload(locations=["灯铺@夜", "灯铺@夜", "渡口@夜", "灯铺@日"]))

    assert result["baseCount"] == 2
    assert result["variants"] == 3
    assert result["sameBase"] == [0, 3]


def test_same_base_day_variant_only_replaces_lighting() -> None:
    result = group_sets(_payload())
    details = result["variantDetails"]

    assert details[0]["base"] == "灯铺"
    assert details[0]["time"] == "夜"
    assert details[0]["replaces"] == "none"
    assert details[2]["base"] == "灯铺"
    assert details[2]["time"] == "日"
    assert details[2]["replaces"] == "lighting"
    assert details[2]["lighting"] != details[0]["lighting"]


def test_reverse_shot_missing_counter_anchor_needs_review_and_keeps_locked_wide() -> None:
    result = group_sets(
        _payload(
            anchors=[
                {"id": "a1", "name": "东门", "x": 0.9, "y": 0.5, "evidence": "线稿 L3"},
                {"id": "a2", "name": "窗", "x": 0.4, "y": 0.6, "evidence": "线稿 L5"},
            ],
            shots=[
                {"shotId": "E1S01", "camera": "wide", "requiredAnchors": ["东门", "窗"], "locked": True},
                {"shotId": "E1S02", "camera": "reverse", "requiredAnchors": ["东门", "柜台"], "locked": True},
            ],
        )
    )
    wide, reverse = result["views"]

    assert wide["status"] == "ok"
    assert wide["missingAnchors"] == []
    assert wide["preserveLocked"] is False
    assert reverse["status"] == "needs_review"
    assert reverse["missingAnchors"] == ["柜台"]
    assert reverse["preserveLocked"] is True
    assert result["anchors"][0]["x"] == 0.9
    assert result["anchors"][1]["x"] == 0.4


def test_reverse_shot_with_unknown_anchor_is_flagged() -> None:
    result = group_sets(_payload(shots=[{"shotId": "E1S02", "camera": "reverse", "requiredAnchors": ["东门", "窗"]}]))

    assert result["views"][0]["status"] == "needs_review"
    assert result["views"][0]["missingAnchors"] == ["窗"]


def test_outdoor_reference_set_removes_indoor_location_references() -> None:
    indoor = group_sets(_payload(references=["灯铺@夜母图", "渡口@夜母图", "角色：岚"], outdoor=False))
    outdoor = group_sets(_payload(references=["灯铺@夜母图", "渡口@夜母图", "角色：岚"], outdoor=True))

    assert indoor["references"] == ["灯铺@夜母图", "渡口@夜母图", "角色：岚"]
    assert outdoor["references"] == ["渡口@夜母图", "角色：岚"]


def test_anchor_validation_reports_exact_object_and_field() -> None:
    bad_x = {"id": "a1", "name": "东门", "x": 1.2, "y": 0.5, "evidence": "线稿"}
    with pytest.raises(DirectorError) as x_error:
        group_sets(_payload(anchors=[bad_x, {"id": "a2", "name": "柜台", "x": 0.4, "y": 0.6, "evidence": "线稿"}]))
    assert x_error.value.code == "invalid_anchor"
    assert x_error.value.path == "anchors[0].x"

    no_evidence = {"id": "a1", "name": "东门", "x": 0.9, "y": 0.5}
    with pytest.raises(DirectorError) as ev_error:
        group_sets(_payload(anchors=[no_evidence, "柜台"]))
    assert ev_error.value.code == "invalid_anchor"
    assert ev_error.value.path == "anchors[0].evidence"

    with pytest.raises(DirectorError) as dup:
        group_sets(
            _payload(
                anchors=[
                    {"id": "a1", "name": "东门", "x": 0.9, "y": 0.5, "evidence": "线稿"},
                    {"id": "a1", "name": "柜台", "x": 0.4, "y": 0.6, "evidence": "线稿"},
                ]
            )
        )
    assert dup.value.code == "duplicate_anchor"
    assert dup.value.path == "anchors[1].id"
    assert dup.value.affected_ids == ["a1"]

    with pytest.raises(DirectorError) as few:
        group_sets({"locations": ["灯铺@夜"], "anchors": ["东门"]})
    assert few.value.code == "insufficient_anchors"
    assert few.value.path == "anchors"


def test_missing_fields_immutability_and_determinism() -> None:
    with pytest.raises(DirectorError) as missing:
        group_sets({"locations": ["灯铺@夜"]})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "anchors"

    payload = _payload()
    snapshot = copy.deepcopy(payload)
    first = group_sets(payload)
    second = group_sets(payload)
    assert payload == snapshot
    assert first == second
    first["sameBase"].append(99)
    assert group_sets(payload)["sameBase"] == [0, 2]
