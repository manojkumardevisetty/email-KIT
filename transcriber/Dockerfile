FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir faster-whisper==1.0.3 requests==2.32.3 python-docx==1.1.2 boto3==1.35.36
WORKDIR /app
COPY worker.py .
ENV HF_HOME=/models PYTHONUNBUFFERED=1
CMD ["python", "-I", "worker.py"]
