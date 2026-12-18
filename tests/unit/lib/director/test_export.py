"""EXPORT-001 三集连续性复核与逐集交付计划的单元测试。"""

import copy
import json

import pytest

from lib.director.export import DirectorError, plan_delivery


def _sample(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"episodes": [1, 2, 3], "failedExport": [2], "format": "9:16"}
    data.update(extra)
    return data


def _episodes(**overrides: dict[str, object]) -> list[dict[str, object]]:
    base: list[dict[str, object]] = [
        {
            "episode": 1,
            "timelineRevision": 3,
            "assetVersion": "v1",
            "source": "original",
            "subtitles": "第一集字幕",
            "stems": ["dialogue", "background", "music"],
            "media": [{"kind": "video", "relativePath": "ep1/final.mp4", "readable": True}],
            "endState": {"characters": ["白砚", "岚"], "costumes": {"白砚": "雨披"}, "props": ["铜铃"], "time": "夜"},
        },
        {
            "episode": 2,
            "timelineRevision": 4,
            "assetVersion": "v1",
            "source": "original",
            "subtitles": "第二集字幕",
            "stems": ["dialogue", "background", "music"],
            "media": [{"kind": "video", "relativePath": "ep2/final.mp4", "readable": True}],
            "startState": {"characters": ["白砚", "岚"], "costumes": {"白砚": "雨披"}, "props": ["铜铃"], "time": "夜"},
            "endState": {"characters": ["白砚", "岚"], "costumes": {"白砚": "雨披"}, "props": ["铜铃"], "time": "日"},
        },
        {
            "episode": 3,
            "timelineRevision": 2,
            "assetVersion": "v1",
            "source": "original",
            "subtitles": "第三集字幕",
            "stems": ["dialogue", "background", "music"],
            "media": [{"kind": "video", "relativePath": "ep3/final.mp4", "readable": True}],
            "startState": {"characters": ["白砚", "岚"], "costumes": {"白砚": "雨披"}, "props": ["铜铃"], "time": "日"},
        },
    ]
    for index, patch in overrides.items():
        position = int(index.removeprefix("ep")) - 1
        base[position] = {**base[position], **patch}
    return base


def test_sample_expected_fields_and_types() -> None:
    result = plan_delivery(_sample())

    assert result["ready"] == [1, 3]
    assert isinstance(result["ready"], list)
    assert result["retry"] == [2]
    assert isinstance(result["retry"], list)
    assert result["blocked"] == []
    assert result["regenerateVideo"] is False
    assert isinstance(result["regenerateVideo"], bool)
    assert result["complete"] is False
    assert result["allComplete"] is False
    assert result["newVideoCalls"] == 0
    assert result["format"] == "9:16"
    assert result["profile"] == {"width": 1080, "height": 1920, "orientation": "portrait"}
    assert result["retryActions"] == {"2": "re_export_only"}
    assert result["providerCalls"] == 0


def test_three_episode_continuity_passes_and_deliverables_generated_per_ready_episode() -> None:
    result = plan_delivery(_sample(episodes=_episodes(), failedExport=[]))
    assert result["ready"] == [1, 2, 3]
    assert result["retry"] == []
    assert result["blocked"] == []
    assert result["complete"] is True
    assert result["wholeDramaComplete"] is True
    assert result["issues"] == []
    assert result["deliverables"][1] == ["mp4", "srt", "original", "stems_wav", "jianying_draft", "manifest"]
    assert set(result["deliverables"]) == {1, 2, 3}
    assert result["jianyingDrafts"] == [1, 2, 3]
    assert [item["episode"] for item in result["manifests"]] == [1, 2, 3]
    assert all(item["format"] == "9:16" for item in result["manifests"])
    assert result["frozen"]["1"]["timelineRevision"] == 3


def test_continuity_mismatch_between_end_and_next_start_blocks_only_affected_episode() -> None:
    episodes = _episodes(
        ep2={"startState": {"characters": ["白砚"], "costumes": {"白砚": "雨披"}, "props": ["铜铃"], "time": "夜"}}
    )
    result = plan_delivery(_sample(episodes=episodes, failedExport=[]))
    assert result["ready"] == [1, 3]
    assert result["blocked"] == [2]
    assert result["retry"] == []
    assert result["complete"] is False
    issue = next(item for item in result["issues"] if item["episode"] == 2)
    assert issue["reason"] == "continuity_mismatch"
    assert issue["field"] == "characters"
    assert issue["expected"] == ["白砚", "岚"]
    assert issue["actual"] == ["白砚"]


def test_missing_reference_audio_reports_relative_path_and_shot_id_and_blocks_complete_flag() -> None:
    episodes = _episodes(
        ep2={
            "media": [
                {"kind": "video", "relativePath": "ep2/final.mp4", "readable": True},
                {
                    "kind": "reference_audio",
                    "relativePath": "audio/ep2/E2S3_ref.wav",
                    "shotId": "E2S3",
                    "exists": False,
                    "readable": False,
                },
            ]
        }
    )
    result = plan_delivery(_sample(episodes=episodes, failedExport=[]))
    assert result["ready"] == [1, 3]
    assert result["blocked"] == [2]
    assert result["complete"] is False
    assert result["allComplete"] is False
    issue = next(item for item in result["issues"] if item["episode"] == 2)
    assert issue["reason"] == "reference_audio_missing"
    assert issue["relativePath"] == "audio/ep2/E2S3_ref.wav"
    assert issue["shotId"] == "E2S3"
    assert result["publishedEpisodes"] == [1, 3]


def test_missing_stems_or_unfrozen_timeline_blocks_with_location() -> None:
    episodes = _episodes(ep2={"stems": ["dialogue", "music"], "relativePath": "audio/ep2", "shotId": "E2S4"})
    result = plan_delivery(_sample(episodes=episodes, failedExport=[2]))
    assert result["blocked"] == [2]
    assert result["retry"] == []
    assert result["ready"] == [1, 3]
    issue = next(item for item in result["issues"] if item["kind"] == "stem")
    assert issue["reason"] == "missing_stem"
    assert issue["stem"] == "background"
    assert issue["relativePath"] == "audio/ep2/background.wav"
    assert issue["shotId"] == "E2S4"

    changed = plan_delivery(
        _sample(episodes=_episodes(ep1={"timelineRevision": 5, "frozenRevision": 3}), failedExport=[])
    )
    assert changed["blocked"] == [1]
    assert changed["complete"] is False
    timeline_issue = next(item for item in changed["issues"] if item["episode"] == 1)
    assert timeline_issue["reason"] == "timeline_revision_changed"


def test_replacing_episode_two_subtitles_keeps_episode_one_and_three_digests_and_media_identical() -> None:
    original = plan_delivery(_sample(episodes=_episodes(), failedExport=[]))
    changed = plan_delivery(_sample(episodes=_episodes(ep2={"subtitles": "第二集字幕（替换）"}), failedExport=[]))
    assert changed["digests"][1] == original["digests"][1]
    assert changed["digests"][3] == original["digests"][3]
    assert changed["digests"][2] != original["digests"][2]
    assert changed["manifests"][0] == original["manifests"][0]
    assert changed["manifests"][2] == original["manifests"][2]
    assert changed["deliverables"][1] == original["deliverables"][1]
    assert changed["deliverables"][3] == original["deliverables"][3]


def test_portrait_and_landscape_profiles_are_decoded_independently_and_failures_preserve_history() -> None:
    portrait = plan_delivery(
        _sample(
            episodes=_episodes(),
            failedExport=[2],
            format="9:16",
            previousDeliveries=[{"episode": 1, "path": "old.mp4"}],
        )
    )
    landscape = plan_delivery(_sample(episodes=_episodes(), failedExport=[2], format="16:9"))
    assert portrait["profile"] == {"width": 1080, "height": 1920, "orientation": "portrait"}
    assert landscape["profile"] == {"width": 1920, "height": 1080, "orientation": "landscape"}
    assert portrait["ready"] == [1, 3]
    assert portrait["retry"] == [2]
    assert portrait["complete"] is False
    assert portrait["preservedEpisodes"] == [1, 3]
    assert portrait["preservedDeliveries"] == [{"episode": 1, "path": "old.mp4"}]
    assert portrait["historyPreserved"] is True
    assert portrait["failedEpisodesPreserved"] is True
    assert portrait["regenerateVideo"] is False
    assert portrait["retryRequiresVideo"] is False

    blocked_episode = plan_delivery(_sample(episodes=_episodes(ep3={"exportFailed": True}), failedExport=[2]))
    assert blocked_episode["ready"] == [1]
    assert blocked_episode["retry"] == [2, 3]
    assert blocked_episode["regenerateVideo"] is False


def test_missing_fields_duplicates_and_invalid_inputs_raise_without_mutation() -> None:
    original = _sample()
    before = copy.deepcopy(original)
    plan_delivery(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_episodes:
        plan_delivery({"failedExport": [], "format": "9:16"})
    assert missing_episodes.value.code == "missing_field"
    assert missing_episodes.value.path == "episodes"

    with pytest.raises(DirectorError) as missing_format:
        plan_delivery({"episodes": [1]})
    assert missing_format.value.code == "missing_field"
    assert missing_format.value.path == "format"

    with pytest.raises(DirectorError) as bad_format:
        plan_delivery(_sample(format="1:1"))
    assert bad_format.value.code == "invalid_format"
    assert bad_format.value.path == "format"
    assert bad_format.value.affected_ids == ["1:1"]

    with pytest.raises(DirectorError) as duplicate_episode:
        plan_delivery(_sample(episodes=[1, 2, 1], failedExport=[]))
    assert duplicate_episode.value.code == "duplicate_episode"
    assert duplicate_episode.value.path == "episodes[2]"
    assert duplicate_episode.value.affected_ids == [1]
    assert duplicate_episode.value.provider_calls == 0

    with pytest.raises(DirectorError) as duplicate_failed:
        plan_delivery(_sample(failedExport=[2, 2]))
    assert duplicate_failed.value.code == "duplicate_episode"
    assert duplicate_failed.value.path == "failedExport[1]"

    with pytest.raises(DirectorError) as unknown_failed:
        plan_delivery(_sample(failedExport=[9]))
    assert unknown_failed.value.code == "unknown_episode"
    assert unknown_failed.value.affected_ids == [9]

    with pytest.raises(DirectorError) as bad_media:
        plan_delivery(_sample(episodes=[{"episode": 1, "media": [{"kind": "video"}]}], failedExport=[]))
    assert bad_media.value.code == "missing_field"
    assert bad_media.value.path == "episodes[0].media[0].relativePath"

    with pytest.raises(DirectorError) as bad_stems:
        plan_delivery(_sample(episodes=[{"episode": 1, "stems": "all"}], failedExport=[]))
    assert bad_stems.value.code == "invalid_field"
    assert bad_stems.value.path == "episodes[0].stems"


def test_immutable_deterministic_and_new_object() -> None:
    original = _sample(episodes=_episodes(), failedExport=[2])
    before = copy.deepcopy(original)
    first = plan_delivery(original)
    second = plan_delivery(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True, ensure_ascii=False) == json.dumps(
        second, sort_keys=True, ensure_ascii=False
    )
    first["ready"].append(99)
    first["deliverables"][1].append("tampered")
    first["manifests"][0]["digest"] = "x"
    assert plan_delivery(original) == second
    assert original == before
