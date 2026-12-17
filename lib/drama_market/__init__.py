"""剧集市场领域规则（MKT-001）：榜单快照 schema、题材标签词表与字段映射模板。

三个子模块都是纯函数与内存对象，禁止文件写入、UI、网络和真实计费：

- ``snapshot``：快照校验、内容哈希幂等与剧×日轨迹记录模型；
- ``labels``：题材、人设、关系、情绪四类词表的版本模型与人工确认；
- ``mapping``：源列名到快照字段的映射与显式单位换算。

JSON 一律 UTF-8、camelCase、``schemaVersion: 1``、有限数值；枚举缺失信息用 ``unknown``，
可空引用用 ``null``。领域错误携带对象 ID 与字段路径，缺失信息不填零、不猜测。
"""


class DramaMarketError(Exception):
    """领域错误基类：携带出错对象的 ID 与字段路径，便于定位快照、词条或导入行。"""

    def __init__(self, message: str, *, object_id: str | int | None = None, field_path: str = "") -> None:
        self.object_id = object_id
        self.field_path = field_path
        super().__init__(f"{message}（object_id={object_id!r}，field_path={field_path!r}）")
