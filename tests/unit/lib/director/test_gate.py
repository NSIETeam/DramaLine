"""GATE-001 审批层级、摘要失效与最早缺项的单元测试。"""

import copy

import pytest

from lib.director.gate import DirectorError, resolve_gate


def test_sample_expected_fields_and_types() -> None:
    payload = {"cast": True, "boards": [1, 2], "pilot": [1], "episode": 2}
    result = resolve_gate(payload)

    assert result["allowed"] is False
    assert result["next"] == "pilot"
    assert result["episode"] == 2
    assert isinstance(result["episode"], int)
    assert result["missing"] == ["pilot"]
    assert result["stale"] == []
    assert result["providerCalls"] == 0


def test_all_stages_approved_allows_batch() -> None:
    result = resolve_gate({"cast": True, "boards": [1, 2], "pilot": [1, 2], "episode": 2})

    assert result["allowed"] is True
    assert result["next"] is None
    assert result["missing"] == []
    assert result["expired"] == []


def test_cast_missing_comes_first() -> None:
    result = resolve_gate({"cast": False, "boards": [], "pilot": [], "episode": 1})

    assert result["allowed"] is False
    assert result["next"] == "cast"
    assert result["missing"] == ["cast", "boards", "pilot"]
    assert result["code"] == "approval_missing"


def test_skipping_episode_two_pilot_rejects_with_zero_provider_calls() -> None:
    result = resolve_gate({"cast": True, "boards": [1, 2], "pilot": [1], "episode": 2, "requested": "batch"})

    assert result["allowed"] is False
    assert result["next"] == "pilot"
    assert result["providerCalls"] == 0
    assert resolve_gate({"cast": True, "boards": [1, 2], "pilot": [1, 2], "episode": 1})["allowed"] is True


def test_camera_change_in_episode_two_expires_only_episode_two_approvals() -> None:
    payload = {
        "cast": {"approved": True, "digest": "cast-v1"},
        "boards": [
            {"episode": 1, "digest": "board-e1-v1"},
            {"episode": 2, "digest": "board-e2-v1"},
        ],
        "pilot": [
            {"episode": 1, "digest": "pilot-e1-v1"},
            {"episode": 2, "digest": "pilot-e2-v1"},
        ],
        "episode": 2,
        "currentDigests": {
            "cast": "cast-v1",
            "boards": {"1": "board-e1-v1", "2": "board-e2-v2"},
            "pilot": {"1": "pilot-e1-v1", "2": "pilot-e2-v2"},
        },
    }
    result = resolve_gate(payload)

    assert result["allowed"] is False
    assert result["next"] == "boards"
    assert result["code"] == "approval_stale"
    assert result["stale"] == [
        {"stage": "boards", "episode": 2},
        {"stage": "pilot", "episode": 2},
    ]
    assert result["expired"] == result["stale"]

    episode_one = dict(payload, episode=1)
    keep = resolve_gate(episode_one)
    assert keep["allowed"] is True
    assert keep["next"] is None
    assert keep["stale"] == []


def test_revocation_event_appends_and_removes_approval() -> None:
    result = resolve_gate(
        {
            "cast": True,
            "boards": [1, {"episode": 1, "approved": False}],
            "pilot": [1],
            "episode": 1,
        }
    )

    assert result["allowed"] is False
    assert result["next"] == "boards"
    assert result["approvals"]["boards"] == []


def test_stale_cast_blocks_before_episode_stages() -> None:
    result = resolve_gate(
        {
            "cast": {"approved": True, "digest": "old"},
            "boards": [1],
            "pilot": [1],
            "episode": 1,
            "currentDigests": {"cast": "new"},
        }
    )

    assert result["allowed"] is False
    assert result["next"] == "cast"
    assert result["stale"] == [{"stage": "cast", "episode": None}]


def test_missing_fields_invalid_stage_and_immutability() -> None:
    payload = {"cast": True, "boards": [1], "pilot": [1], "episode": 1}
    snapshot = copy.deepcopy(payload)

    with pytest.raises(DirectorError) as missing:
        resolve_gate({"cast": True, "boards": [1], "pilot": [1]})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "episode"

    with pytest.raises(DirectorError) as bad_episode:
        resolve_gate(dict(payload, episode=0))
    assert bad_episode.value.code == "invalid_episode"
    assert bad_episode.value.path == "episode"

    with pytest.raises(DirectorError) as bad_stage:
        resolve_gate(dict(payload, requested="export"))
    assert bad_stage.value.code == "unknown_stage"
    assert bad_stage.value.path == "requested"

    with pytest.raises(DirectorError) as bad_approval:
        resolve_gate(dict(payload, cast="yes"))
    assert bad_approval.value.code == "invalid_approval"
    assert bad_approval.value.path == "cast"

    first = resolve_gate(payload)
    second = resolve_gate(payload)
    assert payload == snapshot
    assert first == second
    first["missing"].append("tampered")
    assert resolve_gate(payload)["missing"] == []
