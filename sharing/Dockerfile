FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --disable-pip-version-check --no-cache-dir -r requirements.txt
COPY service.py authn.py signin.py ./
COPY web web
USER 65532:65532
CMD ["gunicorn","--bind","0.0.0.0:8080","--workers","1","--threads","12","--timeout","40","--error-logfile","-","service:app"]
