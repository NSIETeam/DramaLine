"""版本快照与差异：快照可 diff、稳定 ID 不随重编号变化、纯重排以 order 伪字段呈现。"""

import dataclasses
import json

from lib.writing.model import Episode, ParseWarning, Project, Role, Scene, Segment
from lib.writing.versioning import diff, snapshot


def _project() -> Project:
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


def _with_segments(project: Project, segments: tuple[Segment, ...]) -> Project:
    episode = project.episodes[0]
    scene = dataclasses.replace(episode.scenes[0], segments=segments)
    return dataclasses.replace(project, episodes=(dataclasses.replace(episode, scenes=(scene,)),))


def _entries(result) -> list[dict]:
    return [entry.to_dict() for entry in result.entries]


class TestSnapshot:
    def test_snapshot_is_new_object_with_stable_digest(self):
        project = _project()
        first = snapshot(project)
        second = snapshot(project)
        assert first.digest == second.digest
        assert first.episodes is not project.episodes
        assert first.episodes[0] is not project.episodes[0]
        assert first.episodes[0].scenes[0].segments == project.episodes[0].scenes[0].segments

    def test_snapshot_preserves_original_sentences_and_order(self):
        project = _project()
        data = snapshot(project).to_dict()
        assert data["schemaVersion"] == 1
        assert data["digest"] == snapshot(project).digest
        assert [segment["text"] for segment in data["episodes"][0]["scenes"][0]["segments"]] == [
            "走吧。",
            "夜色渐深。",
            "？？：谁在说话",
        ]
        assert data["roles"] == [{"roleId": "role-001", "name": "张三"}]

    def test_snapshot_digest_tracks_content(self):
        project = _project()
        changed = _with_segments(
            project,
            (
                Segment("sg-001", "dialogue", "走吧。", speaker_id="role-001", sound_type="画外音"),
                Segment("sg-002", "narration", "夜色更深了。", label="旁白"),
                Segment("sg-003", "action", "？？：谁在说话"),
            ),
        )
        assert snapshot(project).digest != snapshot(changed).digest

    def test_snapshot_payload_is_json_serializable(self):
        encoded = json.dumps(snapshot(_project()).to_dict(), ensure_ascii=False)
        assert '"schemaVersion": 1' in encoded


class TestDiff:
    def test_identical_snapshots_produce_empty_diff(self):
        project = _project()
        assert diff(project, project).entries == ()
        assert diff(snapshot(project), snapshot(project)).entries == ()
        assert _entries(diff(project, snapshot(project))) == []

    def test_diff_is_repeatable(self):
        a = snapshot(_project())
        tail = _project().episodes[0].scenes[0].segments[1:]
        b = snapshot(_with_segments(_project(), (_segment_with_text("走！"), *tail)))
        assert _entries(diff(a, b)) == _entries(diff(a, b))

    def test_display_number_change_keeps_stable_ids(self):
        project = _project()
        renumbered = dataclasses.replace(
            project,
            episodes=(dataclasses.replace(project.episodes[0], display_number=2),),
        )
        entries = _entries(diff(project, renumbered))
        assert entries == [
            {
                "level": "episode",
                "objectId": "ep-001",
                "status": "changed",
                "changes": {"displayNumber": {"from": 1, "to": 2}},
            }
        ]
        assert all(not entry["objectId"].startswith(("sg-", "sc-", "role-")) for entry in entries)

    def test_segment_text_change_locates_stable_id(self):
        project = _project()
        segments = project.episodes[0].scenes[0].segments
        edited = _with_segments(
            project,
            (segments[0], dataclasses.replace(segments[1], text="夜色更深了。"), segments[2]),
        )
        assert _entries(diff(project, edited)) == [
            {
                "level": "segment",
                "objectId": "sg-002",
                "status": "changed",
                "changes": {"text": {"from": "夜色渐深。", "to": "夜色更深了。"}},
            }
        ]

    def test_added_and_removed_segments_align_by_id_not_position(self):
        project = _project()
        segments = project.episodes[0].scenes[0].segments
        variant = _with_segments(
            project,
            (segments[0], segments[2], Segment("sg-004", "dialogue", "再见。", speaker_id="role-001")),
        )
        entries = _entries(diff(project, variant))
        assert [entry["objectId"] for entry in entries] == ["sg-004", "sg-002"]
        assert entries[0]["status"] == "added"
        assert entries[0]["changes"]["text"] == {"from": None, "to": "再见。"}
        assert entries[1]["status"] == "removed"
        assert entries[1]["changes"]["text"] == {"from": "夜色渐深。", "to": None}

    def test_pure_reorder_reports_order_field(self):
        project = _project()
        segments = project.episodes[0].scenes[0].segments
        swapped = _with_segments(project, (segments[1], segments[0], segments[2]))
        entries = _entries(diff(project, swapped))
        assert entries == [
            {
                "level": "segment",
                "objectId": "sg-002",
                "status": "changed",
                "changes": {"order": {"from": 1, "to": 0}},
            },
            {
                "level": "segment",
                "objectId": "sg-001",
                "status": "changed",
                "changes": {"order": {"from": 0, "to": 1}},
            },
        ]

    def test_diff_result_is_json_serializable(self):
        project = _project()
        other = dataclasses.replace(project, roles=(Role("role-001", "张三"), Role("role-002", "齐安")))
        encoded = json.dumps(diff(project, other).to_dict(), ensure_ascii=False)
        assert '"objectId": "role-002"' in encoded
        assert '"status": "added"' in encoded

    def test_scene_heading_change_is_scene_level_entry(self):
        project = _project()
        episode = project.episodes[0]
        scene = dataclasses.replace(episode.scenes[0], heading="1-2 车站 内 日")
        renamed = dataclasses.replace(project, episodes=(dataclasses.replace(episode, scenes=(scene,)),))
        assert _entries(diff(project, renamed)) == [
            {
                "level": "scene",
                "objectId": "sc-001",
                "status": "changed",
                "changes": {"heading": {"from": "1-1 街道 外 夜", "to": "1-2 车站 内 日"}},
            }
        ]


def _segment_with_text(text: str) -> Segment:
    return Segment("sg-001", "dialogue", text, speaker_id="role-001", sound_type="画外音")
