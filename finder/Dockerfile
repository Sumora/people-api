FROM python:3.13-slim
RUN useradd --create-home finder
WORKDIR /app
COPY pyproject.toml README.md ./
COPY src ./src
RUN pip install --no-cache-dir ".[vertex]"
USER finder
ENV HOST=0.0.0.0 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["people-finder", "--serve", "8080"]
