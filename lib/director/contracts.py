"""导演扩展 v1 的命令信封、分区快照与错误契约。

本模块只提供纯数据结构和校验工具，不读写磁盘、不访问网络。
"""

import copy
import hashlib
import json
import math
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

SCHEMA_VERSION = 1

_REQUEST_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
_ACTION = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
_BASIS_KEY = re.compile(r"^[a-z][a-z0-9_]{0,63}(?:/[A-Za-z0-9][A-Za-z0-9._:-]{0,127})?$")
_DIGEST = re.compile(r"^[0-9a-f]{64}$")

COMMAND_KEYS = frozenset({"schemaVersion", "requestId", "expectedRevision", "action", "episode", "basis", "payload"})
_REQUIRED_COMMAND_KEYS = frozenset({"schemaVersion", "requestId", "expectedRevision", "action", "payload"})


class DirectorError(Exception):
    """携带稳定错误码、字段路径与修订上下文的领域错误。"""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        status: int = 422,
        section: str | None = None,
        current_revision: int | None = None,
        affected_ids: list[str] | None = None,
        path: str | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.section = section
        self.current_revision = current_revision
        self.affected_ids = list(affected_ids or [])
        self.path = path

    def to_detail(self) -> dict[str, Any]:
        detail: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.section is not None:
            detail["section"] = self.section
        if self.current_revision is not None:
            detail["currentRevision"] = self.current_revision
        if self.affected_ids:
            detail["affectedIds"] = list(self.affected_ids)
        if self.path is not None:
            detail["path"] = self.path
        return detail

    def to_response(self) -> dict[str, Any]:
        return {"detail": self.to_detail()}


def validate_json(value: Any, *, path: str = "$") -> None:
    """递归校验 JSON 值：仅接受对象、数组、字符串、有限数值、布尔与 null。"""
    if value is None or isinstance(value, (bool, str)):
        return
    if isinstance(value, int):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise DirectorError("invalid_json", "数值必须有限", path=path)
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            validate_json(item, path=f"{path}[{index}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise DirectorError("invalid_json", "对象键必须是字符串", path=f"{path}.<key>")
            validate_json(item, path=f"{path}.{key}")
        return
    raise DirectorError("invalid_json", f"不支持的 JSON 类型：{type(value).__name__}", path=path)


def clone_json(value: Any, *, path: str = "$") -> Any:
    """校验后返回与输入无共享引用的深拷贝。"""
    validate_json(value, path=path)
    return copy.deepcopy(value)


def canonical_json(value: Any) -> str:
    """键升序、紧凑分隔、UTF-8、禁用 NaN 的规范化 JSON。"""
    validate_json(value)
    try:
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as exc:  # pragma: no cover - validate_json 已拦截
        raise DirectorError("invalid_json", str(exc)) from exc


def digest_value(value: Any) -> str:
    """返回规范化 JSON 的 SHA-256 十六进制摘要。"""
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


def _require_object(data: Any, name: str) -> Mapping[str, Any]:
    if not isinstance(data, Mapping):
        raise DirectorError("invalid_command", f"{name} 必须是对象", path="$")
    return data


@dataclass(frozen=True)
class Command:
    """v1 导演命令信封。"""

    schema_version: int
    request_id: str
    expected_revision: int
    action: str
    payload: dict[str, Any]
    episode: int | None = None
    basis: dict[str, str] = field(default_factory=dict)

    @classmethod
    def from_dict(cls, data: Any) -> Command:
        source = _require_object(data, "命令")
        unknown = sorted(set(source) - COMMAND_KEYS)
        if unknown:
            raise DirectorError("unknown_field", f"未知字段：{unknown[0]}", path=f"$.{unknown[0]}")
        missing = sorted(_REQUIRED_COMMAND_KEYS - set(source))
        if missing:
            raise DirectorError("missing_field", f"缺少字段：{missing[0]}", path=f"$.{missing[0]}")

        schema_version = source["schemaVersion"]
        if not isinstance(schema_version, int) or isinstance(schema_version, bool):
            raise DirectorError("invalid_schema", "schemaVersion 必须是整数", path="$.schemaVersion")
        if schema_version != SCHEMA_VERSION:
            raise DirectorError("unsupported_schema", "仅支持 schemaVersion 1", path="$.schemaVersion")

        request_id = source["requestId"]
        if not isinstance(request_id, str) or not _REQUEST_ID.fullmatch(request_id):
            raise DirectorError("invalid_request_id", "requestId 必须是稳定字符串", path="$.requestId")

        expected_revision = source["expectedRevision"]
        if not isinstance(expected_revision, int) or isinstance(expected_revision, bool) or expected_revision < 0:
            raise DirectorError("invalid_revision", "expectedRevision 必须是非负整数", path="$.expectedRevision")

        action = source["action"]
        if not isinstance(action, str) or not _ACTION.fullmatch(action):
            raise DirectorError("invalid_action", "action 必须是稳定动作名", path="$.action")

        episode = source.get("episode")
        if episode is not None and (not isinstance(episode, int) or isinstance(episode, bool) or episode < 1):
            raise DirectorError("invalid_episode", "episode 必须是正整数或 null", path="$.episode")

        basis_source = source.get("basis", {})
        if not isinstance(basis_source, Mapping):
            raise DirectorError("invalid_basis", "basis 必须是对象", path="$.basis")
        basis: dict[str, str] = {}
        for key, digest in basis_source.items():
            if not isinstance(key, str) or not _BASIS_KEY.fullmatch(key):
                raise DirectorError("invalid_basis", "basis 键格式无效", path="$.basis")
            if not isinstance(digest, str) or not _DIGEST.fullmatch(digest):
                raise DirectorError("invalid_basis", "basis 摘要必须是 SHA-256 十六进制", path=f"$.basis.{key}")
            basis[key] = digest

        payload = source["payload"]
        if not isinstance(payload, Mapping):
            raise DirectorError("invalid_payload", "payload 必须是对象", path="$.payload")
        validate_json(payload, path="$.payload")

        return cls(
            schema_version=schema_version,
            request_id=request_id,
            expected_revision=expected_revision,
            action=action,
            payload=copy.deepcopy(dict(payload)),
            episode=episode,
            basis=basis,
        )

    def to_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {
            "schemaVersion": self.schema_version,
            "requestId": self.request_id,
            "expectedRevision": self.expected_revision,
            "action": self.action,
            "payload": copy.deepcopy(self.payload),
        }
        if self.episode is not None:
            result["episode"] = self.episode
        if self.basis:
            result["basis"] = dict(self.basis)
        return result

    def digest(self) -> str:
        return digest_value(self.to_dict())


@dataclass(frozen=True)
class SectionSnapshot:
    """分区只读快照，value 与 basis 与其他对象无共享引用。"""

    section: str
    revision: int
    value: dict[str, Any]
    basis: dict[str, Any]
    schema_version: int = SCHEMA_VERSION

    def to_dict(self) -> dict[str, Any]:
        return {
            "schemaVersion": self.schema_version,
            "section": self.section,
            "revision": self.revision,
            "value": copy.deepcopy(self.value),
            "basis": copy.deepcopy(self.basis),
        }
