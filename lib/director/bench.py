"""BENCH-001：《灯河》三集真实制作的指标计算与分母校验纯规则。

按画幅与币种分别聚合：每分成本 = 实付总额（分）× 60 / 成片秒数，
入选率 = 入选数 / 生成数 × 100；零分母或缺账单返回 unknown，不猜零。
自动化仿真与授权实拍分开记账；只有全部集均为真实拍摄、交付实片且经导演
确认签收时最终状态才为 accepted，否则保持待实拍 pending_real_shoot。
纯函数：不写盘、不联网、不发起真实计费。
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


def _clone_json(value: Any) -> Any:
    _validate_json(value)
    return copy.deepcopy(value)


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _is_number(value):
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(float(value))


def _clean_number(value):
    number = Decimal(str(value))
    if number == number.to_integral_value():
        return int(number)
    return float(number)


def _ratio(numerator, denominator, multiplier=1):
    if denominator == 0:
        return None
    result = (Decimal(str(numerator)) * Decimal(multiplier) / Decimal(str(denominator))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    if result == result.to_integral_value():
        return int(result)
    return float(result)


FORMATS = ("9:16", "16:9")
LIVE_SOURCES = ("live", "real", "authorized_live")
SIMULATION_SOURCES = ("simulation", "simulated", "auto", "sim")
REQUIRED_EPISODE_FIELDS = ("episode", "format", "seconds", "selected", "generated")


def _parse_episode(raw, index, default_currency):
    path = f"episodes[{index}]"
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "集必须是对象", path=path)
    for key in REQUIRED_EPISODE_FIELDS:
        if key not in raw:
            raise DirectorError("missing_field", f"缺少 {key}", path=f"{path}.{key}")
    episode = raw["episode"]
    if not isinstance(episode, (int, str)) or isinstance(episode, bool) or episode == "":
        raise DirectorError("invalid_field", "episode 必须是整数或非空字符串", path=f"{path}.episode")
    fmt = raw["format"]
    if fmt not in FORMATS:
        raise DirectorError("invalid_format", f"未知画幅：{fmt}", path=f"{path}.format", affected_ids=[str(episode)])
    seconds = raw["seconds"]
    if not _is_number(seconds) or float(seconds) < 0:
        raise DirectorError("invalid_field", "seconds 必须是非负数", path=f"{path}.seconds", affected_ids=[episode])
    selected = raw["selected"]
    generated = raw["generated"]
    if not _is_int(selected) or selected < 0:
        raise DirectorError("invalid_field", "selected 必须是非负整数", path=f"{path}.selected", affected_ids=[episode])
    if not _is_int(generated) or generated < 0:
        raise DirectorError(
            "invalid_field", "generated 必须是非负整数", path=f"{path}.generated", affected_ids=[episode]
        )

    currency = raw.get("currency", default_currency)
    if not isinstance(currency, str) or len(currency) != 3 or not currency.isupper() or not currency.isalpha():
        raise DirectorError(
            "invalid_currency", "币种必须是三位大写字母代码", path=f"{path}.currency", affected_ids=[episode]
        )

    source = raw.get("source", "simulation")
    if not isinstance(source, str) or source not in (*LIVE_SOURCES, *SIMULATION_SOURCES):
        raise DirectorError("invalid_source", f"未知来源：{source}", path=f"{path}.source", affected_ids=[episode])
    is_live = source in LIVE_SOURCES

    paid_cents = raw.get("paidCents")
    if paid_cents is not None and (not _is_int(paid_cents) or paid_cents < 0):
        raise DirectorError(
            "invalid_field", "paidCents 必须是非负整数或 null", path=f"{path}.paidCents", affected_ids=[episode]
        )
    estimated_cents = raw.get("estimatedCents")
    if estimated_cents is not None and (not _is_int(estimated_cents) or estimated_cents < 0):
        raise DirectorError(
            "invalid_field", "estimatedCents 必须是非负整数", path=f"{path}.estimatedCents", affected_ids=[episode]
        )

    final_delivered = raw.get("finalDelivered", raw.get("delivered", False))
    if not isinstance(final_delivered, bool):
        raise DirectorError(
            "invalid_field", "finalDelivered 必须是布尔值", path=f"{path}.finalDelivered", affected_ids=[episode]
        )
    director_approved = raw.get("directorApproved", raw.get("signedOff", False))
    if not isinstance(director_approved, bool):
        raise DirectorError(
            "invalid_field", "directorApproved 必须是布尔值", path=f"{path}.directorApproved", affected_ids=[episode]
        )

    model = raw.get("model")
    if model is not None and (not isinstance(model, str) or not model):
        raise DirectorError("invalid_field", "model 必须是非空字符串", path=f"{path}.model", affected_ids=[episode])
    calls = raw.get("calls")
    if calls is not None and (not _is_int(calls) or calls < 0):
        raise DirectorError("invalid_field", "calls 必须是非负整数", path=f"{path}.calls", affected_ids=[episode])
    discarded = raw.get("discardedVersions")
    if discarded is not None and (not _is_int(discarded) or discarded < 0):
        raise DirectorError(
            "invalid_field",
            "discardedVersions 必须是非负整数",
            path=f"{path}.discardedVersions",
            affected_ids=[episode],
        )
    human_minutes = raw.get("humanMinutes")
    if human_minutes is not None and (not _is_number(human_minutes) or float(human_minutes) < 0):
        raise DirectorError(
            "invalid_field", "humanMinutes 必须是非负数", path=f"{path}.humanMinutes", affected_ids=[episode]
        )

    defects_raw = raw.get("defects", {})
    if not isinstance(defects_raw, dict):
        raise DirectorError("invalid_field", "defects 必须是对象", path=f"{path}.defects", affected_ids=[episode])
    defects = {}
    for key in ("axisCrossing", "misalignment", "appearance", "discardedTakes", "reworkMinutes"):
        value = defects_raw.get(key, 0)
        if key == "reworkMinutes":
            if not _is_number(value) or float(value) < 0:
                raise DirectorError(
                    "invalid_field", "reworkMinutes 必须是非负数", path=f"{path}.defects.{key}", affected_ids=[episode]
                )
        elif not _is_int(value) or value < 0:
            raise DirectorError(
                "invalid_field", f"{key} 必须是非负整数", path=f"{path}.defects.{key}", affected_ids=[episode]
            )
        defects[key] = value

    return {
        "episode": episode,
        "format": fmt,
        "currency": currency,
        "seconds": seconds,
        "selected": selected,
        "generated": generated,
        "paidCents": paid_cents,
        "estimatedCents": estimated_cents,
        "source": source,
        "live": is_live,
        "finalDelivered": final_delivered,
        "directorApproved": director_approved,
        "model": model,
        "calls": calls,
        "discardedVersions": discarded,
        "humanMinutes": human_minutes,
        "defects": defects,
        "missingBill": "paidCents" not in raw or paid_cents is None,
    }


def _aggregate(records):
    seconds_total = sum(Decimal(str(item["seconds"])) for item in records)
    seconds_value = _clean_number(seconds_total) if records else 0
    selected = sum(item["selected"] for item in records)
    generated = sum(item["generated"] for item in records)
    missing = [item["episode"] for item in records if item["missingBill"]]
    if missing:
        paid_total = None
        cost = None
    else:
        paid_total = sum(item["paidCents"] for item in records)
        cost = _ratio(paid_total, seconds_value, 60) if seconds_total != 0 else None
    if seconds_total == 0:
        cost = None
    yield_percent = _ratio(selected, generated, 100) if generated != 0 else None
    unknown_reasons = []
    if paid_total is None:
        unknown_reasons.append("missing_bill")
    if seconds_total == 0:
        unknown_reasons.append("zero_seconds")
    if generated == 0:
        unknown_reasons.append("zero_generated")
    return {
        "seconds": seconds_value,
        "paidCents": paid_total,
        "estimatedCents": (
            None
            if any(item["estimatedCents"] is None for item in records)
            else sum(item["estimatedCents"] for item in records)
        ),
        "selected": selected,
        "generated": generated,
        "costPerMinuteCents": cost,
        "yieldPercent": yield_percent,
        "missingBills": missing,
        "unknown": bool(unknown_reasons),
        "unknownReasons": unknown_reasons,
    }


def measure_run(payload: dict[str, Any]) -> dict[str, Any]:
    """按画幅/币种聚合真实制作指标并给出验收状态；缺失分母/账单保持 unknown。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")

    default_currency = snapshot.get("currency", "CNY")
    if (
        not isinstance(default_currency, str)
        or len(default_currency) != 3
        or not default_currency.isupper()
        or not default_currency.isalpha()
    ):
        raise DirectorError("invalid_currency", "币种必须是三位大写字母代码", path="currency")

    aggregate_override: tuple[int, int] | None = None
    if "episodes" in snapshot:
        raw_episodes = snapshot["episodes"]
        if not isinstance(raw_episodes, list):
            raise DirectorError("invalid_field", "episodes 必须是数组", path="episodes")
        records = []
        seen = set()
        for index, raw in enumerate(raw_episodes):
            record = _parse_episode(raw, index, default_currency)
            if record["episode"] in seen:
                raise DirectorError(
                    "duplicate_episode",
                    f"集号重复：{record['episode']}",
                    path=f"episodes[{index}].episode",
                    affected_ids=[record["episode"]],
                )
            seen.add(record["episode"])
            records.append(record)
    else:
        for key in ("seconds", "paidCents", "selected", "generated"):
            if key not in snapshot:
                raise DirectorError("missing_field", f"缺少 {key}", path=key)
        raw_seconds = snapshot["seconds"]
        raw_paid = snapshot["paidCents"]
        if not isinstance(raw_seconds, list):
            raise DirectorError("invalid_field", "seconds 必须是数组", path="seconds")
        if not isinstance(raw_paid, list):
            raise DirectorError("invalid_field", "paidCents 必须是数组", path="paidCents")
        if len(raw_seconds) != len(raw_paid):
            raise DirectorError("invalid_field", "seconds 与 paidCents 长度不一致", path="paidCents")
        if len(raw_seconds) == 0:
            raise DirectorError("invalid_field", "至少需要一集样本", path="seconds")
        fmt = snapshot.get("format", "9:16")
        if fmt not in FORMATS:
            raise DirectorError("invalid_format", f"未知画幅：{fmt}", path="format")
        selected = snapshot["selected"]
        generated = snapshot["generated"]
        if not _is_int(selected) or selected < 0:
            raise DirectorError("invalid_field", "selected 必须是非负整数", path="selected")
        if not _is_int(generated) or generated < 0:
            raise DirectorError("invalid_field", "generated 必须是非负整数", path="generated")
        selected_total = selected
        generated_total = generated
        records = []
        for index, (seconds, paid) in enumerate(zip(raw_seconds, raw_paid, strict=True)):
            path = f"seconds[{index}]"
            if not _is_number(seconds) or float(seconds) < 0:
                raise DirectorError("invalid_field", "seconds 项必须是正数", path=path)
            if paid is not None and (not _is_int(paid) or paid < 0):
                raise DirectorError("invalid_field", "paidCents 项必须是非负整数或 null", path=f"paidCents[{index}]")
            records.append(
                {
                    "episode": index + 1,
                    "format": fmt,
                    "currency": default_currency,
                    "seconds": seconds,
                    "selected": 0,
                    "generated": 0,
                    "paidCents": paid,
                    "estimatedCents": None,
                    "source": "simulation",
                    "live": False,
                    "finalDelivered": False,
                    "directorApproved": False,
                    "model": None,
                    "calls": None,
                    "discardedVersions": None,
                    "humanMinutes": None,
                    "defects": {
                        "axisCrossing": 0,
                        "misalignment": 0,
                        "appearance": 0,
                        "discardedTakes": 0,
                        "reworkMinutes": 0,
                    },
                    "missingBill": paid is None,
                }
            )
        # 简写模式的总入选/生成数用于整体产率
        total_selected_input = selected_total
        total_generated_input = generated_total
        aggregate_override = (total_selected_input, total_generated_input)

    group_records: dict[str, list[dict[str, Any]]] = {}
    for record in records:
        key = f"{record['format']}|{record['currency']}"
        group_records.setdefault(key, []).append(record)

    groups: dict[str, dict[str, Any]] = {}
    for key, items in group_records.items():
        aggregate = _aggregate(items)
        if aggregate_override is not None:
            selected_total, generated_total = aggregate_override
            aggregate["selected"] = selected_total
            aggregate["generated"] = generated_total
            aggregate["yieldPercent"] = _ratio(selected_total, generated_total, 100) if generated_total != 0 else None
            reasons = [reason for reason in aggregate["unknownReasons"] if reason != "zero_generated"]
            if generated_total == 0 and "zero_generated" not in reasons:
                reasons.append("zero_generated")
            aggregate["unknownReasons"] = reasons
            aggregate["unknown"] = bool(reasons)
        aggregate["episodes"] = [item["episode"] for item in items]
        groups[key] = aggregate

    # 台账：自动化仿真与授权实拍分开，不混合计费
    simulation = [item for item in records if not item["live"]]
    live = [item for item in records if item["live"]]
    ledger = {
        "simulation": {
            "episodes": [item["episode"] for item in simulation],
            "seconds": _clean_number(sum(Decimal(str(item["seconds"])) for item in simulation)) if simulation else 0,
            "paidCents": (
                None
                if any(item["missingBill"] for item in simulation)
                else sum(item["paidCents"] for item in simulation)
            ),
            "separate": True,
        },
        "authorizedLive": {
            "episodes": [item["episode"] for item in live],
            "seconds": _clean_number(sum(Decimal(str(item["seconds"])) for item in live)) if live else 0,
            "paidCents": (
                None if any(item["missingBill"] for item in live) else sum(item["paidCents"] for item in live)
            ),
            "separate": True,
        },
    }

    # 总体指标：仅在单一（画幅,币种）分组时给出，混合分组保留各分组独立验收
    seconds_total = _clean_number(sum(Decimal(str(item["seconds"])) for item in records)) if records else 0
    selected_input = (
        aggregate_override[0] if aggregate_override is not None else sum(item["selected"] for item in records)
    )
    generated_input = (
        aggregate_override[1] if aggregate_override is not None else sum(item["generated"] for item in records)
    )
    missing_bills = [item["episode"] for item in records if item["missingBill"]]
    if len(groups) == 1:
        only = next(iter(groups.values()))
        cost = only["costPerMinuteCents"]
        yield_percent = only["yieldPercent"]
        total_paid = only["paidCents"]
        unknown_reasons = list(only["unknownReasons"])
    elif not groups:
        cost = None
        yield_percent = None
        total_paid = None
        unknown_reasons = ["no_episodes"]
    else:
        cost = None
        yield_percent = None
        total_paid = (
            None if any(item["missingBill"] for item in records) else sum(item["paidCents"] for item in records)
        )
        unknown_reasons = ["multiple_groups"]
        if any(item["missingBill"] for item in records):
            unknown_reasons.append("missing_bill")

    # 验收状态：仅当全部集均为真实授权实拍、交付实片且导演确认签收
    simulation_episodes = [item["episode"] for item in records if not item["live"]]
    missing_final_video = [item["episode"] for item in records if not item["finalDelivered"]]
    missing_signoff = [item["episode"] for item in records if not item["directorApproved"]]
    all_live = bool(records) and not simulation_episodes
    all_delivered = bool(records) and not missing_final_video
    all_approved = bool(records) and not missing_signoff
    accepted = all_live and all_delivered and all_approved
    final_status = "accepted" if accepted else "pending_real_shoot"
    status_reasons = []
    if not records:
        status_reasons.append("no_episodes")
        final_status = "pending_real_shoot"
    else:
        if simulation_episodes:
            status_reasons.append("simulation_or_unverified_source")
        if missing_final_video:
            status_reasons.append("missing_final_video")
        if missing_signoff:
            status_reasons.append("missing_director_signoff")

    comparison = {
        "axisCrossing": sum(item["defects"]["axisCrossing"] for item in records),
        "misalignment": sum(item["defects"]["misalignment"] for item in records),
        "appearance": sum(item["defects"]["appearance"] for item in records),
        "discardedTakes": sum(item["defects"]["discardedTakes"] for item in records),
        "reworkMinutes": _clean_number(sum(Decimal(str(item["defects"]["reworkMinutes"])) for item in records))
        if records
        else 0,
        "paidCents": total_paid,
    }

    episode_records = [
        {
            "episode": item["episode"],
            "format": item["format"],
            "currency": item["currency"],
            "seconds": _clean_number(item["seconds"]),
            "model": item["model"],
            "calls": item["calls"],
            "selected": item["selected"],
            "generated": item["generated"],
            "discardedVersions": (
                item["discardedVersions"]
                if item["discardedVersions"] is not None
                else max(0, item["generated"] - item["selected"])
            ),
            "humanMinutes": _clean_number(item["humanMinutes"]) if item["humanMinutes"] is not None else None,
            "estimatedCents": item["estimatedCents"],
            "paidCents": item["paidCents"],
            "source": item["source"],
            "live": item["live"],
            "finalDelivered": item["finalDelivered"],
            "directorApproved": item["directorApproved"],
        }
        for item in records
    ]

    aspect_acceptance = {}
    for aspect in FORMATS:
        items = [item for item in records if item["format"] == aspect]
        if items:
            aspect_acceptance[aspect] = {
                "episodes": [item["episode"] for item in items],
                "accepted": all(item["live"] and item["finalDelivered"] and item["directorApproved"] for item in items),
                "seconds": _clean_number(sum(Decimal(str(item["seconds"])) for item in items)),
            }

    return {
        "costPerMinuteCents": cost,
        "yieldPercent": yield_percent,
        "seconds": seconds_total,
        "totalPaidCents": total_paid,
        "selected": selected_input,
        "generated": generated_input,
        "unknown": bool(unknown_reasons),
        "unknownReasons": unknown_reasons,
        "costUnknown": cost is None,
        "yieldUnknown": yield_percent is None,
        "missingBills": missing_bills,
        "groups": groups,
        "groupKeys": list(groups),
        "ledger": ledger,
        "bookkeepingSeparate": True,
        "episodeRecords": episode_records,
        "comparisonSummary": comparison,
        "finalStatus": final_status,
        "finalStatusReasons": status_reasons,
        "acceptance": {
            "allLive": all_live,
            "allDelivered": all_delivered,
            "allDirectorApproved": all_approved,
            "accepted": accepted,
        },
        "simulationEpisodes": simulation_episodes,
        "missingFinalVideo": missing_final_video,
        "missingDirectorSignoff": missing_signoff,
        "acceptanceByAspect": aspect_acceptance,
        "deidentified": True,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
