# Build the frontend. Only dist leaves this stage: production keeps no Node
# runtime (ADR-0008, D10). Lint and tests run in CI's frontend job, not here.
# The tag's version is frontend/.nvmrc's (tests/test_docker_image.py).
FROM node:26.13.0-slim AS frontend
WORKDIR /usr/local/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend ./
RUN npm run build

FROM python:3.13.18-slim
WORKDIR /usr/local/app

# Install the application dependencies
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /bin/uv
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
ENV PATH="/usr/local/app/.venv/bin:$PATH"

# Copy in the source code, and the built frontend, which create_app() serves at /
COPY app ./app
COPY labels ./labels
COPY --from=frontend /usr/local/frontend/dist ./frontend/dist
EXPOSE 8080

# Setup an app user so the container doesn't run as the root user
RUN useradd app
USER app

# The git commit the image was built from, for the app's log record. deploy.sh
# passes it; CI and local builds read `unknown`. After the dependency layers,
# so a new commit doesn't rebuild them.
ARG COMMIT=unknown
ENV COMMIT=$COMMIT

# A shell expands $PORT (Cloud Run injects it); exec keeps uvicorn as PID 1 so it receives SIGTERM.
CMD ["sh", "-c", "exec uvicorn --factory app:create_app --host 0.0.0.0 --port ${PORT:-8080} --no-access-log"]
