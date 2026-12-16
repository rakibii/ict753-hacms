"use client";

/**
 * Shared building blocks. Each maps to a pattern on the design canvas:
 * page header, cards, status pills, key-value rows, callouts, dark
 * scenario panels, slot grids, the status-history timeline and the empty,
 * loading and error states (screen 28).
 */
import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import type { AppointmentStatus, HistoryItem, SlotView, Tone } from "@/lib/types";
import { STATUS_LABEL, STATUS_TONE, fmtTime } from "@/lib/format";
import type { ApiError } from "@/lib/api/client";
import { IconAlert, IconCalendar, IconCheckCircle, IconInfo, IconLock, IconWarning } from "./icons";

/* ------------------------------------------------------------------ page */

export function PageHeader({ eyebrow, title, sub, actions, eyebrowTone }: { eyebrow: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode; eyebrowTone?: "red" }) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        <p className={`eyebrow${eyebrowTone ? ` ${eyebrowTone}` : ""}`}>{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Card({
  children,
  className = "",
  flush,
  style,
  ...rest
}: { children: ReactNode; className?: string; flush?: boolean; style?: CSSProperties } & Omit<ComponentProps<"section">, "children">) {
  return (
    <section className={`card${flush ? " flush" : ""}${className ? ` ${className}` : ""}`} style={style} {...rest}>
      {children}
    </section>
  );
}

export function CardHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="card-head">
      <div>
        <h2 className="card-title">{title}</h2>
        {sub ? <p className="card-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export function CardTitle({ children, sub, style }: { children: ReactNode; sub?: ReactNode; style?: CSSProperties }) {
  return (
    <div style={{ marginBottom: 16, ...style }}>
      <h2 className="card-title">{children}</h2>
      {sub ? <p className="card-sub">{sub}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ pills */

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function StatusPill({ status, arrivedAt }: { status: AppointmentStatus; arrivedAt?: string | null }) {
  if (status === "arrived" && arrivedAt) return <Pill tone="teal">Checked in {fmtTime(arrivedAt)}</Pill>;
  return <Pill tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Pill>;
}

/* ------------------------------------------------------------------ figures */

/** A table that scrolls sideways on a narrow screen. It takes keyboard focus only while there is more to see. */
export function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setScrolls(el.scrollWidth > el.clientWidth + 1));
    seen.observe(el);
    if (el.firstElementChild) seen.observe(el.firstElementChild);
    return () => seen.disconnect();
  }, []);
  return (
    <div ref={box} className="table-wrap" {...(scrolls ? { tabIndex: 0, role: "region", "aria-label": label } : {})}>
      {children}
    </div>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="stat">
      <p className="stat-label">{label}</p>
      <p className="stat-value">{value}</p>
      {note ? <p className="stat-note">{note}</p> : null}
    </div>
  );
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div className="kv-row" key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ callouts */

const CALLOUT_ICON = {
  info: IconInfo,
  warn: IconWarning,
  error: IconAlert,
  success: IconCheckCircle,
  neutral: IconLock,
  field: IconLock,
};

export function Callout({
  tone,
  title,
  children,
  icon = true,
  action,
  role,
}: {
  tone: keyof typeof CALLOUT_ICON;
  title?: ReactNode;
  children?: ReactNode;
  icon?: boolean;
  action?: ReactNode;
  role?: "alert" | "status";
}) {
  const Icon = CALLOUT_ICON[tone];
  return (
    <div className={`callout callout-${tone}`} role={role}>
      {icon ? <Icon size={17} /> : null}
      <div className="grow">
        {title ? <p className="callout-title">{title}</p> : null}
        {children ? <div>{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

export function Dark({ eyebrow, tone, children, code }: { eyebrow: string; tone?: "amber" | "red"; children: ReactNode; code?: string }) {
  return (
    <aside className={`dark${tone ? ` ${tone}` : ""}`}>
      <p className="eyebrow">{eyebrow}</p>
      {children}
      {code ? <div className="code">{code}</div> : null}
    </aside>
  );
}

/* ------------------------------------------------------------------ forms */

export function Field({
  label,
  htmlFor,
  error,
  hint,
  extra,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  error?: string | null;
  hint?: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
}) {
  const errId = htmlFor ? `${htmlFor}-error` : undefined;
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        <span>{label}</span>
        {extra}
      </label>
      {children}
      {error ? (
        <p className="field-error" id={errId} role="alert">
          <IconAlert size={14} />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </div>
  );
}

export function SlotGrid({
  slots,
  selected,
  onSelect,
  label = "Available slots",
}: {
  slots: SlotView[];
  selected: string | null;
  onSelect: (startAt: string) => void;
  label?: string;
}) {
  return (
    <div className="slots" role="group" aria-label={label}>
      {slots.map((s) => (
        <button
          key={s.startAt}
          type="button"
          className="slot"
          disabled={!s.available}
          aria-pressed={selected === s.startAt}
          aria-label={`${fmtTime(s.startAt)}${s.available ? "" : `, ${s.reason === "leave" ? "provider on leave" : s.reason === "window" ? "outside the booking window" : "taken"}`}`}
          onClick={() => onSelect(s.startAt)}
        >
          {fmtTime(s.startAt)}
        </button>
      ))}
    </div>
  );
}

const TONE_COLOR: Record<Tone, string> = { teal: "var(--teal)", amber: "var(--amber)", red: "var(--red)", grey: "#b5b0a3", solid: "var(--teal)" };

export function Timeline({ items, fmt }: { items: HistoryItem[]; fmt: (iso: string) => string }) {
  return (
    <ol className="timeline">
      {items.map((it, i) => (
        <li key={i} style={{ ["--tone" as string]: TONE_COLOR[it.tone] }}>
          <div className="t-label">{it.label}</div>
          <div className="t-meta">
            {fmt(it.at)} · {it.by}
          </div>
          {it.detail ? <div className="t-detail">{it.detail}</div> : null}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ states (screen 28) */

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty" role="status">
      {icon ?? <IconCalendar size={22} />}
      <p className="empty-title">{title}</p>
      {children ? <p className="empty-text">{children}</p> : null}
      {action}
    </div>
  );
}

export function LoadingRows({ label = "Loading…", rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div className="skeleton" aria-busy="true" aria-live="polite">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton-row" key={i}>
          <span style={{ width: 52 }} />
          <span style={{ width: `${[62, 52, 60, 40, 56][i % 5]}%` }} />
        </div>
      ))}
      <p className="skeleton-label">{label}</p>
    </div>
  );
}

export function ErrorState({ title, error, onRetry }: { title: string; error?: ApiError; onRetry?: () => void }) {
  return (
    <div className="empty error-state" role="alert">
      <IconAlert size={22} />
      <p className="empty-title">{title}</p>
      <p className="empty-text">{error?.status === 0 || !error ? "The server did not respond. Nothing was changed." : error.detail}</p>
      {onRetry ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry} style={{ marginTop: 16 }}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** Loading and error handling for a whole page section. */
export function Loader<T>({
  state,
  label,
  children,
  errorTitle = "This could not load",
}: {
  state: { data: T | undefined; error?: ApiError; loading: boolean; reload: () => void };
  label?: string;
  errorTitle?: string;
  children: (data: T) => ReactNode;
}) {
  if (state.data !== undefined) return <>{children(state.data)}</>;
  if (state.error) {
    if (state.error.status === 403 || state.error.status === 401) return <LoadingRows label="Checking access…" />;
    return (
      <Card flush>
        <ErrorState title={errorTitle} error={state.error} onRetry={state.reload} />
      </Card>
    );
  }
  return (
    <Card flush>
      <LoadingRows label={label} />
    </Card>
  );
}

export function ButtonLink({
  href,
  variant = "primary",
  size,
  children,
  className = "",
  ...rest
}: { href: string; variant?: string; size?: "sm" | "xs"; children: ReactNode; className?: string } & Omit<ComponentProps<typeof Link>, "href" | "children" | "className">) {
  return (
    <Link href={href} className={`btn btn-${variant}${size ? ` btn-${size}` : ""}${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </Link>
  );
}

export function Toast({ children }: { children: ReactNode }) {
  return (
    <div className="toast" role="status" aria-live="polite">
      {children}
    </div>
  );
}
