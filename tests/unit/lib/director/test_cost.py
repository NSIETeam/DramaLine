"""COST-001 估价、三层额度、预留与结算的单元测试。"""

import copy
import json

import pytest

from lib.director.cost import DirectorError, quote_budget, reserve_budget, settle_usage


def _quote(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "currency": "CNY",
        "limit": 10000,
        "settled": 6200,
        "pending": 3000,
        "proposed": 900,
    }
    data.update(extra)
    return data


def _state(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "currency": "CNY",
        "limit": 10000,
        "settled": 6200,
        "pending": 0,
        "reservations": {},
        "calls": {},
        "history": [],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = quote_budget(_quote())

    assert result["available"] == 800
    assert isinstance(result["available"], int)
    assert result["allowed"] is False
    assert isinstance(result["allowed"], bool)
    assert result["shortfall"] == 100
    assert result["status"] == "insufficient"
    assert result["currency"] == "CNY"
    assert result["proposed"] == 900
    assert result["layers"]["project"]["available"] == 800
    assert result["strictestLayer"] == "project"
    assert result["requiresAuthorization"] is False
    assert result["providerCalls"] == 0


def test_exact_exhaustion_is_allowed_and_over_by_one_is_not() -> None:
    exact = quote_budget(_quote(settled=6000, pending=3200, proposed=800))
    assert exact["available"] == 800
    assert exact["allowed"] is True
    assert exact["shortfall"] == 0
    assert exact["status"] == "allowed"

    over = quote_budget(_quote(settled=6000, pending=3200, proposed=801))
    assert over["allowed"] is False
    assert over["shortfall"] == 1

    zero = quote_budget({"currency": "CNY", "limit": 0, "settled": 0, "pending": 0, "proposed": 0})
    assert zero["available"] == 0
    assert zero["allowed"] is True
    assert zero["shortfall"] == 0


def test_layers_checked_in_order_and_strictest_limit_wins() -> None:
    result = quote_budget(
        {
            "currency": "CNY",
            "layers": {
                "project": {"limit": 10000, "settled": 6200, "pending": 3000},
                "episode": {"limit": 5000, "settled": 4000, "pending": 500},
                "reshoot": {"limit": 1000, "settled": 200, "pending": 700},
            },
            "proposed": 900,
        }
    )
    assert result["layers"]["project"]["available"] == 800
    assert result["layers"]["episode"]["available"] == 500
    assert result["layers"]["reshoot"]["available"] == 100
    assert result["available"] == 100
    assert result["strictestLayer"] == "reshoot"
    assert result["allowed"] is False
    assert result["shortfall"] == 800
    assert list(result["layers"]) == ["project", "episode", "reshoot"]

    ok = quote_budget(
        {
            "currency": "CNY",
            "layers": {
                "project": {"limit": 10000, "settled": 6200, "pending": 3000},
                "episode": {"limit": 5000, "settled": 4000, "pending": 500},
                "reshoot": {"limit": 1000, "settled": 200, "pending": 700},
            },
            "proposed": 100,
        }
    )
    assert ok["available"] == 100
    assert ok["allowed"] is True
    assert ok["shortfall"] == 0


def test_unknown_price_stays_unknown_and_cross_currency_requires_authorization() -> None:
    unknown = quote_budget(_quote(proposed=None))
    assert unknown["available"] == 800
    assert unknown["allowed"] is None
    assert unknown["shortfall"] is None
    assert unknown["status"] == "unknown"
    assert unknown["reason"] == "price_unknown"
    assert unknown["quoteKnown"] is False
    assert unknown["unknownPrice"] is True
    assert unknown["requiresAuthorization"] is True

    missing_price = quote_budget({"currency": "CNY", "limit": 10000, "settled": 6200, "pending": 3000})
    assert missing_price["allowed"] is None
    assert missing_price["status"] == "unknown"
    assert missing_price["available"] == 800

    cross = quote_budget(_quote(quoteCurrency="USD", explicitAuthorization=True))
    assert cross["crossCurrency"] is True
    assert cross["requiresAuthorization"] is True
    assert cross["explicitAuthorization"] is True
    assert cross["allowed"] is None
    assert cross["shortfall"] is None
    assert cross["status"] == "requires_authorization"
    assert cross["reason"] == "cross_currency"
    assert cross["available"] == 800


def test_invalid_amounts_currency_missing_fields_and_conflicts_raise() -> None:
    original = _quote()
    before = copy.deepcopy(original)
    quote_budget(original)
    assert original == before

    with pytest.raises(DirectorError) as negative:
        quote_budget(_quote(pending=-1))
    assert negative.value.code == "invalid_amount"
    assert negative.value.path == "pending"

    for bad in (9.5, 9.0, True, "900"):
        with pytest.raises(DirectorError) as decimal:
            quote_budget(_quote(proposed=bad))
        assert decimal.value.code == "invalid_amount"
        assert decimal.value.path == "proposed"

    with pytest.raises(DirectorError) as missing:
        quote_budget({"currency": "CNY", "limit": 10000, "settled": 6200})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "limit"

    with pytest.raises(DirectorError) as no_currency:
        quote_budget({"limit": 1, "settled": 0, "pending": 0, "proposed": 0})
    assert no_currency.value.code == "missing_field"
    assert no_currency.value.path == "currency"

    with pytest.raises(DirectorError) as bad_currency:
        quote_budget(_quote(currency="cny"))
    assert bad_currency.value.code == "invalid_currency"
    assert bad_currency.value.path == "currency"

    with pytest.raises(DirectorError) as conflict:
        quote_budget(_quote(layers={"project": {"limit": 10000, "settled": 1, "pending": 0}}))
    assert conflict.value.code == "invalid_field"
    assert conflict.value.path == "layers.project"


def test_concurrent_two_reservations_of_600_only_one_reserves_second_paused() -> None:
    state = _state(settled=9200, pending=0)  # available 800
    first = reserve_budget({"state": state, "request": {"requestId": "r1", "amount": 600}})
    assert first["allowed"] is True
    assert first["status"] == "reserved"
    assert first["availableBefore"] == 800
    assert first["availableAfter"] == 200
    assert first["state"]["pending"] == 600
    assert first["state"]["reservations"] == {"r1": 600}
    assert state["pending"] == 0

    second = reserve_budget({"state": first["state"], "request": {"requestId": "r2", "amount": 600}})
    assert second["allowed"] is False
    assert second["status"] == "paused"
    assert second["reason"] == "insufficient_budget"
    assert second["shortfall"] == 400
    assert second["availableBefore"] == 200
    assert second["availableAfter"] == 200
    assert second["state"] == first["state"]

    replay = reserve_budget({"state": first["state"], "request": {"requestId": "r1", "amount": 600}})
    assert replay["status"] == "duplicate"
    assert replay["duplicate"] is True
    assert replay["state"] == first["state"]
    assert replay["state"]["pending"] == 600

    unknown = reserve_budget({"state": state, "request": {"requestId": "r3", "amount": None}})
    assert unknown["allowed"] is None
    assert unknown["status"] == "unknown"
    assert unknown["state"] == state

    cross = reserve_budget({"state": state, "request": {"requestId": "r4", "amount": 10, "currency": "USD"}})
    assert cross["allowed"] is None
    assert cross["status"] == "requires_authorization"
    assert cross["state"] == state


def test_duplicate_settlement_of_same_call_id_deducts_once() -> None:
    reserved = reserve_budget({"state": _state(settled=9200), "request": {"requestId": "r1", "amount": 600}})
    state = reserved["state"]

    settled = settle_usage(
        {"state": state, "call": {"callId": "c1", "requestId": "r1", "amount": 550, "outcome": "succeeded"}}
    )
    assert settled["status"] == "settled"
    assert settled["charged"] == 550
    assert settled["settled"] == 9750
    assert settled["pending"] == 0
    assert settled["available"] == 250
    assert settled["state"]["reservations"] == {}
    assert settled["state"]["calls"]["c1"]["outcome"] == "succeeded"
    assert state["settled"] == 9200

    repeated = settle_usage(
        {"state": settled["state"], "call": {"callId": "c1", "requestId": "r1", "amount": 550, "outcome": "succeeded"}}
    )
    assert repeated["duplicate"] is True
    assert repeated["status"] == "duplicate"
    assert repeated["settled"] == 9750
    assert repeated["pending"] == 0
    assert repeated["state"] == settled["state"]
    assert len(repeated["history"]) == 1


def test_unknown_and_failed_calls_keep_reservation_and_stay_traceable() -> None:
    reserved = reserve_budget({"state": _state(settled=9200), "request": {"requestId": "r1", "amount": 600}})
    state = reserved["state"]

    pending_unknown = settle_usage({"state": state, "call": {"callId": "c1", "requestId": "r1", "outcome": "unknown"}})
    assert pending_unknown["status"] == "pending_unknown"
    assert pending_unknown["charged"] is None
    assert pending_unknown["settled"] == 9200
    assert pending_unknown["pending"] == 600
    assert pending_unknown["state"]["reservations"] == {"r1": 600}
    assert pending_unknown["history"][-1]["outcome"] == "unknown"
    assert pending_unknown["history"][-1]["charged"] is None

    # 已接单但结果不明时保留预留；确知未接单后才释放
    released = settle_usage(
        {"state": pending_unknown["state"], "call": {"callId": "c1", "requestId": "r1", "outcome": "not_accepted"}}
    )
    assert released["status"] == "resolved"
    assert released["charged"] == 0
    assert released["pending"] == 0
    assert released["settled"] == 9200
    assert released["available"] == 800
    assert released["history"][-1]["outcome"] == "not_accepted"

    failed_reserved = reserve_budget({"state": _state(settled=9200), "request": {"requestId": "r2", "amount": 400}})
    failed = settle_usage(
        {"state": failed_reserved["state"], "call": {"callId": "c2", "requestId": "r2", "outcome": "failed"}}
    )
    assert failed["status"] == "failed_unresolved"
    assert failed["charged"] is None
    assert failed["settled"] == 9200
    assert failed["pending"] == 400
    assert failed["history"][-1]["outcome"] == "failed"
    assert failed["history"][-1]["charged"] is None

    failed_zero = settle_usage(
        {"state": failed["state"], "call": {"callId": "c3", "requestId": "r2", "amount": 0, "outcome": "failed"}}
    )
    assert failed_zero["status"] == "failed_charged"
    assert failed_zero["charged"] == 0
    assert failed_zero["pending"] == 0
    assert failed_zero["settled"] == 9200


def test_deterministic_immutable_and_invalid_requests_raise() -> None:
    state = _state(settled=9200)
    before = copy.deepcopy(state)
    first = reserve_budget({"state": state, "request": {"requestId": "r1", "amount": 600}})
    second = reserve_budget({"state": state, "request": {"requestId": "r1", "amount": 600}})
    assert state == before
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["state"]["pending"] = 99999
    assert state == before

    with pytest.raises(DirectorError) as dup_request:
        reserve_budget({"state": state, "request": {"amount": 10}})
    assert dup_request.value.code == "missing_field"
    assert dup_request.value.path == "request.requestId"

    with pytest.raises(DirectorError) as negative:
        reserve_budget({"state": state, "request": {"requestId": "x", "amount": -5}})
    assert negative.value.code == "invalid_amount"
    assert negative.value.path == "request.amount"

    with pytest.raises(DirectorError) as float_amount:
        reserve_budget({"state": state, "request": {"requestId": "x", "amount": 1.5}})
    assert float_amount.value.code == "invalid_amount"
    assert float_amount.value.path == "request.amount"

    with pytest.raises(DirectorError) as bad_call:
        settle_usage({"state": state, "call": {"callId": "c1", "outcome": "succeeded"}})
    assert bad_call.value.code == "missing_field"
    assert bad_call.value.path == "call.amount"

    with pytest.raises(DirectorError) as bad_outcome:
        settle_usage({"state": state, "call": {"callId": "c1", "outcome": "weird"}})
    assert bad_outcome.value.code == "invalid_field"
    assert bad_outcome.value.path == "call.outcome"
