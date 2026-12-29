"""Atomic, process-safe access to traffic.json shared by AI and signal workers."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any, Callable, TypeVar

from filelock import FileLock

ROOT_DIR = Path(__file__).resolve().parents[1]
TRAFFIC_JSON = ROOT_DIR / "traffic_signal_simulation" / "traffic.json"
TRAFFIC_LOCK = Path(f"{TRAFFIC_JSON}.lock")

T = TypeVar("T")


def _read_unlocked() -> dict[str, Any]:
    try:
        with TRAFFIC_JSON.open("r", encoding="utf-8") as source:
            value = json.load(source)
    except (FileNotFoundError, json.JSONDecodeError):
        # Recover cleanly from a malformed state file left by an older writer.
        value = {}
    if not isinstance(value, dict):
        raise ValueError("traffic.json must contain a JSON object")
    return value


def _write_unlocked(data: dict[str, Any]) -> None:
    TRAFFIC_JSON.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(
        prefix=f".{TRAFFIC_JSON.name}.",
        suffix=".tmp",
        dir=TRAFFIC_JSON.parent,
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as target:
            json.dump(data, target, indent=4)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
        os.replace(temp_name, TRAFFIC_JSON)
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass


def read_traffic_data() -> dict[str, Any]:
    with FileLock(str(TRAFFIC_LOCK), timeout=10):
        return _read_unlocked()


def update_traffic_data(
    update: Callable[[dict[str, Any]], T],
) -> tuple[dict[str, Any], T]:
    """Run one read-modify-write transaction while preserving other writers' fields."""
    with FileLock(str(TRAFFIC_LOCK), timeout=10):
        data = _read_unlocked()
        result = update(data)
        _write_unlocked(data)
        return data, result
