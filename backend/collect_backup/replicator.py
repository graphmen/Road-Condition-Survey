"""Poll MOTID and copy post-go-live surveys into Collect."""

from __future__ import annotations

import json
import logging
import os
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from backend.collect_backup.mapping import (
    CATEGORY_TABLES,
    FORM_IDS,
    PHOTO_COUNTS,
    answers_for_row,
    geometry_answer,
    photo_paths,
    row_fingerprint,
)

log = logging.getLogger("collect_backup")

ROOT = Path(__file__).resolve().parents[2]
DEVICE_ID = "motid-backup"
BUCKET = "survey-photos"


def state_path() -> Path:
    configured = os.environ.get("COLLECT_BACKUP_STATE_PATH", "").strip()
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parent / "state" / "state.json"


def load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        key, value = text.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


def require_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is required")
    return value


class HttpError(RuntimeError):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body[:400]}")
        self.status = status
        self.body = body


def request_json(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    body: Any = None,
    timeout: int = 60,
) -> Any:
    data = None
    req_headers = {"User-Agent": "MOTID-Collect-Backup/1.0", **(headers or {})}
    if body is not None and not isinstance(body, (bytes, bytearray)):
        data = json.dumps(body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    elif isinstance(body, (bytes, bytearray)):
        data = bytes(body)
    req = Request(url, data=data, headers=req_headers, method=method)
    try:
        with urlopen(req, timeout=timeout) as response:
            raw = response.read()
            if not raw:
                return None
            content_type = response.headers.get("Content-Type", "")
            if "json" in content_type or raw[:1] in (b"{", b"["):
                return json.loads(raw.decode("utf-8"))
            return raw
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise HttpError(exc.code, detail) from exc
    except URLError as exc:
        raise RuntimeError(f"Request failed for {url}: {exc}") from exc


def request_bytes(url: str, headers: dict[str, str], timeout: int = 60) -> tuple[bytes, str]:
    req = Request(url, headers={"User-Agent": "MOTID-Collect-Backup/1.0", **headers}, method="GET")
    try:
        with urlopen(req, timeout=timeout) as response:
            return response.read(), response.headers.get("Content-Type", "image/jpeg")
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise HttpError(exc.code, detail) from exc


def multipart_upload(url: str, headers: dict[str, str], fields: dict[str, str], filename: str, content: bytes, content_type: str) -> Any:
    boundary = f"----motid{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for key, value in fields.items():
        chunks.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n".encode("utf-8"))
    chunks.append(
        (
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8")
    )
    chunks.append(content)
    chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(chunks)
    upload_headers = dict(headers)
    upload_headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    return request_json("POST", url, headers=upload_headers, body=body, timeout=120)


class Replicator:
    def __init__(self) -> None:
        load_env_file(ROOT / ".env.collect-backup")
        self.motid_url = require_env("MOTID_DATA_URL").rstrip("/")
        self.motid_key = require_env("MOTID_SERVICE_KEY")
        self.collect_url = require_env("COLLECT_URL").rstrip("/")
        self.username = require_env("COLLECT_USERNAME")
        self.password = require_env("COLLECT_PASSWORD")
        self.interval = int(os.environ.get("COLLECT_BACKUP_INTERVAL_SEC", "30"))
        self.access = ""
        self.forms: dict[str, dict[str, Any]] = {}
        self.state = self._load_state()

    def motid_headers(self) -> dict[str, str]:
        return {
            "apikey": self.motid_key,
            "Authorization": f"Bearer {self.motid_key}",
        }

    def collect_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.access}"}

    def _load_state(self) -> dict[str, Any]:
        path = state_path()
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
        return {"go_live_at": "", "surveys": {}}

    def _save_state(self) -> None:
        path = state_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, indent=2), encoding="utf-8")
        tmp.replace(path)
        self._touch_heartbeat()

    def _touch_heartbeat(self) -> None:
        path = state_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        (path.parent / "heartbeat").write_text(datetime.now(timezone.utc).isoformat(), encoding="utf-8")

    def login(self) -> None:
        payload = request_json(
            "POST",
            f"{self.collect_url}/api/auth/jwt/create/",
            body={"username": self.username, "password": self.password},
        )
        access = (payload or {}).get("access")
        if not access:
            raise RuntimeError("Collect login did not return an access token")
        self.access = access

    def collect_json(self, method: str, path: str, body: Any = None) -> Any:
        try:
            return request_json(method, f"{self.collect_url}{path}", headers=self.collect_headers(), body=body)
        except HttpError as exc:
            if exc.status != 401:
                raise
            self.login()
            return request_json(method, f"{self.collect_url}{path}", headers=self.collect_headers(), body=body)

    def ensure_forms(self) -> None:
        if self.forms:
            return
        for category, form_id in FORM_IDS.items():
            detail = self.collect_json("GET", f"/api/forms/{form_id}/")
            version_id = detail.get("current_version")
            schema = detail.get("schema") or {}
            if not schema and isinstance(detail.get("current_version_details"), dict):
                schema = detail["current_version_details"].get("schema") or {}
            questions = schema.get("questions") or []
            if not version_id:
                raise RuntimeError(f"Form {category} has no published version")
            self.forms[category] = {
                "form_id": form_id,
                "version_id": version_id,
                "question_ids": [q.get("id") for q in questions if q.get("id")],
            }

    def list_rows(self, table: str) -> list[dict[str, Any]]:
        watermark = quote(self.state["go_live_at"], safe="")
        rows: list[dict[str, Any]] = []
        offset = 0
        while True:
            url = (
                f"{self.motid_url}/rest/v1/{table}"
                f"?select=*&created_at=gte.{watermark}&order=created_at.asc&limit=500&offset={offset}"
            )
            page = request_json("GET", url, headers=self.motid_headers())
            if not isinstance(page, list):
                raise RuntimeError(f"Unexpected MOTID response for {table}")
            rows.extend(page)
            if len(page) < 500:
                break
            offset += 500
        return rows

    def download_photo(self, path: str) -> tuple[bytes, str, str]:
        clean = path.lstrip("/")
        if clean.startswith("http://") or clean.startswith("https://"):
            content, content_type = request_bytes(clean, {})
            name = clean.rsplit("/", 1)[-1] or "photo.jpg"
            return content, content_type.split(";")[0] or "image/jpeg", name
        url = f"{self.motid_url}/storage/v1/object/{BUCKET}/{quote(clean, safe='/')}"
        content, content_type = request_bytes(url, self.motid_headers())
        name = clean.rsplit("/", 1)[-1] or "photo.jpg"
        return content, content_type.split(";")[0] or "image/jpeg", name

    def upload_photo(self, form_id: str, filename: str, content: bytes, content_type: str) -> str:
        try:
            payload = multipart_upload(
                f"{self.collect_url}/api/media/upload/",
                self.collect_headers(),
                {"form_id": form_id, "project_id": os.environ.get("COLLECT_PROJECT_ID", "")},
                filename,
                content,
                content_type or "image/jpeg",
            )
        except HttpError as exc:
            if exc.status != 401:
                raise
            self.login()
            payload = multipart_upload(
                f"{self.collect_url}/api/media/upload/",
                self.collect_headers(),
                {"form_id": form_id, "project_id": os.environ.get("COLLECT_PROJECT_ID", "")},
                filename,
                content,
                content_type or "image/jpeg",
            )
        url = (payload or {}).get("url")
        if not url:
            raise RuntimeError("Collect media upload returned no URL")
        return url

    def delete_collect_submission(self, category: str, submission_id: str) -> None:
        form_id = FORM_IDS[category]
        self.collect_json(
            "DELETE",
            f"/api/v1/forms/{form_id}/submissions/bulk/",
            body={"submission_ids": [submission_id]},
        )

    def copy_row(self, category: str, row: dict[str, Any]) -> None:
        survey_id = str(row.get("survey_id") or "")
        if not survey_id:
            return
        form = self.forms[category]
        if geometry_answer(category, row) is None:
            log.warning("skip %s %s: missing geometry", category, survey_id)
            return

        photo_urls: dict[str, str] = {}
        for index, path in enumerate(photo_paths(row, PHOTO_COUNTS[category]), start=1):
            content, content_type, filename = self.download_photo(path)
            photo_urls[f"photo_{index}"] = self.upload_photo(form["form_id"], filename, content, content_type)

        answers = answers_for_row(category, row, form["question_ids"], photo_urls)
        result = self.collect_json(
            "POST",
            "/api/sync/submissions/",
            body={
                "device_id": DEVICE_ID,
                "client_submission_id": survey_id,
                "form_version_id": form["version_id"],
                "answers": answers,
            },
        )
        submission = (result or {}).get("submission") or {}
        submission_id = submission.get("id")
        if not submission_id:
            raise RuntimeError(f"Collect sync returned no submission id for {survey_id}")
        self.state["surveys"][survey_id] = {
            "category": category,
            "hash": row_fingerprint(row),
            "submission_id": submission_id,
            "form_id": form["form_id"],
            "copied_at": datetime.now(timezone.utc).isoformat(),
        }
        self._save_state()
        log.info("copied %s %s", category, survey_id)

    def cycle(self) -> None:
        if not self.access:
            self.login()
        self.ensure_forms()
        if not self.state.get("go_live_at"):
            self.state["go_live_at"] = datetime.now(timezone.utc).isoformat()
            self.state.setdefault("surveys", {})
            self._save_state()
            log.info("go-live watermark %s", self.state["go_live_at"])

        present: set[str] = set()
        for category, table in CATEGORY_TABLES.items():
            for row in self.list_rows(table):
                survey_id = str(row.get("survey_id") or "")
                if not survey_id:
                    continue
                present.add(survey_id)
                fingerprint = row_fingerprint(row)
                existing = self.state["surveys"].get(survey_id)
                try:
                    if existing and existing.get("hash") == fingerprint:
                        continue
                    if existing and existing.get("submission_id"):
                        self.delete_collect_submission(category, existing["submission_id"])
                        self.state["surveys"].pop(survey_id, None)
                        self._save_state()
                    self.copy_row(category, row)
                except Exception:
                    log.exception("copy failed for %s %s", category, survey_id)

        for survey_id, meta in list(self.state["surveys"].items()):
            if survey_id in present:
                continue
            try:
                self.delete_collect_submission(meta["category"], meta["submission_id"])
                self.state["surveys"].pop(survey_id, None)
                self._save_state()
                log.info("deleted %s %s", meta["category"], survey_id)
            except Exception:
                log.exception("delete failed for %s", survey_id)
        log.info("cycle complete tracked=%s", len(self.state["surveys"]))

    def run_forever(self) -> None:
        logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
        while True:
            try:
                self.cycle()
            except Exception:
                log.exception("backup cycle failed")
            self._touch_heartbeat()
            time.sleep(max(self.interval, 5))
