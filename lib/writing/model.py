"""写作台领域模型：项目、集、场、段、角色五层对象。

约定（见 CONTRACTS.md 与 WRT-001 第 4 节）：

- JSON 载荷 camelCase、外层信封 ``schemaVersion: 1``、数值有限、缺失枚举信息用 ``unknown``、可空引用用 ``null``；
- 稳定 ID（ep-/sc-/sg-/role-）与展示序号（displayNumber）分离，序号仅用于展示，重编号不改变 ID；
- 领域错误 :class:`WritingError` 携带对象 ID 与字段路径，便于定位到具体对象的具体字段。
"""

from dataclasses import dataclass
from typing import Any

SCHEMA_VERSION = 1

SEGMENT_KINDS: tuple[str, ...] = ("dialogue", "narration", "action", "unknown")
SOUND_TYPES: tuple[str, ...] = ("画外音",)


class WritingError(ValueError):
    """领域错误：携带对象 ID 与字段路径。"""

    def __init__(self, message: str, *, object_id: str | None = None, field_path: str | None = None) -> None:
        super().__init__(message)
        self.object_id = object_id
        self.field_path = field_path


def _require_non_blank(value: object, field_path: str, object_id: str | None) -> str:
    if not isinstance(value, str) or not value.strip():
        raise WritingError(f"{field_path} must be a non-blank string", object_id=object_id, field_path=field_path)
    return value


def _require_str(value: object, field_path: str, object_id: str | None) -> str:
    if not isinstance(value, str):
        raise WritingError(f"{field_path} must be a string", object_id=object_id, field_path=field_path)
    return value


def _require_optional_str(value: object, field_path: str, object_id: str | None) -> str | None:
    if value is None:
        return None
    return _require_non_blank(value, field_path, object_id)


def _require_non_negative_int(value: object, field_path: str, object_id: str | None) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise WritingError(f"{field_path} must be a non-negative integer", object_id=object_id, field_path=field_path)
    return value


def _require_optional_non_negative_int(value: object, field_path: str, object_id: str | None) -> int | None:
    if value is None:
        return None
    return _require_non_negative_int(value, field_path, object_id)


def _require_display_number(value: object, field_path: str, object_id: str | None) -> int | None:
    """展示序号必须是有限非负整数或 null；bool 与浮点一律拒绝。"""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise WritingError(
            f"{field_path} must be a finite non-negative integer or null", object_id=object_id, field_path=field_path
        )
    return value


@dataclass(frozen=True)
class Role:
    """角色：稳定 ID 与名字；说话人按名字首次出现归并。"""

    role_id: str
    name: str

    def __post_init__(self) -> None:
        _require_non_blank(self.role_id, "roleId", self.role_id)
        _require_non_blank(self.name, "name", self.role_id)

    def to_dict(self) -> dict[str, Any]:
        return {"roleId": self.role_id, "name": self.name}


@dataclass(frozen=True)
class Segment:
    """段落：dialogue / narration / action / unknown 四类，原文逐字保留。

    - ``dialogue``：说话人行，必带 ``speaker_id`` 与可空 ``sound_type``；括号注释拆入
      ``sound_type``（V.O. 等）与 ``parenthetical``（其余表演提示）。
    - ``narration``：非说话人标签行（旁白 / 画外音 / 音效等），``label`` 保留标签原文。
    - ``action``：动作行与不确定行的兜底，整行原文保留在 ``text``。
    - ``unknown``：场头不完整等无法归类的行，整行原文保留，等待人工判定。
    """

    segment_id: str
    kind: str
    text: str
    speaker_id: str | None = None
    sound_type: str | None = None
    label: str | None = None
    parenthetical: str | None = None

    def __post_init__(self) -> None:
        _require_non_blank(self.segment_id, "segmentId", self.segment_id)
        if self.kind not in SEGMENT_KINDS:
            raise WritingError(f"kind must be one of {SEGMENT_KINDS}", object_id=self.segment_id, field_path="kind")
        _require_str(self.text, "text", self.segment_id)
        if self.kind == "dialogue":
            _require_non_blank(self.speaker_id, "speakerId", self.segment_id)
            if self.label is not None:
                raise WritingError(
                    "label is reserved for non-speaker segments", object_id=self.segment_id, field_path="label"
                )
        else:
            if self.speaker_id is not None:
                raise WritingError(
                    "speakerId must be null outside dialogue", object_id=self.segment_id, field_path="speakerId"
                )
            if self.sound_type is not None:
                raise WritingError(
                    "soundType is reserved for dialogue", object_id=self.segment_id, field_path="soundType"
                )
        if self.kind == "narration":
            _require_non_blank(self.label, "label", self.segment_id)
        elif self.label is not None:
            raise WritingError("label is reserved for narration", object_id=self.segment_id, field_path="label")
        if self.kind not in ("dialogue", "narration") and self.parenthetical is not None:
            raise WritingError(
                "parenthetical is reserved for dialogue and narration",
                object_id=self.segment_id,
                field_path="parenthetical",
            )
        if self.sound_type is not None and self.sound_type not in SOUND_TYPES:
            raise WritingError(
                f"soundType must be one of {SOUND_TYPES} or null", object_id=self.segment_id, field_path="soundType"
            )

    def to_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {"segmentId": self.segment_id, "kind": self.kind, "speakerId": self.speaker_id}
        if self.kind == "dialogue":
            data["soundType"] = self.sound_type
            if self.parenthetical is not None:
                data["parenthetical"] = self.parenthetical
        elif self.kind == "narration":
            data["label"] = self.label
            if self.parenthetical is not None:
                data["parenthetical"] = self.parenthetical
        data["text"] = self.text
        return data


@dataclass(frozen=True)
class Scene:
    """场：场头原文 + 有序段落。无场头内容归入 ``heading=None`` 的隐式场。"""

    scene_id: str
    heading: str | None
    segments: tuple[Segment, ...] = ()

    def __post_init__(self) -> None:
        _require_non_blank(self.scene_id, "sceneId", self.scene_id)
        object.__setattr__(self, "heading", _require_optional_str(self.heading, "heading", self.scene_id))
        object.__setattr__(self, "segments", tuple(self.segments))

    def to_dict(self) -> dict[str, Any]:
        return {
            "sceneId": self.scene_id,
            "heading": self.heading,
            "segments": [item.to_dict() for item in self.segments],
        }


@dataclass(frozen=True)
class Episode:
    """集：稳定 ID、展示序号、标题与有序场。"""

    episode_id: str
    display_number: int | None
    title: str | None
    scenes: tuple[Scene, ...] = ()

    def __post_init__(self) -> None:
        _require_non_blank(self.episode_id, "episodeId", self.episode_id)
        object.__setattr__(
            self,
            "display_number",
            _require_display_number(self.display_number, "displayNumber", self.episode_id),
        )
        object.__setattr__(self, "title", _require_optional_str(self.title, "title", self.episode_id))
        object.__setattr__(self, "scenes", tuple(self.scenes))

    def to_dict(self) -> dict[str, Any]:
        return {
            "episodeId": self.episode_id,
            "displayNumber": self.display_number,
            "title": self.title,
            "scenes": [item.to_dict() for item in self.scenes],
        }


@dataclass(frozen=True)
class ParseWarning:
    """解析告警：不确定行不静默猜测，保留原文并给出兜底策略。

    ``fallback`` 记录实际采用的兜底（``action`` / ``unknown`` / ``skip``），
    ``byte_count`` 用于编码都解不出时保留原始字节计数。
    """

    code: str
    file: str
    line: int
    text: str
    fallback: str
    byte_count: int | None = None

    def __post_init__(self) -> None:
        _require_non_blank(self.code, "code", self.file)
        _require_non_blank(self.file, "file", self.file)
        _require_non_negative_int(self.line, "line", self.file)
        _require_str(self.text, "text", self.file)
        _require_non_blank(self.fallback, "fallback", self.file)
        _require_optional_non_negative_int(self.byte_count, "byteCount", self.file)

    def to_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "code": self.code,
            "file": self.file,
            "line": self.line,
            "text": self.text,
            "fallback": self.fallback,
        }
        if self.byte_count is not None:
            data["byteCount"] = self.byte_count
        return data


@dataclass(frozen=True)
class Project:
    """项目脚本对象：集 + 角色 + 告警；内部 ID 全局唯一，dialogue 的说话人必须能对上角色。"""

    episodes: tuple[Episode, ...] = ()
    roles: tuple[Role, ...] = ()
    warnings: tuple[ParseWarning, ...] = ()
    schema_version: int = SCHEMA_VERSION

    def __post_init__(self) -> None:
        if self.schema_version != SCHEMA_VERSION:
            raise WritingError(f"schemaVersion must be {SCHEMA_VERSION}", field_path="schemaVersion")
        object.__setattr__(self, "episodes", tuple(self.episodes))
        object.__setattr__(self, "roles", tuple(self.roles))
        object.__setattr__(self, "warnings", tuple(self.warnings))
        self._check_unique_ids()
        self._check_speaker_references()

    def _check_unique_ids(self) -> None:
        seen: dict[str, str] = {}
        for level, id_field, values in (
            ("episodes", "episodeId", [item.episode_id for item in self.episodes]),
            ("roles", "roleId", [item.role_id for item in self.roles]),
        ):
            for object_id in values:
                key = f"{level}:{object_id}"
                if key in seen:
                    raise WritingError(
                        f"duplicate {id_field}: {object_id}", object_id=object_id, field_path=f"{level}.{id_field}"
                    )
                seen[key] = object_id
        scene_ids: set[str] = set()
        segment_ids: set[str] = set()
        for episode in self.episodes:
            for scene in episode.scenes:
                if scene.scene_id in scene_ids:
                    raise WritingError(
                        f"duplicate sceneId: {scene.scene_id}", object_id=scene.scene_id, field_path="scenes.sceneId"
                    )
                scene_ids.add(scene.scene_id)
                for segment in scene.segments:
                    if segment.segment_id in segment_ids:
                        raise WritingError(
                            f"duplicate segmentId: {segment.segment_id}",
                            object_id=segment.segment_id,
                            field_path="segments.segmentId",
                        )
                    segment_ids.add(segment.segment_id)

    def _check_speaker_references(self) -> None:
        role_ids = {role.role_id for role in self.roles}
        for episode in self.episodes:
            for scene in episode.scenes:
                for segment in scene.segments:
                    if segment.speaker_id is not None and segment.speaker_id not in role_ids:
                        raise WritingError(
                            f"unknown speakerId: {segment.speaker_id}",
                            object_id=segment.segment_id,
                            field_path="segments.speakerId",
                        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "schemaVersion": self.schema_version,
            "episodes": [item.to_dict() for item in self.episodes],
            "roles": [item.to_dict() for item in self.roles],
            "warnings": [item.to_dict() for item in self.warnings],
        }
