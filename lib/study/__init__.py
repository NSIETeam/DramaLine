"""STUDY-001 语料索引与单集对齐领域模型。

``lib.study`` 只承载纯业务规则：语料索引条目（:mod:`lib.study.index`）与单集
「转写 + 弹幕」时间对齐（:mod:`lib.study.align`）。全量语料不进仓，由部署方通过
外部可配置语料目录提供；本包不做文件写入、UI、网络与计费。
"""

SCHEMA_VERSION = 1


class StudyError(ValueError):
    """领域校验错误基类：携带对象 ID 与字段路径，便于定位坏数据。

    ``object_id`` 是出错对象的稳定 ID（条目 ID、段落 ID、弹幕 ID 或固定对象名），
    ``field_path`` 是出错字段的点 / 下标路径（如 ``coveredEpisodes[0]``）。
    """

    def __init__(self, message: str, *, object_id: str, field_path: str) -> None:
        super().__init__(f"{message} (objectId={object_id}, fieldPath={field_path})")
        self.message = message
        self.object_id = object_id
        self.field_path = field_path
