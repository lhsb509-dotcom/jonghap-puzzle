FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SGAME_HOST=0.0.0.0 \
    SGAME_PORT=7860 \
    SGAME_DISABLE_TUNNEL=1

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY web ./web
COPY supabase ./supabase
COPY run_sgame.py ./

RUN mkdir -p /app/data && chmod 777 /app/data
EXPOSE 7860

CMD ["python", "run_sgame.py"]
