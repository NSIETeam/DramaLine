"""导演分区在项目目录中的隔离存储。

所有写入都经 ``ProjectStore.update_project`` 的锁内回调完成：回调内只做
内存校验与合并，不取新锁、不等待网络。重复请求通过内部异常短路写路径，
在锁外还原为原回执。
"""

import re
from collections.abc import Iterable, Mapping
from typing import Any

from lib.director.contracts import (
    SCHEMA_VERSION,
    Command,
    DirectorError,
    SectionSnapshot,
    clone_json,
    digest_value,
    validate_json,
)

DIRECTOR_FIELD = "director_v1"
SECTION_NAME = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
BASIS_KEY = re.compile(r"^[a-z][a-z0-9_]{0,63}(?:/[A-Za-z0-9][A-Za-z0-9._:-]{0,127})?$")
_DIGEST = re.compile(r"^[0-9a-f]{64}$")

DEFAULT_WRITE_ACTIONS = frozenset({"apply"})


class _Replay(Exception):
    """在锁内短路重复请求，锁外返回原回执。"""

    def __init__(self, result: dict[str, Any]) -> None:
        super().__init__("replay")
        self.result = result


class _Abort(Exception):
    """在锁内短路冲突或校验失败，避免落盘。"""

    def __init__(self, error: DirectorError) -> None:
        super().__init__(error.message)
        self.error = error


def _validate_section(section: Any) -> str:
    if not isinstance(section, str) or not SECTION_NAME.fullmatch(section):
        raise DirectorError("invalid_section", "分区名无效", path="section")
    return section


def _validate_project_name(project: Any) -> str:
    if not isinstance(project, str) or not project.strip() or "/" in project or "\\" in project:
        raise DirectorError("invalid_project", "项目名无效", path="project")
    return project


def _director_state(project_data: Mapping[str, Any]) -> dict[str, Any] | None:
    director = project_data.get(DIRECTOR_FIELD)
    if director is None:
        return None
    if not isinstance(director, Mapping):
        raise DirectorError("corrupt_section", "director_v1 必须是对象", section=DIRECTOR_FIELD)
    version = director.get("schemaVersion")
    if not isinstance(version, int) or isinstance(version, bool):
        raise DirectorError("corrupt_section", "director_v1.schemaVersion 无效", section=DIRECTOR_FIELD)
    if version > SCHEMA_VERSION:
        raise DirectorError(
            "unsupported_schema",
            "项目导演数据版本高于当前支持版本",
            status=409,
            section=DIRECTOR_FIELD,
        )
    if version != SCHEMA_VERSION:
        raise DirectorError("unsupported_schema", "仅支持 director_v1 schemaVersion 1", section=DIRECTOR_FIELD)
    sections = director.get("sections", {})
    if not isinstance(sections, Mapping):
        raise DirectorError("corrupt_section", "director_v1.sections 必须是对象", section=DIRECTOR_FIELD)
    return {"schemaVersion": SCHEMA_VERSION, "sections": dict(sections)}


def _section_state(
    project_data: Mapping[str, Any],
    section: str,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any] | None]:
    director = _director_state(project_data)
    base = director if director is not None else {"schemaVersion": SCHEMA_VERSION, "sections": {}}
    sections = base["sections"]
    state = sections.get(section)
    if state is None:
        return base, sections, None
    if not isinstance(state, Mapping):
        raise DirectorError("corrupt_section", "分区状态必须是对象", section=section)
    return base, sections, dict(state)


def _snapshot_from_state(section: str, state: Mapping[str, Any] | None) -> SectionSnapshot:
    if state is None:
        return SectionSnapshot(section=section, revision=0, value={}, basis={})
    revision = state.get("revision")
    if not isinstance(revision, int) or isinstance(revision, bool) or revision < 0:
        raise DirectorError("corrupt_section", "分区 revision 无效", section=section)
    value = state.get("value", {})
    basis = state.get("basis", {})
    validate_json(value, path="value")
    validate_json(basis, path="basis")
    if not isinstance(value, dict) or not isinstance(basis, dict):
        raise DirectorError("corrupt_section", "分区 value 与 basis 必须是对象", section=section)
    return SectionSnapshot(
        section=section,
        revision=revision,
        value=clone_json(value),
        basis=clone_json(basis),
    )


def read_section(manager: Any, project: str, section: str) -> SectionSnapshot:
    """读取分区隔离快照；缺失分区返回 revision=0 且不写盘。"""
    _validate_project_name(project)
    _validate_section(section)
    try:
        project_data = manager.load_project(project)
    except FileNotFoundError as exc:
        raise DirectorError("project_not_found", f"项目不存在：{project}", status=404, path="project") from exc
    if not isinstance(project_data, Mapping):
        raise DirectorError("corrupt_section", "项目元数据必须是对象", section=section)
    _, _, state = _section_state(project_data, section)
    return _snapshot_from_state(section, state)


def _changed_ids(state: Mapping[str, Any]) -> list[str]:
    affected: list[str] = []
    history = state.get("history", [])
    if isinstance(history, list) and history:
        last = history[-1]
        if isinstance(last, Mapping) and isinstance(last.get("affectedIds"), list):
            affected.extend(str(item) for item in last["affectedIds"])
    return affected


def _check_basis(project_data: Mapping[str, Any], section: str, basis: Mapping[str, str]) -> None:
    for key, expected in basis.items():
        if not BASIS_KEY.fullmatch(key) or not _DIGEST.fullmatch(expected):
            raise DirectorError("invalid_basis", "basis 键或摘要格式无效", path=f"basis.{key}")
        target_section, _, object_id = key.partition("/")
        _, _, target_state = _section_state(project_data, target_section)
        actual: Any = None
        if target_state is not None:
            raw_basis = target_state.get("basis", {})
            if isinstance(raw_basis, Mapping):
                actual = raw_basis.get(key)
                if actual is None and object_id:
                    objects = raw_basis.get("objects")
                    if isinstance(objects, Mapping) and isinstance(objects.get(object_id), str):
                        actual = objects[object_id]
            if actual is None:
                target_value = target_state.get("value", {})
                if isinstance(target_value, Mapping):
                    if object_id:
                        if object_id in target_value:
                            actual = digest_value(target_value[object_id])
                    else:
                        actual = digest_value(target_value)
        if actual != expected:
            raise DirectorError(
                "basis_conflict",
                "依据摘要已失效",
                status=409,
                section=section,
                affected_ids=[key],
                path=f"basis.{key}",
            )


def _coerce_command(command: Command | Mapping[str, Any]) -> Command:
    if isinstance(command, Command):
        return command
    return Command.from_dict(command)


def _validate_write_action(action: str, allowed_actions: Iterable[str]) -> None:
    allowed = set(allowed_actions)
    if action not in allowed:
        raise DirectorError("unknown_action", f"未知动作：{action}", path="action")


def commit_section(
    manager: Any,
    project: str,
    section: str,
    command: Command | Mapping[str, Any],
    value: Any,
    *,
    allowed_actions: Iterable[str] = DEFAULT_WRITE_ACTIONS,
    affected_ids: Iterable[str] = (),
) -> dict[str, Any]:
    """原子提交一个分区，返回带 requestId 的快照字典。

    校验顺序：分区与命令格式 → 回执（重放/冲突）→ 期望修订 → basis。
    相同 requestId 且内容摘要一致时返回原结果且不写盘；摘要不同或修订过期
    抛出带 409 的 ``DirectorError``。
    """
    _validate_project_name(project)
    _validate_section(section)
    parsed = _coerce_command(command)
    _validate_write_action(parsed.action, allowed_actions)
    validate_json(value, path="value")
    if not isinstance(value, dict):
        raise DirectorError("invalid_value", "分区 value 必须是对象", path="value")
    request_digest = parsed.digest()
    value_copy = clone_json(value)
    basis_copy = dict(parsed.basis)
    affected = [str(item) for item in affected_ids]
    committed: dict[str, Any] = {}

    def mutate(project_data: dict[str, Any]) -> None:
        base, sections, existing = _section_state(project_data, section)
        current_revision = 0
        receipts: dict[str, Any] = {}
        history: list[Any] = []
        if existing is not None:
            raw_revision = existing.get("revision")
            if not isinstance(raw_revision, int) or isinstance(raw_revision, bool) or raw_revision < 0:
                raise _Abort(DirectorError("corrupt_section", "分区 revision 无效", section=section))
            current_revision = raw_revision
            raw_receipts = existing.get("receipts", {})
            if isinstance(raw_receipts, Mapping):
                receipts = dict(raw_receipts)
            raw_history = existing.get("history", [])
            if isinstance(raw_history, list):
                history = list(raw_history)

        if parsed.request_id in receipts:
            receipt = receipts[parsed.request_id]
            if not isinstance(receipt, Mapping) or not isinstance(receipt.get("result"), dict):
                raise _Abort(DirectorError("corrupt_section", "分区回执已损坏", section=section))
            if receipt.get("digest") != request_digest:
                raise _Abort(
                    DirectorError(
                        "idempotency_conflict",
                        "请求编号已用于不同内容",
                        status=409,
                        section=section,
                        current_revision=current_revision,
                        affected_ids=[parsed.request_id],
                    )
                )
            raise _Replay(clone_json(receipt["result"]))

        if parsed.expected_revision != current_revision:
            changed = _changed_ids(existing) if existing is not None else []
            raise _Abort(
                DirectorError(
                    "revision_conflict",
                    "版本已变化",
                    status=409,
                    section=section,
                    current_revision=current_revision,
                    affected_ids=changed,
                )
            )

        try:
            _check_basis(project_data, section, basis_copy)
        except DirectorError as exc:
            raise _Abort(exc) from exc

        new_revision = current_revision + 1
        snapshot = SectionSnapshot(
            section=section,
            revision=new_revision,
            value=value_copy,
            basis=basis_copy,
        )
        result = snapshot.to_dict()
        result["requestId"] = parsed.request_id
        committed["result"] = result

        if existing is not None:
            previous = _snapshot_from_state(section, existing).to_dict()
            history.append(
                {
                    "revision": current_revision,
                    "digest": digest_value(previous),
                    "affectedIds": affected,
                }
            )

        new_receipts = dict(receipts)
        new_receipts[parsed.request_id] = {"digest": request_digest, "result": clone_json(result)}
        new_state = {
            **(existing or {}),
            "revision": new_revision,
            "value": clone_json(value_copy),
            "basis": dict(basis_copy),
            "receipts": new_receipts,
            "history": history,
        }
        new_sections = dict(sections)
        new_sections[section] = new_state
        director = {
            **base,
            "schemaVersion": SCHEMA_VERSION,
            "sections": new_sections,
        }
        existing_director = project_data.get(DIRECTOR_FIELD)
        if isinstance(existing_director, Mapping):
            director = {**existing_director, **director}
        project_data[DIRECTOR_FIELD] = director

    try:
        manager.update_project(project, mutate)
    except _Replay as replay:
        return replay.result
    except _Abort as abort:
        raise abort.error from None
    except FileNotFoundError as exc:
        raise DirectorError("project_not_found", f"项目不存在：{project}", status=404, path="project") from exc
    return clone_json(committed["result"])
