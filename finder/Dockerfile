FROM python:3.13-slim
RUN useradd --create-home finder
WORKDIR /app
COPY pyproject.toml README.md LICENSE ./
COPY src ./src
# The slim image comes without the compiled files of Python's own library, and "finder" may not write there: every start
# would compile them again, on a small processor.
RUN pip install --no-cache-dir ".[vertex]" \
 && python -m compileall -q -x "/(test|tests|idle_test)/" "$(python -c 'import sysconfig; print(sysconfig.get_path("stdlib"))')"
USER finder
ENV HOST=0.0.0.0 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["people-finder", "--serve", "8080"]
