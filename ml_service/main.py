import asyncio
import json
import os
import re
import secrets
import signal
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Literal, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from traffic_signal_simulation.traffic_state import read_traffic_data, update_traffic_data

try:
    import redis as redis_sync
    import redis.asyncio as redis_async
except Exception:  # pragma: no cover
    redis_sync = None
    redis_async = None


ROOT_DIR = Path(__file__).resolve().parent
SCRIPTS_DIR = ROOT_DIR / "scripts"
VIDEOS_DIR = ROOT_DIR / "videos"
STREAMS_DIR = ROOT_DIR / "streams"
MODELS_DIR = ROOT_DIR / "models"
TRAFFIC_JSON = ROOT_DIR / "traffic_signal_simulation" / "traffic.json"
SIMULATION_SCRIPT = ROOT_DIR / "traffic_signal_simulation" / "simulation.py"
SIMULATION_RUNNER_SCRIPT = ROOT_DIR / "traffic_signal_simulation" / "traffic_controller_runner.py"

SCRIPT_BY_PARTITION = {
    1: "partition1_stream.py",
    2: "partition2_stream.py",
    3: "partition3_stream.py",
    4: "partition4_stream.py",
}

DEFAULT_MODEL = os.getenv("ML_DEFAULT_MODEL", "new_car4_with_helmet.pt")
DEFAULT_RESOLUTION = os.getenv("ML_DEFAULT_RESOLUTION", "500x300")
REDIS_URL = os.getenv("REDIS_URL", "")
STATS_CHANNEL = "simulation:stats"
ML_MAX_PARTITIONS = max(1, min(4, int(os.getenv("ML_MAX_PARTITIONS", "4"))))
ML_PARTITION_STAGGER_SEC = max(0.0, float(os.getenv("ML_PARTITION_STAGGER_SEC", "0")))
STREAM_READY_TIMEOUT_SEC = max(30.0, float(os.getenv("ML_STREAM_READY_TIMEOUT_SEC", "120")))
ONNX_HEARTBEAT_TIMEOUT_SEC = max(5.0, float(os.getenv("ML_ONNX_HEARTBEAT_TIMEOUT_SEC", "20")))
ONNX_IMAGE_SIZE = 480
DISABLE_ML_STATS_LOOP = os.getenv("DISABLE_ML_STATS_LOOP", "false").lower() == "true"


class PartitionRunConfig(BaseModel):
    video: str
    model: str = DEFAULT_MODEL
    resolution: str = DEFAULT_RESOLUTION


class RunRequest(BaseModel):
    partitions: Dict[int, PartitionRunConfig] = Field(default_factory=dict)
    inferenceMode: Literal["server", "browser"] = "server"
    signalCode: Optional[str] = Field(default=None, max_length=30)


class BrowserTrafficUpdate(BaseModel):
    token: str = Field(min_length=32, max_length=128)
    partition: int = Field(ge=1, le=4)
    count: int = Field(ge=0, le=10000)
    vehicleTypes: Dict[str, int] = Field(default_factory=dict)
    trackerSessionId: Optional[str] = Field(default=None, min_length=1, max_length=120)
    trackedVehicleTotals: Dict[str, int] = Field(default_factory=dict)
    # Kept for compatibility with browser clients deployed before tracker sessions.
    newVehicleCount: int = Field(default=0, ge=0, le=10000)
    newVehicleTypes: Dict[str, int] = Field(default_factory=dict)
    helmetlessCount: int = Field(default=0, ge=0, le=1000)
    redLightCount: int = Field(default=0, ge=0, le=1000)
    overspeedCount: int = Field(default=0, ge=0, le=1000)
    speedBuckets: Dict[str, int] = Field(default_factory=dict)
    avgSpeed: Optional[float] = Field(default=None, ge=0, le=300)
    accidentCount: int = Field(default=0, ge=0, le=1000)
    accidentConfidence: float = Field(default=0, ge=0, le=1)
    ambulanceCount: int = Field(default=0, ge=0, le=1000)
    ambulanceConfidence: float = Field(default=0, ge=0, le=1)


@dataclass
class PartitionRuntime:
    detector: subprocess.Popen
    video: str
    model: str
    resolution: str
    inference_mode: str
    started_at: float


class ProcessManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._partition_runtime: Dict[int, PartitionRuntime] = {}
        self._signal_process: Optional[subprocess.Popen] = None
        self._stats_thread: Optional[threading.Thread] = None
        self._batch_started_at: Optional[float] = None
        self._run_in_progress = False
        self._partition_errors: Dict[int, str] = {}
        self._batch_error: Optional[str] = None
        self._batch_id = 0
        self._batch_cancel: Optional[threading.Event] = None
        self._batch_start_lock = threading.Lock()
        self._batch_worker_lock = threading.Lock()
        self._inference_mode = "server"
        self._signal_code: Optional[str] = None
        self._browser_run_token: Optional[str] = None
        self._browser_last_update: Dict[int, float] = {}
        self._last_surveillance_publish: Dict[int, float] = {}
        self._pending_new_vehicle_count: Dict[int, int] = {}
        self._pending_new_vehicle_types: Dict[int, Dict[str, int]] = {}
        self._pending_helmetless_count: Dict[int, int] = {}
        self._pending_red_light_count: Dict[int, int] = {}
        self._pending_overspeed_count: Dict[int, int] = {}
        self._pending_speed_buckets: Dict[int, Dict[str, int]] = {}
        self._pending_avg_speed: Dict[int, Optional[float]] = {}
        self._browser_tracker_totals: Dict[str, Dict[str, int]] = {}

    def signal_simulation_running(self) -> bool:
        with self._lock:
            return bool(self._signal_process and self._signal_process.poll() is None)

    def browser_run_token(self) -> Optional[str]:
        with self._lock:
            return self._browser_run_token

    def ensure_signal_simulation(self, started_at: Optional[float] = None) -> None:
        with self._lock:
            running = self._signal_process and self._signal_process.poll() is None
            if running:
                return
            process = subprocess.Popen(
                [sys.executable, str(SIMULATION_RUNNER_SCRIPT)],
                cwd=str(SIMULATION_SCRIPT.parent),
                start_new_session=True,
            )
            self._signal_process = process
            batch_id = self._batch_id
            if started_at is not None and self._batch_started_at is None:
                self._batch_started_at = started_at

        # Catch import, parse, and state-file failures before reporting the
        # four-lane startup as successful.
        deadline = time.monotonic() + 1.0
        while process.poll() is None and time.monotonic() < deadline:
            time.sleep(0.05)
        if process.poll() is not None:
            with self._lock:
                if self._signal_process is process:
                    self._signal_process = None
            raise RuntimeError(
                f"Traffic signal controller exited during startup (code {process.returncode})."
            )
        threading.Thread(
            target=self._watch_signal_process,
            args=(process, batch_id),
            daemon=True,
            name=f"traffic-signal-watch-{batch_id}",
        ).start()

    def _watch_signal_process(self, process: subprocess.Popen, batch_id: int) -> None:
        code = process.wait()
        with self._lock:
            unexpected_exit = self._signal_process is process and self._batch_id == batch_id
        if unexpected_exit:
            self._fail_batch(
                batch_id,
                f"Traffic signal controller exited unexpectedly (code {code}).",
            )

    def _ensure_stats_loop(self) -> None:
        if self._stats_thread and self._stats_thread.is_alive():
            return
        self._stats_thread = threading.Thread(target=self._stats_loop, daemon=True)
        self._stats_thread.start()

    def _stats_loop(self) -> None:
        while True:
            snapshot = self._read_traffic_snapshot()
            if snapshot:
                publish_stats(snapshot)
            time.sleep(0.5)

    def _read_traffic_snapshot(self) -> Dict[str, Any]:
        """Read a complete snapshot using the same lock as both traffic writers."""
        try:
            data = read_traffic_data()
            data["ts"] = int(time.time())
            return data
        except Exception as exc:
            print(f"[traffic-state] snapshot read failed: {exc}", flush=True)
            return {}

    def _log_detector_output(self, partition: int, process: subprocess.Popen) -> None:
        prefix = f"[partition {partition}]"
        try:
            if process.stdout:
                for line in process.stdout:
                    output = line.rstrip()
                    print(f"{prefix} {output}", flush=True)
                    if output.startswith(("YOLO load failed:", "YOLO inference failed:")):
                        with self._lock:
                            self._partition_errors[partition] = output
                            runtime = self._partition_runtime.get(partition)
                            batch_id = self._batch_id
                            runtime_is_current = bool(runtime and runtime.detector is process)
                        if runtime_is_current:
                            self._fail_batch(batch_id, f"Lane {partition} model pipeline failed: {output}")
        except Exception:
            pass
        code = process.wait()
        if code != 0:
            print(f"{prefix} exited with code {code}", flush=True)
        with self._lock:
            runtime = self._partition_runtime.get(partition)
            runtime_is_current = bool(runtime and runtime.detector is process)
            batch_id = self._batch_id
            self._partition_errors.setdefault(partition, f"partition process exited (code {code})")
        if runtime_is_current:
            self._fail_batch(batch_id, f"Lane {partition} process exited (code {code}).")

    def _stop_process(self, process: subprocess.Popen) -> None:
        if process.poll() is not None:
            return
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait(timeout=2)

    def stop_partition(self, partition: int) -> None:
        with self._lock:
            runtime = self._partition_runtime.pop(partition, None)
            if not runtime:
                return
            self._stop_process(runtime.detector)

    def _clear_partition_stream(self, partition: int) -> None:
        stream_dir = STREAMS_DIR / f"partition{partition}"
        if stream_dir.exists():
            shutil.rmtree(stream_dir)
        stream_dir.mkdir(parents=True, exist_ok=True)

    def run_partition(
        self,
        partition: int,
        cfg: PartitionRunConfig,
        started_at: Optional[float] = None,
    ) -> None:
        self.stop_partition(partition)
        self._clear_partition_stream(partition)

        script_name = SCRIPT_BY_PARTITION.get(partition)
        if not script_name:
            raise ValueError(f"Unsupported partition: {partition}")

        video_path = VIDEOS_DIR / cfg.video
        if not video_path.exists():
            raise ValueError(f"Video not found: {cfg.video}")

        model_name = self._model_name(cfg, self._inference_mode)
        model_path = (MODELS_DIR / model_name).resolve()
        if not model_path.is_relative_to(MODELS_DIR.resolve()) or not model_path.is_file():
            raise ValueError(f"Model not found: {model_name}")
        if self._inference_mode == "browser" and not Path(f"{model_path}.json").is_file():
            raise ValueError(f"ONNX model metadata not found: {Path(f'{model_path}.json').name}")

        script_path = SCRIPTS_DIR / script_name
        if not script_path.exists():
            raise ValueError(f"Script not found: {script_name}")

        batch_ts = started_at if started_at is not None else self._batch_started_at
        launch_ts = batch_ts if batch_ts is not None else time.time()
        run_id = str(int(launch_ts * 1000))
        stream_dir = STREAMS_DIR / f"partition{partition}"

        cmd = [
            sys.executable,
            "-u",
            str(script_path),
            f"--partition={partition}",
            f"--inference-mode={self._inference_mode}",
            f"--model={model_path}",
            f"--source={video_path}",
            f"--resolution={cfg.resolution}",
            f"--hls-dir={STREAMS_DIR / f'partition{partition}'}",
            f"--run-id={run_id}",
        ]
        if self._signal_code:
            cmd.append(f"--signal-code={self._signal_code}")

        detector = subprocess.Popen(
            cmd,
            cwd=str(SCRIPTS_DIR),
            stderr=subprocess.STDOUT,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
            start_new_session=True,
        )
        threading.Thread(
            target=self._log_detector_output,
            args=(partition, detector),
            daemon=True,
        ).start()

        with self._lock:
            self._partition_errors.pop(partition, None)
            self._partition_runtime[partition] = PartitionRuntime(
                detector=detector,
                video=cfg.video,
                model=model_name,
                resolution=cfg.resolution,
                inference_mode=self._inference_mode,
                started_at=launch_ts,
            )
        if not DISABLE_ML_STATS_LOOP:
            self._ensure_stats_loop()

        # Detect fast crashes (bad model, OOM, missing deps) before callers poll status.
        time.sleep(0.75)
        if detector.poll() is not None:
            code = detector.returncode
            with self._lock:
                self._partition_runtime.pop(partition, None)
                self._partition_errors[partition] = f"partition process exited immediately (code {code})"
            self._clear_partition_stream(partition)
            raise RuntimeError(self._partition_errors[partition])

    def running_partition_count(self) -> int:
        with self._lock:
            return sum(
                1
                for rt in self._partition_runtime.values()
                if rt.detector.poll() is None
            )

    @staticmethod
    def _stream_is_ready(partition: int) -> bool:
        stream_dir = (STREAMS_DIR / f"partition{partition}").resolve()
        playlist = stream_dir / "index.m3u8"
        try:
            content = playlist.read_text(encoding="utf-8")
            if not content.startswith("#EXTM3U") or "#EXTINF:" not in content:
                return False
            for entry in content.splitlines():
                entry = entry.strip()
                if not entry or entry.startswith("#"):
                    continue
                segment = (stream_dir / entry).resolve()
                if segment.is_relative_to(stream_dir) and segment.is_file() and segment.stat().st_size > 0:
                    return True
        except (OSError, UnicodeError):
            return False
        return False

    def status(self) -> Dict[str, object]:
        payload: Dict[int, Dict[str, object]] = {}
        try:
            traffic_snapshot = read_traffic_data()
        except Exception:
            traffic_snapshot = {}
        with self._lock:
            for partition in range(1, 5):
                runtime = self._partition_runtime.get(partition)
                if not runtime:
                    err = self._partition_errors.get(partition)
                    payload[partition] = (
                        {"running": False, "streamReady": False, "error": err}
                        if err
                        else {"running": False, "streamReady": False}
                    )
                    continue
                running = runtime.detector.poll() is None
                stream_ready = running and self._stream_is_ready(partition)
                part_status: Dict[str, object] = {
                    "running": running,
                    "streamReady": stream_ready,
                    "modelReady": bool(traffic_snapshot.get(f"M{partition}", False)),
                    "video": runtime.video,
                    "model": runtime.model,
                    "resolution": runtime.resolution,
                    "startedAt": runtime.started_at,
                }
                if partition in self._partition_errors:
                    part_status["error"] = self._partition_errors[partition]
                if stream_ready:
                    part_status["streamPath"] = f"/streams/partition{partition}/index.m3u8"
                payload[partition] = part_status

            return {
                "partitions": payload,
                "signalSimulationRunning": bool(self._signal_process and self._signal_process.poll() is None),
                "batchStartedAt": self._batch_started_at,
                "starting": self._run_in_progress,
                "error": self._batch_error,
                "inferenceMode": self._inference_mode,
                "signalCode": self._signal_code,
            }

    def pause_partition(self, partition: int) -> None:
        """Pause a partition by sending SIGSTOP to its process."""
        with self._lock:
            runtime = self._partition_runtime.get(partition)
            if not runtime or runtime.detector.poll() is not None:
                return
            try:
                import signal
                os.kill(runtime.detector.pid, signal.SIGSTOP)
            except Exception:
                pass

    def resume_partition(self, partition: int) -> None:
        """Resume a partition by sending SIGCONT to its process."""
        with self._lock:
            runtime = self._partition_runtime.get(partition)
            if not runtime or runtime.detector.poll() is not None:
                return
            try:
                import signal
                os.kill(runtime.detector.pid, signal.SIGCONT)
            except Exception:
                pass

    def pause_all(self) -> None:
        """Pause all running partitions."""
        for partition in [1, 2, 3, 4]:
            self.pause_partition(partition)
        with self._lock:
            if self._signal_process and self._signal_process.poll() is None:
                try:
                    import signal
                    os.kill(self._signal_process.pid, signal.SIGSTOP)
                except Exception:
                    pass

    def resume_all(self) -> None:
        """Resume all paused partitions."""
        for partition in [1, 2, 3, 4]:
            self.resume_partition(partition)
        with self._lock:
            if self._signal_process and self._signal_process.poll() is None:
                try:
                    import signal
                    os.kill(self._signal_process.pid, signal.SIGCONT)
                except Exception:
                    pass

    def stop_all(self) -> None:
        # Serialize stop against both batch creation and the previous batch worker.
        # This prevents a canceled worker from launching into a subsequent run.
        with self._batch_start_lock:
            with self._lock:
                cancel = self._batch_cancel
                if cancel:
                    cancel.set()
                self._run_in_progress = False
            with self._batch_worker_lock:
                # Stop the signal writer first so it cannot race with other traffic writes.
                with self._lock:
                    signal_process = self._signal_process
                    self._signal_process = None
                if signal_process:
                    self._stop_process(signal_process)
                for partition in range(1, 5):
                    self.stop_partition(partition)
                try:
                    self._set_safe_signal_state()
                except Exception as exc:
                    print(f"[simulation] unable to set all-red state after stop: {exc}", flush=True)
                with self._lock:
                    self._batch_started_at = None
                    self._batch_error = None
                    self._partition_errors.clear()
                    self._batch_cancel = None
                    self._browser_run_token = None
                    self._signal_code = None
                    self._browser_last_update = {}
                    self._pending_new_vehicle_count = {}
                    self._pending_new_vehicle_types = {}
                    self._pending_helmetless_count = {}
                    self._pending_red_light_count = {}
                    self._pending_overspeed_count = {}
                    self._pending_speed_buckets = {}
                    self._pending_avg_speed = {}
                    self._browser_tracker_totals = {}
                    self._inference_mode = "server"

    @staticmethod
    def _reset_traffic_state() -> None:
        def reset(data: Dict[str, Any]) -> None:
            for lane in range(1, 5):
                data[f"T{lane}"] = 0
                data[f"M{lane}"] = False
                data[f"A{lane}"] = False
                data[f"R{lane}"] = True
                data[f"G{lane}"] = False
                data[f"Y{lane}"] = False
                data[f"C{lane}"] = 0

        update_traffic_data(reset)

    @staticmethod
    def _set_safe_signal_state() -> None:
        def reset(data: Dict[str, Any]) -> None:
            for lane in range(1, 5):
                data[f"M{lane}"] = False
                data[f"R{lane}"] = True
                data[f"G{lane}"] = False
                data[f"Y{lane}"] = False
                data[f"C{lane}"] = 0

        update_traffic_data(reset)

    @staticmethod
    def _model_name(cfg: PartitionRunConfig, inference_mode: str) -> str:
        if inference_mode == "browser" and Path(cfg.model).suffix.lower() == ".pt":
            return f"{Path(cfg.model).stem}.onnx"
        return cfg.model

    @staticmethod
    def _validate_browser_model(model_path: Path, partition: int) -> None:
        manifest_path = Path(f"{model_path}.json")
        if not model_path.is_file() or model_path.stat().st_size == 0:
            raise ValueError(f"Lane {partition} ONNX model is missing or empty: {model_path.name}")
        try:
            with manifest_path.open("r", encoding="utf-8") as source:
                manifest = json.load(source)
        except (OSError, UnicodeError, json.JSONDecodeError) as exc:
            raise ValueError(f"Lane {partition} ONNX metadata is unreadable: {manifest_path.name}") from exc

        input_meta = manifest.get("input") if isinstance(manifest, dict) else None
        outputs = manifest.get("outputs") if isinstance(manifest, dict) else None
        names = manifest.get("names") if isinstance(manifest, dict) else None
        if (
            not isinstance(manifest, dict)
            or manifest.get("format") != "onnx"
            or manifest.get("task") != "detect"
            or manifest.get("imageSize") != ONNX_IMAGE_SIZE
            or manifest.get("model") != model_path.name
            or not isinstance(manifest.get("sha256"), str)
            or len(manifest.get("sha256", "")) != 64
            or any(char not in "0123456789abcdefABCDEF" for char in manifest.get("sha256", ""))
            or not isinstance(names, dict)
            or not names
            or not all(isinstance(key, str) and isinstance(value, str) for key, value in names.items())
            or not isinstance(input_meta, dict)
            or not isinstance(input_meta.get("name"), str)
            or input_meta.get("shape") != [1, 3, ONNX_IMAGE_SIZE, ONNX_IMAGE_SIZE]
            or not isinstance(outputs, list)
            or len(outputs) != 1
            or not isinstance(outputs[0], dict)
            or not isinstance(outputs[0].get("name"), str)
        ):
            raise ValueError(f"Lane {partition} ONNX metadata is incompatible: {manifest_path.name}")

    @classmethod
    def _validate_batch(cls, req: RunRequest) -> None:
        if set(req.partitions) != {1, 2, 3, 4}:
            raise ValueError("A surveillance run requires all four lane partitions (1, 2, 3, 4).")
        if ML_MAX_PARTITIONS < 4:
            raise ValueError("ML_MAX_PARTITIONS must be 4 to start all surveillance lanes together.")
        for partition, cfg in req.partitions.items():
            if not cfg.video:
                raise ValueError(f"Lane {partition} requires a video.")
            video_path = (VIDEOS_DIR / cfg.video).resolve()
            model_name = cls._model_name(cfg, req.inferenceMode)
            model_path = (MODELS_DIR / model_name).resolve()
            if not video_path.is_relative_to(VIDEOS_DIR.resolve()) or not video_path.is_file():
                raise ValueError(f"Lane {partition} video not found: {cfg.video}")
            if not model_path.is_relative_to(MODELS_DIR.resolve()) or not model_path.is_file():
                raise ValueError(f"Lane {partition} model not found: {model_name}")
            if req.inferenceMode == "browser":
                cls._validate_browser_model(model_path, partition)
            if partition not in SCRIPT_BY_PARTITION:
                raise ValueError(f"Unsupported lane partition: {partition}")

    def _wait_for_all_streams(
        self,
        batch_id: int,
        cancel: threading.Event,
    ) -> None:
        deadline = time.monotonic() + STREAM_READY_TIMEOUT_SEC
        while time.monotonic() < deadline:
            if cancel.is_set():
                return
            with self._lock:
                if batch_id != self._batch_id:
                    return
                runtimes = {lane: self._partition_runtime.get(lane) for lane in range(1, 5)}
                errors = dict(self._partition_errors)
            for lane, runtime in runtimes.items():
                if lane in errors:
                    raise RuntimeError(f"Lane {lane} failed: {errors[lane]}")
                if runtime is None:
                    raise RuntimeError(f"Lane {lane} did not start.")
                if runtime.detector.poll() is not None:
                    code = runtime.detector.returncode
                    raise RuntimeError(f"Lane {lane} process exited before its HLS stream became ready (code {code}).")
            ready_lanes = [lane for lane in range(1, 5) if self._stream_is_ready(lane)]
            if len(ready_lanes) == 4:
                try:
                    traffic_snapshot = read_traffic_data()
                except Exception:
                    traffic_snapshot = {}
                model_ready = [bool(traffic_snapshot.get(f"M{lane}", False)) for lane in range(1, 5)]
                if self._inference_mode == "browser":
                    now = time.monotonic()
                    with self._lock:
                        model_ready = [
                            model_ready[lane - 1]
                            and now - self._browser_last_update.get(lane, 0.0) <= ONNX_HEARTBEAT_TIMEOUT_SEC
                            for lane in range(1, 5)
                        ]
                if all(model_ready):
                    return
            time.sleep(0.25)

        missing_streams = [str(lane) for lane in range(1, 5) if not self._stream_is_ready(lane)]
        try:
            traffic_snapshot = read_traffic_data()
        except Exception:
            traffic_snapshot = {}
        missing_model_lanes = {
            lane for lane in range(1, 5) if not traffic_snapshot.get(f"M{lane}", False)
        }
        if self._inference_mode == "browser":
            now = time.monotonic()
            with self._lock:
                missing_model_lanes.update(
                    lane
                    for lane in range(1, 5)
                    if now - self._browser_last_update.get(lane, 0.0) > ONNX_HEARTBEAT_TIMEOUT_SEC
                )
        missing_models = [str(lane) for lane in sorted(missing_model_lanes)]
        details = []
        if missing_streams:
            details.append(f"HLS stream(s) lane {', '.join(missing_streams)}")
        if missing_models:
            inference_name = "browser ONNX inference" if self._inference_mode == "browser" else "server YOLO inference"
            details.append(f"{inference_name} lane(s) {', '.join(missing_models)}")
        raise TimeoutError(
            f"Timed out waiting for ready {' and '.join(details) or 'lane pipelines'}."
        )

    def _fail_batch(self, batch_id: int, message: str) -> None:
        with self._lock:
            if batch_id != self._batch_id:
                return
            cancel = self._batch_cancel
            if cancel and cancel.is_set():
                return
            signal_process = self._signal_process
            self._signal_process = None
        if signal_process:
            self._stop_process(signal_process)
        for partition in range(1, 5):
            self.stop_partition(partition)
        try:
            self._set_safe_signal_state()
        except Exception as exc:
            print(f"[simulation] unable to set all-red state after startup failure: {exc}", flush=True)
        with self._lock:
            if batch_id != self._batch_id or (cancel and cancel.is_set()):
                return
            if cancel:
                cancel.set()
            self._batch_error = message
            self._run_in_progress = False
            self._browser_run_token = None
            self._pending_new_vehicle_count = {}
            self._pending_new_vehicle_types = {}
            self._pending_helmetless_count = {}
            self._pending_red_light_count = {}
            self._pending_overspeed_count = {}
            self._pending_speed_buckets = {}
            self._pending_avg_speed = {}
            self._browser_tracker_totals = {}
            for partition in range(1, 5):
                self._partition_errors.setdefault(partition, message)

    def _start_batch_worker(
        self,
        req: RunRequest,
        batch_id: int,
        batch_started_at: float,
        cancel: threading.Event,
    ) -> None:
        with self._batch_worker_lock:
            if cancel.is_set():
                return
            with self._lock:
                if batch_id != self._batch_id:
                    return
            self._run_batch_worker(req, batch_id, batch_started_at, cancel)

    def _run_batch_worker(
        self,
        req: RunRequest,
        batch_id: int,
        batch_started_at: float,
        cancel: threading.Event,
    ) -> None:
        try:
            items = sorted(req.partitions.items(), key=lambda item: item[0])
            for idx, (partition, cfg) in enumerate(items):
                if cancel.is_set():
                    return
                while self.running_partition_count() >= ML_MAX_PARTITIONS:
                    if cancel.wait(0.1):
                        return
                self.run_partition(partition, cfg, started_at=batch_started_at)
                if cancel.is_set():
                    self.stop_partition(partition)
                    return
                if idx < len(items) - 1 and ML_PARTITION_STAGGER_SEC > 0:
                    if cancel.wait(ML_PARTITION_STAGGER_SEC):
                        return

            self._wait_for_all_streams(batch_id, cancel)
            if cancel.is_set():
                return

            # Start signals only after all four HLS segments exist and each lane has
            # published its first inference result (server YOLO or browser ONNX).
            self.ensure_signal_simulation(started_at=time.time())
            if not self.signal_simulation_running():
                raise RuntimeError("Traffic signal controller exited during startup.")

            with self._lock:
                if batch_id == self._batch_id and not cancel.is_set():
                    self._run_in_progress = False
                    self._batch_error = None
            if self._inference_mode == "browser":
                threading.Thread(
                    target=self._watch_browser_heartbeats,
                    args=(batch_id, cancel),
                    daemon=True,
                    name=f"browser-onnx-watch-{batch_id}",
                ).start()
        except Exception as exc:
            if not cancel.is_set():
                message = str(exc)
                print(f"[simulation] batch startup failed: {message}", flush=True)
                self._fail_batch(batch_id, message)

    def start_simulation_batch(self, req: RunRequest) -> float:
        """Start four lane pipelines, then start signals after all four HLS streams are ready."""
        self._validate_batch(req)
        signal_code = req.signalCode.strip().upper() if req.signalCode else None
        if signal_code and not re.fullmatch(r"[A-Z0-9_-]{2,30}", signal_code):
            raise ValueError("Signal code is invalid.")
        with self._batch_start_lock:
            with self._lock:
                active = self._run_in_progress or bool(
                    self._signal_process and self._signal_process.poll() is None
                ) or any(
                    runtime.detector.poll() is None
                    for runtime in self._partition_runtime.values()
                )
                if active:
                    raise RuntimeError("A surveillance simulation is already running or starting.")

            batch_started_at = time.time()
            cancel = threading.Event()
            with self._lock:
                self._batch_id += 1
                batch_id = self._batch_id
                self._batch_started_at = batch_started_at
                self._batch_error = None
                self._partition_errors.clear()
                self._run_in_progress = True
                self._batch_cancel = cancel
                self._inference_mode = req.inferenceMode
                self._signal_code = signal_code
                self._browser_run_token = secrets.token_urlsafe(32) if req.inferenceMode == "browser" else None
                self._browser_last_update = {}
                self._last_surveillance_publish = {}
                self._pending_new_vehicle_count = {}
                self._pending_new_vehicle_types = {}
                self._pending_helmetless_count = {}
                self._pending_red_light_count = {}
                self._pending_overspeed_count = {}
                self._pending_speed_buckets = {}
                self._pending_avg_speed = {}
                self._browser_tracker_totals = {}

            try:
                for partition in range(1, 5):
                    self._clear_partition_stream(partition)
                self._reset_traffic_state()
            except Exception:
                with self._lock:
                    if self._batch_id == batch_id:
                        self._run_in_progress = False
                        self._batch_error = "Unable to reset traffic state before starting the four lanes."
                        self._browser_run_token = None
                        self._browser_last_update = {}
                raise

            threading.Thread(
                target=self._start_batch_worker,
                args=(req, batch_id, batch_started_at, cancel),
                daemon=True,
                name=f"simulation-batch-start-{batch_id}",
            ).start()
            return batch_started_at

    def accept_browser_traffic(self, payload: BrowserTrafficUpdate) -> None:
        event: Optional[Dict[str, Any]] = None
        token = payload.token
        partition = payload.partition
        with self._lock:
            if self._inference_mode != "browser" or not self._browser_run_token:
                raise ValueError("The active surveillance run is not using browser ONNX inference.")
            if not secrets.compare_digest(token, self._browser_run_token):
                raise PermissionError("Invalid browser inference run token.")
            runtime = self._partition_runtime.get(partition)
            if not runtime or runtime.detector.poll() is not None:
                raise ValueError(f"Lane {partition} stream is not running.")

            def apply(data: Dict[str, Any]) -> None:
                data[f"T{partition}"] = max(0, min(10000, int(payload.count)))
                data[f"M{partition}"] = True

            update_traffic_data(apply)
            now = time.monotonic()
            self._browser_last_update[partition] = now
            delta_types: Dict[str, int] = {}
            if payload.trackerSessionId:
                tracker_key = f"{partition}:{payload.trackerSessionId}"
                previous_totals = self._browser_tracker_totals.setdefault(tracker_key, {})
                for name, raw_total in list(payload.trackedVehicleTotals.items())[:20]:
                    safe_name = str(name)[:40]
                    current_total = max(0, min(1000000, int(raw_total)))
                    previous_total = previous_totals.get(safe_name, 0)
                    if current_total > previous_total:
                        delta_types[safe_name] = current_total - previous_total
                        previous_totals[safe_name] = current_total
            else:
                for name, value in list(payload.newVehicleTypes.items())[:20]:
                    safe_name = str(name)[:40]
                    safe_count = max(0, min(1000, int(value)))
                    if safe_name and safe_count:
                        delta_types[safe_name] = safe_count

            pending_count = (
                sum(delta_types.values())
                if payload.trackerSessionId
                else max(0, min(10000, int(payload.newVehicleCount)))
            )
            self._pending_new_vehicle_count[partition] = min(
                10000,
                self._pending_new_vehicle_count.get(partition, 0) + pending_count,
            )
            pending_types = self._pending_new_vehicle_types.setdefault(partition, {})
            for safe_name, safe_count in delta_types.items():
                if safe_name and safe_count:
                    pending_types[safe_name] = min(10000, pending_types.get(safe_name, 0) + safe_count)

            self._pending_helmetless_count[partition] = min(
                1000,
                self._pending_helmetless_count.get(partition, 0) + max(0, int(payload.helmetlessCount)),
            )
            self._pending_red_light_count[partition] = min(
                1000,
                self._pending_red_light_count.get(partition, 0) + max(0, int(payload.redLightCount)),
            )
            self._pending_overspeed_count[partition] = min(
                1000,
                self._pending_overspeed_count.get(partition, 0) + max(0, int(payload.overspeedCount)),
            )
            pending_buckets = self._pending_speed_buckets.setdefault(partition, {})
            for bucket_name, bucket_count in list(payload.speedBuckets.items())[:10]:
                safe_bucket = str(bucket_name)[:20]
                safe_bucket_count = max(0, min(1000, int(bucket_count)))
                if safe_bucket and safe_bucket_count:
                    pending_buckets[safe_bucket] = min(10000, pending_buckets.get(safe_bucket, 0) + safe_bucket_count)
            if payload.avgSpeed is not None:
                self._pending_avg_speed[partition] = round(float(payload.avgSpeed), 2)

            minimum_interval = 0.5 if (
                payload.accidentCount > 0
                or payload.ambulanceCount > 0
                or self._pending_helmetless_count.get(partition, 0) > 0
                or self._pending_red_light_count.get(partition, 0) > 0
                or self._pending_overspeed_count.get(partition, 0) > 0
            ) else 1.0
            if now - self._last_surveillance_publish.get(partition, 0.0) >= minimum_interval:
                self._last_surveillance_publish[partition] = now
                run_id = str(int((self._batch_started_at or time.time()) * 1000))
                captured_at = int(time.time() * 1000)
                event = {
                    "type": "surveillance.observation",
                    "eventId": f"{run_id}:{partition}:{captured_at}",
                    "runId": run_id,
                    "partition": partition,
                    "signalCode": self._signal_code,
                    "capturedAt": captured_at,
                    "vehicleCount": max(0, min(10000, int(payload.count))),
                    "vehicleTypes": {
                        str(name)[:40]: max(0, min(1000, int(value)))
                        for name, value in list(payload.vehicleTypes.items())[:20]
                    },
                    "newVehicleCount": self._pending_new_vehicle_count.get(partition, 0),
                    "newVehicleTypes": dict(self._pending_new_vehicle_types.get(partition, {})),
                    "helmetlessCount": self._pending_helmetless_count.get(partition, 0),
                    "redLightCount": self._pending_red_light_count.get(partition, 0),
                    "overspeedCount": self._pending_overspeed_count.get(partition, 0),
                    "speedBuckets": dict(self._pending_speed_buckets.get(partition, {})),
                    "avgSpeed": self._pending_avg_speed.get(partition),
                    "accidentCount": payload.accidentCount,
                    "accidentConfidence": payload.accidentConfidence,
                    "ambulanceCount": payload.ambulanceCount,
                    "ambulanceConfidence": payload.ambulanceConfidence,
                }
        if event:
            if publish_surveillance_event(event):
                with self._lock:
                    current_run_id = str(int((self._batch_started_at or time.time()) * 1000))
                    if current_run_id == event["runId"]:
                        self._pending_new_vehicle_count[partition] = max(
                            0,
                            self._pending_new_vehicle_count.get(partition, 0) - int(event["newVehicleCount"]),
                        )
                        current_types = self._pending_new_vehicle_types.get(partition, {})
                        for name, count in event["newVehicleTypes"].items():
                            remaining = max(0, current_types.get(name, 0) - int(count))
                            if remaining:
                                current_types[name] = remaining
                            else:
                                current_types.pop(name, None)
                        self._pending_helmetless_count[partition] = max(
                            0,
                            self._pending_helmetless_count.get(partition, 0) - int(event["helmetlessCount"]),
                        )
                        self._pending_red_light_count[partition] = max(
                            0,
                            self._pending_red_light_count.get(partition, 0) - int(event["redLightCount"]),
                        )
                        self._pending_overspeed_count[partition] = max(
                            0,
                            self._pending_overspeed_count.get(partition, 0) - int(event["overspeedCount"]),
                        )
                        current_buckets = self._pending_speed_buckets.get(partition, {})
                        for bucket_name, count in event["speedBuckets"].items():
                            remaining = max(0, current_buckets.get(bucket_name, 0) - int(count))
                            if remaining:
                                current_buckets[bucket_name] = remaining
                            else:
                                current_buckets.pop(bucket_name, None)
                        if event.get("avgSpeed") is not None and self._pending_avg_speed.get(partition) == event["avgSpeed"]:
                            self._pending_avg_speed[partition] = None

    def _watch_browser_heartbeats(self, batch_id: int, cancel: threading.Event) -> None:
        while not cancel.wait(1.0):
            now = time.monotonic()
            with self._lock:
                if batch_id != self._batch_id or self._inference_mode != "browser":
                    return
                missing = [
                    lane
                    for lane in range(1, 5)
                    if now - self._browser_last_update.get(lane, 0.0) > ONNX_HEARTBEAT_TIMEOUT_SEC
                ]
            if missing:
                self._fail_batch(
                    batch_id,
                    "Browser ONNX inference heartbeat was lost for lane(s) "
                    + ", ".join(map(str, missing))
                    + "; traffic signals were stopped for safety.",
                )
                return


manager = ProcessManager()
app = FastAPI(title="Smart Traffic ML Service")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
STREAMS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/streams", StaticFiles(directory=str(STREAMS_DIR)), name="streams")
app.mount("/video-files", StaticFiles(directory=str(VIDEOS_DIR)), name="video-files")

redis_sync_client = (
    redis_sync.Redis.from_url(REDIS_URL, decode_responses=True)
    if (redis_sync and REDIS_URL)
    else None
)
redis_async_client = (
    redis_async.from_url(REDIS_URL, decode_responses=True)
    if (redis_async and REDIS_URL)
    else None
)


def publish_stats(stats: Dict[str, Any]) -> None:
    if not redis_sync_client:
        return
    try:
        payload = json.dumps(stats)
        redis_sync_client.set("simulation:latest_stats", payload)
        redis_sync_client.publish(STATS_CHANNEL, payload)
    except Exception as exc:
        print(f"[traffic-state] Redis publish failed: {exc}", flush=True)


def publish_surveillance_event(event: Dict[str, Any]) -> bool:
    if not redis_sync_client:
        return False
    try:
        redis_sync_client.xadd(
            "surveillance:ingest",
            {"payload": json.dumps(event, separators=(",", ":"))},
            maxlen=20000,
            approximate=True,
        )
        return True
    except Exception as exc:
        print(f"[surveillance] event publish failed: {exc}", flush=True)
        return False


def _normalize_status_response(raw: Dict[str, object]) -> Dict[str, object]:
    """Support legacy flat partition map and new nested status shape."""
    if "partitions" in raw:
        return raw
    return {
        "partitions": raw,
        "signalSimulationRunning": manager.signal_simulation_running(),
        "batchStartedAt": manager._batch_started_at,
        "starting": manager._run_in_progress,
    }


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/traffic/state")
def traffic_state() -> Dict[str, Any]:
    try:
        return read_traffic_data()
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Traffic state is unavailable.") from exc


@app.get("/videos")
def videos() -> Dict[str, list]:
    all_videos = sorted([p.name for p in VIDEOS_DIR.glob("*") if p.suffix.lower() in {".mp4", ".mov", ".mkv", ".avi"}])
    return {"videos": all_videos}


@app.get("/model-files/{filename}")
def model_file(filename: str) -> FileResponse:
    """Expose exported ONNX files and manifests, never the source .pt weights."""
    if Path(filename).name != filename or not (filename.endswith(".onnx") or filename.endswith(".onnx.json")):
        raise HTTPException(status_code=404, detail="Model file not found.")
    path = (MODELS_DIR / filename).resolve()
    if not path.is_relative_to(MODELS_DIR.resolve()) or not path.is_file():
        raise HTTPException(status_code=404, detail="Model file not found.")
    media_type = "application/json" if filename.endswith(".json") else "application/octet-stream"
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "public, max-age=3600"})


@app.post("/simulation/run")
def run_simulation(req: RunRequest) -> Dict[str, object]:
    try:
        batch_started_at = manager.start_simulation_batch(req)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    status = manager.status()
    return {
        "ok": True,
        "starting": True,
        "batchStartedAt": batch_started_at,
        "status": status["partitions"],
        "signalSimulationRunning": status["signalSimulationRunning"],
        "error": status["error"],
        "inferenceMode": status["inferenceMode"],
        "signalCode": status["signalCode"],
        "browserRunToken": manager.browser_run_token(),
    }


@app.post("/simulation/traffic-count")
def browser_traffic_count(payload: BrowserTrafficUpdate) -> Dict[str, bool]:
    try:
        manager.accept_browser_traffic(payload)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True}


@app.post("/simulation/stop")
def stop_simulation() -> Dict[str, bool]:
    manager.stop_all()
    return {"ok": True}


@app.post("/simulation/pause")
def pause_simulation() -> Dict[str, object]:
    manager.pause_all()
    status = manager.status()
    return {"ok": True, "status": status["partitions"]}


@app.post("/simulation/resume")
def resume_simulation() -> Dict[str, object]:
    manager.resume_all()
    status = manager.status()
    return {"ok": True, "status": status["partitions"]}


@app.get("/simulation/status")
def simulation_status() -> Dict[str, object]:
    status = manager.status()
    return {
        "status": status["partitions"],
        "signalSimulationRunning": status["signalSimulationRunning"],
        "batchStartedAt": status["batchStartedAt"],
        "starting": status["starting"],
        "error": status["error"],
        "inferenceMode": status["inferenceMode"],
        "signalCode": status["signalCode"],
    }


@app.websocket("/ws/analytics")
async def analytics_socket(websocket: WebSocket) -> None:
    await websocket.accept()
    pubsub = None
    try:
        if redis_async_client:
            pubsub = redis_async_client.pubsub()
            await pubsub.subscribe(STATS_CHANNEL)
        while True:
            if pubsub:
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if message and message.get("data"):
                    await websocket.send_text(str(message["data"]))
                    continue
            stats = manager._read_traffic_snapshot()
            if stats:
                await websocket.send_text(json.dumps(stats))
            await asyncio.sleep(0.5)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if pubsub:
            try:
                await pubsub.unsubscribe(STATS_CHANNEL)
            except Exception:
                pass
            try:
                await pubsub.aclose()
            except Exception:
                pass
