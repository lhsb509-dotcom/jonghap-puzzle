FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SGAME_HOST=0.0.0.0 \
    SGAME_PORT=7860 \
    SGAME_DISABLE_TUNNEL=1

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . ./
RUN python -c "import pathlib, shutil, tarfile; t = pathlib.Path('pebble_workshop_bundle.tar.gz'); (shutil.rmtree('app', True), shutil.rmtree('web', True), tarfile.open(t, 'r:gz').extractall('.', filter='data'), t.unlink()) if t.exists() else None"

RUN mkdir -p /app/data && chmod 777 /app/data
EXPOSE 7860

CMD ["python", "run_sgame.py"]
