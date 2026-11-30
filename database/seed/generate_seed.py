"""
HACMS synthetic seed-data generator.

Produces a reproducible 12-month dataset for three clinics: providers, rosters,
fictional patient references and appointments with realistic attendance outcomes.
Every patient reference is invented. No real or de-identified patient data is used.

Run:  python generate_seed.py --out ./out
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, time
from pathlib import Path

import numpy as np
import pandas as pd

RANDOM_SEED = 20261026          # fixed, so the dataset is reproducible
MONTHS = 12
CLINICS = [
    ("Woy Woy Community Clinic", time(8, 30), time(17, 0)),
    ("Gosford Allied Health", time(9, 0), time(18, 0)),
    ("Newcastle West Clinic", time(8, 0), time(16, 30)),
]
SERVICES = [("Initial consultation", 45), ("Review", 20), ("Physiotherapy", 30)]
DISCIPLINES = ["General practice", "Physiotherapy", "Podiatry"]

# Baseline outcome mix, informed by the literature cited in the proposal
# (no-show rates around 10-23% are typical for outpatient clinics).
BASE_NO_SHOW = 0.17
BASE_LATE_CANCEL = 0.08


def build(rng: np.random.Generator) -> dict[str, pd.DataFrame]:
    clinics = pd.DataFrame(
        [{"clinic_id": i + 1, "name": n, "opens_at": o, "closes_at": c}
         for i, (n, o, c) in enumerate(CLINICS)]
    )

    services, sid = [], 1
    for cid in clinics.clinic_id:
        for name, mins in SERVICES:
            services.append({"service_id": sid, "clinic_id": cid,
                             "name": name, "duration_minutes": mins})
            sid += 1
    services = pd.DataFrame(services)

    providers, pid = [], 1
    for cid in clinics.clinic_id:
        for k in range(3):
            providers.append({"provider_id": pid, "clinic_id": cid,
                              "full_name": f"Provider {pid:02d}",
                              "discipline": DISCIPLINES[k % len(DISCIPLINES)]})
            pid += 1
    providers = pd.DataFrame(providers)

    patients = pd.DataFrame(
        [{"patient_ref_id": i + 1, "display_code": f"PT-{i + 1:05d}"} for i in range(1200)]
    )

    start_day = (datetime.now() - timedelta(days=30 * MONTHS)).replace(
        hour=0, minute=0, second=0, microsecond=0)

    rosters, appts = [], []
    session_id = appointment_id = 1

    for day_offset in range(30 * MONTHS):
        day = start_day + timedelta(days=day_offset)
        if day.weekday() >= 5:                      # clinics run Monday to Friday
            continue

        # Seasonal demand: quieter over the December-January holiday period.
        seasonal = 0.75 if day.month in (12, 1) else 1.0

        for _, prov in providers.iterrows():
            clinic = clinics.loc[clinics.clinic_id == prov.clinic_id].iloc[0]
            session_start = datetime.combine(day.date(), clinic.opens_at)
            session_end = datetime.combine(day.date(), clinic.closes_at)
            rosters.append({"session_id": session_id, "provider_id": prov.provider_id,
                            "starts_at": session_start, "ends_at": session_end,
                            "session_type": "clinic"})
            session_id += 1

            cursor = session_start
            clinic_services = services[services.clinic_id == prov.clinic_id]
            while cursor < session_end:
                svc = clinic_services.sample(1, random_state=int(rng.integers(1e9))).iloc[0]
                finish = cursor + timedelta(minutes=int(svc.duration_minutes))
                if finish > session_end:
                    break

                # Leave some slots genuinely unbooked so utilisation is not 100%.
                if rng.random() < 0.18 * (2 - seasonal):
                    cursor = finish
                    continue

                lead_days = int(max(0, rng.gamma(shape=2.0, scale=7.0)))
                booked_at = cursor - timedelta(days=lead_days, hours=int(rng.integers(0, 8)))

                # Longer lead times predict more no-shows (Dantas et al., 2018).
                no_show_p = min(0.45, BASE_NO_SHOW * (1 + lead_days / 45))
                roll = rng.random()
                if roll < no_show_p:
                    status = "no_show"
                elif roll < no_show_p + BASE_LATE_CANCEL:
                    status = "late_cancelled"
                else:
                    status = "attended"

                appts.append({
                    "appointment_id": appointment_id,
                    "clinic_id": int(prov.clinic_id),
                    "service_id": int(svc.service_id),
                    "provider_id": int(prov.provider_id),
                    "patient_ref_id": int(rng.integers(1, len(patients) + 1)),
                    "starts_at": cursor,
                    "ends_at": finish,
                    "booked_at": booked_at,
                    "status": status,
                    "reminder_sent": bool(rng.random() < 0.6),
                })
                appointment_id += 1
                cursor = finish

    return {
        "clinic": clinics,
        "service": services,
        "provider": providers,
        "patient_ref": patients,
        "roster_session": pd.DataFrame(rosters),
        "appointment": pd.DataFrame(appts),
    }


def summarise(appointments: pd.DataFrame) -> pd.DataFrame:
    """Independent recalculation of the headline KPI, used to check the SQL views."""
    eligible = appointments[appointments.status.isin(
        ["attended", "no_show", "late_cancelled"])]
    grouped = eligible.groupby("clinic_id").agg(
        eligible_appointments=("appointment_id", "count"),
        no_shows=("status", lambda s: (s == "no_show").sum()),
    )
    grouped["no_show_rate_pct"] = (
        100 * grouped.no_shows / grouped.eligible_appointments).round(2)
    return grouped.reset_index()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="./out", help="output directory for CSV files")
    args = parser.parse_args()

    rng = np.random.default_rng(RANDOM_SEED)
    tables = build(rng)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, frame in tables.items():
        frame.to_csv(out / f"{name}.csv", index=False)
        print(f"{name:<16} {len(frame):>7,} rows")

    print("\nNo-show rate by clinic (independent recalculation):")
    print(summarise(tables["appointment"]).to_string(index=False))


if __name__ == "__main__":
    main()
