/**
 * Reference data for the mock: clinics, services, providers, rosters and the
 * demonstration accounts. Everything is fictional. The clinic names and the
 * three services match database/seed/generate_seed.py.
 */
import type { Clinic, PolicySettings, Provider, Roster, RosterDay, Service, User } from "../types";

export const DEMO_PASSWORD = "hacms-demo";

export const CLINICS: Clinic[] = [
  {
    id: 1,
    name: "Woy Woy Community Clinic",
    shortName: "Woy Woy",
    timezone: "Australia/Sydney",
    openDays: [1, 2, 3, 4, 5],
    opens: "08:00",
    closes: "17:30",
    walkInSlots: 5,
    walkInStart: "12:00",
    walkInEnd: "13:00",
  },
  {
    id: 2,
    name: "Gosford Allied Health",
    shortName: "Gosford",
    timezone: "Australia/Sydney",
    openDays: [1, 2, 3, 4, 5, 6],
    opens: "08:00",
    closes: "18:00",
    walkInSlots: 5,
    walkInStart: "12:00",
    walkInEnd: "13:00",
  },
  {
    id: 3,
    name: "Newcastle West Clinic",
    shortName: "Newcastle West",
    timezone: "Australia/Sydney",
    openDays: [1, 2, 3, 4, 5],
    opens: "07:30",
    closes: "17:00",
    walkInSlots: 5,
    walkInStart: "12:00",
    walkInEnd: "13:00",
  },
];

const GP = "General practice";
const PHYSIO = "Physiotherapy";

/** Provider codes are numbered across the organisation, as on the designs. */
export const PROVIDERS: Provider[] = [
  { id: 1, clinicId: 1, code: "Provider 01", discipline: GP, active: true },
  { id: 2, clinicId: 1, code: "Provider 02", discipline: PHYSIO, active: true },
  { id: 3, clinicId: 1, code: "Provider 03", discipline: GP, active: true },
  { id: 4, clinicId: 1, code: "Provider 04", discipline: GP, active: true },
  { id: 5, clinicId: 2, code: "Provider 05", discipline: GP, active: true },
  { id: 6, clinicId: 2, code: "Provider 06", discipline: PHYSIO, active: true },
  { id: 7, clinicId: 2, code: "Provider 07", discipline: GP, active: true },
  { id: 8, clinicId: 2, code: "Provider 08", discipline: PHYSIO, active: true },
  { id: 9, clinicId: 2, code: "Provider 09", discipline: GP, active: true },
  { id: 10, clinicId: 3, code: "Provider 10", discipline: GP, active: true },
  { id: 11, clinicId: 3, code: "Provider 11", discipline: PHYSIO, active: true },
  { id: 12, clinicId: 3, code: "Provider 12", discipline: GP, active: true },
  { id: 13, clinicId: 3, code: "Provider 13", discipline: GP, active: true },
];

const SERVICE_TEMPLATES = [
  { name: "Initial consultation", shortName: "Initial consult", minutes: 45, discipline: GP },
  { name: "Review", shortName: "Review", minutes: 20, discipline: GP },
  { name: "Physiotherapy", shortName: "Physio", minutes: 30, discipline: PHYSIO },
];

export const SERVICES: Service[] = CLINICS.flatMap((clinic, ci) =>
  SERVICE_TEMPLATES.map((t, si) => ({
    id: ci * SERVICE_TEMPLATES.length + si + 1,
    clinicId: clinic.id,
    name: t.name,
    shortName: t.shortName,
    durations: [{ from: "2026-01-01", minutes: t.minutes }],
    active: true,
    providerIds: PROVIDERS.filter((p) => p.clinicId === clinic.id && p.discipline === t.discipline).map((p) => p.id),
  })),
);

function week(start: string, end: string, days: number[], brk: [string, string] | null = ["12:30", "13:00"]): RosterDay[] {
  return days.map((weekday) => ({ weekday, start, end, ...(brk ? { breakStart: brk[0], breakEnd: brk[1] } : {}) }));
}

/** Weekly patterns. Provider 01 matches the Provider availability design. */
export const ROSTERS: Roster[] = [
  {
    providerId: 1,
    days: [
      { weekday: 1, start: "08:30", end: "17:00", breakStart: "12:30", breakEnd: "13:00" },
      { weekday: 2, start: "08:30", end: "17:00", breakStart: "12:30", breakEnd: "13:00" },
      { weekday: 3, start: "08:30", end: "13:00" },
      { weekday: 4, start: "13:00", end: "17:00" },
      { weekday: 5, start: "08:30", end: "16:00", breakStart: "12:30", breakEnd: "13:00" },
    ],
  },
  { providerId: 2, days: week("08:00", "16:30", [1, 2, 3, 4]) },
  { providerId: 3, days: [...week("09:00", "17:30", [1, 2, 3, 4]), { weekday: 5, start: "09:00", end: "13:00" }] },
  { providerId: 4, days: week("08:00", "16:00", [2, 3, 4, 5]) },
  { providerId: 5, days: [...week("08:00", "16:30", [1, 2, 3, 4, 5]), { weekday: 6, start: "08:00", end: "12:00" }] },
  { providerId: 6, days: week("09:00", "18:00", [1, 2, 3, 4]) },
  { providerId: 7, days: [...week("08:30", "17:00", [1, 3, 4, 5]), { weekday: 6, start: "08:00", end: "12:00" }] },
  { providerId: 8, days: week("10:00", "18:00", [2, 3, 4, 5]) },
  { providerId: 9, days: week("08:00", "16:00", [1, 2, 3, 5]) },
  { providerId: 10, days: week("07:30", "16:00", [1, 2, 3, 4, 5]) },
  { providerId: 11, days: week("08:00", "17:00", [1, 2, 4, 5]) },
  { providerId: 12, days: [...week("08:30", "17:00", [1, 2, 3]), { weekday: 4, start: "08:30", end: "12:30" }] },
  { providerId: 13, days: week("09:00", "17:00", [2, 3, 4, 5]) },
];

type Seed = [name: string, email: string, role: User["role"], clinicId: number | null, providerId: number | null, active?: boolean];

/** 28 accounts across three clinics, as on the Users and roles design. */
const USER_SEEDS: Seed[] = [
  ["Dana Whitfield", "dana.whitfield@example.test", "reception", 1, null],
  ["Marcus Lenihan", "m.lenihan@example.test", "clinic_manager", 1, null],
  ["Dr Aylin Serrano", "a.serrano@example.test", "provider", 1, 1],
  ["Tomas Ferreira", "t.ferreira@example.test", "reception", 2, null],
  ["Ingrid Olsen", "i.olsen@example.test", "clinic_manager", 3, null],
  ["Rhys Calderwood", "r.calderwood@example.test", "reception", 2, null, false],
  ["Priya Nandakumar", "p.nandakumar@example.test", "administrator", null, null],
  ["Grace Okafor", "g.okafor@example.test", "reception", 1, null],
  ["Liam Becker", "l.becker@example.test", "reception", 1, null],
  ["Sofia Marchetti", "s.marchetti@example.test", "reception", 1, null],
  ["Ben Hartley", "b.hartley@example.test", "reception", 1, null],
  ["Chloe Nguyen", "c.nguyen@example.test", "reception", 1, null],
  ["Ava Lindqvist", "a.lindqvist@example.test", "reception", 1, null],
  ["Ethan Brooks", "e.brooks@example.test", "clinic_manager", 1, null],
  ["Hannah Price", "h.price@example.test", "clinic_manager", 2, null],
  ["Dr Mateo Ruiz", "m.ruiz@example.test", "provider", 2, 5],
  ["Isla Fraser", "i.fraser@example.test", "reception", 2, null],
  ["Noah Kim", "n.kim@example.test", "reception", 2, null],
  ["Zara Ahmed", "z.ahmed@example.test", "reception", 2, null],
  ["Owen Pike", "o.pike@example.test", "reception", 2, null],
  ["Mia Rossi", "m.rossi@example.test", "reception", 2, null],
  ["Dr Kofi Mensah", "k.mensah@example.test", "provider", 3, 10],
  ["Lucy Tran", "l.tran@example.test", "reception", 3, null],
  ["Jack Murray", "j.murray@example.test", "reception", 3, null],
  ["Ella Watson", "e.watson@example.test", "reception", 3, null],
  ["Sam O'Brien", "s.obrien@example.test", "reception", 3, null],
  ["Ruby Clarke", "r.clarke@example.test", "reception", 3, null],
  ["Leo Park", "l.park@example.test", "reception", 3, null],
];

export const USERS: (User & { password: string })[] = USER_SEEDS.map(([name, email, role, clinicId, providerId, active], i) => ({
  id: i + 1,
  name,
  email,
  role,
  clinicId,
  providerId,
  active: active ?? true,
  mustChangePassword: false,
  failedSignIns: 0,
  lockedUntil: null,
  createdAt: "2026-10-26T09:00:00.000Z",
  // Mock only. The API stores bcrypt hashes (backend/app/security.py).
  password: DEMO_PASSWORD,
}));

/** The accounts offered on the sign-in page while the mock API is in use. */
export const DEMO_ACCOUNTS = [1, 2, 3, 4, 7].map((id) => {
  const u = USERS[id - 1];
  return { email: u.email, name: u.name, role: u.role, clinic: u.clinicId ? CLINICS[u.clinicId - 1].shortName : "All clinics" };
});

export const DEFAULT_SETTINGS: PolicySettings = {
  lateCancelHours: 24,
  bookingWindowWeeks: 12,
  noShowPromptMinutes: 15,
  reminderChannel: "sms",
  reminderHours: 48,
  reminderRetry: "once_1h",
  idleSignOutMinutes: 30,
  lockAfterFailedSignIns: 5,
};

/** Patient references that already exist; the next free one is PT-01245. */
export const SEEDED_PATIENTS = 1244;

export function patientCode(id: number): string {
  return `PT-${String(id).padStart(5, "0")}`;
}
