"""COST-001：项目/单集/重拍估价、可用额度与预留结算的纯领域规则。

金额统一使用同币种整数最小货币单位；拒绝负数、小数（含浮点）金额。
可用额 = 预算 - 已结算 - 在途预留。依次检查各层额度并取最严格限制。
``quote_budget`` 只读估价；``reserve_budget`` / ``settle_usage`` 以不可变状态
模拟项目锁内的按 requestId 预留与按 callId 幂等结算，不访问网络、不写盘、不计费。
"""

import copy
import math
import re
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


_CURRENCY_RE = re.compile(r"^[A-Z]{3}$")
_LAYERS = ("project", "episode", "reshoot")


def _require_amount(value, path, *, allow_unknown=False):
    if allow_unknown and value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise DirectorError("invalid_amount", "金额必须是整数最小货币单位，拒绝小数或非数值", path=path)
    if value < 0:
        raise DirectorError("invalid_amount", "金额不能为负数", path=path)
    return value


def _require_currency(value, path="currency"):
    if not isinstance(value, str) or not _CURRENCY_RE.match(value):
        raise DirectorError("invalid_currency", "币种必须是三位大写字母代码", path=path)
    return value


def _parse_layer(raw, path, default_proposed=None):
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "额度层必须是对象", path=path)

    def _path(key):
        return key if path == "$" else f"{path}.{key}"

    for key in ("limit", "settled", "pending"):
        if key not in raw:
            raise DirectorError("missing_field", f"缺少 {key}", path=_path(key))
    limit = _require_amount(raw["limit"], _path("limit"))
    settled = _require_amount(raw["settled"], _path("settled"))
    pending = _require_amount(raw["pending"], _path("pending"))
    proposed = _require_amount(raw.get("proposed", default_proposed), _path("proposed"), allow_unknown=True)
    return {"limit": limit, "settled": settled, "pending": pending, "proposed": proposed}


def quote_budget(payload: dict[str, Any]) -> dict[str, Any]:
    """计算各层可用额与最严格限制下的报价结论；未知报价保持未知。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "currency" not in snapshot:
        raise DirectorError("missing_field", "缺少 currency", path="currency")
    currency = _require_currency(snapshot["currency"])

    proposed = _require_amount(snapshot.get("proposed"), "proposed", allow_unknown=True)

    raw_layers = snapshot.get("layers")
    layers: dict[str, dict[str, Any]] = {}
    if raw_layers is not None:
        if not isinstance(raw_layers, dict):
            raise DirectorError("invalid_field", "layers 必须是对象", path="layers")
        for name in raw_layers:
            if name not in _LAYERS:
                raise DirectorError("invalid_field", f"未知额度层：{name}", path=f"layers.{name}")
        for name in _LAYERS:
            if name in raw_layers:
                layers[name] = _parse_layer(raw_layers[name], f"layers.{name}", proposed)
    top_present = any(key in snapshot for key in ("limit", "settled", "pending"))
    if top_present:
        if any(key not in snapshot for key in ("limit", "settled", "pending")):
            raise DirectorError("missing_field", "顶层额度需要同时提供 limit/settled/pending", path="limit")
        top = _parse_layer(
            {
                "limit": snapshot["limit"],
                "settled": snapshot["settled"],
                "pending": snapshot["pending"],
                "proposed": proposed,
            },
            "$",
            proposed,
        )
        if "project" in layers:
            existing = layers["project"]
            if (existing["limit"], existing["settled"], existing["pending"]) != (
                top["limit"],
                top["settled"],
                top["pending"],
            ):
                raise DirectorError("invalid_field", "顶层额度与 layers.project 冲突", path="layers.project")
            if existing["proposed"] is None:
                existing["proposed"] = proposed
        else:
            layers["project"] = top
    if not layers:
        raise DirectorError("missing_field", "缺少额度字段 limit/settled/pending 或 layers", path="limit")

    quote_currency = snapshot.get("quoteCurrency", snapshot.get("proposedCurrency"))
    cross_currency = False
    if quote_currency is not None:
        quote_currency = _require_currency(quote_currency, "quoteCurrency")
        cross_currency = quote_currency != currency

    explicit_authorization = snapshot.get("explicitAuthorization")
    if explicit_authorization is not None and not isinstance(explicit_authorization, bool):
        raise DirectorError("invalid_field", "explicitAuthorization 必须是布尔值", path="explicitAuthorization")

    layer_results: dict[str, dict[str, Any]] = {}
    for name, layer in layers.items():
        available = layer["limit"] - layer["settled"] - layer["pending"]
        layer_proposed = layer["proposed"]
        if layer_proposed is None:
            layer_results[name] = {
                "limit": layer["limit"],
                "settled": layer["settled"],
                "pending": layer["pending"],
                "available": available,
                "proposed": None,
                "known": False,
                "allowed": None,
                "shortfall": None,
            }
        else:
            allowed = layer_proposed <= available
            shortfall = max(0, layer_proposed - available)
            layer_results[name] = {
                "limit": layer["limit"],
                "settled": layer["settled"],
                "pending": layer["pending"],
                "available": available,
                "proposed": layer_proposed,
                "known": True,
                "allowed": allowed,
                "shortfall": shortfall,
            }

    present_layers = [name for name in _LAYERS if name in layer_results]
    strictest_name = min(present_layers, key=lambda name: (layer_results[name]["available"], _LAYERS.index(name)))
    strictest = layer_results[strictest_name]
    available = strictest["available"]

    total_proposed = proposed
    if total_proposed is None:
        for name in _LAYERS:
            if name in layer_results and layer_results[name]["proposed"] is not None:
                total_proposed = layer_results[name]["proposed"]
                break

    quote_known = total_proposed is not None
    requires_authorization = cross_currency or not quote_known
    if cross_currency:
        status = "requires_authorization"
        allowed = None
        shortfall = None
        reason = "cross_currency"
    elif not quote_known:
        status = "unknown"
        allowed = None
        shortfall = None
        reason = "price_unknown"
    else:
        all_allowed = all(item["allowed"] for item in layer_results.values())
        shortfall = max(item["shortfall"] for item in layer_results.values())
        allowed = all_allowed
        status = "allowed" if allowed else "insufficient"
        reason = None if allowed else "insufficient_budget"

    return {
        "currency": currency,
        "available": available,
        "allowed": allowed,
        "shortfall": shortfall,
        "status": status,
        "reason": reason,
        "quoteKnown": quote_known,
        "unknownPrice": not quote_known,
        "crossCurrency": cross_currency,
        "requiresAuthorization": requires_authorization,
        "explicitAuthorization": bool(explicit_authorization) if explicit_authorization is not None else False,
        "proposed": total_proposed,
        "strictestLayer": strictest_name,
        "layers": layer_results,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }


def _normalize_state(raw, path="state"):
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "state 必须是对象", path=path)
    if "currency" not in raw or "limit" not in raw or "settled" not in raw or "pending" not in raw:
        raise DirectorError("missing_field", "state 缺少 currency/limit/settled/pending", path=path)
    state = {
        "currency": _require_currency(raw["currency"], f"{path}.currency"),
        "limit": _require_amount(raw["limit"], f"{path}.limit"),
        "settled": _require_amount(raw["settled"], f"{path}.settled"),
        "pending": _require_amount(raw["pending"], f"{path}.pending"),
        "reservations": {},
        "calls": {},
        "history": [],
    }
    reservations = raw.get("reservations", {})
    if not isinstance(reservations, dict):
        raise DirectorError("invalid_field", "reservations 必须是对象", path=f"{path}.reservations")
    for key, value in reservations.items():
        if not isinstance(key, str) or not key:
            raise DirectorError("invalid_field", "reservation key 必须是非空字符串", path=f"{path}.reservations")
        state["reservations"][key] = _require_amount(value, f"{path}.reservations.{key}")
    calls = raw.get("calls", {})
    if not isinstance(calls, dict):
        raise DirectorError("invalid_field", "calls 必须是对象", path=f"{path}.calls")
    for key, value in calls.items():
        if not isinstance(key, str) or not key or not isinstance(value, dict):
            raise DirectorError("invalid_field", "calls 项必须是对象", path=f"{path}.calls")
        entry = copy.deepcopy(value)
        state["calls"][key] = entry
    history = raw.get("history", [])
    if not isinstance(history, list):
        raise DirectorError("invalid_field", "history 必须是数组", path=f"{path}.history")
    state["history"] = copy.deepcopy(history)
    return state


def _state_available(state):
    return state["limit"] - state["settled"] - state["pending"]


def reserve_budget(payload: dict[str, Any]) -> dict[str, Any]:
    """按 requestId 幂等预留额度；余额不足时暂停且不改动状态。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "state" not in snapshot:
        raise DirectorError("missing_field", "缺少 state", path="state")
    if "request" not in snapshot:
        raise DirectorError("missing_field", "缺少 request", path="request")
    state = _normalize_state(snapshot["state"])
    request = snapshot["request"]
    if not isinstance(request, dict):
        raise DirectorError("invalid_field", "request 必须是对象", path="request")
    request_id = request.get("requestId")
    if not isinstance(request_id, str) or not request_id:
        raise DirectorError("missing_field", "request 缺少非空 requestId", path="request.requestId")
    if "amount" not in request:
        raise DirectorError("missing_field", "request 缺少 amount", path="request.amount")
    request_currency = request.get("currency")
    if request_currency is not None and request_currency != state["currency"]:
        _require_currency(request_currency, "request.currency")
        return {
            "allowed": None,
            "status": "requires_authorization",
            "reason": "cross_currency",
            "duplicate": False,
            "requestId": request_id,
            "amount": None,
            "availableBefore": _state_available(state),
            "availableAfter": _state_available(state),
            "shortfall": None,
            "reservation": None,
            "state": state,
            "providerCalls": 0,
        }
    amount = _require_amount(request["amount"], "request.amount", allow_unknown=True)
    if amount is None:
        return {
            "allowed": None,
            "status": "unknown",
            "reason": "price_unknown",
            "duplicate": False,
            "requestId": request_id,
            "amount": None,
            "availableBefore": _state_available(state),
            "availableAfter": _state_available(state),
            "shortfall": None,
            "reservation": None,
            "state": state,
            "providerCalls": 0,
        }

    before = _state_available(state)
    if request_id in state["reservations"]:
        existing = state["reservations"][request_id]
        return {
            "allowed": True,
            "status": "duplicate",
            "reason": "already_reserved",
            "duplicate": True,
            "requestId": request_id,
            "amount": existing,
            "availableBefore": before,
            "availableAfter": before,
            "shortfall": 0,
            "reservation": {"requestId": request_id, "amount": existing},
            "state": state,
            "providerCalls": 0,
        }

    if amount > before:
        return {
            "allowed": False,
            "status": "paused",
            "reason": "insufficient_budget",
            "duplicate": False,
            "requestId": request_id,
            "amount": amount,
            "availableBefore": before,
            "availableAfter": before,
            "shortfall": amount - before,
            "reservation": None,
            "state": state,
            "providerCalls": 0,
        }

    next_state = copy.deepcopy(state)
    next_state["reservations"][request_id] = amount
    next_state["pending"] += amount
    return {
        "allowed": True,
        "status": "reserved",
        "reason": None,
        "duplicate": False,
        "requestId": request_id,
        "amount": amount,
        "availableBefore": before,
        "availableAfter": _state_available(next_state),
        "shortfall": 0,
        "reservation": {"requestId": request_id, "amount": amount},
        "state": next_state,
        "providerCalls": 0,
    }


_FINAL_OUTCOMES = ("succeeded", "failed", "not_accepted")


def _apply_call(state, call_id, call, outcome, amount, request_id):
    entry = {
        "callId": call_id,
        "requestId": request_id,
        "outcome": outcome,
        "amount": amount,
        "charged": None,
        "releasedReservation": False,
    }
    reservation_amount = state["reservations"].get(request_id) if request_id is not None else None
    if outcome == "succeeded":
        state["settled"] += amount
        entry["charged"] = amount
        if reservation_amount is not None:
            state["pending"] -= reservation_amount
            del state["reservations"][request_id]
            entry["releasedReservation"] = True
    elif outcome == "failed":
        if amount is not None:
            state["settled"] += amount
            entry["charged"] = amount
            if reservation_amount is not None:
                state["pending"] -= reservation_amount
                del state["reservations"][request_id]
                entry["releasedReservation"] = True
        # amount 未知时保留预留且不记作 0，只保留可追溯历史
    elif outcome == "not_accepted":
        entry["charged"] = 0
        if reservation_amount is not None:
            state["pending"] -= reservation_amount
            del state["reservations"][request_id]
            entry["releasedReservation"] = True
    else:  # unknown：结果不明，保留预留
        entry["charged"] = None
    state["calls"][call_id] = dict(entry)
    return entry


def settle_usage(payload: dict[str, Any]) -> dict[str, Any]:
    """按 callId 幂等结算：重复结算只扣一次；未知结果保留预留并保留追溯记录。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "state" not in snapshot:
        raise DirectorError("missing_field", "缺少 state", path="state")
    if "call" not in snapshot:
        raise DirectorError("missing_field", "缺少 call", path="call")
    state = _normalize_state(snapshot["state"])
    call = snapshot["call"]
    if not isinstance(call, dict):
        raise DirectorError("invalid_field", "call 必须是对象", path="call")
    call_id = call.get("callId")
    if not isinstance(call_id, str) or not call_id:
        raise DirectorError("missing_field", "call 缺少非空 callId", path="call.callId")
    outcome = call.get("outcome", "succeeded")
    if outcome not in ("succeeded", "failed", "unknown", "not_accepted"):
        raise DirectorError("invalid_field", f"未知结算结果：{outcome}", path="call.outcome")
    request_id = call.get("requestId")
    if request_id is not None and (not isinstance(request_id, str) or not request_id):
        raise DirectorError("invalid_field", "requestId 必须是非空字符串", path="call.requestId")
    raw_amount = call.get("amount")
    if outcome == "succeeded" and raw_amount is None:
        raise DirectorError("missing_field", "结算成功必须给出 amount", path="call.amount")
    amount = _require_amount(raw_amount, "call.amount", allow_unknown=True)
    if outcome == "not_accepted" and amount is not None:
        raise DirectorError("invalid_field", "确知未接单不应带金额", path="call.amount")

    before = copy.deepcopy(state)
    existing = state["calls"].get(call_id)
    if existing is not None:
        existing_outcome = existing.get("outcome")
        if existing_outcome != "unknown" or outcome == "unknown":
            result_state = before
            return {
                "status": "duplicate",
                "outcome": existing_outcome,
                "charged": existing.get("charged"),
                "duplicate": True,
                "callId": call_id,
                "state": result_state,
                "settled": result_state["settled"],
                "pending": result_state["pending"],
                "available": _state_available(result_state),
                "history": copy.deepcopy(result_state["history"]),
                "providerCalls": 0,
            }
        status = "resolved"
    elif outcome == "unknown":
        status = "pending_unknown"
    elif outcome == "succeeded":
        status = "settled"
    elif outcome == "failed":
        status = "failed_charged" if amount is not None else "failed_unresolved"
    else:
        status = "released"

    next_state = copy.deepcopy(state)
    entry = _apply_call(next_state, call_id, call, outcome, amount, request_id)
    next_state["history"].append(dict(entry))
    return {
        "status": status,
        "outcome": outcome,
        "charged": entry["charged"],
        "duplicate": False,
        "callId": call_id,
        "state": next_state,
        "settled": next_state["settled"],
        "pending": next_state["pending"],
        "available": _state_available(next_state),
        "history": copy.deepcopy(next_state["history"]),
        "providerCalls": 0,
    }
