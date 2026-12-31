FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py accounts.py prompt.txt test_app.py test_accounts.py ./
COPY static ./static
RUN python -m unittest -q test_app.py test_accounts.py
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
USER 10001
CMD ["python", "app.py"]

