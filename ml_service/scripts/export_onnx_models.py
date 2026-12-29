"""Export every YOLO checkpoint in models/ to a fixed-shape ONNX model.

Run after Git LFS weights are present:
    python scripts/export_onnx_models.py --workers 1

Each ONNX file is written next to its source checkpoint with the same stem,
plus a JSON manifest used by the browser preprocessor/postprocessor.
"""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import os
import tempfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path
from typing import Any

MODELS_DIR = Path(__file__).resolve().parents[1] / "models"
IMAGE_SIZE = 480
OPSET = 17


def _is_lfs_pointer(path: Path) -> bool:
    try:
        with path.open("rb") as source:
            return source.readline(200).startswith(b"version https://git-lfs.github.com/spec/v1")
    except OSError:
        return False


def _shape(value: Any) -> list[int | str | None]:
    result: list[int | str | None] = []
    for dimension in value.type.tensor_type.shape.dim:
        if dimension.dim_value:
            result.append(int(dimension.dim_value))
        elif dimension.dim_param:
            result.append(str(dimension.dim_param))
        else:
            result.append(None)
    return result


def _write_manifest(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_path = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as target:
            json.dump(data, target, indent=2, sort_keys=True)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
        os.replace(temp_path, path)
    finally:
        try:
            os.unlink(temp_path)
        except FileNotFoundError:
            pass


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _validate_runtime(path: Path, image_size: int) -> None:
    """Load and execute the exported graph once with the production CPU runtime."""
    import numpy as np
    import onnxruntime as ort

    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    model_inputs = session.get_inputs()
    model_outputs = session.get_outputs()
    if len(model_inputs) != 1 or len(model_outputs) != 1:
        raise RuntimeError(
            f"{path.name} must have one input and one output; got {len(model_inputs)} input(s) "
            f"and {len(model_outputs)} output(s)."
        )
    model_input = model_inputs[0]
    if model_input.type != "tensor(float)":
        raise RuntimeError(f"{path.name} input must be float32, got {model_input.type}.")
    shape = [
        dimension if isinstance(dimension, int) and dimension > 0
        else 1 if index == 0
        else 3 if index == 1
        else image_size
        for index, dimension in enumerate(model_input.shape)
    ]
    if shape != [1, 3, image_size, image_size]:
        raise RuntimeError(f"{path.name} has unsupported runtime input shape: {shape}.")
    outputs = session.run(None, {model_input.name: np.zeros(shape, dtype=np.float32)})
    if len(outputs) != 1:
        raise RuntimeError(f"ONNX Runtime returned {len(outputs)} output(s) for {path.name}.")
    if any(not np.isfinite(output).all() for output in outputs):
        raise RuntimeError(f"ONNX Runtime returned non-finite values for {path.name}.")
    del session, outputs
    gc.collect()


def export_one(model_path: str, force: bool = False) -> dict[str, str]:
    source_path = Path(model_path)
    output_path = source_path.with_suffix(".onnx")
    manifest_path = Path(f"{output_path}.json")

    if not force and output_path.is_file() and manifest_path.is_file():
        import onnx

        graph = onnx.load(str(output_path), load_external_data=False)
        onnx.checker.check_model(graph)
        input_shape = _shape(graph.graph.input[0]) if len(graph.graph.input) == 1 else []
        if input_shape != [1, 3, IMAGE_SIZE, IMAGE_SIZE] or len(graph.graph.output) != 1:
            raise RuntimeError(f"Existing browser export has an unsupported graph signature: {output_path.name}.")
        _validate_runtime(output_path, IMAGE_SIZE)
        with manifest_path.open("r", encoding="utf-8") as source:
            manifest = json.load(source)
        graph_input = graph.graph.input[0]
        graph_output = graph.graph.output[0]
        if (
            not isinstance(manifest, dict)
            or manifest.get("format") != "onnx"
            or manifest.get("task") != "detect"
            or manifest.get("imageSize") != IMAGE_SIZE
            or manifest.get("model") != output_path.name
            or manifest.get("source") != source_path.name
            or manifest.get("sha256") != _sha256(output_path)
            or manifest.get("input", {}).get("name") != graph_input.name
            or manifest.get("input", {}).get("shape") != input_shape
            or not isinstance(manifest.get("names"), dict)
            or not isinstance(manifest.get("outputs"), list)
            or len(manifest["outputs"]) != 1
            or manifest["outputs"][0].get("name") != graph_output.name
            or manifest["outputs"][0].get("shape") != _shape(graph_output)
        ):
            raise RuntimeError(f"Existing ONNX manifest does not match {source_path.name}.")
        return {"model": source_path.name, "result": f"validated existing export: {output_path.name}"}
    if _is_lfs_pointer(source_path):
        raise RuntimeError(
            f"{source_path.name} is a Git LFS pointer, not model weights. Fetch Git LFS objects before export."
        )

    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    from ultralytics import YOLO
    import onnx

    model = YOLO(str(source_path), task="detect")
    names = {str(index): str(name) for index, name in model.names.items()}
    exported_path = Path(
        model.export(
            format="onnx",
            imgsz=IMAGE_SIZE,
            dynamic=False,
            simplify=True,
            opset=OPSET,
            device="cpu",
        )
    )
    if exported_path.resolve() != output_path.resolve():
        os.replace(exported_path, output_path)

    graph = onnx.load(str(output_path), load_external_data=False)
    onnx.checker.check_model(graph)
    del model
    gc.collect()
    _validate_runtime(output_path, IMAGE_SIZE)
    if len(graph.graph.input) != 1:
        raise RuntimeError(f"Browser export must have one input; {output_path.name} has {len(graph.graph.input)}.")
    input_shape = _shape(graph.graph.input[0])
    if input_shape != [1, 3, IMAGE_SIZE, IMAGE_SIZE]:
        raise RuntimeError(f"Unexpected input shape for {output_path.name}: {input_shape}.")
    if len(graph.graph.output) != 1:
        raise RuntimeError(
            f"Browser decoder expects one detection output; {output_path.name} has {len(graph.graph.output)}."
        )
    manifest = {
        "format": "onnx",
        "source": source_path.name,
        "model": output_path.name,
        "sha256": _sha256(output_path),
        "task": "detect",
        "imageSize": IMAGE_SIZE,
        "opset": OPSET,
        "dynamic": False,
        "names": names,
        "input": {
            "name": graph.graph.input[0].name,
            "shape": input_shape,
        },
        "outputs": [
            {"name": value.name, "shape": _shape(value)}
            for value in graph.graph.output
        ],
    }
    _write_manifest(manifest_path, manifest)
    return {"model": source_path.name, "result": f"exported: {output_path.name}"}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=1, help="Concurrent exports (default: 1 for bounded RAM use).")
    parser.add_argument("--force", action="store_true", help="Re-export ONNX files that already exist.")
    args = parser.parse_args()

    model_paths = sorted(MODELS_DIR.glob("*.pt"))
    if not model_paths:
        parser.error(f"No .pt checkpoints found in {MODELS_DIR}")
    workers = max(1, min(args.workers, os.cpu_count() or 1, len(model_paths)))
    print(f"Exporting {len(model_paths)} model(s) to ONNX with {workers} worker(s).", flush=True)

    failures: list[tuple[str, str]] = []
    if workers == 1:
        for model_path in model_paths:
            try:
                result = export_one(str(model_path), args.force)
                print(f"[{result['model']}] {result['result']}", flush=True)
            except Exception as exc:
                failures.append((model_path.name, str(exc)))
                print(f"[{model_path.name}] FAILED: {exc}", flush=True)
    else:
        with ProcessPoolExecutor(max_workers=workers) as executor:
            futures = {
                executor.submit(export_one, str(model_path), args.force): model_path.name
                for model_path in model_paths
            }
            for future in as_completed(futures):
                model_name = futures[future]
                try:
                    result = future.result()
                    print(f"[{result['model']}] {result['result']}", flush=True)
                except Exception as exc:
                    failures.append((model_name, str(exc)))
                    print(f"[{model_name}] FAILED: {exc}", flush=True)

    if failures:
        print("\nONNX export failures:", flush=True)
        for model_name, error in failures:
            print(f"- {model_name}: {error}", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
