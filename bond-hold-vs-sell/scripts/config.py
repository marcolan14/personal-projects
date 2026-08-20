import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("PORTFOLIO_DATA_DIR", str(Path.home() / "investments-data")))

BONDS_FILE = DATA_DIR / "bonds.yaml"

# Standard nominal unit for Italian government bonds traded on MOT
# (BTP/BOT/CCT/CTZ are always denominated in units of EUR 1,000).
STANDARD_FACE_VALUE = 1000
