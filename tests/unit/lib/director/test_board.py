"""BOARD-001 分镜重排、前缀和与冲突处理的单元测试。"""

import copy

import pytest

from lib.director.board import DirectorError, reorder_board


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "order": ["s1", "s2", "s3"],
        "move": "s3",
        "before": "s2",
        "lengthMs": [3000, 4000, 5000],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = reorder_board(_payload())

    assert result["order"] == ["s1", "s3", "s2"]
    assert result["startsMs"] == [0, 3000, 8000]
    assert result["totalMs"] == 12000
    assert all(isinstance(value, int) for value in result["startsMs"])
    assert result["lengthsMs"] == [3000, 5000, 4000]
    assert result["changed"] is True
    assert result["boardRevision"] == 1
    assert result["timelineRevision"] == 0
    assert result["timelineUntouched"] is True
    assert result["videoRequests"] == 0


def test_anchor_deleted_in_other_window_reports_conflict_and_keeps_local_draft() -> None:
    payload = _payload(currentOrder=["s1", "s3"])
    snapshot = copy.deepcopy(payload)

    with pytest.raises(DirectorError) as caught:
        reorder_board(payload)

    error = caught.value
    assert error.code == "conflict"
    assert error.status == 409
    assert error.path == "currentOrder"
    assert error.affected_ids == ["s2"]
    assert payload == snapshot


def test_missing_anchors_and_self_move_are_rejected() -> None:
    with pytest.raises(DirectorError) as missing_move:
        reorder_board(_payload(move="s9"))
    assert missing_move.value.code == "missing_anchor"
    assert missing_move.value.path == "move"
    assert missing_move.value.affected_ids == ["s9"]

    with pytest.raises(DirectorError) as missing_before:
        reorder_board(_payload(before="s9"))
    assert missing_before.value.code == "missing_anchor"
    assert missing_before.value.path == "before"
    assert missing_before.value.affected_ids == ["s9"]

    with pytest.raises(DirectorError) as same:
        reorder_board(_payload(move="s2", before="s2"))
    assert same.value.code == "invalid_move"
    assert same.value.path == "move"


def test_board_and_timeline_revisions_are_independent() -> None:
    result = reorder_board(_payload(revision=3, timelineRevision=7))

    assert result["boardRevision"] == 4
    assert result["timelineRevision"] == 7
    assert result["timelineUntouched"] is True

    unchanged = reorder_board(_payload(move="s1", before="s2", revision=3, timelineRevision=7))
    assert unchanged["order"] == ["s1", "s2", "s3"]
    assert unchanged["changed"] is False
    assert unchanged["boardRevision"] == 3
    assert unchanged["startsMs"] == [0, 3000, 7000]
    assert unchanged["totalMs"] == 12000


def test_invalid_lengths_order_and_duplicates_report_paths() -> None:
    with pytest.raises(DirectorError) as mismatch:
        reorder_board(_payload(lengthMs=[3000, 4000]))
    assert mismatch.value.code == "invalid_lengths"
    assert mismatch.value.path == "lengthMs"

    with pytest.raises(DirectorError) as non_positive:
        reorder_board(_payload(lengthMs=[3000, 0, 5000]))
    assert non_positive.value.code == "invalid_lengths"
    assert non_positive.value.path == "lengthMs[1]"

    with pytest.raises(DirectorError) as duplicate:
        reorder_board(_payload(order=["s1", "s1", "s3"]))
    assert duplicate.value.code == "duplicate_shot"
    assert duplicate.value.path == "order"

    with pytest.raises(DirectorError) as missing:
        reorder_board({"order": ["s1"], "move": "s1", "before": "s1"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "lengthMs"


def test_immutability_and_determinism() -> None:
    payload = _payload()
    snapshot = copy.deepcopy(payload)

    first = reorder_board(payload)
    second = reorder_board(payload)

    assert payload == snapshot
    assert first == second
    first["order"].reverse()
    assert reorder_board(payload)["order"] == ["s1", "s3", "s2"]
