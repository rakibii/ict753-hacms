"""Sign-in rules, role access through the API (NFR-1) and the administration screens."""
from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import text

from app import clock
from tests.conftest import AYLIN, DANA, MARCUS, PASSWORD, PRIYA, TOMAS


def login(client, email, password=PASSWORD):
    return client.post("/auth/login", json={"email": email, "password": password})


# ---------------------------------------------------------------- sign-in (screen 01)

def test_sign_in_returns_a_token_and_the_user(client):
    res = login(client, "Dana.Whitfield@Example.test ")
    assert res.status_code == 200
    body = res.json()
    assert body["user"]["clinicShort"] == "Woy Woy" and body["user"]["role"] == "reception"
    me = client.get("/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.json()["email"] == DANA


def test_wrong_email_and_wrong_password_read_the_same(client):
    unknown = login(client, "nobody@example.test")
    wrong = login(client, MARCUS, "not-the-password")
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json()["detail"] == wrong.json()["detail"] == "Email or password is not recognised."


def test_missing_fields_are_422(client):
    res = client.post("/auth/login", json={"email": DANA})
    assert res.status_code == 422 and res.json()["field"] == "password"


def test_disabled_account_cannot_sign_in(client):
    res = login(client, "r.calderwood@example.test")
    assert res.status_code == 401 and res.json()["detail"] == "Email or password is not recognised."


def test_account_locks_after_five_failed_sign_ins_and_an_admin_unlocks_it(client, as_user):
    for _ in range(5):
        assert login(client, "l.becker@example.test", "wrong").status_code == 401
    locked = login(client, "l.becker@example.test")
    assert locked.status_code == 401 and "locked" in locked.json()["detail"]
    priya = as_user(PRIYA)
    user = next(u for u in priya.get("/users?q=becker").json())
    assert user["failedSignIns"] >= 5
    otp = priya.post(f"/users/{user['id']}/reset-password").json()["oneTimePassword"]
    assert login(client, "l.becker@example.test", otp).status_code == 200


def one_time_account(priya, email: str) -> str:
    res = priya.post("/users", {"name": "New Starter", "email": email, "role": "reception", "clinicId": 1})
    assert res.status_code == 201, res.text
    return res.json()["oneTimePassword"]


def test_a_one_time_password_opens_nothing_until_it_is_replaced(as_user, client):
    otp = one_time_account(as_user(PRIYA), "starter.one@example.test")
    signed_in = login(client, "starter.one@example.test", otp).json()
    headers = {"Authorization": f"Bearer {signed_in['token']}"}
    other = {"Authorization": f"Bearer {login(client, 'starter.one@example.test', otp).json()['token']}"}
    assert signed_in["user"]["mustChangePassword"] is True
    assert client.get("/me", headers=headers).status_code == 200
    for method, path in (("GET", "/dashboard/today"), ("GET", "/patients"), ("POST", "/appointments")):
        res = client.request(method, path, headers=headers)
        assert res.status_code == 403 and res.json()["passwordChange"] is True, path

    def change(current, new):
        return client.post("/auth/password", headers=headers, json={"currentPassword": current, "newPassword": new})

    for current, new, field in ((otp, "too-short", "newPassword"), (otp, otp, "newPassword"), (otp, "x" * 73, "newPassword"),
                                ("", "a-longer-password", "currentPassword"), ("wrong", "a-longer-password", "currentPassword")):
        res = change(current, new)
        assert res.status_code == 422 and res.json()["field"] == field, res.text
    done = change(otp, "a-longer-password")
    assert done.status_code == 200 and done.json()["mustChangePassword"] is False
    assert client.get("/dashboard/today", headers=headers).status_code == 200
    assert client.get("/me", headers=other).status_code == 401, "other sessions end when the password changes"
    assert login(client, "starter.one@example.test", otp).status_code == 401
    assert login(client, "starter.one@example.test", "a-longer-password").status_code == 200


def test_guessing_the_current_password_locks_the_account(as_user, client):
    priya = as_user(PRIYA)
    otp = one_time_account(priya, "starter.two@example.test")
    signed_in = login(client, "starter.two@example.test", otp).json()
    headers = {"Authorization": f"Bearer {signed_in['token']}"}
    guess = {"currentPassword": "a-guess", "newPassword": "a-longer-password"}
    assert [client.post("/auth/password", headers=headers, json=guess).status_code for _ in range(5)] == [422, 422, 422, 422, 401]
    assert client.get("/me", headers=headers).status_code == 401
    assert "locked" in login(client, "starter.two@example.test", otp).json()["detail"]
    tries = [e for e in priya.get("/audit?outcome=denied").json()
             if e["action"] == "auth:change_password" and e["userId"] == signed_in["user"]["id"]]
    assert len(tries) == 5


def test_no_token_or_a_bad_token_is_401(client):
    assert client.get("/dashboard/today").status_code == 401
    res = client.get("/dashboard/today", headers={"Authorization": "Bearer not-a-real-token"})
    assert res.status_code == 401
    assert res.json()["detail"] == "Your session ended. Sign in again to continue."


def test_idle_session_ends_after_the_policy_time(client):
    token = login(client, "s.marchetti@example.test").json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/me", headers=headers).status_code == 200
    try:
        clock.set_now(clock.now() + timedelta(minutes=31))
        assert client.get("/me", headers=headers).status_code == 401
    finally:
        clock.set_now(clock.now() - timedelta(minutes=31))


def test_sign_out_ends_the_session(client):
    token = login(client, "b.hartley@example.test").json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.post("/auth/logout", headers=headers).status_code == 204
    assert client.get("/me", headers=headers).status_code == 401


def test_tokens_are_stored_only_as_digests(client, database):
    token = login(client, "c.nguyen@example.test").json()["token"]
    with database.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM user_session WHERE token_hash = :t"), {"t": token}).scalar() == 0


def test_every_sign_in_attempt_is_audited(as_user, client):
    login(client, "nobody-else@example.test")
    entries = as_user(PRIYA).get("/audit?outcome=denied").json()
    assert any(e["action"] == "auth:sign_in" and e["detail"] == {"reason": "unknown email"} for e in entries)


def test_demo_accounts_are_listed_while_demo_tools_are_on(client):
    res = client.get("/auth/demo-accounts")
    assert res.status_code == 200
    assert [a["email"] for a in res.json()["accounts"]][:2] == [DANA, MARCUS]


# ---------------------------------------------------------------- role access through the API (NFR-1)

@pytest.mark.parametrize("email,method,path,expected", [
    (DANA, "GET", "/kpis", 403),
    (DANA, "GET", "/users", 403),
    (DANA, "GET", "/audit", 403),
    (DANA, "PUT", "/providers/1/roster", 403),
    (DANA, "POST", "/scenarios", 403),
    (DANA, "GET", "/me/sessions", 403),
    (MARCUS, "GET", "/kpis", 200),
    (MARCUS, "GET", "/users", 403),
    (MARCUS, "PATCH", "/settings", 403),
    (MARCUS, "GET", "/providers/5/roster", 403),
    (AYLIN, "POST", "/appointments", 403),
    (AYLIN, "GET", "/dashboard/today", 403),
    (AYLIN, "GET", "/me/sessions", 200),
    (AYLIN, "GET", "/calendar", 200),
    (TOMAS, "GET", "/follow-ups?clinic=1", 403),
    (PRIYA, "GET", "/users", 200),
    (PRIYA, "GET", "/dashboard/today?clinic=2", 200),
    (PRIYA, "GET", "/audit", 200),
])
def test_role_access(as_user, email, method, path, expected):
    session = as_user(email)
    body = {"days": []} if method == "PUT" else {}
    res = getattr(session, method.lower())(path, **({} if method == "GET" else {"json": body}))
    assert res.status_code == expected, f"{email} {method} {path}: {res.status_code} {res.text[:200]}"


def test_every_refusal_is_audited_with_the_actor(as_user, database):
    dana = as_user(DANA)
    with database.connect() as conn:
        before = conn.execute(text("SELECT count(*) FROM audit_event WHERE outcome = 'denied' AND user_id = :u"),
                              {"u": dana.user["id"]}).scalar()
    assert dana.get("/users").status_code == 403
    with database.connect() as conn:
        after = conn.execute(text("SELECT count(*) FROM audit_event WHERE outcome = 'denied' AND user_id = :u"),
                             {"u": dana.user["id"]}).scalar()
    assert after == before + 1


# ---------------------------------------------------------------- administration (screens 22 to 26)

def test_add_edit_and_disable_a_user(as_user, client):
    priya = as_user(PRIYA)
    res = priya.post("/users", {"name": "Test Receptionist", "email": "Test.Reception@example.test",
                                "role": "reception", "clinicId": 2})
    assert res.status_code == 201, res.text
    created, otp = res.json()["user"], res.json()["oneTimePassword"]
    assert created["mustChangePassword"] and created["email"] == "test.reception@example.test"
    assert login(client, "test.reception@example.test", otp).status_code == 200

    dupe = priya.post("/users", {"name": "Copy", "email": "test.reception@example.test", "role": "reception", "clinicId": 2})
    assert dupe.status_code == 422 and dupe.json()["field"] == "email"
    taken = priya.post("/users", {"name": "Second Provider", "email": "p2@example.test", "role": "provider",
                                  "clinicId": 1, "providerId": 1})
    assert taken.status_code == 422 and "already has an account" in taken.json()["detail"]

    edited = priya.patch(f"/users/{created['id']}", {"role": "clinic_manager", "clinicId": 2})
    assert edited.json()["role"] == "clinic_manager"
    assert priya.post(f"/users/{created['id']}/disable").json()["active"] is False
    assert login(client, "test.reception@example.test", otp).status_code == 401
    assert priya.post(f"/users/{priya.user['id']}/disable").status_code == 422


def test_permission_matrix_lists_every_permission(as_user):
    rows = as_user(PRIYA).get("/roles/permissions").json()
    assert len(rows) == 11 and rows[0]["permission"] == "appointment:create"


def test_add_a_clinic_and_a_provider_by_configuration(as_user):
    priya = as_user(PRIYA)
    clinic = priya.post("/clinics", {"name": "Erina Health Hub", "opens": "08:00", "closes": "17:00",
                                     "openDays": [1, 2, 3, 4, 5]})
    assert clinic.status_code == 201, clinic.text
    provider = priya.post("/providers", {"clinicId": clinic.json()["id"], "discipline": "Podiatry"})
    assert provider.status_code == 201
    assert provider.json()["code"] == f"Provider {provider.json()['id']:02d}"
    assert priya.post("/clinics", {"name": "erina health hub", "opens": "08:00", "closes": "17:00"}).status_code == 422


def test_policy_settings_change_is_audited_and_listed(as_user):
    priya = as_user(PRIYA)
    res = priya.patch("/settings", {"reminderHours": 72, "lateCancelHours": 24})
    assert res.status_code == 200 and res.json()["changed"] == ["reminderHours"]
    assert priya.patch("/settings", {"reminderHours": 5}).status_code == 422
    latest = priya.get("/settings/changes").json()[0]
    assert latest["label"] == "Send before appointment" and latest["to"] == "72 hours"
    priya.patch("/settings", {"reminderHours": 48})


def test_audit_log_filters_and_export(as_user):
    priya = as_user(PRIYA)
    denied = priya.get("/audit?outcome=denied").json()
    assert denied and all(e["outcome"] == "denied" for e in denied)
    csv = priya.get("/audit/export.csv?outcome=denied").text.splitlines()
    assert csv[0] == "occurred_at,user,action,entity,entity_id,outcome,clinic_id,detail"


def test_services_and_clinic_hours(as_user, database):
    marcus = as_user(MARCUS)
    services = marcus.get("/services").json()
    review = next(s for s in services if s["name"] == "Review")
    res = marcus.patch(f"/services/{review['id']}", {"minutes": 15, "effectiveFrom": "2026-12-08"})
    assert res.status_code == 422 and res.json()["field"] == "effectiveFrom", "a new length never applies to today"
    res = marcus.patch(f"/services/{review['id']}", {"minutes": 15, "effectiveFrom": "2027-01-04"})
    assert res.status_code == 200
    again = next(s for s in marcus.get("/services").json() if s["id"] == review["id"])
    assert again["minutes"] == 20 and again["pending"] == {"from": "2027-01-04", "minutes": 15}
    res = marcus.patch("/clinics/1/hours", {"walkInStart": "18:00", "walkInEnd": "19:00"})
    assert res.status_code == 422
    with database.connect() as conn:
        frozen = conn.execute(text("SELECT max(day) FROM provider_capacity_day")).scalar()
    assert frozen.isoformat() < "2026-12-08", "only past days are frozen"


def test_reminder_queue_and_requeue(as_user):
    dana = as_user(DANA)
    view = dana.get("/reminders?state=all").json()
    assert view["stats"]["queued"] > 0 and 0 < view["stats"]["coverage"] < 1
    assert "requeued" in dana.post("/reminders/requeue", {}).json()


def test_patients_search_and_new_reference(as_user):
    dana = as_user(DANA)
    found = dana.get("/patients?q=pt-0004").json()
    assert all("PT-0004" in m["patientCode"] for m in found["matches"])
    created = dana.post("/patients").json()
    assert created["patientCode"] == f"PT-{created['patientId']:05d}"
    assert dana.get(f"/patients/{created['patientId']}").json()["upcoming"] == []


def test_calendar_week(as_user):
    week = as_user(MARCUS).get("/calendar?week=2026-12-09&provider=all").json()
    assert week["weekStart"] == "2026-12-07" and len(week["days"]) == 5
    assert all(d["capacity"] >= d["booked"] for d in week["days"])


def test_health_reports_the_clock_and_data(client):
    body = client.get("/health").json()
    assert body["database"] == "ok" and body["seededFor"] == "2026-12-08"
