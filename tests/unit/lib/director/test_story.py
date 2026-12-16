"""STORY-001 实体、别名与关系解析的单元测试。"""

import copy

import pytest

from lib.director.story import DirectorError, resolve_entities


def test_sample_expected_fields_and_types() -> None:
    payload = {
        "lines": ["岚（小岚）是白砚的徒弟。"],
        "confirmedAliases": {"小岚": "岚"},
    }
    result = resolve_entities(payload)

    assert result["people"] == ["岚", "白砚"]
    assert result["relation"] == [["岚", "师父", "白砚"]]
    assert result["relation"][0] == ["岚", "师父", "白砚"]
    assert all(isinstance(item, str) for item in result["relation"][0])
    assert result["evidence"] == [1]
    assert all(isinstance(item, int) for item in result["evidence"])
    assert result["needsConfirmation"] is False
    assert result["ambiguities"] == []
    assert result["aliases"] == [{"alias": "小岚", "canonical": "岚", "confirmed": True, "evidence": [1]}]


def test_unconfirmed_alias_in_later_episode_stays_ambiguous_with_two_references() -> None:
    payload = {
        "lines": [
            "岚（小岚）是白砚的徒弟。",
            "小岚不是白砚的徒弟。",
        ],
        "confirmedAliases": {"小岚": "岚"},
        "extracted": [{"kind": "relation", "subject": "小岚", "predicate": "师父", "object": "白砚", "evidence": 2}],
    }
    result = resolve_entities(payload)

    assert result["needsConfirmation"] is True
    reasons = {(item["alias"], item["reason"]) for item in result["ambiguities"]}
    assert ("小岚", "unconfirmed_identity") in reasons
    assert "岚" in result["people"]
    assert "小岚" in result["people"]
    assert ["岚", "师父", "白砚"] in result["relation"]
    assert ["小岚", "师父", "白砚"] in result["relation"]


def test_alias_cycle_is_reported_without_silent_merge() -> None:
    result = resolve_entities(
        {
            "lines": ["阿岚（小岚）是白砚的徒弟。"],
            "confirmedAliases": {"小岚": "阿岚", "阿岚": "小岚"},
        }
    )

    assert result["needsConfirmation"] is True
    assert {"alias": "小岚", "reason": "alias_cycle", "candidates": ["小岚", "阿岚"]} in result["ambiguities"]
    assert "阿岚" in result["people"]
    assert "小岚" in result["people"]


def test_nonexistent_evidence_line_is_rejected() -> None:
    payload = {
        "lines": ["岚（小岚）是白砚的徒弟。"],
        "confirmedAliases": {"小岚": "岚"},
        "extracted": [
            {"kind": "relation", "subject": "岚", "predicate": "朋友", "object": "白砚", "evidence": 9},
            {"kind": "location", "name": "灯铺", "evidence": 1},
        ],
    }
    result = resolve_entities(payload)

    assert result["rejected"] == [
        {"index": 0, "reason": "unknown_evidence", "evidence": 9, "path": "extracted[0].evidence"}
    ]
    assert ["岚", "朋友", "白砚"] not in result["relation"]
    assert result["locations"] == ["灯铺"]
    assert 9 not in result["evidence"]


def test_duplicate_relations_are_directed_and_deduplicated() -> None:
    payload = {
        "lines": [
            "岚（小岚）是白砚的徒弟。",
            "岚（小岚）是白砚的徒弟。",
            "白砚是岚的师父。",
        ],
        "confirmedAliases": {"小岚": "岚"},
    }
    result = resolve_entities(payload)

    assert result["relation"] == [["岚", "师父", "白砚"], ["白砚", "徒弟", "岚"]]
    assert result["evidence"] == [1, 2, 3]
    assert result["people"] == ["岚", "白砚"]


def test_whitespace_trimmed_and_locations_and_props_extracted() -> None:
    result = resolve_entities(
        {
            "lines": [
                " 岚（小岚）是白砚的徒弟。 ",
                "地点：灯铺",
                "道具：铜铃",
            ],
            "confirmedAliases": {" 小岚 ": " 岚 "},
        }
    )

    assert result["people"] == ["岚", "白砚"]
    assert result["locations"] == ["灯铺"]
    assert result["props"] == ["铜铃"]
    assert result["evidence"] == [1, 2, 3]


def test_missing_fields_and_wrong_types_raise_with_paths() -> None:
    with pytest.raises(DirectorError) as missing:
        resolve_entities({"confirmedAliases": {}})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "lines"

    with pytest.raises(DirectorError) as bad_line:
        resolve_entities({"lines": ["岚是好人", 3]})
    assert bad_line.value.code == "invalid_lines"
    assert bad_line.value.path == "lines[1]"

    with pytest.raises(DirectorError) as bad_alias:
        resolve_entities({"lines": [], "confirmedAliases": {"小岚": 1}})
    assert bad_alias.value.code == "invalid_aliases"
    assert bad_alias.value.path == "confirmedAliases.小岚"


def test_input_is_not_mutated_and_results_are_stable() -> None:
    payload = {
        "lines": ["岚（小岚）是白砚的徒弟。", "地点：灯铺"],
        "confirmedAliases": {"小岚": "岚"},
        "extracted": [{"kind": "prop", "name": "铜铃", "evidence": 1}],
    }
    snapshot = copy.deepcopy(payload)

    first = resolve_entities(payload)
    second = resolve_entities(payload)

    assert payload == snapshot
    assert first == second
    first["people"].append("篡改")
    assert resolve_entities(payload)["people"] == ["岚", "白砚"]
