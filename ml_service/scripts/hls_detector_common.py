"""
Headless YOLO partition runner + HLS output.
Streams the current video frame at a steady FPS; overlays the latest detections
when inference completes (never substitutes a stale full frame).
"""

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np

try:
    import redis as redis_sync
except Exception:  # pragma: no cover
    redis_sync = None

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR))
from traffic_signal_simulation.traffic_state import read_traffic_data, update_traffic_data


CONF_THRESHOLD = 0.5
VEHICLE_CLASSES = frozenset({"car", "bike", "motorcycle", "motorbike", "bus", "truck"})
OUTPUT_FPS = 15
INFER_EVERY_N_FRAMES = 3
TRAFFIC_WRITE_INTERVAL_SEC = 0.5
SURVEILLANCE_PUBLISH_INTERVAL_SEC = 1.0


def normalize_vehicle_type(label: str) -> str | None:
    normalized = label.strip().lower()
    if normalized == "car":
        return "Car"
    if normalized in {"bike", "motorcycle", "motorbike"}:
        return "Bike"
    if normalized == "bus":
        return "Bus"
    if normalized == "truck":
        return "Truck"
    return None


def speed_bucket_for(speed_kmh: float) -> str:
    if speed_kmh <= 20:
        return "0-20"
    if speed_kmh <= 40:
        return "21-40"
    if speed_kmh <= 60:
        return "41-60"
    if speed_kmh <= 80:
        return "61-80"
    if speed_kmh <= 100:
        return "81-100"
    return "100+"


@dataclass
class DetectionBox:
    x1: int
    y1: int
    x2: int
    y2: int
    classname: str
    conf: float
    track_id: int


@dataclass
class OverlayState:
    boxes: list[DetectionBox] = field(default_factory=list)
    object_count: int = 0


def _log(msg: str) -> None:
    print(msg, flush=True)


def parse_resolution(value: str) -> tuple[int, int]:
    parts = value.lower().split("x")
    if len(parts) != 2:
        raise ValueError("resolution must be in WIDTHxHEIGHT format")
    return int(parts[0]), int(parts[1])


def update_partition_traffic_r1_style(partition: int, object_count: int) -> None:
    def apply(data: dict[str, Any]) -> None:
        data[f"T{partition}"] = max(0, int(object_count))
        data[f"M{partition}"] = True

    update_traffic_data(apply)


def _start_ffmpeg(hls_index: Path, width: int, height: int) -> subprocess.Popen:
    return subprocess.Popen(
        [
            "ffmpeg",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "bgr24",
            "-s",
            f"{width}x{height}",
            "-r",
            str(OUTPUT_FPS),
            "-i",
            "-",
            "-c:v",
            "libx264",
            # Browser H.264 decoders commonly reject 4:4:4 output from the
            # default RGB-to-YUV conversion. Keep HLS segments broadly playable.
            "-pix_fmt",
            "yuv420p",
            "-preset",
            "veryfast",
            "-tune",
            "zerolatency",
            "-g",
            str(OUTPUT_FPS),
            "-keyint_min",
            str(OUTPUT_FPS),
            "-sc_threshold",
            "0",
            "-hls_time",
            "0.5",
            "-hls_init_time",
            "0.5",
            "-hls_list_size",
            "8",
            "-hls_flags",
            "delete_segments+append_list+omit_endlist",
            str(hls_index),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=sys.stderr,
    )


def _load_model_async(model_path: str, holder: list, err: list) -> None:
    try:
        from ultralytics import YOLO

        _log(f"Loading YOLO model: {model_path}")
        holder.append(YOLO(model_path, task="detect"))
        _log("YOLO model ready")
    except Exception as exc:
        err.append(exc)
        _log(f"YOLO load failed: {exc}")


def _run_inference(model: Any, frame: np.ndarray, labels: dict) -> OverlayState:
    """Detect and track vehicles on a single frame; returns overlay metadata (not a cached frame)."""
    try:
        results = model.track(frame, persist=True, verbose=False)
    except Exception:
        results = model(frame, verbose=False)
    boxes = results[0].boxes
    overlay = OverlayState()

    if boxes is None or len(boxes) == 0:
        return overlay

    track_ids = None
    if boxes.id is not None:
        track_ids = boxes.id.int().cpu().tolist()

    for i in range(len(boxes)):
        classidx = int(boxes[i].cls.item())
        classname = labels[classidx]
        conf = float(boxes[i].conf.item())
        if conf <= CONF_THRESHOLD:
            continue
        if classname in VEHICLE_CLASSES:
            overlay.object_count += 1

        xyxy = boxes[i].xyxy[0].int().tolist()
        tid = int(track_ids[i]) if track_ids is not None else i
        overlay.boxes.append(
            DetectionBox(
                x1=xyxy[0],
                y1=xyxy[1],
                x2=xyxy[2],
                y2=xyxy[3],
                classname=classname,
                conf=conf,
                track_id=tid,
            )
        )

    return overlay


def _draw_overlay(frame: np.ndarray, overlay: OverlayState, partition: int) -> np.ndarray:
    """Draw the latest detection overlay onto the current video frame."""
    out = frame.copy()
    for det in overlay.boxes:
        cv2.rectangle(out, (det.x1, det.y1), (det.x2, det.y2), (0, 255, 0), 2)
        label = f"ID: {det.track_id}, {det.classname}: {int(det.conf * 100)}%"
        cv2.putText(
            out,
            label,
            (det.x1, max(20, det.y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (255, 255, 255),
            2,
        )

    cv2.putText(
        out,
        f"P{partition} vehicles (T{partition}): {overlay.object_count}",
        (12, 28),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.7,
        (255, 255, 0),
        2,
    )
    return out


def run_partition() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--partition", type=int, required=True)
    parser.add_argument("--inference-mode", choices=("server", "browser"), default="server")
    parser.add_argument("--model", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument("--resolution", default="500x300")
    parser.add_argument("--hls-dir", required=True)
    parser.add_argument("--run-id", default="")
    parser.add_argument("--signal-code", default="")
    args = parser.parse_args()

    width, height = parse_resolution(args.resolution)
    partition = args.partition
    run_id = args.run_id.strip() or str(int(time.time() * 1000))
    signal_code = args.signal_code.strip().upper() or None
    redis_url = os.getenv("REDIS_URL", "").strip()
    redis_client = redis_sync.Redis.from_url(redis_url, decode_responses=True) if (redis_sync and redis_url) else None
    hls_dir = Path(args.hls_dir)
    hls_dir.mkdir(parents=True, exist_ok=True)
    hls_index = hls_dir / "index.m3u8"

    _log(f"Partition {partition}: opening {args.source}")
    cap = cv2.VideoCapture(args.source)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open source: {args.source}")

    ffmpeg = _start_ffmpeg(hls_index, width, height)
    _log(f"Partition {partition}: FFmpeg HLS -> {hls_index}")

    model_holder: list = []
    model_err: list = []
    if args.inference_mode == "server":
        threading.Thread(
            target=_load_model_async,
            args=(args.model, model_holder, model_err),
            daemon=True,
        ).start()
    else:
        _log(f"Partition {partition}: browser ONNX inference enabled; VPS is serving HLS only")

    frame_interval = 1.0 / OUTPUT_FPS
    frame_idx = 0
    overlay_lock = threading.Lock()
    latest_overlay: dict[str, OverlayState | None] = {"state": None}
    infer_busy = {"flag": False}
    last_traffic_write = 0.0
    last_surveillance_publish = 0.0
    pending_traffic_count: dict[str, int | None] = {"value": None}
    pending_lock = threading.Lock()
    tracked_vehicles: dict[int, dict[str, Any]] = {}
    pending_surveillance = {
        "vehicle_count": 0,
        "vehicle_types": {},
        "new_vehicle_count": 0,
        "new_vehicle_types": {},
        "helmetless_count": 0,
        "red_light_count": 0,
        "overspeed_count": 0,
        "speed_buckets": {},
        "speed_samples": [],
    }
    executor = ThreadPoolExecutor(max_workers=1)

    def _maybe_flush_traffic() -> None:
        nonlocal last_traffic_write, last_surveillance_publish
        now = time.monotonic()
        pending = pending_traffic_count["value"]
        if pending is not None and now - last_traffic_write >= TRAFFIC_WRITE_INTERVAL_SEC:
            update_partition_traffic_r1_style(partition, pending)
            pending_traffic_count["value"] = None
            last_traffic_write = now

        if args.inference_mode == "server" and redis_client is not None and now - last_surveillance_publish >= SURVEILLANCE_PUBLISH_INTERVAL_SEC:
            with pending_lock:
                has_activity = (
                    pending_surveillance["vehicle_count"] > 0
                    or pending_surveillance["new_vehicle_count"] > 0
                    or pending_surveillance["helmetless_count"] > 0
                    or pending_surveillance["red_light_count"] > 0
                    or pending_surveillance["overspeed_count"] > 0
                )
                if not has_activity:
                    return
                samples = pending_surveillance["speed_samples"]
                avg_speed = round(sum(samples) / len(samples), 2) if samples else None
                captured_at = int(time.time() * 1000)
                event = {
                    "type": "surveillance.observation",
                    "eventId": f"{run_id}:{partition}:{captured_at}",
                    "runId": run_id,
                    "partition": partition,
                    "signalCode": signal_code,
                    "capturedAt": captured_at,
                    "vehicleCount": pending_surveillance["vehicle_count"],
                    "vehicleTypes": dict(pending_surveillance["vehicle_types"]),
                    "newVehicleCount": pending_surveillance["new_vehicle_count"],
                    "newVehicleTypes": dict(pending_surveillance["new_vehicle_types"]),
                    "helmetlessCount": pending_surveillance["helmetless_count"],
                    "redLightCount": pending_surveillance["red_light_count"],
                    "overspeedCount": pending_surveillance["overspeed_count"],
                    "speedBuckets": dict(pending_surveillance["speed_buckets"]),
                    "avgSpeed": avg_speed,
                    "accidentCount": 0,
                    "accidentConfidence": 0.0,
                    "ambulanceCount": 0,
                    "ambulanceConfidence": 0.0,
                }
                pending_surveillance["new_vehicle_count"] = 0
                pending_surveillance["new_vehicle_types"] = {}
                pending_surveillance["helmetless_count"] = 0
                pending_surveillance["red_light_count"] = 0
                pending_surveillance["overspeed_count"] = 0
                pending_surveillance["speed_buckets"] = {}
                pending_surveillance["speed_samples"] = []
            try:
                redis_client.xadd(
                    "surveillance:ingest",
                    {"payload": json.dumps(event, separators=(",", ":"))},
                    maxlen=20000,
                    approximate=True,
                )
                last_surveillance_publish = now
            except Exception as exc:
                _log(f"Partition {partition}: surveillance publish failed: {exc}")

    def _run_inference_async(frame_copy: np.ndarray) -> None:
        try:
            model = model_holder[0]
            overlay = _run_inference(model, frame_copy, model.names)
            with overlay_lock:
                latest_overlay["state"] = overlay
            pending_traffic_count["value"] = overlay.object_count

            now_ms = time.time() * 1000.0
            try:
                traffic_data = read_traffic_data()
                is_red = bool(traffic_data.get(f"R{partition}", False))
            except Exception:
                is_red = False

            helmets = [b for b in overlay.boxes if b.classname.strip().lower() == "helmet"]
            v_types: dict[str, int] = {}
            new_v_types: dict[str, int] = {}
            new_count = 0
            helmetless = 0
            red_light = 0
            overspeed = 0
            buckets: dict[str, int] = {}
            samples: list[float] = []

            for box in overlay.boxes:
                v_type = normalize_vehicle_type(box.classname)
                if not v_type:
                    continue
                v_types[v_type] = v_types.get(v_type, 0) + 1
                cx = (box.x1 + box.x2) / 2.0
                cy = (box.y1 + box.y2) / 2.0
                box_h = max(12.0, float(box.y2 - box.y1))
                tid = box.track_id

                has_helmet = False
                if v_type == "Bike":
                    pad = max(8.0, (box.x2 - box.x1) * 0.15)
                    for h in helmets:
                        hx = (h.x1 + h.x2) / 2.0
                        hy = (h.y1 + h.y2) / 2.0
                        if (box.x1 - pad) <= hx <= (box.x2 + pad) and (box.y1 - box_h * 0.45) <= hy <= box.y2:
                            has_helmet = True
                            break

                prev = tracked_vehicles.get(tid)
                if prev is None or (now_ms - prev["last_seen"]) > 2500.0:
                    tracked_vehicles[tid] = {
                        "first_seen": now_ms,
                        "last_seen": now_ms,
                        "cx": cx,
                        "cy": cy,
                        "has_helmet": has_helmet,
                        "reported_helmetless": False,
                        "reported_red_light": False,
                        "reported_overspeed": False,
                        "reported_bucket": False,
                    }
                    new_count += 1
                    new_v_types[v_type] = new_v_types.get(v_type, 0) + 1
                else:
                    dt_sec = (now_ms - prev["last_seen"]) / 1000.0
                    dist = float(np.hypot(cx - prev["cx"], cy - prev["cy"]))
                    if has_helmet:
                        prev["has_helmet"] = True
                    if 0.15 <= dt_sec <= 2.0:
                        speed_kmh = 0.0 if dist < 3.0 else min(140.0, (dist / box_h) * 4.2 * 3.6 / dt_sec)
                        samples.append(speed_kmh)
                        if not prev["reported_bucket"]:
                            prev["reported_bucket"] = True
                            b_key = speed_bucket_for(speed_kmh)
                            buckets[b_key] = buckets.get(b_key, 0) + 1
                        if speed_kmh > 60.0 and not prev["reported_overspeed"]:
                            prev["reported_overspeed"] = True
                            overspeed += 1
                        if is_red and dist >= max(10.0, box_h * 0.35) and not prev["reported_red_light"]:
                            prev["reported_red_light"] = True
                            red_light += 1
                    if v_type == "Bike" and not prev["has_helmet"] and not prev["reported_helmetless"] and (now_ms - prev["first_seen"]) >= 500.0:
                        prev["reported_helmetless"] = True
                        helmetless += 1
                    prev["last_seen"] = now_ms
                    prev["cx"] = cx
                    prev["cy"] = cy

            stale_ids = [tid for tid, info in tracked_vehicles.items() if (now_ms - info["last_seen"]) > 5000.0]
            for tid in stale_ids:
                tracked_vehicles.pop(tid, None)

            with pending_lock:
                pending_surveillance["vehicle_count"] = overlay.object_count
                pending_surveillance["vehicle_types"] = v_types
                pending_surveillance["new_vehicle_count"] += new_count
                for k, v in new_v_types.items():
                    pending_surveillance["new_vehicle_types"][k] = pending_surveillance["new_vehicle_types"].get(k, 0) + v
                pending_surveillance["helmetless_count"] += helmetless
                pending_surveillance["red_light_count"] += red_light
                pending_surveillance["overspeed_count"] += overspeed
                for k, v in buckets.items():
                    pending_surveillance["speed_buckets"][k] = pending_surveillance["speed_buckets"].get(k, 0) + v
                if samples:
                    pending_surveillance["speed_samples"].extend(samples[-10:])
                    pending_surveillance["speed_samples"] = pending_surveillance["speed_samples"][-30:]
        except Exception as exc:
            model_err.append(exc)
            _log(f"YOLO inference failed: {exc}")
        finally:
            infer_busy["flag"] = False

    try:
        while True:
            loop_start = time.perf_counter()
            if ffmpeg.poll() is not None:
                _log(f"Partition {partition}: ffmpeg exited ({ffmpeg.returncode})")
                break

            ok, frame = cap.read()
            if not ok:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                time.sleep(0.02)
                continue

            frame = cv2.resize(frame, (width, height))
            frame_idx += 1

            if args.inference_mode == "browser":
                out = frame
            elif model_err:
                out = frame.copy()
                cv2.putText(
                    out,
                    "ML model failed to load",
                    (12, 28),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.6,
                    (0, 0, 255),
                    2,
                )
            elif not model_holder:
                out = frame.copy()
                cv2.putText(
                    out,
                    "Loading ML model...",
                    (12, 28),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.6,
                    (255, 255, 0),
                    2,
                )
            else:
                with overlay_lock:
                    overlay = latest_overlay["state"]
                if overlay is not None:
                    out = _draw_overlay(frame, overlay, partition)
                else:
                    out = frame.copy()

                if not infer_busy["flag"] and frame_idx % INFER_EVERY_N_FRAMES == 0:
                    infer_busy["flag"] = True
                    executor.submit(_run_inference_async, frame.copy())

            _maybe_flush_traffic()

            if ffmpeg.stdin:
                try:
                    ffmpeg.stdin.write(out.tobytes())
                except BrokenPipeError:
                    _log(f"Partition {partition}: ffmpeg stdin closed")
                    break

            elapsed = time.perf_counter() - loop_start
            sleep_for = frame_interval - elapsed
            if sleep_for > 0:
                time.sleep(sleep_for)
    finally:
        if pending_traffic_count["value"] is not None:
            try:
                update_partition_traffic_r1_style(partition, pending_traffic_count["value"])
            except Exception:
                pass
        executor.shutdown(wait=False, cancel_futures=True)
        cap.release()
        if ffmpeg.stdin:
            try:
                ffmpeg.stdin.close()
            except Exception:
                pass
        ffmpeg.terminate()
        _log(f"Partition {partition}: stopped")


if __name__ == "__main__":
    run_partition()
