/**
 * Side menus by role. The design mock-ups show reception and manager items
 * together; in code the menu is filtered by role (screen inventory,
 * decision 4). Hiding an item is convenience only: the API still checks.
 *
 * Items marked planned belong to modules that are not in the 70% milestone
 * build; they open a page with the design and what is still to come.
 */
import type { Role } from "./types";

export interface NavItem {
  href: string;
  label: string;
  planned?: boolean;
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
  { href: "/reminders", label: "Reminders", planned: true },
];

const MANAGER: NavItem[] = [
  { href: "/analytics", label: "Analytics", planned: true },
  { href: "/rosters", label: "Rosters" },
  { href: "/services", label: "Services" },
  { href: "/capacity", label: "Capacity planning", planned: true },
];

const PROJECT: NavGroup = { label: "Project", items: [{ href: "/progress", label: "Build progress" }] };

export const NAV: Record<Role, NavGroup[]> = {
  reception: [{ items: DESK }, PROJECT],
  clinic_manager: [{ items: DESK }, { label: "Manager", items: MANAGER }, PROJECT],
  provider: [
    {
      items: [
        { href: "/my-sessions", label: "My sessions" },
        { href: "/calendar", label: "Calendar" },
      ],
    },
    PROJECT,
  ],
  administrator: [
    {
      items: [
        { href: "/admin/users", label: "Users and roles" },
        { href: "/admin/clinics", label: "Clinics and providers", planned: true },
        { href: "/admin/settings", label: "Policy settings", planned: true },
        { href: "/admin/audit", label: "Audit log" },
        { href: "/reminders", label: "Reminders", planned: true },
        { href: "/analytics", label: "Analytics", planned: true },
      ],
    },
    PROJECT,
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
