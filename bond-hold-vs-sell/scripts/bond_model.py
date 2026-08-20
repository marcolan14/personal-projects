from datetime import date

from dateutil.relativedelta import relativedelta

from tax import GOVERNMENT_RATE as TAX_RATE

DAYS_PER_YEAR = 365.25


def _years_from_now(today, when):
    return (when - today).days / DAYS_PER_YEAR


def _discount(cash, inflation_rate, years):
    if years <= 0:
        return cash
    return cash / (1 + inflation_rate) ** years


def _coupon_step(frequency):
    return relativedelta(months=int(12 / frequency))


def _build_full_schedule(bond):
    """List of (date, annual_rate) for every coupon from issue to maturity,
    built forward from issue_date. A step-up bond (e.g. BTP Valore) applies
    a different rate for each tier of its `step_up_schedule`
    ([(years, rate), ...]); a flat-rate bond just repeats `coupon_rate`.
    A zero-coupon bond (frequency 0) has no periodic coupons — only the
    final redemption at maturity."""
    frequency = bond["coupon_frequency"]
    if frequency == 0:
        return [(bond["maturity_date"], 0.0)]

    step = _coupon_step(frequency)
    schedule = []
    current = bond["issue_date"]

    if bond.get("step_up_schedule"):
        for years, rate in bond["step_up_schedule"]:
            for _ in range(years * frequency):
                current += step
                schedule.append((current, rate))
    else:
        rate = bond["coupon_rate"]
        while current < bond["maturity_date"]:
            current += step
            schedule.append((current, rate))

    if schedule[-1][0] != bond["maturity_date"]:
        raise ValueError(
            "il calendario cedole calcolato non termina alla data di scadenza "
            "attesa: controlla issue_date/maturity_date/step_up_schedule"
        )
    return schedule


def _split_schedule(bond, schedule, today):
    """(last_coupon_date, remaining) — remaining is the list of (date,
    rate) tuples still to be paid after `today`."""
    past = [entry for entry in schedule if entry[0] <= today]
    remaining = [entry for entry in schedule if entry[0] > today]
    last_coupon_date = past[-1][0] if past else bond.get("issue_date", schedule[0][0])
    return last_coupon_date, remaining


def evaluate_sell_now(bond, current_price_pct, today=None):
    today = today or date.today()
    face_total = bond["quantity"] * bond["face_value"]

    accrued_interest = 0.0
    if bond["coupon_frequency"] and bond.get("quote_mode") != "dirty":
        frequency = bond["coupon_frequency"]
        schedule = _build_full_schedule(bond)
        last_coupon, remaining = _split_schedule(bond, schedule, today)
        current_rate = remaining[0][1] if remaining else schedule[-1][1]
        period_coupon = face_total * current_rate / frequency
        period_days = (last_coupon + _coupon_step(frequency) - last_coupon).days
        accrued_days = max(0, (today - last_coupon).days)
        accrued_interest = period_coupon * min(accrued_days / period_days, 1.0)

    sale_value = face_total * current_price_pct / 100
    capital_gain = face_total * (current_price_pct - bond["purchase_price_pct"]) / 100
    tax_due = TAX_RATE * (accrued_interest + max(capital_gain, 0))
    net_now = sale_value + accrued_interest - tax_due

    return {
        "sale_value": sale_value,
        "accrued_interest": accrued_interest,
        "capital_gain": capital_gain,
        "tax": tax_due,
        "net_now": net_now,
    }


def evaluate_hold_to_maturity(bond, inflation_rate, today=None):
    today = today or date.today()
    face_total = bond["quantity"] * bond["face_value"]
    frequency = bond["coupon_frequency"]

    schedule = _build_full_schedule(bond)
    _, remaining = _split_schedule(bond, schedule, today)

    # The loyalty bonus ("premio fedeltà" on BTP Valore) is only paid if
    # held from original placement all the way to maturity — selling early
    # forfeits it regardless of past eligibility, so it never affects
    # evaluate_sell_now, only the final cash flow here.
    loyalty_bonus = 0.0
    if bond.get("loyalty_bonus_eligible") and bond.get("loyalty_bonus_pct"):
        loyalty_bonus = face_total * bond["loyalty_bonus_pct"]

    result_schedule = []
    for i, (pay_date, rate) in enumerate(remaining):
        is_final = i == len(remaining) - 1
        period_coupon = face_total * rate / frequency if frequency else 0.0
        gross = period_coupon
        capital_gain = 0.0
        bonus_here = loyalty_bonus if is_final else 0.0

        if is_final:
            redemption = face_total * bond["redemption_value_pct"] / 100
            capital_gain = face_total * (
                bond["redemption_value_pct"] - bond["purchase_price_pct"]
            ) / 100
            gross += redemption + bonus_here

        tax_due = TAX_RATE * (period_coupon + max(capital_gain, 0) + bonus_here)
        net = gross - tax_due
        years = _years_from_now(today, pay_date)
        discounted = _discount(net, inflation_rate, years)

        result_schedule.append(
            {
                "date": pay_date,
                "gross": gross,
                "capital_gain": capital_gain,
                "loyalty_bonus": bonus_here,
                "tax": tax_due,
                "net": net,
                "years_from_now": years,
                "discounted": discounted,
            }
        )

    hold_pv = sum(row["discounted"] for row in result_schedule)
    return {"schedule": result_schedule, "hold_pv": hold_pv}
