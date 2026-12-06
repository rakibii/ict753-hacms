import Link from "next/link";

export default function NotFound() {
  return (
    <div className="boot" style={{ flexDirection: "column", gap: 12, textAlign: "center", padding: 24 }}>
      <p className="eyebrow">Error 404</p>
      <h1 className="page-title">This page does not exist</h1>
      <p className="page-sub">Check the address, or go back to the start.</p>
      <Link href="/" className="btn btn-primary" style={{ marginTop: 12 }}>
        Go to HACMS
      </Link>
    </div>
  );
}
