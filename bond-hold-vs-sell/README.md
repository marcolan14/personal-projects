# Bond hold-vs-sell

A local tool that answers one question for a bond I already own: sell it now,
or hold it to maturity? It computes both paths' after-tax cash flows —
market sale + accrued interest vs. remaining coupons + final coupon and
redemption — discounts everything back to today's euros using an inflation
rate, and prints a plain-Italian recommendation with the € difference.

## Privacy model

This repo contains **code only**. Bond holdings (ISINs, quantities,
purchase prices) live in `~/investments-data/bonds.yaml`, outside this repo,
and are never committed. See `templates/bonds.example.yaml` for the expected
format (placeholder data only). This is the same directory used by the
`portfolio-advisor` project.

## Layout

- `scripts/` — pipeline code (`main.py` is the entry point)
- `templates/` — example/placeholder version of the data file
- Real data (not in git): `~/investments-data/bonds.yaml`

## Usage

```
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/main.py
```

You'll be prompted to pick a saved bond (or add a new one — just its ISIN,
quantity, and purchase price; nothing else). Coupon rate, coupon frequency,
maturity date, and the current market price are then fetched live from
Borsa Italiana's MOT bond pages, shown as editable defaults. You'll also be
asked to confirm an inflation rate assumption (a live Eurostat figure for
Italy is suggested as the default, editable).

For step-up bonds like BTP Valore (different coupon rates for different
year ranges) it also picks up the full coupon schedule and, if the bond
carries a loyalty bonus ("premio fedeltà"), asks whether you bought at the
original placement and held it since — if so, the bonus is included in the
hold-to-maturity payoff (it's forfeited if you sell early, regardless of
when you originally bought).

**Note on BTP Valore ISINs:** MEF's placement announcements quote the ISIN
used *during the subscription window*, which is often different from the
ISIN the bond actually trades under on Borsa Italiana afterwards. If a BTP
Valore ISIN isn't found, search borsaitaliana.it for the bond by name to
find its real trading ISIN.

## Assumptions & simplifications

- All bonds are assumed to be Italian government bonds (BTP/BOT/CCT/CTZ),
  taxed at the 12.5% government rate on both coupon interest and capital
  gains.
- Instrument data (coupon rate, frequency, maturity, issue date, quoting
  convention, step-up schedule, loyalty bonus) is scraped from Borsa
  Italiana's MOT bond detail pages
  (`borsa/obbligazioni/mot/{btp,bot,cct,ctz}/scheda/{ISIN}-MOTX.html`), tried
  in that category order since the URL encodes the instrument type. If the
  ISIN isn't found under any of them, or a field can't be parsed, the tool
  falls back to asking for coupon rate/frequency/maturity manually (step-up
  schedules and loyalty bonuses aren't supported in the manual fallback —
  only flat-rate bonds are).
- For CCT (floating-rate) bonds, the current coupon rate is assumed to stay
  constant for all remaining coupons — the site only reports today's rate,
  not future resets.
- Step-up coupon tiers and the loyalty bonus are parsed from the site's
  free-text "Descrizione Payout" field, which follows a fairly consistent
  phrasing for BTP Valore issuances but isn't a guaranteed stable format —
  if MEF changes the wording for a future issuance, parsing may fail and
  fall back to manual entry.
- Face value is assumed to be the standard €1,000 nominal unit used by all
  MOT-listed government bonds.
- Day count is Actual/365.25 for both accrued-interest proration and
  discounting — not the exact ISMA/30-360 convention a broker might use.
- Capital losses reduce the tax due on that leg to zero but are not
  refunded or carried forward against other gains ("zainetto fiscale" is
  out of scope).
- Redemption at maturity is assumed to happen at the entered
  `redemption_value_pct` — no embedded options (call/put) are modeled.
