"""剧本写作台领域：五层模型、导入解析与版本快照。

公开出口（WRT-001）：``parse_paths(files)`` 解析为项目脚本对象，
``snapshot(script)`` 生成版本快照，``diff(a, b)`` 按稳定 ID 对齐逐段差异。
"""

from lib.writing.model import (
    SCHEMA_VERSION,
    SEGMENT_KINDS,
    SOUND_TYPES,
    Episode,
    ParseWarning,
    Project,
    Role,
    Scene,
    Segment,
    WritingError,
)
from lib.writing.parse import NON_SPEAKER_LABELS, chinese_number, parse_paths
from lib.writing.versioning import DiffEntry, DiffResult, Snapshot, diff, snapshot

__all__ = [
    "NON_SPEAKER_LABELS",
    "SCHEMA_VERSION",
    "SEGMENT_KINDS",
    "SOUND_TYPES",
    "DiffEntry",
    "DiffResult",
    "Episode",
    "ParseWarning",
    "Project",
    "Role",
    "Scene",
    "Segment",
    "Snapshot",
    "WritingError",
    "chinese_number",
    "diff",
    "parse_paths",
    "snapshot",
]
