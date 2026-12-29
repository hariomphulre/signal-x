"""Run the checked-in signal controller with coordinated traffic.json I/O.

The controller algorithm stays in simulation.py. This adapter supplies locked
reads and merges only signal fields on writes so detector counts and emergency
flags cannot be overwritten by a stale controller snapshot.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from traffic_signal_simulation.traffic_state import read_traffic_data, update_traffic_data

SIMULATION_SCRIPT = Path(__file__).with_name("simulation.py")


def load_signal_data(minimum_effective_count: int) -> dict[str, Any]:
    data = read_traffic_data()
    # The restored controller uses its final YELLOW_DURATION seconds for
    # yellow. A positive count whose green duration is no longer than that
    # window would never receive a green second, so give positive demand the
    # smallest effective count that produces a green phase.
    for lane in range(1, 5):
        key = f"T{lane}"
        try:
            count = max(0, int(data.get(key, 0)))
        except (TypeError, ValueError):
            count = 0
        data[key] = max(count, minimum_effective_count) if count else 0
    return data


def save_signal_data(snapshot: dict[str, Any]) -> None:
    def apply(current: dict[str, Any]) -> None:
        for lane in range(1, 5):
            green = bool(snapshot.get(f"G{lane}", False))
            yellow = bool(snapshot.get(f"Y{lane}", False))
            if green and yellow:
                green = False
            current[f"G{lane}"] = green
            current[f"Y{lane}"] = yellow
            # The restored controller clears the next lane's yellow after a
            # phase but does not set that lane's red flag again. Normalize that
            # state so every lane remains explicitly red, green, or yellow.
            current[f"R{lane}"] = not (green or yellow)
            countdown_key = f"C{lane}"
            if countdown_key in snapshot:
                current[countdown_key] = snapshot[countdown_key]

    # A controller snapshot can be several seconds old. Merge only signal
    # state so the newest detector counts, model readiness, and ambulance flags
    # remain intact.
    update_traffic_data(apply)


def main() -> None:
    namespace: dict[str, Any] = {
        "__name__": "signal_x_simulation_module",
        "__file__": str(SIMULATION_SCRIPT),
    }
    source = SIMULATION_SCRIPT.read_text(encoding="utf-8")
    exec(compile(source, str(SIMULATION_SCRIPT), "exec"), namespace)

    yellow_duration = int(namespace["YELLOW_DURATION"])
    green_unit = max(1, int(namespace["GREEN_UNIT"]))
    minimum_effective_count = yellow_duration // green_unit + 1

    # Execute the restored algorithm with only its I/O functions adapted.
    namespace["load_data"] = lambda: load_signal_data(minimum_effective_count)
    namespace["save_data"] = save_signal_data
    namespace["traffic_controller"]()


if __name__ == "__main__":
    main()
