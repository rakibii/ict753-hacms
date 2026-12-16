/**
 * Side menus by role. The design mock-ups show reception and manager items
 * together; in code the menu is filtered by role (screen inventory,
 * decision 4). Hiding an item is convenience only: the API still checks.
 *
 * Items of modules that are not in this build (lib/milestone.ts) open a page
 * that says so, with the design and what is still to come.
 */
import type { Role } from "./types";

export interface NavItem {
  href: string;
  label: string;
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

const DESK: NavItem[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/calendar", label: "Calendar" },
  { href: "/bookings/new", label: "New booking" },
  { href: "/patients", label: "Patients" },
  { href: "/attendance", label: "Attendance" },
  { href: "/reminders", label: "Reminders" },
];

const MANAGER: NavItem[] = [
  { href: "/analytics", label: "Analytics" },
  { href: "/rosters", label: "Rosters" },
  { href: "/services", label: "Services" },
  { href: "/capacity", label: "Capacity planning" },
];

export const NAV: Record<Role, NavGroup[]> = {
  reception: [{ items: DESK }],
  clinic_manager: [{ items: DESK }, { label: "Manager", items: MANAGER }],
  provider: [
    {
      items: [
        { href: "/my-sessions", label: "My sessions" },
        { href: "/calendar", label: "Calendar" },
      ],
    },
  ],
  administrator: [
    {
      items: [
        { href: "/admin/users", label: "Users and roles" },
        { href: "/admin/clinics", label: "Clinics and providers" },
        { href: "/admin/settings", label: "Policy settings" },
        { href: "/admin/audit", label: "Audit log" },
        { href: "/reminders", label: "Reminders" },
        { href: "/analytics", label: "Analytics" },
      ],
    },
  ],
};

/** Which menu item a page belongs to, following the designs. */
export function activeHref(pathname: string): string {
  if (/^\/appointments\/[^/]+\/confirmed/.test(pathname)) return "/bookings/new";
  if (/^\/appointments\/[^/]+\/outcome/.test(pathname)) return "/attendance";
  if (pathname.startsWith("/appointments/")) return "/patients";
  if (pathname.startsWith("/follow-ups")) return "/dashboard";
  const all = Object.values(NAV).flatMap((groups) => groups.flatMap((g) => g.items.map((i) => i.href)));
  return all.filter((h) => pathname === h || pathname.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0] ?? pathname;
}
