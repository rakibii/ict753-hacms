/** One-off messages carried across a navigation ("PT-00388 cancelled"). */
const KEY = "hacms.flash";

export function setFlash(message: string): void {
  if (typeof window !== "undefined") window.sessionStorage.setItem(KEY, message);
}

export function takeFlash(): string | null {
  if (typeof window === "undefined") return null;
  const m = window.sessionStorage.getItem(KEY);
  if (m) window.sessionStorage.removeItem(KEY);
  return m;
}

/** Remember a booking result for the confirmation screen. */
export function rememberBooking(id: number, result: unknown): void {
  if (typeof window !== "undefined") window.sessionStorage.setItem(`hacms.booking.${id}`, JSON.stringify(result));
}

export function recallBooking<T>(id: number): T | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(`hacms.booking.${id}`);
  return raw ? (JSON.parse(raw) as T) : null;
}
