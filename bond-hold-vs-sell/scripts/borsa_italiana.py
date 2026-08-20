import html
import re
from datetime import date

import requests

HEADERS = {"User-Agent": "Mozilla/5.0"}
TIMEOUT = 20

# The detail page URL encodes the instrument category, so a plain ISIN
# lookup has to try each Italian government bond category MOT lists
# separately until one returns a 200 with a matching ISIN.
CATEGORIES = ["btp", "bot", "cct", "ctz"]

FREQUENCY_MAP = {
    "Annuale": 1,
    "Semestrale": 2,
    "Trimestrale": 4,
    "Mensile": 12,
}

# "Corso Secco" = clean price (accrued interest added separately at sale).
# "Corso Tel Quel" = all-in price (accrued/discount already included) —
# used for zero-coupon BOTs.
QUOTE_MODE_MAP = {
    "Corso Secco": "clean",
    "Corso Tel Quel": "dirty",
}

# BTP Valore's "Descrizione Payout" field spells out its step-up coupon
# tiers and loyalty bonus in a fairly formulaic Italian sentence, e.g.:
# "Per i primi 3 anni vi sarà un tasso pari al 4,10% e per i secondi 2
# anni un tasso pari al 4,50%. [...] diritto al "Premio Fedeltà" pari al
# 0,5 per cento lordo sul capitale nominale investito."
STEP_UP_PATTERN = re.compile(
    r"per i \w+ (\d+) anni?[^%]*?tasso (?:annuo )?pari al ([\d,]+)\s*%",
    re.IGNORECASE,
)
LOYALTY_PATTERN = re.compile(
    r"Premio Fedelt\S*.*?pari al ([\d,]+)\s*per cento",
    re.IGNORECASE | re.DOTALL,
)


def _it_float(raw):
    return float(raw.rstrip("%").replace(".", "").replace(",", "."))


def _it_date(raw, allow_future=True):
    # Two-digit year: default to 20xx, since Italy has issued BTPs out to
    # 2072 and Python's strptime %y would wrongly read "72" as 1972. But an
    # issue date (allow_future=False) can never be in the future — some
    # still-active bonds were issued in the 1990s, so "96" there means 1996.
    day, month, yy = raw.strip().split("/")
    day, month, yy = int(day), int(month), int(yy)
    year = 2000 + yy
    if not allow_future and year > date.today().year:
        year -= 100
    return date(year, month, day)


def _extract(text, label):
    pattern = re.compile(
        r"<strong>\s*" + re.escape(label) + r"\s*</strong>.*?"
        r'<span[^>]*class="t-text -right"[^>]*>(.*?)</span>',
        re.DOTALL,
    )
    match = pattern.search(text)
    if not match:
        return None
    value = re.sub(r"\s+", " ", match.group(1)).strip()
    return value or None


def _extract_last_price(text):
    match = re.search(r'-formatPrice">\s*<strong>([^<]+)</strong>', text)
    return _it_float(match.group(1)) if match else None


def _extract_payout_description(text):
    # Unlike the other reference-data fields, this value's <span> doesn't
    # carry the "-right" class, so it needs its own pattern.
    match = re.search(
        r'<strong>\s*Descrizione Payout\s*</strong>.*?<td>\s*<span class="t-text">(.*?)</span>',
        text,
        re.DOTALL,
    )
    if not match:
        return None
    return re.sub(r"\s+", " ", match.group(1)).strip()


def _parse_step_up_and_loyalty(text):
    """Returns (step_up_schedule, loyalty_bonus_pct). step_up_schedule is
    None for a plain flat-rate bond, or a list of (years, annual_rate)
    tuples in chronological order for a step-up bond like BTP Valore.
    loyalty_bonus_pct is None unless a "Premio Fedeltà" is mentioned."""
    description = _extract_payout_description(text) or ""

    tiers = STEP_UP_PATTERN.findall(description)
    step_up_schedule = [(int(years), _it_float(rate) / 100) for years, rate in tiers] or None

    loyalty_match = LOYALTY_PATTERN.search(description)
    loyalty_bonus_pct = _it_float(loyalty_match.group(1)) / 100 if loyalty_match else None

    return step_up_schedule, loyalty_bonus_pct


def fetch_bond_data(isin):
    """Scrapes Borsa Italiana's MOT bond detail page for the given ISIN:
    name, last price, annual coupon rate, coupon frequency, maturity date,
    and clean/dirty quoting convention. Raises ValueError if the ISIN isn't
    found under any government bond category, or a required field is
    missing/unrecognized — callers should fall back to manual entry."""
    isin = isin.strip().upper()

    for category in CATEGORIES:
        url = f"https://www.borsaitaliana.it/borsa/obbligazioni/mot/{category}/scheda/{isin}-MOTX.html"
        resp = requests.get(url, params={"lang": "it"}, headers=HEADERS, timeout=TIMEOUT)
        if resp.status_code != 200:
            continue

        text = html.unescape(resp.text)
        found_isin = _extract(text, "Codice Isin")
        if not found_isin or found_isin.replace(" ", "").upper() != isin:
            continue

        maturity_raw = _extract(text, "Scadenza")
        if not maturity_raw:
            raise ValueError(f"campo Scadenza non trovato per {isin}")

        frequency_label = _extract(text, "Periodicità cedola") or ""
        if frequency_label == "":
            coupon_frequency = 0
        elif frequency_label in FREQUENCY_MAP:
            coupon_frequency = FREQUENCY_MAP[frequency_label]
        else:
            raise ValueError(f"periodicita' cedola non riconosciuta: {frequency_label!r}")

        issue_raw = _extract(text, "Data Godimento")
        if coupon_frequency and not issue_raw:
            raise ValueError(f"campo Data Godimento non trovato per {isin}")
        issue_date = _it_date(issue_raw, allow_future=False) if issue_raw else None

        step_up_schedule, loyalty_bonus_pct = _parse_step_up_and_loyalty(text)

        if step_up_schedule:
            coupon_rate = step_up_schedule[0][1]
        else:
            # Depending on instrument type, only one of these two fields is
            # actually populated server-side: fixed-rate BTPs fill in the
            # per-period rate but leave the annual one blank, while CCT
            # floaters do the opposite.
            periodic_raw = _extract(text, "Tasso Cedola Periodale")
            annual_raw = _extract(text, "Tasso Cedola su base Annua")
            if not coupon_frequency:
                coupon_rate = 0.0
            elif periodic_raw:
                coupon_rate = _it_float(periodic_raw) / 100 * coupon_frequency
            elif annual_raw:
                coupon_rate = _it_float(annual_raw) / 100
            else:
                raise ValueError(f"tasso di cedola non trovato per {isin}")

        quote_mode_raw = _extract(text, "Modalità di Negoziazione") or ""
        quote_mode = QUOTE_MODE_MAP.get(quote_mode_raw, "clean")

        return {
            "name": _extract(text, "Denominazione") or isin,
            "last_price": _extract_last_price(text),
            "coupon_rate": coupon_rate,
            "coupon_frequency": coupon_frequency,
            "coupon_frequency_label": frequency_label or "Zero coupon",
            "issue_date": issue_date,
            "maturity_date": _it_date(maturity_raw),
            "quote_mode": quote_mode,
            "step_up_schedule": step_up_schedule,
            "loyalty_bonus_pct": loyalty_bonus_pct,
        }

    raise ValueError(
        f"ISIN {isin} non trovato su Borsa Italiana (BTP/BOT/CCT/CTZ). Se e' un "
        "BTP Valore, controlla di usare l'ISIN definitivo di negoziazione e non "
        "quello di collocamento (spesso diverso): cercalo su borsaitaliana.it."
    )
