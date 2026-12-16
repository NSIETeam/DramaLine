"""RESUME-001：批量制作与断线恢复的重复付费保护纯规则。

区分待提交、已接单、结果待取、接单未知、明确失败、成功六种状态：
- 已成功直接返回，不再提交；
- 接单未知进入核账（``reconcile``），重启不新增提交，并保留 provider_job_id；
- 明确失败必须获得显式重试授权才新建 attempt，否则停在 ``explicit_retry_required``；
- 下载失败只重新取回（``redownload``），不新建提交；
- 已消费过重试的失败镜再次刷新不再新建任务（幂等）。
纯函数：不写盘、不联网、不发起真实计费。
"""

import copy
import math
from typing import Any


class DirectorError(ValueError):
    """携带错误码、对象 ID 与字段路径的领域错误。"""

    def __init__(self, code, message, *, path=None, affected_ids=None, status=422, provider_calls=0):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.affected_ids = list(affected_ids or [])
        self.status = status
        self.provider_calls = provider_calls


def _validate_json(value, path="$"):
    if value is None or isinstance(value, (bool, str, int)):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise DirectorError("invalid_json", "数值必须有限", path=path)
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _validate_json(item, f"{path}[{index}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise DirectorError("invalid_json", "对象键必须是字符串", path=path)
            _validate_json(item, f"{path}.{key}")
        return
    raise DirectorError("invalid_json", f"不支持的 JSON 类型：{type(value).__name__}", path=path)


def _clone_json(value: Any) -> Any:
    _validate_json(value)
    return copy.deepcopy(value)


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


STATUSES = ("pending", "succeeded", "accepted", "result_pending", "accepted_unknown", "failed", "download_failed")


def _valid_id(value):
    return (isinstance(value, int) and not isinstance(value, bool) and value >= 1) or (
        isinstance(value, str) and bool(value)
    )


def _unique_id_list(raw, path, ids):
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise DirectorError("invalid_field", "必须是数组", path=path)
    seen = set()
    result = []
    for index, item in enumerate(raw):
        if not _valid_id(item):
            raise DirectorError("invalid_field", "镜头 ID 必须是正整数或非空字符串", path=f"{path}[{index}]")
        if item in seen:
            raise DirectorError("duplicate_id", f"重复的镜头 ID：{item}", path=f"{path}[{index}]", affected_ids=[item])
        if item not in ids:
            raise DirectorError("unknown_shot", f"未知镜头：{item}", path=f"{path}[{index}]", affected_ids=[item])
        seen.add(item)
        result.append(item)
    return result


def _parse_shots(payload):
    if "shots" not in payload:
        raise DirectorError("missing_field", "缺少 shots", path="shots")
    raw = payload["shots"]
    if _is_int(raw):
        if raw < 0:
            raise DirectorError("invalid_field", "shots 必须是非负整数", path="shots")
        return [
            {
                "id": number,
                "status": "succeeded",
                "attempts": 1,
                "providerJobId": None,
                "index": number - 1,
            }
            for number in range(1, raw + 1)
        ]
    if not isinstance(raw, list):
        raise DirectorError("invalid_field", "shots 必须是整数或镜头数组", path="shots")
    shots = []
    seen = set()
    for index, item in enumerate(raw):
        path = f"shots[{index}]"
        if not isinstance(item, dict):
            raise DirectorError("invalid_field", "镜头项必须是对象", path=path)
        shot_id = item.get("id")
        if not _valid_id(shot_id):
            raise DirectorError("missing_field", "镜头缺少有效 id", path=f"{path}.id")
        if shot_id in seen:
            raise DirectorError("duplicate_shot", f"镜头 id 重复：{shot_id}", path=f"{path}.id", affected_ids=[shot_id])
        seen.add(shot_id)
        status = item.get("status", item.get("state"))
        if status is None:
            raise DirectorError("missing_field", "镜头缺少 status", path=f"{path}.status")
        if not isinstance(status, str) or status not in STATUSES:
            raise DirectorError(
                "invalid_field", f"未知镜头状态：{status}", path=f"{path}.status", affected_ids=[shot_id]
            )
        attempts = item.get("attempts", 0 if status == "pending" else 1)
        if not _is_int(attempts) or attempts < 0:
            raise DirectorError("invalid_field", "attempts 必须是非负整数", path=f"{path}.attempts")
        job_id = item.get("providerJobId")
        if job_id is not None and (not isinstance(job_id, str) or not job_id):
            raise DirectorError("invalid_field", "providerJobId 必须是非空字符串", path=f"{path}.providerJobId")
        shots.append({"id": shot_id, "status": status, "attempts": attempts, "providerJobId": job_id, "index": index})
    return shots


def resume_batch(payload: dict[str, Any]) -> dict[str, Any]:
    """生成断线恢复后的提交/核账/重取计划。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    shots = _parse_shots(snapshot)
    by_id = {shot["id"]: shot for shot in shots}
    ids = set(by_id)

    failed_list = _unique_id_list(snapshot.get("failed"), "failed", ids)
    retry_list = _unique_id_list(snapshot.get("retry"), "retry", ids)
    unknown_list = _unique_id_list(snapshot.get("unknown"), "unknown", ids)
    download_list = _unique_id_list(snapshot.get("downloadFailed"), "downloadFailed", ids)
    retried_list = _unique_id_list(snapshot.get("retried"), "retried", ids)

    restart = snapshot.get("restart", False)
    if not isinstance(restart, bool):
        raise DirectorError("invalid_field", "restart 必须是布尔值", path="restart")

    # 整数简写形态：列表覆盖基础状态，同时保留原有尝试次数
    int_form = _is_int(snapshot["shots"])
    if int_form:
        for shot_id in unknown_list:
            by_id[shot_id]["status"] = "accepted_unknown"
        for shot_id in download_list:
            by_id[shot_id]["status"] = "download_failed"
        for shot_id in failed_list:
            by_id[shot_id]["status"] = "failed"
    else:
        for shot_id in failed_list:
            shot = by_id[shot_id]
            if shot["status"] not in ("failed",):
                raise DirectorError(
                    "status_conflict",
                    f"镜头 {shot_id} 状态为 {shot['status']} 却在 failed 列表中",
                    path="failed",
                    affected_ids=[shot_id],
                )
            shot["status"] = "failed"
        for shot_id in unknown_list:
            shot = by_id[shot_id]
            if shot["status"] not in ("accepted_unknown", "accepted"):
                raise DirectorError(
                    "status_conflict",
                    f"镜头 {shot_id} 状态为 {shot['status']} 却在 unknown 列表中",
                    path="unknown",
                    affected_ids=[shot_id],
                )
            shot["status"] = "accepted_unknown"
        for shot_id in download_list:
            shot = by_id[shot_id]
            if shot["status"] not in ("download_failed", "accepted", "result_pending"):
                raise DirectorError(
                    "status_conflict",
                    f"镜头 {shot_id} 状态为 {shot['status']} 却在 downloadFailed 列表中",
                    path="downloadFailed",
                    affected_ids=[shot_id],
                )
            shot["status"] = "download_failed"

    failed_ids = {shot["id"] for shot in shots if shot["status"] == "failed"}
    for shot_id in retry_list:
        if shot_id not in failed_ids:
            raise DirectorError(
                "retry_not_failed",
                f"只有明确失败的镜头可以显式重试：{shot_id}",
                path="retry",
                affected_ids=[shot_id],
            )
    for shot_id in retried_list:
        if shot_id not in failed_ids:
            raise DirectorError(
                "retried_not_failed",
                f"retried 中的镜头不在失败集合：{shot_id}",
                path="retried",
                affected_ids=[shot_id],
            )
    retry_set = set(retry_list)
    retried_set = set(retried_list)

    attempts_out: list[int] = []
    completed = 0
    new_submits = 0
    reconcile: list[Any] = []
    redownload: list[Any] = []
    retry_required: list[Any] = []
    actions: dict[str, Any] = {}
    details: list[dict[str, Any]] = []

    for shot in shots:
        shot_id = shot["id"]
        status = shot["status"]
        attempts = shot["attempts"]
        action = "none"
        completed_after = False
        provider_job = shot["providerJobId"]
        previous_job = None
        new_submit = 0

        if status == "succeeded":
            action = "already_succeeded"
            completed_after = True
            if attempts == 0:
                attempts_out.append(0)
            else:
                attempts_out.append(attempts)
        elif status == "pending":
            action = "submit"
            attempts += 1
            new_submit = 1
            completed_after = True
            attempts_out.append(attempts)
        elif status in ("accepted", "result_pending"):
            action = "fetch_result"
            completed_after = True
            attempts_out.append(attempts if attempts > 0 else 1)
        elif status == "download_failed":
            action = "redownload"
            completed_after = True
            attempts_out.append(attempts if attempts > 0 else 1)
            redownload.append(shot_id)
        elif status == "accepted_unknown":
            action = "reconcile"
            completed_after = False
            attempts_out.append(attempts if attempts > 0 else 1)
            reconcile.append(shot_id)
        elif status == "failed":
            if shot_id in retried_set:
                action = "await_retry_result"
                completed_after = False
                attempts_out.append(attempts)
                reconcile.append(shot_id)
            elif shot_id in retry_set:
                previous_job = provider_job
                provider_job = None
                attempts += 1
                new_submit = 1
                action = "retry"
                completed_after = True
                attempts_out.append(attempts)
            else:
                action = "explicit_retry_required"
                completed_after = False
                attempts_out.append(attempts)
                retry_required.append(shot_id)
        else:  # pragma: no cover - 已由校验覆盖
            raise DirectorError("invalid_field", f"未知镜头状态：{status}", path="shots")

        actions[str(shot_id)] = action
        if completed_after:
            completed += 1
        new_submits += new_submit
        details.append(
            {
                "shot": shot_id,
                "status": status,
                "action": action,
                "attempts": attempts_out[-1],
                "newSubmit": bool(new_submit),
                "providerJobId": provider_job,
                "previousJobId": previous_job,
                "completed": completed_after,
            }
        )

    return {
        "submits": attempts_out,
        "completed": completed,
        "totalShots": len(shots),
        "newSubmits": new_submits,
        "totalSubmits": sum(attempts_out),
        "actions": actions,
        "details": details,
        "reconcile": reconcile,
        "redownload": redownload,
        "retryRequired": retry_required,
        "restart": restart,
        "restarted": restart,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
