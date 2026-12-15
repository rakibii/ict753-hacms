"""Reference data for the seed: clinics, providers, services, rosters and accounts.

Everything is fictional. It matches frontend/src/lib/mock/reference.ts, so the web
interface shows the same clinics and people whichever API it talks to.
"""
from __future__ import annotations

DEMO_PASSWORD = "hacms-demo"
# Written to app_meta, so a database filled by another build of HACMS is refreshed at the next start.
GENERATOR = "app.seed.generate v1, 70% milestone build"
SEEDED_PATIENTS = 1244
DURATIONS_FROM = "2026-01-01"
TIMEZONE = "Australia/Sydney"

CLINICS = [
    {"id": 1, "name": "Woy Woy Community Clinic", "short": "Woy Woy", "open_days": [1, 2, 3, 4, 5],
     "opens": "08:00", "closes": "17:30", "walk_in_slots": 5, "walk_in_start": "12:00", "walk_in_end": "13:00"},
    {"id": 2, "name": "Gosford Allied Health", "short": "Gosford", "open_days": [1, 2, 3, 4, 5, 6],
     "opens": "08:00", "closes": "18:00", "walk_in_slots": 5, "walk_in_start": "12:00", "walk_in_end": "13:00"},
    {"id": 3, "name": "Newcastle West Clinic", "short": "Newcastle West", "open_days": [1, 2, 3, 4, 5],
     "opens": "07:30", "closes": "17:00", "walk_in_slots": 5, "walk_in_start": "12:00", "walk_in_end": "13:00"},
]

GP = "General practice"
PHYSIO = "Physiotherapy"

# Provider codes are numbered across the organisation, as on the designs.
PROVIDERS = [
    {"id": 1, "clinic_id": 1, "discipline": GP},
    {"id": 2, "clinic_id": 1, "discipline": PHYSIO},
    {"id": 3, "clinic_id": 1, "discipline": GP},
    {"id": 4, "clinic_id": 1, "discipline": GP},
    {"id": 5, "clinic_id": 2, "discipline": GP},
    {"id": 6, "clinic_id": 2, "discipline": PHYSIO},
    {"id": 7, "clinic_id": 2, "discipline": GP},
    {"id": 8, "clinic_id": 2, "discipline": PHYSIO},
    {"id": 9, "clinic_id": 2, "discipline": GP},
    {"id": 10, "clinic_id": 3, "discipline": GP},
    {"id": 11, "clinic_id": 3, "discipline": PHYSIO},
    {"id": 12, "clinic_id": 3, "discipline": GP},
    {"id": 13, "clinic_id": 3, "discipline": GP},
]
for _p in PROVIDERS:
    _p["code"] = f"Provider {_p['id']:02d}"

SERVICE_TEMPLATES = [
    {"name": "Initial consultation", "short": "Initial consult", "minutes": 45, "discipline": GP},
    {"name": "Review", "short": "Review", "minutes": 20, "discipline": GP},
    {"name": "Physiotherapy", "short": "Physio", "minutes": 30, "discipline": PHYSIO},
]

SERVICES = [
    {"id": ci * len(SERVICE_TEMPLATES) + si + 1, "clinic_id": clinic["id"], "name": t["name"], "short": t["short"],
     "minutes": t["minutes"],
     "provider_ids": [p["id"] for p in PROVIDERS if p["clinic_id"] == clinic["id"] and p["discipline"] == t["discipline"]]}
    for ci, clinic in enumerate(CLINICS)
    for si, t in enumerate(SERVICE_TEMPLATES)
]


def _week(start: str, end: str, days: list[int], brk: tuple[str, str] | None = ("12:30", "13:00")) -> list[dict]:
    return [{"weekday": d, "start": start, "end": end,
             **({"break_start": brk[0], "break_end": brk[1]} if brk else {})} for d in days]


# Weekly patterns. Provider 01 matches the Provider availability design.
ROSTERS: dict[int, list[dict]] = {
    1: [
        {"weekday": 1, "start": "08:30", "end": "17:00", "break_start": "12:30", "break_end": "13:00"},
        {"weekday": 2, "start": "08:30", "end": "17:00", "break_start": "12:30", "break_end": "13:00"},
        {"weekday": 3, "start": "08:30", "end": "13:00"},
        {"weekday": 4, "start": "13:00", "end": "17:00"},
        {"weekday": 5, "start": "08:30", "end": "16:00", "break_start": "12:30", "break_end": "13:00"},
    ],
    2: _week("08:00", "16:30", [1, 2, 3, 4]),
    3: _week("09:00", "17:30", [1, 2, 3, 4]) + [{"weekday": 5, "start": "09:00", "end": "13:00"}],
    4: _week("08:00", "16:00", [2, 3, 4, 5]),
    5: _week("08:00", "16:30", [1, 2, 3, 4, 5]) + [{"weekday": 6, "start": "08:00", "end": "12:00"}],
    6: _week("09:00", "18:00", [1, 2, 3, 4]),
    7: _week("08:30", "17:00", [1, 3, 4, 5]) + [{"weekday": 6, "start": "08:00", "end": "12:00"}],
    8: _week("10:00", "18:00", [2, 3, 4, 5]),
    9: _week("08:00", "16:00", [1, 2, 3, 5]),
    10: _week("07:30", "16:00", [1, 2, 3, 4, 5]),
    11: _week("08:00", "17:00", [1, 2, 4, 5]),
    12: _week("08:30", "17:00", [1, 2, 3]) + [{"weekday": 4, "start": "08:30", "end": "12:30"}],
    13: _week("09:00", "17:00", [2, 3, 4, 5]),
}

# 28 accounts across three clinics, as on the Users and roles design.
# (name, email, role, clinic, provider record, active)
USERS = [
    ("Dana Whitfield", "dana.whitfield@example.test", "reception", 1, None, True),
    ("Marcus Lenihan", "m.lenihan@example.test", "clinic_manager", 1, None, True),
    ("Dr Aylin Serrano", "a.serrano@example.test", "provider", 1, 1, True),
    ("Tomas Ferreira", "t.ferreira@example.test", "reception", 2, None, True),
    ("Ingrid Olsen", "i.olsen@example.test", "clinic_manager", 3, None, True),
    ("Rhys Calderwood", "r.calderwood@example.test", "reception", 2, None, False),
    ("Priya Nandakumar", "p.nandakumar@example.test", "administrator", None, None, True),
    ("Grace Okafor", "g.okafor@example.test", "reception", 1, None, True),
    ("Liam Becker", "l.becker@example.test", "reception", 1, None, True),
    ("Sofia Marchetti", "s.marchetti@example.test", "reception", 1, None, True),
    ("Ben Hartley", "b.hartley@example.test", "reception", 1, None, True),
    ("Chloe Nguyen", "c.nguyen@example.test", "reception", 1, None, True),
    ("Ava Lindqvist", "a.lindqvist@example.test", "reception", 1, None, True),
    ("Ethan Brooks", "e.brooks@example.test", "clinic_manager", 1, None, True),
    ("Hannah Price", "h.price@example.test", "clinic_manager", 2, None, True),
    ("Dr Mateo Ruiz", "m.ruiz@example.test", "provider", 2, 5, True),
    ("Isla Fraser", "i.fraser@example.test", "reception", 2, None, True),
    ("Noah Kim", "n.kim@example.test", "reception", 2, None, True),
    ("Zara Ahmed", "z.ahmed@example.test", "reception", 2, None, True),
    ("Owen Pike", "o.pike@example.test", "reception", 2, None, True),
    ("Mia Rossi", "m.rossi@example.test", "reception", 2, None, True),
    ("Dr Kofi Mensah", "k.mensah@example.test", "provider", 3, 10, True),
    ("Lucy Tran", "l.tran@example.test", "reception", 3, None, True),
    ("Jack Murray", "j.murray@example.test", "reception", 3, None, True),
    ("Ella Watson", "e.watson@example.test", "reception", 3, None, True),
    ("Sam O'Brien", "s.obrien@example.test", "reception", 3, None, True),
    ("Ruby Clarke", "r.clarke@example.test", "reception", 3, None, True),
    ("Leo Park", "l.park@example.test", "reception", 3, None, True),
]
USERS_CREATED_AT = "2026-10-26T09:00:00+00:00"

# The accounts offered on the sign-in page while demonstration tools are on.
DEMO_ACCOUNT_IDS = [1, 2, 3, 4, 7]

CANCEL_REASONS = ["Patient request", "Unwell", "Transport problem", "Work commitment"]
CLOSE_REASONS = ["Rebooked", "Rebooked", "Rebooked", "Patient declined", "No answer after two calls"]
