"""写作台领域模型：五层对象、camelCase 序列化与携带字段路径的领域错误。"""

import dataclasses

import pytest

from lib.writing.model import (
    SCHEMA_VERSION,
    Episode,
    ParseWarning,
    Project,
    Role,
    Scene,
    Segment,
    WritingError,
)


def _sample_project() -> Project:
    return Project(
        episodes=(
            Episode(
                episode_id="ep-001",
                display_number=1,
                title="启程",
                scenes=(
                    Scene(
                        scene_id="sc-001",
                        heading="1-1 街道 外 夜",
                        segments=(
                            Segment("sg-001", "dialogue", "走吧。", speaker_id="role-001", sound_type="画外音"),
                            Segment("sg-002", "narration", "夜色渐深。", label="旁白"),
                            Segment("sg-003", "action", "？？：谁在说话"),
                        ),
                    ),
                ),
            ),
        ),
        roles=(Role("role-001", "张三"),),
        warnings=(ParseWarning("uncertainSpeaker", "第1集.txt", 5, "？？：谁在说话", "action"),),
    )


class TestSerialization:
    def test_project_to_dict_matches_sample_envelope(self):
        data = _sample_project().to_dict()
        assert data == {
            "schemaVersion": 1,
            "episodes": [
                {
                    "episodeId": "ep-001",
                    "displayNumber": 1,
                    "title": "启程",
                    "scenes": [
                        {
                            "sceneId": "sc-001",
                            "heading": "1-1 街道 外 夜",
                            "segments": [
                                {
                                    "segmentId": "sg-001",
                                    "kind": "dialogue",
                                    "speakerId": "role-001",
                                    "soundType": "画外音",
                                    "text": "走吧。",
                                },
                                {
                                    "segmentId": "sg-002",
                                    "kind": "narration",
                                    "speakerId": None,
                                    "label": "旁白",
                                    "text": "夜色渐深。",
                                },
                                {"segmentId": "sg-003", "kind": "action", "speakerId": None, "text": "？？：谁在说话"},
                            ],
                        }
                    ],
                }
            ],
            "roles": [{"roleId": "role-001", "name": "张三"}],
            "warnings": [
                {
                    "code": "uncertainSpeaker",
                    "file": "第1集.txt",
                    "line": 5,
                    "text": "？？：谁在说话",
                    "fallback": "action",
                }
            ],
        }
        assert data["schemaVersion"] == SCHEMA_VERSION

    def test_dialogue_dict_keeps_nullable_sound_type(self):
        segment = Segment("sg-005", "dialogue", "等等！", speaker_id="role-002")
        assert segment.to_dict() == {
            "segmentId": "sg-005",
            "kind": "dialogue",
            "speakerId": "role-002",
            "soundType": None,
            "text": "等等！",
        }

    def test_narration_dict_carries_label(self):
        segment = Segment("sg-002", "narration", "夜色渐深。", label="旁白")
        assert segment.to_dict() == {
            "segmentId": "sg-002",
            "kind": "narration",
            "speakerId": None,
            "label": "旁白",
            "text": "夜色渐深。",
        }

    def test_action_dict_omits_label_and_sound_type(self):
        segment = Segment("sg-003", "action", "？？：谁在说话")
        assert segment.to_dict() == {
            "segmentId": "sg-003",
            "kind": "action",
            "speakerId": None,
            "text": "？？：谁在说话",
        }

    def test_dialogue_dict_carries_parenthetical_when_present(self):
        segment = Segment("sg-006", "dialogue", "别走。", speaker_id="role-001", parenthetical="愤怒")
        assert segment.to_dict()["parenthetical"] == "愤怒"

    def test_warning_dict_carries_byte_count_when_present(self):
        warning = ParseWarning("undecodableEncoding", "第1集.txt", 0, "", "skip", byte_count=17)
        assert warning.to_dict() == {
            "code": "undecodableEncoding",
            "file": "第1集.txt",
            "line": 0,
            "text": "",
            "fallback": "skip",
            "byteCount": 17,
        }


class TestValidation:
    def test_dialogue_requires_speaker(self):
        with pytest.raises(WritingError) as caught:
            Segment("sg-001", "dialogue", "台词无说话人")
        assert caught.value.object_id == "sg-001"
        assert caught.value.field_path == "speakerId"

    def test_narration_requires_label(self):
        with pytest.raises(WritingError) as caught:
            Segment("sg-001", "narration", "旁白缺标签")
        assert caught.value.object_id == "sg-001"
        assert caught.value.field_path == "label"

    def test_narration_forbids_speaker(self):
        with pytest.raises(WritingError) as caught:
            Segment("sg-001", "narration", "夜色渐深。", speaker_id="role-001", label="旁白")
        assert caught.value.field_path == "speakerId"

    def test_action_forbids_label(self):
        with pytest.raises(WritingError) as caught:
            Segment("sg-001", "action", "动作行", label="旁白")
        assert caught.value.field_path == "label"

    def test_unknown_kind_rejected(self):
        with pytest.raises(WritingError) as caught:
            Segment("sg-001", "monologue", "独白")
        assert caught.value.object_id == "sg-001"
        assert caught.value.field_path == "kind"

    def test_sound_type_must_be_known(self):
        with pytest.raises(WritingError) as caught:
            Segment("sg-001", "dialogue", "台词", speaker_id="role-001", sound_type="回声")
        assert caught.value.field_path == "soundType"

    def test_blank_role_name_rejected(self):
        with pytest.raises(WritingError) as caught:
            Role("role-001", "   ")
        assert caught.value.object_id == "role-001"
        assert caught.value.field_path == "name"

    def test_blank_segment_id_rejected(self):
        with pytest.raises(WritingError) as caught:
            Segment("", "action", "动作行")
        assert caught.value.field_path == "segmentId"

    @pytest.mark.parametrize("value", [-1, 1.5, True])
    def test_display_number_must_be_finite_non_negative_integer(self, value):
        with pytest.raises(WritingError) as caught:
            Episode("ep-001", value, "启程")
        assert caught.value.object_id == "ep-001"
        assert caught.value.field_path == "displayNumber"

    def test_display_number_allows_null(self):
        assert Episode("ep-001", None, None).display_number is None

    def test_duplicate_segment_ids_rejected(self):
        scene = Scene(
            "sc-001",
            None,
            (
                Segment("sg-001", "action", "一"),
                Segment("sg-001", "action", "二"),
            ),
        )
        with pytest.raises(WritingError) as caught:
            Project(episodes=(Episode("ep-001", 1, None, (scene,)),))
        assert caught.value.object_id == "sg-001"
        assert caught.value.field_path == "segments.segmentId"

    def test_unknown_speaker_reference_rejected(self):
        scene = Scene("sc-001", None, (Segment("sg-001", "dialogue", "台词", speaker_id="role-404"),))
        with pytest.raises(WritingError) as caught:
            Project(episodes=(Episode("ep-001", 1, None, (scene,)),))
        assert caught.value.object_id == "sg-001"
        assert caught.value.field_path == "segments.speakerId"

    def test_schema_version_mismatch_rejected(self):
        with pytest.raises(WritingError) as caught:
            Project(schema_version=2)
        assert caught.value.field_path == "schemaVersion"


class TestImmutability:
    def test_segment_is_frozen(self):
        segment = Segment("sg-001", "action", "动作行")
        with pytest.raises(dataclasses.FrozenInstanceError):
            segment.text = "改写"

    def test_nested_sequences_are_immutable_tuples(self):
        project = _sample_project()
        assert isinstance(project.episodes, tuple)
        assert isinstance(project.episodes[0].scenes, tuple)
        assert isinstance(project.episodes[0].scenes[0].segments, tuple)
