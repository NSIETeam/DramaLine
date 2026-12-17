"""STUDY-001 单集对齐模型：30 秒窗口、弹幕峰值段、unknown 说话人与可信度口径。"""

import copy

import pytest

from lib.study.align import PEAK_DANMAKU_THRESHOLD, WINDOW_MS, AlignError, align_episode

SAMPLE_INPUT = {
    "dialogue": [
        {
            "segmentId": "seg-1",
            "speaker": "林晚",
            "startMs": 0,
            "endMs": 4200,
            "text": "你还是来了。",
            "confidence": "confirmed",
        }
    ],
    "danmaku": [
        {
            "danmakuId": "dm-1",
            "text": "名场面",
            "offsetMs": 1500,
        }
    ],
    "windowMs": 30000,
}

SAMPLE_EXPECTED_WINDOW = {
    "windowIndex": 0,
    "startMs": 0,
    "endMs": 30000,
    "danmakuCount": 1,
    "isPeak": False,
}


def _danmaku_batch(prefix: str, start_ms: int, count: int) -> list[dict]:
    return [
        {"danmakuId": f"{prefix}-{index}", "text": "名场面", "offsetMs": start_ms + index * 100}
        for index in range(count)
    ]


class TestAlignEpisodeSample:
    def test_matches_the_ticket_sample_expected(self) -> None:
        result = align_episode(SAMPLE_INPUT)
        assert result["windows"] == [SAMPLE_EXPECTED_WINDOW]
        assert result["peakCount"] == 0

    def test_expected_window_field_types(self) -> None:
        result = align_episode(SAMPLE_INPUT)
        window = result["windows"][0]
        assert isinstance(window["windowIndex"], int)
        assert isinstance(window["startMs"], int)
        assert isinstance(window["endMs"], int)
        assert isinstance(window["danmakuCount"], int)
        assert isinstance(window["isPeak"], bool)
        assert window["isPeak"] is False
        assert isinstance(result["peakCount"], int)
        assert result["schemaVersion"] == 1

    def test_result_carries_confidence_and_context_ref(self) -> None:
        segment = align_episode(SAMPLE_INPUT)["segments"][0]
        assert segment["confidence"] == "confirmed"
        assert segment["contextRef"] is None
        assert segment["speaker"] == "林晚"


class TestFixedWindowAndThreshold:
    def test_window_is_the_fixed_thirty_second_window(self) -> None:
        assert WINDOW_MS == 30000

    @pytest.mark.parametrize("bad", [None, 15000, 60000, "30000", 30000.0, True])
    def test_window_ms_must_declare_the_thirty_second_window(self, bad: object) -> None:
        payload = {**SAMPLE_INPUT, "windowMs": bad}
        with pytest.raises(AlignError) as exc_info:
            align_episode(payload)
        assert exc_info.value.field_path == "windowMs"

    def test_peak_threshold_is_ten_danmaku_in_one_window(self) -> None:
        assert PEAK_DANMAKU_THRESHOLD == 10
        payload = {**SAMPLE_INPUT, "danmaku": _danmaku_batch("dm", 1500, 10)}
        result = align_episode(payload)
        assert result["windows"][0]["danmakuCount"] == 10
        assert result["windows"][0]["isPeak"] is True
        assert result["peakCount"] == 1

    def test_nine_danmaku_stays_below_the_peak_threshold(self) -> None:
        payload = {**SAMPLE_INPUT, "danmaku": _danmaku_batch("dm", 1500, 9)}
        result = align_episode(payload)
        assert result["windows"][0]["danmakuCount"] == 9
        assert result["windows"][0]["isPeak"] is False
        assert result["peakCount"] == 0


class TestPeakSegments:
    def test_consecutive_peak_windows_merge_into_one_segment(self) -> None:
        payload = {
            **SAMPLE_INPUT,
            "dialogue": [],
            "danmaku": _danmaku_batch("dm-a", 0, 10) + _danmaku_batch("dm-b", 30000, 10),
        }
        result = align_episode(payload)
        assert [window["isPeak"] for window in result["windows"]] == [True, True]
        assert result["peakCount"] == 1
        assert result["peaks"] == [{"peakIndex": 0, "startMs": 0, "endMs": 60000, "windowIndexes": [0, 1]}]

    def test_separate_peak_runs_are_counted_separately(self) -> None:
        payload = {
            **SAMPLE_INPUT,
            "dialogue": [],
            "danmaku": _danmaku_batch("dm-a", 0, 10) + _danmaku_batch("dm-b", 60000, 10),
        }
        result = align_episode(payload)
        assert result["peakCount"] == 2
        assert result["peaks"] == [
            {"peakIndex": 0, "startMs": 0, "endMs": 30000, "windowIndexes": [0]},
            {"peakIndex": 1, "startMs": 60000, "endMs": 90000, "windowIndexes": [2]},
        ]

    def test_peak_segment_bounds_snap_to_window_edges(self) -> None:
        payload = {**SAMPLE_INPUT, "dialogue": [], "danmaku": _danmaku_batch("dm", 25000, 10)}
        result = align_episode(payload)
        assert result["peaks"][0]["startMs"] == 0
        assert result["peaks"][0]["endMs"] == 30000
        assert result["peaks"][0]["windowIndexes"] == [0]


class TestWindowGrid:
    def test_windows_are_left_closed_right_open(self) -> None:
        payload = {
            **SAMPLE_INPUT,
            "dialogue": [],
            "danmaku": [{"danmakuId": "dm-1", "text": "卡点", "offsetMs": 30000}],
        }
        result = align_episode(payload)
        assert [window["danmakuCount"] for window in result["windows"]] == [0, 1]

    def test_dialogue_extent_extends_the_window_grid(self) -> None:
        payload = {
            "dialogue": [
                {
                    "segmentId": "seg-1",
                    "speaker": "林晚",
                    "startMs": 25000,
                    "endMs": 35000,
                    "text": "走吧。",
                    "confidence": "inferred",
                }
            ],
            "danmaku": [{"danmakuId": "dm-1", "text": "名场面", "offsetMs": 45000}],
            "windowMs": 30000,
        }
        result = align_episode(payload)
        assert len(result["windows"]) == 2
        assert result["windows"][1]["startMs"] == 30000
        assert result["windows"][1]["endMs"] == 60000
        assert result["windows"][1]["danmakuCount"] == 1

    def test_no_content_at_all_yields_no_windows(self) -> None:
        result = align_episode({"dialogue": [], "danmaku": [], "windowMs": 30000})
        assert result["windows"] == []
        assert result["peakCount"] == 0
        assert result["danmakuMissing"] is True


class TestMissingDanmakuKeepsMissing:
    def test_empty_danmaku_counts_zero_and_marks_missing(self) -> None:
        result = align_episode({**SAMPLE_INPUT, "danmaku": []})
        assert result["windows"] == [
            {"windowIndex": 0, "startMs": 0, "endMs": 30000, "danmakuCount": 0, "isPeak": False}
        ]
        assert result["danmakuMissing"] is True
        assert result["danmakuCount"] == 0
        assert result["peaks"] == []
        assert result["peakCount"] == 0

    def test_absent_danmaku_degrades_like_empty(self) -> None:
        payload = {"dialogue": SAMPLE_INPUT["dialogue"], "windowMs": 30000}
        result = align_episode(payload)
        assert result["danmakuMissing"] is True
        assert result["windows"][0]["danmakuCount"] == 0

    def test_present_danmaku_reports_not_missing(self) -> None:
        result = align_episode(SAMPLE_INPUT)
        assert result["danmakuMissing"] is False
        assert result["danmakuCount"] == 1


class TestSpeakersAndConfidence:
    def test_unknown_speaker_is_kept_unknown_without_guessing(self) -> None:
        payload = {
            "dialogue": [{"segmentId": "seg-1", "startMs": 0, "endMs": 4200, "text": "……", "confidence": "confirmed"}],
            "danmaku": [],
            "windowMs": 30000,
        }
        segment = align_episode(payload)["segments"][0]
        assert segment["speaker"] == "unknown"
        assert segment["contextRef"] is None

    def test_explicit_unknown_speaker_and_null_context_stay_as_recorded(self) -> None:
        payload = {
            "dialogue": [
                {
                    "segmentId": "seg-1",
                    "speaker": "unknown",
                    "startMs": 0,
                    "endMs": 4200,
                    "text": "……",
                    "confidence": "unknown",
                    "contextRef": "corpus-0142",
                }
            ],
            "danmaku": [],
            "windowMs": 30000,
        }
        segment = align_episode(payload)["segments"][0]
        assert segment["speaker"] == "unknown"
        assert segment["confidence"] == "unknown"
        assert segment["contextRef"] == "corpus-0142"

    @pytest.mark.parametrize("confidence", ["confirmed", "inferred", "unknown"])
    def test_confidence_enum_values_pass_through(self, confidence: str) -> None:
        payload = {
            "dialogue": [
                {
                    "segmentId": "seg-1",
                    "speaker": "林晚",
                    "startMs": 0,
                    "endMs": 100,
                    "text": "嗯。",
                    "confidence": confidence,
                }
            ],
            "danmaku": [],
            "windowMs": 30000,
        }
        assert align_episode(payload)["segments"][0]["confidence"] == confidence


class TestFieldErrorsCarryObjectIdAndPath:
    @pytest.mark.parametrize(
        ("patch", "field_path"),
        [
            ({"segmentId": ""}, "dialogue[0].segmentId"),
            ({"speaker": 7}, "dialogue[0].speaker"),
            ({"startMs": -1}, "dialogue[0].startMs"),
            ({"startMs": 0.5}, "dialogue[0].startMs"),
            ({"endMs": "4200"}, "dialogue[0].endMs"),
            ({"text": ""}, "dialogue[0].text"),
            ({"confidence": "maybe"}, "dialogue[0].confidence"),
            ({"contextRef": 7}, "dialogue[0].contextRef"),
        ],
    )
    def test_invalid_dialogue_fields_report_field_path(self, patch: dict, field_path: str) -> None:
        segment = {**SAMPLE_INPUT["dialogue"][0], **patch}
        with pytest.raises(AlignError) as exc_info:
            align_episode({**SAMPLE_INPUT, "dialogue": [segment]})
        assert exc_info.value.field_path == field_path

    def test_invalid_object_id_falls_back_to_unknown(self) -> None:
        segment = {**SAMPLE_INPUT["dialogue"][0], "segmentId": ""}
        with pytest.raises(AlignError) as exc_info:
            align_episode({**SAMPLE_INPUT, "dialogue": [segment]})
        assert exc_info.value.object_id == "unknown"

    def test_end_before_start_is_rejected(self) -> None:
        segment = {**SAMPLE_INPUT["dialogue"][0], "startMs": 4200, "endMs": 4100}
        with pytest.raises(AlignError) as exc_info:
            align_episode({**SAMPLE_INPUT, "dialogue": [segment]})
        assert exc_info.value.object_id == "seg-1"
        assert exc_info.value.field_path == "dialogue[0].endMs"

    def test_duplicate_segment_ids_are_rejected(self) -> None:
        second = {**SAMPLE_INPUT["dialogue"][0], "text": "另一句。"}
        with pytest.raises(AlignError) as exc_info:
            align_episode({**SAMPLE_INPUT, "dialogue": [SAMPLE_INPUT["dialogue"][0], second]})
        assert exc_info.value.object_id == "seg-1"
        assert exc_info.value.field_path == "dialogue[1].segmentId"

    @pytest.mark.parametrize(
        ("patch", "field_path"),
        [
            ({"danmakuId": ""}, "danmaku[0].danmakuId"),
            ({"text": ""}, "danmaku[0].text"),
            ({"offsetMs": -5}, "danmaku[0].offsetMs"),
            ({"offsetMs": 1.5}, "danmaku[0].offsetMs"),
        ],
    )
    def test_invalid_danmaku_fields_report_field_path(self, patch: dict, field_path: str) -> None:
        item = {**SAMPLE_INPUT["danmaku"][0], **patch}
        with pytest.raises(AlignError) as exc_info:
            align_episode({**SAMPLE_INPUT, "danmaku": [item]})
        assert exc_info.value.field_path == field_path

    def test_duplicate_danmaku_ids_are_rejected(self) -> None:
        second = {**SAMPLE_INPUT["danmaku"][0], "offsetMs": 2500}
        with pytest.raises(AlignError) as exc_info:
            align_episode({**SAMPLE_INPUT, "danmaku": [SAMPLE_INPUT["danmaku"][0], second]})
        assert exc_info.value.object_id == "dm-1"
        assert exc_info.value.field_path == "danmaku[1].danmakuId"

    @pytest.mark.parametrize(
        ("payload", "field_path"),
        [
            ({"dialogue": {}, "danmaku": [], "windowMs": 30000}, "dialogue"),
            ({"dialogue": ["seg"], "danmaku": [], "windowMs": 30000}, "dialogue[0]"),
            ({"dialogue": [], "danmaku": {}, "windowMs": 30000}, "danmaku"),
            ({"dialogue": [], "danmaku": [1], "windowMs": 30000}, "danmaku[0]"),
            ({"dialogue": [], "danmaku": [], "windowMs": 30000, "schemaVersion": 2}, "schemaVersion"),
        ],
    )
    def test_structural_errors_report_field_path(self, payload: dict, field_path: str) -> None:
        with pytest.raises(AlignError) as exc_info:
            align_episode(payload)
        assert exc_info.value.field_path == field_path

    def test_non_object_payload_is_rejected(self) -> None:
        with pytest.raises(AlignError) as exc_info:
            align_episode(["dialogue"])
        assert exc_info.value.field_path == "payload"


class TestPurityAndStability:
    def test_aligning_never_mutates_the_payload(self) -> None:
        payload = copy.deepcopy(SAMPLE_INPUT)
        before = copy.deepcopy(payload)
        align_episode(payload)
        assert payload == before

    def test_repeated_alignment_is_stable_and_returns_new_objects(self) -> None:
        first = align_episode(SAMPLE_INPUT)
        second = align_episode(SAMPLE_INPUT)
        assert first == second
        assert first is not second
        assert first["windows"] is not second["windows"]
        assert first["segments"][0] is not SAMPLE_INPUT["dialogue"][0]

    def test_unknown_segment_fields_are_preserved(self) -> None:
        payload = {
            "dialogue": [{**SAMPLE_INPUT["dialogue"][0], "note": "脱敏样例"}],
            "danmaku": [{**SAMPLE_INPUT["danmaku"][0], "color": "#fff"}],
            "windowMs": 30000,
        }
        result = align_episode(payload)
        assert result["segments"][0]["note"] == "脱敏样例"
