# syntax=docker/dockerfile:1
# Build context: services/analyzer

ARG GITLEAKS_VERSION=8.21.2
ARG SEMGREP_VERSION=1.97.0

# Downloads tolerate slow or flaky networks: long read timeouts, retries, and a BuildKit
# cache mount for pip so a retried or repeated build reuses finished downloads. The cache
# lives outside the image layers, so it never adds to the image size.
ARG PIP_INSTALL_FLAGS="--timeout 120 --retries 10"

# --- Python app deps ---
FROM python:3.11-slim AS builder
ARG PIP_INSTALL_FLAGS
ENV PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
WORKDIR /build
COPY pyproject.toml ./
COPY app ./app
RUN --mount=type=cache,target=/root/.cache/pip \
    for i in 1 2 3; do pip install $PIP_INSTALL_FLAGS . && exit 0; echo "pip retry $i"; sleep 10; done; exit 1

# --- Semgrep in its own venv so its pinned deps never clash with the app's ---
FROM python:3.11-slim AS semgrep
ARG SEMGREP_VERSION
ARG PIP_INSTALL_FLAGS
ENV PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/semgrep
RUN --mount=type=cache,target=/root/.cache/pip \
    for i in 1 2 3; do /opt/semgrep/bin/pip install $PIP_INSTALL_FLAGS "semgrep==${SEMGREP_VERSION}" && exit 0; echo "pip retry $i"; sleep 10; done; exit 1

# --- Gitleaks: pinned release, verified against the release checksums ---
FROM debian:bookworm-slim AS gitleaks
ARG GITLEAKS_VERSION
ARG TARGETARCH
RUN apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /dl
RUN set -eux; \
    case "${TARGETARCH:-amd64}" in amd64) arch=x64 ;; arm64) arch=arm64 ;; *) exit 1 ;; esac; \
    file="gitleaks_${GITLEAKS_VERSION}_linux_${arch}.tar.gz"; \
    base="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}"; \
    dl() { curl -fsSL --retry 5 --retry-all-errors --connect-timeout 20 "$@"; }; \
    dl -O "${base}/${file}"; \
    dl "${base}/gitleaks_${GITLEAKS_VERSION}_checksums.txt" -o checksums.txt; \
    grep " ${file}\$" checksums.txt | sha256sum -c -; \
    tar -xzf "${file}" gitleaks; \
    install -m 0755 gitleaks /usr/local/bin/gitleaks

# --- Bundled ESLint (pinned in eslint/package.json) ---
FROM node:20-bookworm-slim AS eslint
WORKDIR /opt/eslint
COPY eslint/package.json eslint/eslint.config.mjs ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund \
    --fetch-retries 5 --fetch-timeout 120000

FROM python:3.11-slim AS runtime
ENV PATH=/opt/venv/bin:/opt/semgrep/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FAULTLINE_ESLINT_HOME=/opt/eslint
RUN apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home analyzer
COPY --from=eslint /usr/local/bin/node /usr/local/bin/node
COPY --from=eslint /opt/eslint /opt/eslint
COPY --from=gitleaks /usr/local/bin/gitleaks /usr/local/bin/gitleaks
COPY --from=semgrep /opt/semgrep /opt/semgrep
COPY --from=builder /opt/venv /opt/venv
WORKDIR /srv
USER analyzer
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header"]
