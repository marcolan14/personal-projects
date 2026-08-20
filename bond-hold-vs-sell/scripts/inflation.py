import requests

EUROSTAT_URL = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_manr"
TIMEOUT = 10


def fetch_italy_hicp_inflation(default=0.02):
    """Latest year-on-year HICP inflation rate for Italy (all-items),
    from Eurostat's free public API. Falls back to `default` on any
    request/parsing error, since this is a best-effort convenience default
    the user can always override."""
    try:
        resp = requests.get(
            EUROSTAT_URL,
            params={"format": "JSON", "geo": "IT", "coicop": "CP00", "lastTimePeriod": 1},
            timeout=TIMEOUT,
        )
        resp.raise_for_status()
        values = resp.json()["value"]
        latest = next(iter(values.values()))
        return round(latest / 100, 4)
    except Exception:
        return default
