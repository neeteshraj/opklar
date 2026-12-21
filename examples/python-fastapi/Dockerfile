FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
# opentelemetry-bootstrap adds the instrumentations for what is installed (FastAPI, httpx, logging...).
RUN pip install -q --root-user-action=ignore -r requirements.txt && opentelemetry-bootstrap -a install
COPY *.py .
# Standard library logs go out through opentelemetry-instrumentation-logging, which bootstrap installs.
ENV OTEL_LOGS_EXPORTER=otlp PYTHONUNBUFFERED=1
CMD ["opentelemetry-instrument", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
