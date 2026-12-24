import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Region Unavailable",
  description: "This content is not available in your region."
};

export default function UnavailablePage() {
  return (
    <main className="fallback-shell">
      <section className="fallback-panel">
        <p className="eyebrow">REGION UNAVAILABLE</p>
        <h4>This content is not available in your region.</h4>
        <p className="fallback-sub">
          Sorry, this content cannot be accessed from your current location.
        </p>
      </section>
    </main>
  );
}
