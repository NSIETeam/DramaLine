"""RANK-001：同镜候选按情绪/动作/连续性/清晰度加权推荐与可解释依据。

权重：情绪 35%、动作 25%、连续性 25%、清晰度 15%，各项 0..100。
硬错（已确认错人或错台词）及缺证据候选先剔除；证据不全列人工复核。
同分按稳定 ID 升序；两位小数仅供展示，排序使用未舍入原始分。
推荐不改变当前选用或已锁定版本。纯函数：不写盘、不联网、不计费。
"""

import copy
import math
from decimal import ROUND_HALF_UP, Decimal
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


def _clone_json(value):
    _validate_json(value)
    return copy.deepcopy(value)


DIMENSIONS = ("emotion", "action", "continuity", "clarity")
WEIGHTS = {
    "emotion": Decimal("0.35"),
    "action": Decimal("0.25"),
    "continuity": Decimal("0.25"),
    "clarity": Decimal("0.15"),
}
HARD_ERRORS = {
    "wrong_person": "confirmed_wrong_person",
    "wrong_line": "confirmed_wrong_line",
    "wrongCharacter": "confirmed_wrong_person",
    "wrongDialogue": "confirmed_wrong_line",
}


def _parse_scores(raw, path, take_id):
    scores = {}
    if isinstance(raw, list):
        if len(raw) != len(DIMENSIONS):
            raise DirectorError(
                "invalid_field",
                "评分数组必须恰好 4 项（情绪/动作/连续性/清晰度）",
                path=path,
                affected_ids=[take_id],
            )
        for key, value in zip(DIMENSIONS, raw, strict=True):
            scores[key] = value
    elif isinstance(raw, dict):
        for key in DIMENSIONS:
            if key not in raw:
                raise DirectorError(
                    "missing_field", f"缺少维度评分 {key}", path=f"{path}.{key}", affected_ids=[take_id]
                )
            scores[key] = raw[key]
    else:
        raise DirectorError("invalid_field", "评分必须是对象或 4 项数组", path=path, affected_ids=[take_id])
    for key in DIMENSIONS:
        value = scores[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
            raise DirectorError(
                "invalid_field", f"{key} 评分必须是有限数值", path=f"{path}.{key}", affected_ids=[take_id]
            )
        if float(value) < 0 or float(value) > 100:
            raise DirectorError(
                "score_out_of_range", f"{key} 评分必须在 0..100", path=f"{path}.{key}", affected_ids=[take_id]
            )
        scores[key] = float(value)
    return scores


def _weighted(scores):
    total = Decimal("0")
    breakdown = {}
    for key in DIMENSIONS:
        value = Decimal(str(scores[key])) * WEIGHTS[key]
        breakdown[key] = float(value.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))
        total += value
    raw = total
    rounded = total.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return round(float(rounded), 2), float(raw), breakdown


def _has_evidence(raw, path, take_id):
    if raw is None or raw is False:
        return False
    if raw is True:
        return True
    if isinstance(raw, (str, list, dict)):
        valid = True
        if isinstance(raw, str):
            valid = bool(raw.strip())
        elif isinstance(raw, (list, dict)):
            valid = bool(raw)
        return valid
    raise DirectorError("invalid_field", "evidence 必须是布尔值、字符串、数组或对象", path=path, affected_ids=[take_id])


def _parse_takes(payload):
    if "takes" in payload:
        raw_list = payload["takes"]
        if not isinstance(raw_list, list):
            raise DirectorError("invalid_field", "takes 必须是数组", path="takes")
        takes = []
        seen = set()
        for index, raw in enumerate(raw_list):
            path = f"takes[{index}]"
            if not isinstance(raw, dict):
                raise DirectorError("invalid_field", "候选必须是对象", path=path)
            take_id = raw.get("id")
            if not isinstance(take_id, str) or not take_id:
                raise DirectorError("missing_field", "候选缺少非空 id", path=f"{path}.id")
            if take_id in seen:
                raise DirectorError(
                    "duplicate_take", f"候选 id 重复：{take_id}", path=f"{path}.id", affected_ids=[take_id]
                )
            seen.add(take_id)
            if "scores" not in raw and not any(key in raw for key in DIMENSIONS):
                raise DirectorError("missing_field", "候选缺少 scores", path=f"{path}.scores", affected_ids=[take_id])
            raw_scores = raw.get("scores") if "scores" in raw else raw
            scores = _parse_scores(raw_scores, f"{path}.scores", take_id)
            error = raw.get("confirmedError", raw.get("error"))
            if error is not None and error not in HARD_ERRORS:
                raise DirectorError(
                    "invalid_field",
                    f"未知硬错类型：{error}",
                    path=f"{path}.confirmedError",
                    affected_ids=[take_id],
                )
            evidence = _has_evidence(raw.get("evidence"), f"{path}.evidence", take_id)
            takes.append({"id": take_id, "scores": scores, "error": error, "evidence": evidence})
        return takes
    if not payload:
        raise DirectorError("missing_field", "缺少 takes 或候选评分", path="takes")
    takes = []
    reserved = {"locked", "lockedTake", "currentSelected", "currentSelection"}
    for key, value in payload.items():
        if key in reserved:
            continue
        if not isinstance(key, str) or not key:
            raise DirectorError("invalid_field", "候选 id 必须是非空字符串", path=key)
        if not isinstance(value, list):
            raise DirectorError("invalid_field", "简写候选评分必须是 4 项数组", path=key, affected_ids=[key])
        scores = _parse_scores(value, key, key)
        takes.append({"id": key, "scores": scores, "error": None, "evidence": True})
    return takes


def rank_takes(payload: dict[str, Any]) -> dict[str, Any]:
    """加权评分、剔除硬错/缺证据、稳定排序并给出推荐与解释。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    takes = _parse_takes(snapshot)

    locked = snapshot.get("locked", snapshot.get("lockedTake"))
    current = snapshot.get("currentSelected", snapshot.get("currentSelection"))
    for key, value in (("locked", locked), ("currentSelected", current)):
        if value is not None and (not isinstance(value, str) or not value):
            raise DirectorError("invalid_field", f"{key} 必须是非空字符串", path=key)
    ids = {take["id"] for take in takes}
    for key, value in (("locked", locked), ("currentSelected", current)):
        if value is not None and value not in ids:
            raise DirectorError("unknown_take", f"未知候选：{value}", path=key, affected_ids=[value])

    scores: dict[str, float] = {}
    raw_scores: dict[str, float] = {}
    breakdowns: dict[str, dict[str, float]] = {}
    excluded: dict[str, str] = {}
    review: list[str] = []
    candidates = []
    for take in takes:
        take_id = take["id"]
        rounded, raw, breakdown = _weighted(take["scores"])
        scores[take_id] = rounded
        raw_scores[take_id] = raw
        breakdowns[take_id] = breakdown
        if take["error"] is not None:
            excluded[take_id] = HARD_ERRORS[take["error"]]
            continue
        if not take["evidence"]:
            excluded[take_id] = "missing_evidence"
            review.append(take_id)
            continue
        candidates.append(take)

    candidates.sort(key=lambda take: (-raw_scores[take["id"]], take["id"]))
    ranking = [take["id"] for take in candidates]
    ranks = {take_id: index + 1 for index, take_id in enumerate(ranking)}
    recommended = ranking[0] if ranking else None

    reasons: dict[str, list[str]] = {}
    rationale: list[str] = []
    if recommended is not None:
        best = next(take for take in takes if take["id"] == recommended)
        best_scores = best["scores"]
        # 逐维度解释相对其他有效候选的领先/持平情况
        for key in DIMENSIONS:
            values = [next(t for t in takes if t["id"] == take_id)["scores"][key] for take_id in ranking]
            if len(ranking) == 1:
                rationale.append(f"{key}={best_scores[key]:g}（唯一有效候选）")
            elif best_scores[key] == max(values):
                rationale.append(f"{key}={best_scores[key]:g}（有效候选最高）")
            else:
                rationale.append(f"{key}={best_scores[key]:g}（加权后综合领先）")
        for take_id in ranking:
            reasons[take_id] = [
                f"weighted={raw_scores[take_id]:.4f}",
                "evidence=sufficient",
            ]
        reasons[recommended].append("highest_stable_rank")

    locked_value = locked if locked is not None else (current if current is not None else None)
    selected = locked_value
    selection_changed = False
    if selected is None:
        selected = None
    warnings: list[str] = []
    if locked is not None and recommended is not None and locked != recommended:
        warnings.append("locked_differs_from_recommendation")
    if locked is not None and locked in excluded:
        warnings.append("locked_take_excluded")
    if current is not None and recommended is not None and current != recommended:
        warnings.append("current_selection_differs_from_recommendation")

    if recommended is None:
        recommendation_reason = "no_eligible_take" if takes else "no_takes"
        if (
            takes
            and all(take_id in review for take_id in review)
            and review
            and not any(take_id not in excluded for take_id in scores)
        ):
            recommendation_reason = "needs_manual_review"
    else:
        recommendation_reason = "highest_weighted_score"

    return {
        "scores": scores,
        "rawScores": raw_scores,
        "breakdowns": breakdowns,
        "recommended": recommended,
        "ranking": ranking,
        "ranks": ranks,
        "recommendationReason": recommendation_reason
        if recommended is not None
        else (
            "needs_manual_review" if review and all(take_id in review for take_id in scores) else recommendation_reason
        ),
        "rationale": rationale,
        "excluded": excluded,
        "manualReview": review,
        "reasons": reasons,
        "locked": locked,
        "currentSelected": current,
        "selected": selected,
        "recommendedChangesFormalVersion": False,
        "selectionChanged": selection_changed,
        "formalVersionModified": False,
        "warnings": warnings,
        "weights": {key: float(WEIGHTS[key]) for key in DIMENSIONS},
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
