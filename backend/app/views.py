"""Read models: an appointment as the screens show it, and its status history."""
from __future__ import annotations

from typing import Any

from sqlalchemy import Connection, text

from . import clock
from .db import row, rows
from .fmt import CHANNEL_LABEL
from .util import js_round


def to_view(r: dict[str, Any]) -> dict[str, Any]:
    """An AppointmentView (frontend/src/lib/types.ts) from a v_appointment_detail row."""
    reminder = None
    if r.get("reminder_status"):
        reminder = {"channel": r["reminder_channel"], "status": r["reminder_status"], "sendAt": clock.iso(r["reminder_send_at"])}
    return {
        "id": r["appointment_id"],
        "clinicId": r["clinic_id"],
        "clinicName": r["clinic_name"],
        "clinicShort": r["clinic_short"],
        "serviceId": r["service_id"],
        "serviceName": r["service_name"],
        "serviceShort": r["service_short"],
        "durationMinutes": js_round((r["ends_at"] - r["starts_at"]) / clock.MINUTE),
        "providerId": r["provider_id"],
        "providerCode": r["provider_code"],
        "providerDiscipline": r["provider_discipline"],
        "patientId": r["patient_ref_id"],
        "patientCode": r["patient_code"],
        "startAt": clock.iso(r["starts_at"]),
        "endAt": clock.iso(r["ends_at"]),
        "bookedAt": clock.iso(r["booked_at"]),
        "bookedByName": r["booked_by_name"],
        "status": r["status"],
        "arrivedAt": clock.iso(r["arrived_at"]),
        "seenAt": clock.iso(r["seen_at"]),
        "cancelReason": r["cancel_reason"],
        "note": r["note"],
        "reminder": reminder,
    }


DETAIL = "SELECT * FROM v_appointment_detail"


def appointment_rows(conn: Connection, where: str, order: str = "starts_at, appointment_id", limit: int | None = None,
                     **params: Any) -> list[dict[str, Any]]:
    sql = f"{DETAIL} WHERE {where} ORDER BY {order}"
    if limit is not None:
        sql += f" LIMIT {int(limit)}"
    return rows(conn, sql, **params)


def appointment_views(conn: Connection, where: str, order: str = "starts_at, appointment_id", limit: int | None = None,
                      **params: Any) -> list[dict[str, Any]]:
    return [to_view(r) for r in appointment_rows(conn, where, order, limit, **params)]


def appointment_row(conn: Connection, appointment_id: int) -> dict[str, Any] | None:
    return row(conn, f"{DETAIL} WHERE appointment_id = :id", id=appointment_id)


def appointment_view(conn: Connection, appointment_id: int) -> dict[str, Any] | None:
    found = appointment_row(conn, appointment_id)
    return to_view(found) if found else None


def history_for(conn: Connection, appointment_id: int, reminder_hours: int) -> list[dict[str, Any]]:
    """The append-only history, newest first. Reminder entries are read from the reminder record."""
    events = rows(conn, """
        SELECT e.event_id, e.old_status::text AS old_status, e.new_status::text AS new_status, e.changed_at,
               e.label, e.tone, e.detail,
               CASE WHEN e.changed_by IS NULL THEN 'System' ELSE COALESCE(u.full_name, 'Unknown user') END AS by
        FROM attendance_event e LEFT JOIN app_user u ON u.user_id = e.changed_by
        WHERE e.appointment_id = :id
        ORDER BY e.event_id""", id=appointment_id)

    def item(at, label, by, tone, detail=None) -> dict[str, Any]:
        out = {"at": clock.iso(at), "label": label, "by": by, "tone": tone}
        if detail:
            out["detail"] = detail
        return out

    booked = [e for e in events if e["old_status"] is None and e["new_status"] == "booked"]
    others = [e for e in events if e not in booked]
    items = [item(e["changed_at"], e["label"], e["by"], e["tone"], e["detail"]) for e in booked]

    r = row(conn, "SELECT channel, simulated_state AS status, queued_at, send_at, changed_at FROM reminder WHERE appointment_id = :id",
            id=appointment_id)
    if r:
        ch = CHANNEL_LABEL.get(r["channel"], r["channel"])
        if r["status"] == "skipped":
            items.append(item(r["queued_at"], f"Reminder skipped ({ch})", "System", "amber",
                              f"Under {reminder_hours} hours away when booked"))
        else:
            items.append(item(r["queued_at"], f"Reminder queued ({ch})", "System", "grey"))
            if r["status"] == "sent":
                items.append(item(r["changed_at"] or r["send_at"], f"Reminder sent ({ch})", "System", "grey"))
            elif r["status"] == "failed":
                items.append(item(r["changed_at"] or r["send_at"], f"Reminder failed ({ch})", "System", "red"))
            elif r["status"] == "withdrawn":
                items.append(item(r["changed_at"] or r["queued_at"], f"Reminder withdrawn ({ch})", "System", "grey"))

    items.extend(item(e["changed_at"], e["label"], e["by"], e["tone"], e["detail"]) for e in others)
    # newest first; equal times keep their order, as in the web interface
    return sorted(items, key=lambda i: i["at"], reverse=True)


def add_event(conn: Connection, appointment_id: int, at, by: int | None, label: str, tone: str,
              detail: str | None = None, old_status: str | None = None, new_status: str | None = None,
              note: str | None = None) -> None:
    """Append one entry to the appointment's history (attendance_event is append-only)."""
    conn.execute(text("""
        INSERT INTO attendance_event (appointment_id, old_status, new_status, changed_by, changed_at, note, label, tone, detail)
        VALUES (:appointment_id, CAST(:old_status AS appointment_status), CAST(:new_status AS appointment_status),
                :by, :at, :note, :label, :tone, :detail)"""),
        {"appointment_id": appointment_id, "old_status": old_status, "new_status": new_status, "by": by, "at": at,
         "note": note or None, "label": label, "tone": tone, "detail": detail or None})
