import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import server


class ApiTests(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(server, USERS=directory / "users.json", SESSIONS=directory / "sessions.json"))
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        thread = threading.Thread(target=self.http.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.http.shutdown)
        self.profile = dict(clientId="sample-device", name="Ana María", heightCm=168, weightKg=67.2)
        self.session = dict(date="2026-11-25", programId="full3", dayId="a", dayLabel="Día A",
                            setsDone=4, durationSec=420)

    def request(self, path, data=None, token=None, status=200):
        conn = HTTPConnection(*self.http.server_address, timeout=3)
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            conn.request("GET" if data is None else "POST", f"/api/{path}",
                         None if data is None else json.dumps(data), headers)
            response = conn.getresponse()
            body = json.loads(response.read())
            self.assertEqual(response.status, status, body)
            return body
        finally:
            conn.close()

    def test_existing_profile_and_private_group_require_credentials(self):
        member = self.request("bootstrap", self.profile)
        self.request("bootstrap", self.profile, status=409)
        self.request("me", status=401)
        self.assertEqual(self.request("me", token=member["token"])["user"]["name"], self.profile["name"])
        self.assertEqual(self.request("pulse")["board"], [])
        group = f'pulse?group={member["user"]["groupId"]}'
        self.request(group, status=403)
        friend = self.request("bootstrap", {**self.profile, "clientId": "other-device", "name": "Alex"})
        self.request(group, token=friend["token"], status=403)
        self.request("join", {"code": member["user"]["friendCode"]}, friend["token"])
        self.assertEqual(len(self.request(group, token=friend["token"])["group"]), 2)
        self.request("bootstrap", {**self.profile, "shareName": True}, member["token"])
        self.assertEqual([r["name"] for r in self.request("pulse")["board"]], [self.profile["name"]])

    def test_leave_shared_group_keeps_remaining_members_together(self):
        host = self.request("bootstrap", self.profile)
        friend = self.request("bootstrap", {**self.profile, "clientId": "second-device", "name": "Alex"})
        gid = self.request("join", {"code": host["user"]["friendCode"]}, friend["token"])["groupId"]
        self.request("leave", {}, status=401)
        solo = self.request("leave", {}, host["token"])["groupId"]
        self.assertNotEqual(solo, gid)
        self.assertEqual(self.request("leave", {}, host["token"])["groupId"], solo)
        self.assertEqual(len(self.request(f"pulse?group={gid}", token=friend["token"])["group"]), 1)
        self.request(f"pulse?group={gid}", token=host["token"], status=403)

    def test_interrupted_registration_recovers_with_creation_key(self):
        body = {**self.profile, "creationKey": "ab" * 32}
        member = self.request("bootstrap", body)
        stored = server.USERS.read_text(encoding="utf-8")
        self.assertNotIn(member["token"], stored)
        self.assertNotIn(body["creationKey"], stored)
        self.assertEqual(self.request("bootstrap", body)["token"], member["token"])
        self.request("bootstrap", self.profile, member["token"])
        self.request("bootstrap", body, status=409)
        self.assertEqual(self.request("pulse")["athletes"], 1)

    def test_session_retries_and_invalid_measurements(self):
        token = self.request("bootstrap", self.profile)["token"]
        with ThreadPoolExecutor(max_workers=2) as pool:
            uploads = list(pool.map(lambda _: self.request("session", self.session, token), range(2)))
        self.assertEqual(uploads[0]["session"]["id"], uploads[1]["session"]["id"])
        self.request("session", {**self.session, "setsDone": -1}, token, status=400)
        self.request("session", {**self.session, "date": "2026-02-30"}, token, status=400)
        self.request("weight", {"weightKg": "NaN"}, token, status=400)
        self.request("bootstrap", {**self.profile, "goalKg": "Infinity"}, token, status=400)
        me = self.request("me", token=token)
        self.assertEqual((me["user"]["sessions"], len(me["sessions"])), (1, 1))
        self.assertEqual(me["user"]["weightKg"], self.profile["weightKg"])

    def test_session_stores_and_updates_entries(self):
        token = self.request("bootstrap", self.profile)["token"]
        body = {
            **self.session,
            "date": "2026-11-26",
            "entries": {
                "Barbell_Full_Squat": [
                    {"weight": 60, "reps": 8, "done": True, "rir": 2},
                    {"weight": 62.5, "reps": 6, "done": False},
                ]
            },
        }
        first = self.request("session", body, token)["session"]
        self.assertEqual(first["entries"]["Barbell_Full_Squat"][0]["weight"], 60)
        self.assertEqual(first["entries"]["Barbell_Full_Squat"][0]["rir"], 2)
        body["entries"]["Barbell_Full_Squat"][1] = {"weight": 62.5, "reps": 7, "done": True, "rir": 1}
        body["setsDone"] = 2
        again = self.request("session", body, token)["session"]
        self.assertEqual(again["id"], first["id"])
        self.assertEqual(again["entries"]["Barbell_Full_Squat"][1]["reps"], 7)
        self.assertEqual(again["entries"]["Barbell_Full_Squat"][1]["rir"], 1)
        me = self.request("me", token=token)
        stored = next(s for s in me["sessions"] if s["date"] == "2026-11-26")
        self.assertEqual(stored["entries"]["Barbell_Full_Squat"][1]["done"], True)
        self.request("session", {**body, "entries": {"x": "bad"}}, token, status=400)

    def test_interrupted_count_write_recovers_on_retry(self):
        token = self.request("bootstrap", self.profile)["token"]
        save = server._save

        def fail_users_write(path, data):
            if path == server.USERS:
                raise server.StorageError(path.name)
            save(path, data)

        weighed_session = {**self.session, "weightKg": 65.4}
        with patch.object(server, "_save", fail_users_write):
            self.request("session", weighed_session, token, status=503)
        self.request("session", weighed_session, token)
        me = self.request("me", token=token)
        self.assertEqual((me["user"]["sessions"], len(me["sessions"])), (1, 1))
        self.assertEqual(me["user"]["weightKg"], 65.4)

    def test_summary_retry_preserves_private_set_details(self):
        token = self.request("bootstrap", self.profile)["token"]
        friend = self.request("bootstrap", {**self.profile, "clientId": "another-device"})["token"]
        legacy = self.request("session", self.session, token)["session"]
        self.assertNotIn("entries", legacy)
        entries = {f"move-{i}": [
            {"weight": 12.25, "reps": 8, "done": True},
            {"weight": 0, "reps": 10, "done": True},
            {"weight": None, "reps": None, "done": False},
        ] * 4 for i in range(10)}
        detailed = {**self.session, "entries": entries}
        self.assertGreater(len(json.dumps(detailed)), 4096)
        self.assertEqual(self.request("session", detailed, token)["session"]["id"], legacy["id"])
        self.request("session", self.session, token)
        for bad in ([{}], {"move": [{"done": 1}]}, {"move": [{"weight": float("inf"), "done": True}]},
                    {"move": [{"reps": 1.5, "done": True}]},
                    {"move": [{"weight": 40, "reps": 5, "done": True, "rir": 5}]},
                    {"move": [{"weight": 40, "reps": 5, "done": True, "rir": 1.5}]}):
            with self.subTest(entries=bad):
                self.request("session", {**self.session, "entries": bad}, token, status=400)
        me = self.request("me", token=token)
        self.assertEqual(me["user"]["sessions"], 1)
        self.assertEqual([s["entries"] for s in me["sessions"]], [entries])
        self.assertEqual(self.request("me", token=friend)["sessions"], [])

    def test_weight_log_stores_series_and_returns_on_me(self):
        token = self.request("bootstrap", self.profile)["token"]
        first = self.request("weight", {"weightKg": 66.5, "date": "2026-11-20"}, token)
        self.assertEqual(first["weights"][-1], {"date": "2026-11-20", "kg": 66.5})
        self.request("weight", {"weightKg": 65.8, "date": "2026-11-26"}, token)
        me = self.request("me", token=token)
        self.assertEqual([w["kg"] for w in me["weights"]], [66.5, 65.8])
        self.assertEqual(me["user"]["weightKg"], 65.8)
        self.request("weight", {"weightKg": 10}, token, status=400)
        self.request("weight", {"weights": [{"date": "bad", "kg": 70}]}, token, status=400)

    def test_unreadable_store_is_preserved(self):
        server.USERS.write_text("interrupted JSON", encoding="utf-8")
        self.request("bootstrap", self.profile, status=503)
        self.assertEqual(server.USERS.read_text(encoding="utf-8"), "interrupted JSON")

    def test_legacy_profile_survives_authenticated_update(self):
        member = self.request("bootstrap", self.profile)
        users = json.loads(server.USERS.read_text(encoding="utf-8"))
        user = users[member["user"]["id"]]
        for key in ("groupId", "friendCode", "shareName"):
            del user[key]
        del user["tokenHash"]
        user.update(token=member["token"], share=True, goalKg=float("nan"), sessions=9)
        server.USERS.write_text(json.dumps(users), encoding="utf-8")
        self.assertIsNone(self.request("me", token=member["token"])["user"]["goalKg"])
        self.assertEqual(self.request("pulse")["board"], [])
        updated = self.request("bootstrap", self.profile, member["token"])
        self.assertEqual(updated["user"]["sessions"], 9)
        self.assertEqual(updated["token"], member["token"])
        self.assertTrue(updated["user"]["friendCode"])
        self.assertNotIn(member["token"], server.USERS.read_text(encoding="utf-8"))
