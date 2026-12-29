FROM python:3.11-slim
WORKDIR /app

# Kept clean and optimized for media parsing with ffmpeg
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Export before copying the rest of the service so code-only changes can reuse
# the expensive model conversion layer. The production checkout fetches LFS.
COPY models ./models
COPY scripts/export_onnx_models.py ./scripts/export_onnx_models.py
# The browser inference path serves fixed-shape ONNX exports beside each .pt
# checkpoint. Production checkout fetches Git LFS objects before this build.
RUN python scripts/export_onnx_models.py --workers 1
COPY . .
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
