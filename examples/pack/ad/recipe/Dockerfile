FROM python:3.12-alpine
WORKDIR /data
COPY message.txt .
USER 65534:65534
CMD ["python", "-B", "-m", "http.server", "8080"]
