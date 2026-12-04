"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";

const copy = {
  th: {
    title: "ตั้งรหัสผ่านใหม่",
    description: "กรอกรหัสผ่านใหม่ของคุณสำหรับเข้าใช้งาน OPTIMA Quotation Studio",
    verifying: "กำลังตรวจสอบลิงก์แบบใช้ครั้งเดียว…",
    invalidLink:
      "ลิงก์นี้ไม่ถูกต้อง หมดอายุ หรือถูกใช้งานไปแล้ว กรุณาขอลิงก์ใหม่จากหน้าเข้าสู่ระบบหรือติดต่อผู้ดูแลระบบ",
    unconfigured:
      "ระบบยืนยันตัวตนยังไม่ได้ตั้งค่า กรุณาติดต่อผู้ดูแลระบบ",
    accountLabel: "บัญชีบริษัท",
    newPasswordLabel: "รหัสผ่านใหม่",
    newPasswordHint: "อย่างน้อย 10 ตัวอักษร และต้องมีทั้งตัวอักษรภาษาอังกฤษและตัวเลข",
    confirmPasswordLabel: "ยืนยันรหัสผ่านใหม่",
    submitAction: "บันทึกรหัสผ่านใหม่",
    saving: "กำลังบันทึก…",
    mismatch: "รหัสผ่านทั้งสองช่องไม่ตรงกัน",
    weak: "รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร พร้อมทั้งตัวอักษรและตัวเลข",
    successTitle: "ตั้งรหัสผ่านเรียบร้อยแล้ว",
    successMessage:
      "คุณสามารถกลับไปหน้าเข้าสู่ระบบเพื่อลงชื่อเข้าใช้งานด้วยอีเมลและรหัสผ่านใหม่ได้ทันที",
    backToLogin: "ไปหน้าเข้าสู่ระบบ",
    internal: "สำหรับใช้งานภายในเท่านั้น",
  },
  en: {
    title: "Set new password",
    description:
      "Choose a new password for signing in to OPTIMA Quotation Studio.",
    verifying: "Verifying one-time link…",
    invalidLink:
      "This one-time link is invalid, expired, or has already been used. Request a new link from the sign-in screen or contact your administrator.",
    unconfigured:
      "Email and password authentication is not configured yet. Contact your administrator.",
    accountLabel: "Company account",
    newPasswordLabel: "New password",
    newPasswordHint: "At least 10 characters, including letters and numbers.",
    confirmPasswordLabel: "Confirm new password",
    submitAction: "Save new password",
    saving: "Saving…",
    mismatch: "Passwords do not match.",
    weak: "Password must be at least 10 characters and include both letters and numbers.",
    successTitle: "Password updated",
    successMessage:
      "You can now return to the sign-in screen and log in with your email and new password.",
    backToLogin: "Go to sign in",
    internal: "Internal use only",
  },
} as const;

export default function ResetPasswordClient({
  oobCode,
  providerConfigured,
}: {
  oobCode: string;
  providerConfigured: boolean;
}) {
  const [lang, setLang] = useState<keyof typeof copy>("th");
  const [phase, setPhase] = useState<"verifying" | "ready" | "invalid" | "done">(
    !providerConfigured || !oobCode ? "invalid" : "verifying",
  );
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = copy[lang];

  useEffect(() => {
    if (!providerConfigured || !oobCode) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verify", oobCode }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          email?: string;
        };
        if (cancelled) return;
        if (res.ok && data.ok && data.email) {
          setVerifiedEmail(data.email);
          setPhase("ready");
        } else {
          setPhase("invalid");
        }
      } catch {
        if (!cancelled) setPhase("invalid");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [oobCode, providerConfigured]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || phase !== "ready") return;
    if (newPassword !== confirmPassword) {
      setError(t.mismatch);
      return;
    }
    if (
      newPassword.length < 10 ||
      newPassword.length > 128 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setError(t.weak);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm", oobCode, newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
      };
      if (res.ok && data.ok) {
        setNewPassword("");
        setConfirmPassword("");
        setPhase("done");
        return;
      }
      if (data.code === "WEAK_PASSWORD") {
        setError(t.weak);
        return;
      }
      setPhase("invalid");
    } catch {
      setError(t.invalidLink);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="qs-login" lang={lang}>
      <div className="qs-brand-panel">
        <img
          className="qs-stacked-logo"
          src="/assets/quotation-studio/login-stacked.webp"
          alt="OPTIMA Quotation Studio"
          width={1440}
          height={1184}
        />
        <p className="qs-tagline" lang="en">
          <span>
            Built on practice<span className="qs-full-stop">.</span>
          </span>{" "}
          <strong>
            Proven at work<span className="qs-full-stop">.</span>
          </strong>
        </p>
      </div>
      <section className="qs-form-panel" aria-labelledby="qs-reset-title">
        <div className="qs-language" role="group">
          <button
            type="button"
            lang="th"
            aria-pressed={lang === "th"}
            onClick={() => setLang("th")}
          >
            ภาษาไทย
          </button>
          <span aria-hidden="true">/</span>
          <button
            type="button"
            lang="en"
            aria-pressed={lang === "en"}
            onClick={() => setLang("en")}
          >
            English
          </button>
        </div>
        <div className="qs-sign-in">
          <img
            className="qs-mobile-logo"
            src="/assets/quotation-studio/app-header.webp"
            alt="OPTIMA Quotation Studio"
            width={1352}
            height={336}
          />
          <div className="qs-sign-in-card">
            <h1 id="qs-reset-title">
              {phase === "done" ? t.successTitle : t.title}
            </h1>
            <p className="qs-description">
              {phase === "done" ? t.successMessage : t.description}
            </p>

            {!providerConfigured && (
              <p className="qs-status-notice" role="status">
                {t.unconfigured}
              </p>
            )}

            {providerConfigured && phase === "verifying" && (
              <p className="qs-status-notice" role="status">
                {t.verifying}
              </p>
            )}

            {providerConfigured && phase === "invalid" && (
              <div className="qs-auth-form">
                <p className="qs-local-error" role="alert">
                  {t.invalidLink}
                </p>
                <Link className="qs-sign-in-action" href="/">
                  {t.backToLogin}
                </Link>
              </div>
            )}

            {providerConfigured && phase === "ready" && (
              <form className="qs-auth-form" onSubmit={handleSubmit} noValidate>
                <div className="qs-field">
                  <span className="qs-local-label">{t.accountLabel}</span>
                  <input
                    className="qs-local-input"
                    type="email"
                    value={verifiedEmail}
                    readOnly
                  />
                </div>
                <div className="qs-field">
                  <label className="qs-local-label" htmlFor="qs-new-password">
                    {t.newPasswordLabel}
                  </label>
                  <input
                    id="qs-new-password"
                    className="qs-local-input"
                    type="password"
                    autoComplete="new-password"
                    maxLength={128}
                    value={newPassword}
                    disabled={busy}
                    onChange={(event) => {
                      setNewPassword(event.target.value);
                      if (error) setError("");
                    }}
                  />
                  <span className="qs-help" style={{ marginTop: 0 }}>
                    {t.newPasswordHint}
                  </span>
                </div>
                <div className="qs-field">
                  <label className="qs-local-label" htmlFor="qs-confirm-password">
                    {t.confirmPasswordLabel}
                  </label>
                  <input
                    id="qs-confirm-password"
                    className="qs-local-input"
                    type="password"
                    autoComplete="new-password"
                    maxLength={128}
                    value={confirmPassword}
                    disabled={busy}
                    onChange={(event) => {
                      setConfirmPassword(event.target.value);
                      if (error) setError("");
                    }}
                  />
                </div>
                {error && (
                  <p className="qs-local-error" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  className="qs-sign-in-action"
                  disabled={busy}
                >
                  {busy ? t.saving : t.submitAction}
                </button>
              </form>
            )}

            {phase === "done" && (
              <div className="qs-auth-form">
                <Link className="qs-sign-in-action" href="/">
                  {t.backToLogin}
                </Link>
              </div>
            )}
          </div>
        </div>
        <footer className="qs-login-footer">
          <span lang="en">© 2027 OPTIMA Consulting Ltd.</span> · {t.internal}
        </footer>
      </section>
    </main>
  );
}
