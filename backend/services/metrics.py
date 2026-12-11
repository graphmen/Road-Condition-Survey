"""Prometheus scrape metrics for the FastAPI auth/API service."""

from __future__ import annotations

import time
from typing import Callable

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

REQUEST_DURATION = Histogram(
    "road_condition_http_request_duration_seconds",
    "HTTP request latency in seconds",
    ["method", "path", "status_class"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0),
)

REQUEST_COUNT = Counter(
    "road_condition_http_requests_total",
    "Total HTTP requests",
    ["method", "path", "status_class"],
)

# Collapse high-cardinality paths (UUIDs / ids) for Prometheus labels.
_PATH_PREFIXES = (
    "/api/auth",
    "/api/users",
    "/api/deletions",
    "/api/system",
    "/api/roads",
    "/health",
    "/metrics",
)


def _status_class(status_code: int) -> str:
    if status_code < 200:
        return "1xx"
    if status_code < 300:
        return "2xx"
    if status_code < 400:
        return "3xx"
    if status_code < 500:
        return "4xx"
    return "5xx"


def _label_path(path: str) -> str:
    raw = path.split("?", 1)[0] or "/"
    for prefix in _PATH_PREFIXES:
        if raw == prefix or raw.startswith(prefix + "/"):
            if prefix in {"/api/users", "/api/deletions"} and raw != prefix:
                return prefix + "/{id}"
            return prefix if raw == prefix else prefix + "/*"
    if raw == "/":
        return "/"
    return "/other"


class PrometheusMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        if request.url.path == "/metrics":
            return await call_next(request)
        started = time.perf_counter()
        response = await call_next(request)
        elapsed = time.perf_counter() - started
        method = request.method.upper()
        path = _label_path(request.url.path)
        status_class = _status_class(response.status_code)
        REQUEST_DURATION.labels(method=method, path=path, status_class=status_class).observe(elapsed)
        REQUEST_COUNT.labels(method=method, path=path, status_class=status_class).inc()
        return response


def metrics_response() -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
