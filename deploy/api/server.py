#!/usr/bin/env python3
"""RUTA API — perfiles privados, sesiones y ranking público opcional."""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import secrets
import threading
import time
import unicodedata
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST = os.environ.get("RUTA_HOST", "0.0.0.0")
PORT = int(os.environ.get("RUTA_PORT", "8092"))
DATA = Path(os.environ.get("RUTA_DATA", "/data"))
USERS = DATA / "users.json"
SESSIONS = DATA / "sessions.json"

_lock = threading.Lock()


class StorageError(Exception):
    pass


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def _owner(users: dict, token):
    if not isinstance(token, str) or not token or not token.isascii():
        return None
    digest = _token_hash(token)
    return next((u for u in users.values() if secrets.compare_digest(u.get("tokenHash", ""), digest)), None)


def _registration_token(key: str, uid: str) -> str:
    return hmac.new(bytes.fromhex(key), uid.encode("ascii"), hashlib.sha256).hexdigest()


def _load(path: Path, default):
    try:
        # Older versions accepted NaN/Infinity for optional measurements.
        data = json.loads(path.read_text(encoding="utf-8"), parse_constant=lambda _: None)
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as exc:
        raise StorageError(path.name) from exc
    if not isinstance(data, type(default)):
        raise StorageError(path.name)
    if path == USERS:
        for user in data.values():
            if not isinstance(user, dict):
                raise StorageError(path.name)
            # Existing device tokens stay valid. The next users.json write persists only their hashes.
            legacy = user.pop("token", None)
            if isinstance(legacy, str) and legacy.isascii():
                user["tokenHash"] = _token_hash(legacy)
    return data


def _save(path: Path, data) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
        tmp.replace(path)
    except (OSError, ValueError) as exc:
        raise StorageError(path.name) from exc


def _friend_code(users: dict) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    used = {u.get("friendCode") for u in users.values()}
    while True:
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        if code not in used:
            return code


def _number(value, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = float(value)
    except (ValueError, OverflowError):
        return None
    return round(number, 1) if low <= number <= high else None


def _text(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit and value.isprintable()


def _session_entries(raw):
    if not isinstance(raw, dict):
        raise ValueError("entries")
    out = {}
    for eid, sets in raw.items():
        if not _text(eid, 96) or not isinstance(sets, list):
            raise ValueError("entries")
        clean = []
        for item in sets:
            if not isinstance(item, dict) or type(item.get("done")) is not bool:
                raise ValueError("entries")
            w = item.get("weight")
            r = item.get("reps")
            rir = item.get("rir")
            if w is not None and (type(w) not in (int, float) or w < 0 or
                                  (isinstance(w, float) and not math.isfinite(w))):
                raise ValueError("entries")
            if r is not None and not (type(r) is int and r >= 0):
                raise ValueError("entries")
            if rir is not None and not (type(rir) is int and 0 <= rir <= 4):
                raise ValueError("entries")
            row = {"weight": w, "reps": r, "done": item["done"]}
            if "rir" in item:
                row["rir"] = rir
            clean.append(row)
        out[eid] = clean
    return out


def _iso_date(value):
    return isinstance(value, str) and bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", value))


def _weight_points(raw):
    if not isinstance(raw, list):
        raise ValueError("weights")
    out = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("weights")
        date = item.get("date")
        kg = _number(item.get("kg"), 35, 250)
        if not _iso_date(date) or kg is None:
            raise ValueError("weights")
        out.append({"date": date, "kg": kg})
    out.sort(key=lambda row: row["date"])
    return out[-90:]


def _append_weight(user: dict, kg: float, date: str) -> None:
    points = [p for p in user.get("weights") or [] if isinstance(p, dict) and p.get("date") != date]
    points.append({"date": date, "kg": round(kg, 1)})
    points.sort(key=lambda row: row["date"])
    user["weights"] = points[-90:]
    user["weightKg"] = round(kg, 1)


def _public_user(u: dict) -> dict:
    weights = []
    for item in u.get("weights") or []:
        if not isinstance(item, dict):
            continue
        date = item.get("date")
        kg = _number(item.get("kg"), 35, 250)
        if _iso_date(date) and kg is not None:
            weights.append({"date": date, "kg": kg})
    return {
        "id": u["id"],
        "name": u.get("name"),
        "heightCm": u.get("heightCm"),
        "weightKg": u.get("weightKg"),
        "goalKg": u.get("goalKg"),
        "programId": u.get("programId", "full3"),
        "sessions": int(u.get("sessions", 0)),
        "shareName": u.get("shareName", False),
        "friendCode": u.get("friendCode"),
        "groupId": u.get("groupId"),
        "updatedAt": u.get("updatedAt"),
        "weights": weights[-90:],
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "ruta-api/1"
    timeout = 10

    def log_message(self, fmt: str, *args) -> None:
        return

    def _json(self, code: int, payload: object) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read(self, max_len: int = 4096) -> dict | None:
        header = self.headers.get("Content-Length", "")
        length = int(header) if re.fullmatch(r"[0-9]{1,9}", header) else 0
        if length <= 0 or length > max_len:
            self._json(400, {"ok": False, "error": "bad body"})
            return None
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, RecursionError):
            self._json(400, {"ok": False, "error": "invalid json"})
            return None
        if not isinstance(data, dict):
            self._json(400, {"ok": False, "error": "invalid json"})
            return None
        return data

    def _auth_token(self) -> str:
        auth = (self.headers.get("Authorization") or "").strip()
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return ""

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except StorageError:
            self.close_connection = True
            self._json(503, {"ok": False, "error": "almacenamiento no disponible"})

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"

        if path in ("/health", "/api/health"):
            self._json(200, {"ok": True})
            return

        if path in ("/pulse", "/api/pulse"):
            group = (parse_qs(parsed.query).get("group") or [""])[0].strip()
            with _lock:
                sessions = _load(SESSIONS, [])
                users = _load(USERS, {})
            week_ago = time.time() - 7 * 86400
            recent = [s for s in sessions if float(s.get("ts", 0)) >= week_ago]
            today = time.strftime("%Y-%m-%d", time.localtime())
            trained_today = {
                s.get("userId")
                for s in sessions
                if str(s.get("date") or "")[:10] == today or (
                    float(s.get("ts", 0)) >= time.time() - 20 * 3600
                    and time.strftime("%Y-%m-%d", time.localtime(float(s.get("ts", 0)))) == today
                )
            }
            sessions7_by_user: dict[str, int] = {}
            for s in recent:
                uid = s.get("userId")
                if uid:
                    sessions7_by_user[uid] = sessions7_by_user.get(uid, 0) + 1
            board = sorted(
                (
                    {
                        "name": u.get("name") or "atleta",
                        "sessions": int(u.get("sessions", 0)),
                        "id": uid[:8],
                        "trainedToday": uid in trained_today,
                        "sessions7d": sessions7_by_user.get(uid, 0),
                    }
                    for uid, u in users.items()
                    if u.get("shareName") is True and u.get("name")
                ),
                key=lambda x: -x["sessions"],
            )[:20]
            group_board = []
            group_sessions_7d = 0
            if group:
                token = self._auth_token()
                member = _owner(users, token)
                if member is None or member.get("groupId") != group:
                    self._json(403, {"ok": False, "error": "grupo privado"})
                    return
                group_uids = [uid for uid, u in users.items() if u.get("groupId") == group]
                group_sessions_7d = sum(sessions7_by_user.get(uid, 0) for uid in group_uids)
                group_board = sorted(
                    (
                        {
                            "name": u.get("name") or "atleta",
                            "sessions": int(u.get("sessions", 0)),
                            "id": uid[:8],
                            "trainedToday": uid in trained_today,
                            "sessions7d": sessions7_by_user.get(uid, 0),
                        }
                        for uid, u in users.items()
                        if u.get("groupId") == group and u.get("name")
                    ),
                    key=lambda x: (-int(x["trainedToday"]), -x["sessions7d"], -x["sessions"]),
                )[:20]
            self._json(
                200,
                {
                    "ok": True,
                    "sessions7d": len(recent),
                    "athletes": len(users),
                    "board": board,
                    "group": group_board,
                    "groupSessions7d": group_sessions_7d,
                },
            )
            return

        if path in ("/me", "/api/me"):
            token = self._auth_token()
            if not token:
                self._json(401, {"ok": False, "error": "token requerido"})
                return
            with _lock:
                users = _load(USERS, {})
                user = _owner(users, token)
                if not user:
                    self._json(401, {"ok": False, "error": "token inválido"})
                    return
                sessions = [
                    s
                    for s in _load(SESSIONS, [])
                    if s.get("userId") == user["id"]
                ][-30:]
                public = _public_user(user)
            self._json(200, {
                "ok": True,
                "user": public,
                "sessions": sessions,
                "weights": public.get("weights") or [],
            })
            return

        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/") or "/"

        if path in ("/bootstrap", "/api/bootstrap"):
            data = self._read()
            if data is None:
                return
            raw_name = data.get("name")
            name = unicodedata.normalize("NFC", raw_name.strip()) if isinstance(raw_name, str) else ""
            if not 2 <= len(name) <= 24 or not all(c.isalnum() or c in " ._-'’" for c in name):
                self._json(400, {"ok": False, "error": "nombre inválido"})
                return
            height = _number(data.get("heightCm"), 120, 230)
            weight = _number(data.get("weightKg"), 35, 250)
            goal = data.get("goalKg")
            goal_f = _number(goal, 35, 250)
            program_id = data.get("programId", "full3")
            client_id = data.get("clientId", "")
            if (height is None or weight is None or (goal not in (None, "") and goal_f is None)
                    or not _text(program_id, 32) or not isinstance(client_id, str)
                    or (client_id and not _text(client_id, 64))
                    or ("shareName" in data and type(data["shareName"]) is not bool)):
                self._json(400, {"ok": False, "error": "datos de perfil inválidos"})
                return
            # A new client persists this secret before sending its first request. If the
            # response is lost it can safely retry without creating a second account.
            creation_key = data.get("creationKey")
            if creation_key is not None and not (isinstance(creation_key, str) and re.fullmatch("[0-9a-f]{64}", creation_key)):
                self._json(400, {"ok": False, "error": "clave inválida"})
                return
            now = int(time.time())

            with _lock:
                users = _load(USERS, {})
                token = self._auth_token()
                user = _owner(users, token)
                if token and not user:
                    self._json(401, {"ok": False, "error": "token inválido"})
                    return
                response_token = token
                if not user and client_id:
                    user = next((u for u in users.values() if u.get("clientId") == client_id), None)
                    if user:
                        response_token = _registration_token(creation_key, user["id"]) if creation_key else ""
                        if not (user.get("registrationPending") and response_token
                                and secrets.compare_digest(user["tokenHash"], _token_hash(response_token))):
                            self._json(409, {"ok": False, "error": "el perfil existente requiere su token"})
                            return
                if user is None:
                    uid = secrets.token_hex(8)
                    response_token = _registration_token(creation_key, uid) if creation_key else secrets.token_urlsafe(24)
                    user = {
                        "id": uid,
                        "tokenHash": _token_hash(response_token),
                        "clientId": client_id or uid,
                        "sessions": 0,
                        "createdAt": now,
                        "shareName": False,
                        "friendCode": _friend_code(users),
                        "groupId": uid,
                    }
                    if creation_key:
                        user["registrationPending"] = True
                    users[uid] = user
                if token:
                    user.pop("registrationPending", None)
                if not user.get("friendCode"):
                    user["friendCode"] = _friend_code(users)
                if not user.get("groupId"):
                    user["groupId"] = user["id"]
                user["name"] = name
                user["heightCm"] = round(height, 1)
                user["weightKg"] = round(weight, 1)
                if "goalKg" in data:
                    user["goalKg"] = goal_f
                if "shareName" in data:
                    user["shareName"] = data["shareName"]
                user["programId"] = program_id
                user["updatedAt"] = now
                _save(USERS, users)

            self._json(
                200,
                {
                    "ok": True,
                    "token": response_token,
                    "user": _public_user(user),
                },
            )
            return

        if path in ("/session", "/api/session"):
            data = self._read(max_len=128 * 1024)
            if data is None:
                return
            token = self._auth_token() or data.get("token")
            session_date = data.get("date")
            try:
                if not _text(session_date, 10) or date.fromisoformat(session_date).isoformat() != session_date:
                    raise ValueError
            except ValueError:
                self._json(400, {"ok": False, "error": "fecha inválida"})
                return
            if (not all(_text(data.get(k), n) for k, n in (("dayId", 32), ("programId", 32), ("dayLabel", 48)))
                    or not all(type(data.get(k)) is int and 0 <= data[k] <= limit
                               for k, limit in (("setsDone", 1000), ("durationSec", 31536000)))
                    or ("weightKg" in data and _number(data["weightKg"], 35, 250) is None)):
                self._json(400, {"ok": False, "error": "datos de sesión inválidos"})
                return
            try:
                entries = _session_entries(data["entries"]) if "entries" in data else None
            except ValueError:
                self._json(400, {"ok": False, "error": "series inválidas"})
                return
            with _lock:
                users = _load(USERS, {})
                user = _owner(users, token)
                if not user:
                    self._json(401, {"ok": False, "error": "token inválido"})
                    return
                sessions = _load(SESSIONS, [])
                existing = next((s for s in reversed(sessions) if s.get("userId") == user["id"]
                                 and all(s.get(k) == data[k] for k in ("date", "programId", "dayId"))), None)
                if existing:
                    # A previous request may have persisted the session before updating users.json.
                    dirty = False
                    if existing.get("sessionNumber", 0) > user.get("sessions", 0):
                        user["sessions"] = existing["sessionNumber"]
                        dirty = True
                    if "weightKg" in data:
                        w = _number(data["weightKg"], 35, 250)
                        if w is not None:
                            _append_weight(user, w, session_date)
                            dirty = True
                    if entries is not None:
                        existing["entries"] = entries
                        existing["setsDone"] = data["setsDone"]
                        existing["durationSec"] = data["durationSec"]
                        _save(SESSIONS, sessions)
                    if dirty:
                        _save(USERS, users)
                    self._json(200, {"ok": True, "session": existing, "user": _public_user(user)})
                    return
                count = max((s.get("sessionNumber", 0) for s in sessions if s["userId"] == user["id"]),
                            default=0)
                user["sessions"] = max(count, user.get("sessions", 0)) + 1
                entry = {
                    "sessionNumber": user["sessions"],
                    "id": secrets.token_hex(6),
                    "userId": user["id"],
                    **{k: data[k] for k in ("date", "programId", "dayId", "dayLabel", "setsDone", "durationSec")},
                    "ts": time.time(),
                }
                if entries is not None:
                    entry["entries"] = entries
                sessions.append(entry)
                sessions = sessions[-2000:]
                _save(SESSIONS, sessions)
                if "weightKg" in data:
                    w = _number(data["weightKg"], 35, 250)
                    if w is not None:
                        _append_weight(user, w, session_date)
                user["updatedAt"] = int(time.time())
                users[user["id"]] = user
                _save(USERS, users)
            self._json(200, {"ok": True, "session": entry, "user": _public_user(user)})
            return

        if path in ("/weight", "/api/weight"):
            data = self._read(4096)
            if data is None:
                return
            token = self._auth_token() or data.get("token")
            with _lock:
                users = _load(USERS, {})
                user = _owner(users, token)
                if not user:
                    self._json(401, {"ok": False, "error": "token inválido"})
                    return
                if "weights" in data:
                    try:
                        user["weights"] = _weight_points(data["weights"])
                    except ValueError:
                        self._json(400, {"ok": False, "error": "bitácora inválida"})
                        return
                    if user["weights"]:
                        user["weightKg"] = user["weights"][-1]["kg"]
                else:
                    weight = _number(data.get("weightKg"), 35, 250)
                    if weight is None:
                        self._json(400, {"ok": False, "error": "peso inválido"})
                        return
                    entry_date = data.get("date") or time.strftime("%Y-%m-%d")
                    if not _iso_date(entry_date):
                        self._json(400, {"ok": False, "error": "fecha inválida"})
                        return
                    _append_weight(user, weight, entry_date)
                user["updatedAt"] = int(time.time())
                users[user["id"]] = user
                _save(USERS, users)
                public = _public_user(user)
            self._json(200, {"ok": True, "user": public, "weights": public.get("weights") or []})
            return

        if path in ("/join", "/api/join"):
            data = self._read(1024)
            if data is None:
                return
            token = self._auth_token() or data.get("token")
            code = str(data.get("code") or "").strip().upper()
            if not re.match(r"^[A-Z0-9]{6}$", code):
                self._json(400, {"ok": False, "error": "código inválido"})
                return
            with _lock:
                users = _load(USERS, {})
                me = _owner(users, token)
                if not me:
                    self._json(401, {"ok": False, "error": "token inválido"})
                    return
                host = next(
                    (u for u in users.values() if (u.get("friendCode") or "").upper() == code),
                    None,
                )
                if not host:
                    self._json(404, {"ok": False, "error": "código no encontrado"})
                    return
                gid = host.get("groupId") or host["id"]
                host["groupId"] = gid
                me["groupId"] = gid
                users[host["id"]] = host
                users[me["id"]] = me
                _save(USERS, users)
            self._json(200, {"ok": True, "user": _public_user(me), "groupId": gid})
            return

        if path in ("/leave", "/api/leave"):
            data = self._read(1024)
            if data is None:
                return
            token = self._auth_token() or data.get("token")
            with _lock:
                users = _load(USERS, {})
                me = _owner(users, token)
                if not me:
                    self._json(401, {"ok": False, "error": "token inválido"})
                    return
                gid = me.get("groupId") or me["id"]
                others = {u.get("groupId") for u in users.values() if u["id"] != me["id"]}
                if gid in others:
                    gid = me["id"] if me["id"] not in others else secrets.token_hex(16)
                me["groupId"] = gid
                users[me["id"]] = me
                _save(USERS, users)
            self._json(200, {"ok": True, "user": _public_user(me), "groupId": gid})
            return

        self._json(404, {"ok": False, "error": "not found"})


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    if not USERS.exists():
        _save(USERS, {})
    if not SESSIONS.exists():
        _save(SESSIONS, [])
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"ruta-api on {HOST}:{PORT}", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
