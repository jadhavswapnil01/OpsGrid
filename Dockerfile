FROM python:3.11-slim

WORKDIR /app

# System deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc libpq-dev curl && \
    rm -rf /var/lib/apt/lists/*

# Copy and install the heavy ML stuff first (Rarely changes)
COPY requirements-ml.txt .
RUN pip install -r requirements-ml.txt

# Copy and install the app deps (Changes more often)
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .

# Create evidence and logs directories
RUN mkdir -p /app/evidence /app/logs

EXPOSE 8000

CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000"]
