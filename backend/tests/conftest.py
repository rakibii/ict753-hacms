import os
import sys
from pathlib import Path

os.environ.setdefault("API_SECRET_KEY", "test-only-secret-not-used-in-production-32b")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
