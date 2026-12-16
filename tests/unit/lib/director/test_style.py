"""STYLE-001 美术预设、材质槽与锁定选择的单元测试。"""

import copy

import pytest

from lib.director.style import DirectorError, relock_style, select_style


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "preset": "anim_cn_3d",
        "materials": ["瓷釉", "绸缎", "写实布纹"],
        "selected": 1,
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = select_style(_payload())

    assert result["material"] == "绸缎"
    assert isinstance(result["material"], str)
    assert result["count"] == 3
    assert isinstance(result["count"], int)
    assert result["locked"] is True
    assert result["preset"] == "anim_cn_3d"
    assert result["selected"] == 1
    assert len(result["fingerprint"]) == 64
    assert [item["material"] for item in result["candidates"]] == ["瓷釉", "绸缎", "写实布纹"]


def test_default_materials_match_three_reference_slots() -> None:
    result = select_style({"preset": "anim_cn_3d", "selected": 0})

    assert result["materials"] == ["瓷釉", "绸缎", "写实布纹"]
    assert result["material"] == "瓷釉"
    assert result["count"] == 3


def test_empty_second_candidate_cannot_lock_but_other_two_remain_selectable() -> None:
    candidates = [{"imageUrl": "https://example.invalid/a.png"}, {"imageUrl": ""}, {"imageUrl": "c.png"}]
    with pytest.raises(DirectorError) as caught:
        select_style(_payload(selected=1, candidates=candidates))
    assert caught.value.code == "empty_candidate"
    assert caught.value.path == "candidates[1]"
    assert caught.value.affected_ids == ["1"]

    first = select_style(_payload(selected=0, candidates=candidates))
    third = select_style(_payload(selected=2, candidates=candidates))
    assert first["locked"] is True
    assert first["material"] == "瓷釉"
    assert third["locked"] is True
    assert third["material"] == "写实布纹"
    assert [item["available"] for item in third["candidates"]] == [True, False, True]


def test_null_or_failed_candidate_is_unavailable() -> None:
    candidates = [{"imageUrl": "a.png", "status": "completed"}, None, {"imageUrl": "c.png", "status": "failed"}]
    with pytest.raises(DirectorError):
        select_style(_payload(selected=1, candidates=candidates))
    with pytest.raises(DirectorError):
        select_style(_payload(selected=2, candidates=candidates))
    assert select_style(_payload(selected=0, candidates=candidates))["material"] == "瓷釉"


def test_incomplete_duplicate_slots_and_out_of_range_selection_rejected() -> None:
    with pytest.raises(DirectorError) as short:
        select_style(_payload(materials=["瓷釉", "绸缎"]))
    assert short.value.code == "incomplete_slots"
    assert short.value.path == "materials"

    with pytest.raises(DirectorError) as duplicate:
        select_style(_payload(materials=["瓷釉", "瓷釉", "写实布纹"]))
    assert duplicate.value.code == "duplicate_material"
    assert duplicate.value.path == "materials"

    for selected in (-1, 3, True):
        with pytest.raises(DirectorError) as bad:
            select_style(_payload(selected=selected))
        assert bad.value.code == "invalid_selection"
        assert bad.value.path == "selected"
        assert bad.value.affected_ids == [str(selected)]


def test_unknown_preset_and_missing_fields_report_paths() -> None:
    with pytest.raises(DirectorError) as preset:
        select_style(_payload(preset="live_action"))
    assert preset.value.code == "unknown_preset"
    assert preset.value.path == "preset"

    with pytest.raises(DirectorError) as missing:
        select_style({"preset": "anim_cn_3d"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "selected"


def test_relock_after_global_template_change_keeps_locked_material_and_fingerprint() -> None:
    locked = select_style(_payload())
    snapshot = copy.deepcopy(locked)

    updated = relock_style(locked, {"prompt": "全局模板描述已改写"})

    assert locked == snapshot
    assert updated["material"] == "绸缎"
    assert updated["fingerprint"] == locked["fingerprint"]
    assert updated["template"] == locked["template"]
    assert updated["templateUpdatedExternally"] is True
    assert select_style(_payload(locked=locked))["material"] == "绸缎"


def test_deterministic_immutable_and_material_order_affects_fingerprint() -> None:
    payload = _payload()
    snapshot = copy.deepcopy(payload)

    first = select_style(payload)
    second = select_style(payload)

    assert payload == snapshot
    assert first == second
    reversed_materials = select_style(_payload(materials=["写实布纹", "绸缎", "瓷釉"]))
    assert reversed_materials["fingerprint"] != first["fingerprint"]
    first["materials"].append("篡改")
    assert select_style(payload)["materials"] == ["瓷釉", "绸缎", "写实布纹"]
