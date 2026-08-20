from datetime import date, datetime

import yaml

import bond_model
import borsa_italiana
import config
import inflation

FREQUENCY_LABELS = {0: "Zero coupon", 1: "Annuale", 2: "Semestrale", 4: "Trimestrale", 12: "Mensile"}


def _parse_date(value):
    if isinstance(value, date):
        return value
    return datetime.strptime(str(value), "%Y-%m-%d").date()


def _load_holdings():
    if not config.BONDS_FILE.exists():
        return {}
    return yaml.safe_load(config.BONDS_FILE.read_text()) or {}


def _save_holdings(holdings):
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    config.BONDS_FILE.write_text(yaml.safe_dump(holdings, sort_keys=False))


def _prompt(label, cast=str, default=None):
    suffix = f" [{default}]" if default is not None else ""
    while True:
        raw = input(f"{label}{suffix}: ").strip()
        if not raw and default is not None:
            return default
        if not raw:
            continue
        try:
            return cast(raw)
        except ValueError:
            print("Valore non valido, riprova.")


def _prompt_yes_no(label, default=False):
    suffix = "S/n" if default else "s/N"
    raw = input(f"{label} ({suffix}): ").strip().lower()
    if not raw:
        return default
    return raw in ("s", "si", "sì", "y", "yes")


def _new_holding():
    isin = _prompt("ISIN")
    quantity = _prompt("Quantita' detenuta", int)
    purchase_price_eur = _prompt("Prezzo di acquisto per obbligazione (EUR)", float)
    redemption_value_pct = _prompt("Valore di rimborso a scadenza (% del nominale)", float, 100.0)
    return {
        "isin": isin,
        "quantity": quantity,
        "purchase_price_eur": purchase_price_eur,
        "redemption_value_pct": redemption_value_pct,
    }


def _select_holding(holdings):
    if holdings:
        print("Obbligazioni salvate:")
        for key in holdings:
            print(f"  {key!r}")
        choice = input("Scegli una chiave esistente o scrivi un nuovo nome: ").strip()
        # Be forgiving of copy-pasting the printed list above (bullet
        # prefix or surrounding quotes) rather than silently treating a
        # near-match as a brand new holding.
        choice = choice.strip("'\"")
        if choice.startswith("- "):
            choice = choice[2:].strip()
    else:
        choice = input("Nessuna obbligazione salvata. Scegli un nome per la nuova obbligazione: ").strip()

    if choice in holdings:
        return choice, holdings[choice]

    holding = _new_holding()
    holdings[choice] = holding
    _save_holdings(holdings)
    return choice, holding


def _fetch_or_prompt_market_data(isin):
    try:
        data = borsa_italiana.fetch_bond_data(isin)
        if data["step_up_schedule"]:
            tiers = ", ".join(f"{y}a {r * 100:.2f}%" for y, r in data["step_up_schedule"])
            print(f"Dati da Borsa Italiana: {data['name']} — cedola a step-up ({tiers})")
        else:
            print(
                f"Dati da Borsa Italiana: {data['name']} — cedola "
                f"{data['coupon_rate'] * 100:.3f}% {data['coupon_frequency_label']}"
            )
        print(f"Scadenza {data['maturity_date']}", end="")
        if data["loyalty_bonus_pct"]:
            print(f", premio fedeltà {data['loyalty_bonus_pct'] * 100:.2f}% se detenuto dal collocamento")
        else:
            print()
        return data
    except Exception as exc:
        print(f"Impossibile recuperare i dati da Borsa Italiana per {isin} ({exc}).")
        print("Inserisci i dati manualmente (i titoli a cedola step-up non sono supportati manualmente).")
        coupon_frequency = _prompt("Cedole per anno (0 per zero coupon, 1, 2 o 4)", int)
        coupon_rate = (
            _prompt("Tasso di cedola annuo (es. 0.035 per 3.5%)", float, 0.0) if coupon_frequency else 0.0
        )
        issue_date = _prompt("Data di godimento (AAAA-MM-GG)", _parse_date) if coupon_frequency else None
        return {
            "name": isin,
            "last_price": None,
            "coupon_rate": coupon_rate,
            "coupon_frequency": coupon_frequency,
            "coupon_frequency_label": FREQUENCY_LABELS.get(coupon_frequency, str(coupon_frequency)),
            "issue_date": issue_date,
            "maturity_date": _prompt("Data di scadenza (AAAA-MM-GG)", _parse_date),
            "quote_mode": "clean",
            "step_up_schedule": None,
            "loyalty_bonus_pct": None,
        }


def _print_breakdown(sell, hold):
    print("\n--- Vendita immediata ---")
    print(f"Valore di mercato:      {sell['sale_value']:>12,.2f} EUR")
    print(f"Rateo interessi:        {sell['accrued_interest']:>12,.2f} EUR")
    print(f"Plusvalenza imponibile: {max(sell['capital_gain'], 0):>12,.2f} EUR")
    print(f"Imposta:               -{sell['tax']:>12,.2f} EUR")
    print(f"Netto oggi:             {sell['net_now']:>12,.2f} EUR")

    print("\n--- Mantenimento fino a scadenza (flussi attualizzati) ---")
    for row in hold["schedule"]:
        bonus_note = f"  (incl. premio fedeltà {row['loyalty_bonus']:,.2f})" if row["loyalty_bonus"] else ""
        print(
            f"{row['date']}  lordo {row['gross']:>10,.2f}  "
            f"imposta {row['tax']:>9,.2f}  netto {row['net']:>10,.2f}  "
            f"attualizzato {row['discounted']:>10,.2f} EUR{bonus_note}"
        )
    print(f"Totale attualizzato:    {hold['hold_pv']:>12,.2f} EUR")


def main():
    holdings = _load_holdings()
    _, holding = _select_holding(holdings)

    market = _fetch_or_prompt_market_data(holding["isin"])

    price_default_eur = (
        round(market["last_price"] / 100 * config.STANDARD_FACE_VALUE, 2)
        if market["last_price"] is not None
        else None
    )
    current_price_eur = _prompt(
        "Prezzo di mercato attuale per obbligazione (EUR)", float, price_default_eur
    )
    current_price_pct = current_price_eur / config.STANDARD_FACE_VALUE * 100

    default_inflation = inflation.fetch_italy_hicp_inflation()
    inflation_rate = _prompt(
        "Tasso di inflazione da assumere (es. 0.02 per 2%)", float, default_inflation
    )

    purchase_price_pct = holding["purchase_price_eur"] / config.STANDARD_FACE_VALUE * 100

    loyalty_bonus_eligible = False
    if market.get("loyalty_bonus_pct"):
        loyalty_bonus_eligible = _prompt_yes_no(
            "Hai acquistato il titolo al collocamento e lo hai mantenuto da allora "
            "(diritto al premio fedeltà se lo tieni fino a scadenza)?"
        )

    bond = {
        "face_value": config.STANDARD_FACE_VALUE,
        "quantity": holding["quantity"],
        "purchase_price_pct": purchase_price_pct,
        "redemption_value_pct": holding["redemption_value_pct"],
        "coupon_rate": market["coupon_rate"],
        "coupon_frequency": market["coupon_frequency"],
        "issue_date": market["issue_date"],
        "maturity_date": market["maturity_date"],
        "quote_mode": market["quote_mode"],
        "step_up_schedule": market["step_up_schedule"],
        "loyalty_bonus_pct": market["loyalty_bonus_pct"],
        "loyalty_bonus_eligible": loyalty_bonus_eligible,
    }

    sell = bond_model.evaluate_sell_now(bond, current_price_pct)
    hold = bond_model.evaluate_hold_to_maturity(bond, inflation_rate)

    _print_breakdown(sell, hold)

    net_now = sell["net_now"]
    hold_pv = hold["hold_pv"]
    diff = abs(hold_pv - net_now)
    action = "mantenerla" if hold_pv > net_now else "venderla"

    print(
        f"\nSe vendi l'obbligazione ora incassi {net_now:,.2f}€, mentre se la mantieni "
        f"fino alla scadenza otterresti l'equivalente di {hold_pv:,.2f}€ in potere "
        f"d'acquisto odierno. Il consiglio e' di {action} perche' la differenza e' di "
        f"{diff:,.2f}€."
    )


if __name__ == "__main__":
    main()
