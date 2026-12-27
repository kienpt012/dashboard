import os
from pathlib import Path

from dotenv import load_dotenv

MODULE_DIR = Path(__file__).resolve().parent
load_dotenv(MODULE_DIR.parent / ".env")
root = os.getenv("TTHC_DATA_DIR")
BASE_DIR = str(Path(root).resolve() / MODULE_DIR.name if root else MODULE_DIR)
