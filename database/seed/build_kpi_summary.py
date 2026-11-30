"""Turn the generated seed CSVs into the KPI summary the prototype dashboard reads.

The numbers here are recomputed in pandas, independently of the SQL views in
002_kpi_views.sql. Agreement between the two is how we check that a KPI means the
same thing wherever it is displayed.

Run:  python generate_seed.py --out ./out && python build_kpi_summary.py --seed ./out
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

ELIGIBLE = ["attended", "no_show", "late_cancelled"]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]


def summarise(seed: Path) -> dict:
    appts = pd.read_csv(seed / "appointment.csv", parse_dates=["starts_at", "ends_at", "booked_at"])
    rosters = pd.read_csv(seed / "roster_session.csv", parse_dates=["starts_at", "ends_at"])
    clinics = pd.read_csv(seed / "clinic.csv")
    providers = pd.read_csv(seed / "provider.csv")

    appts["minutes"] = (appts.ends_at - appts.starts_at).dt.total_seconds() / 60
    appts["lead_days"] = (appts.starts_at - appts.booked_at).dt.total_seconds() / 86400
    eligible = appts[appts.status.isin(ELIGIBLE)].copy()

    rosters = rosters.merge(providers[["provider_id", "clinic_id"]], on="provider_id")
    rosters["minutes"] = (rosters.ends_at - rosters.starts_at).dt.total_seconds() / 60

    out = {"generated_from": "synthetic seed data", "clinics": []}

    for _, clinic in clinics.iterrows():
        cid = int(clinic.clinic_id)
        c_elig = eligible[eligible.clinic_id == cid]
        available = float(rosters[rosters.clinic_id == cid].minutes.sum())
        occupied = float(c_elig[c_elig.status == "attended"].minutes.sum())

        by_weekday = []
        for i, name in enumerate(WEEKDAYS):
            day = c_elig[c_elig.starts_at.dt.weekday == i]
            rate = 100 * (day.status == "no_show").sum() / len(day) if len(day) else 0.0
            by_weekday.append({"weekday": name, "no_show_rate_pct": round(rate, 1),
                               "appointments": int(len(day))})

        out["clinics"].append({
            "clinic_id": cid,
            "name": clinic["name"],
            "eligible_appointments": int(len(c_elig)),
            "no_show_rate_pct": round(100 * (c_elig.status == "no_show").sum() / len(c_elig), 1),
            "cancellation_rate_pct": round(100 * (c_elig.status == "late_cancelled").sum() / len(c_elig), 1),
            "utilisation_pct": round(100 * occupied / available, 1) if available else 0.0,
            "unused_hours": round((available - occupied) / 60),
            "median_lead_days": round(float(c_elig.lead_days.median()), 1),
            "no_show_by_weekday": by_weekday,
        })

    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", default="./out", help="directory holding the seed CSVs")
    parser.add_argument("--out", default="../../frontend/prototype/data/kpi-summary.json")
    args = parser.parse_args()

    summary = summarise(Path(args.seed))
    target = Path(args.out)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(summary, indent=2))

    for clinic in summary["clinics"]:
        print(f"{clinic['name']:<28} no-show {clinic['no_show_rate_pct']:>5}%   "
              f"utilisation {clinic['utilisation_pct']:>5}%   "
              f"unused {clinic['unused_hours']:>5} h")
    print(f"\nwritten to {target}")


if __name__ == "__main__":
    main()
