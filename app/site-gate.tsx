"use client";
import type { ReactNode } from "react";
import { signOut as firebaseSignOut } from "firebase/auth";
import { getFirebaseAuthClient } from "../lib/firebase-client";

export default function SiteGate({
  title,
  message,
  english,
  href,
  action,
  loading = false,
  children,
}: {
  title: string;
  message: string;
  english?: string;
  href?: string;
  action?: string;
  loading?: boolean;
  children?: ReactNode;
}) {
  async function handleActionClick(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!href) return;
    const isSignOut = href.includes("signout-with-chatgpt");
    if (!isSignOut && typeof window !== "undefined" && window.self === window.top) {
      return;
    }
    event.preventDefault();
    if (isSignOut) {
      await Promise.allSettled([
        fetch("/api/auth/logout", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
        }).catch(() => {}),
        Promise.race([
          firebaseSignOut(getFirebaseAuthClient()).catch(() => {}),
          new Promise((resolve) => window.setTimeout(resolve, 1500)),
        ]),
      ]);
      window.location.replace(href);
      return;
    }
    window.location.assign(href);
  }

  return (
    <main className="site-gate" aria-busy={loading}>
      <section className="site-gate-card">
        <div className="site-gate-brand">
          <img
            className="qs-gate-logo"
            src="/assets/quotation-studio/horizontal.webp"
            alt="OPTIMA Quotation Studio"
            width={1788}
            height={928}
          />
        </div>
        <h1>{title}</h1>
        <p role={loading ? "status" : undefined}>{message}</p>
        {english && <p lang="en">{english}</p>}
        {href && (
          <a
            className="button primary"
            href={href}
            target="_top"
            onClick={(event) => void handleActionClick(event)}
          >
            {action}
          </a>
        )}
        {children}
      </section>
    </main>
  );
}
