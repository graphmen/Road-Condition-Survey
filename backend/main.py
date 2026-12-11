import os
import sys

# Ensure parent directory is in sys.path so backend imports work regardless of CWD context
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.routers import auth, deletions, roads, system, users
from backend.services.auth_config import auth_secret, cors_origins
from backend.services.metrics import PrometheusMiddleware, metrics_response

# Fail closed early in production when AUTH_SECRET is missing.
auth_secret()

app = FastAPI(
    title="Zimbabwe Department of Roads - Central Telemetry Repository API",
    description="Backend service that stores road condition surveys and aggregates telemetry data for visualization.",
    version="1.0.0",
)

_origins = cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(PrometheusMiddleware)

app.include_router(auth.router)
app.include_router(users.router)
app.include_router(deletions.router)
app.include_router(system.router)
app.include_router(roads.router)


@app.exception_handler(RequestValidationError)
async def auth_validation_handler(request: Request, exc: RequestValidationError):
    """Map FastAPI 422s on auth/users/deletions/system to the Next.js {success,error} contract."""
    path = request.url.path
    if not (
        path.startswith("/api/auth")
        or path.startswith("/api/users")
        or path.startswith("/api/deletions")
        or path.startswith("/api/system")
    ):
        return JSONResponse(status_code=422, content={"detail": exc.errors()})
    path = path.rstrip("/")
    errors = exc.errors()
    if any(err.get("type") == "json_invalid" for err in errors):
        error = "Request body is not valid JSON"
    elif path.endswith("/login"):
        error = "Please enter both Email/Username and Password"
    elif path.endswith("/change-password"):
        error = "Current and new password are required."
    elif path.endswith("/reset-password"):
        error = "user_id is required"
    elif path.endswith("/recover"):
        error = "Email, recovery key, and new password are required."
    elif path.startswith("/api/deletions") or path.startswith("/api/users"):
        error = "Invalid request body"
    else:
        error = "Invalid request body"
    return JSONResponse(status_code=400, content={"success": False, "error": error})


@app.get("/")
def read_root():
    return {
        "status": "online",
        "service": "Zimbabwe MOTID Road Condition Survey Telemetry Repository",
        "version": "1.0.0",
    }


@app.get("/health")
def health():
    return {"ok": True, "auth": True}


@app.get("/metrics")
def metrics():
    """Prometheus scrape target — private network only; not JWT-gated."""
    return metrics_response()
