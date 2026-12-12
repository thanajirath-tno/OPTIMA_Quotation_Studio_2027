"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";

const copy = {
  th: {
    title: "ตั้งรหัสผ่านใหม่",
    setupTitle: "ตั้งรหัสผ่านเพื่อเริ่มใช้งาน",
    returnTitle: "พร้อมเข้าสู่ระบบ",
    description: "กรอกรหัสผ่านใหม่ของคุณสำหรับเข้าใช้งาน OPTIMA Quotation Studio",
    setupDescription:
      "ยินดีต้อนรับสู่ OPTIMA Quotation Studio กรุณากำหนดรหัสผ่านส่วนตัวของคุณเพื่อเริ่มเข้าใช้งาน",
    returnDescription:
      "หากคุณตั้งรหัสผ่านใหม่เรียบร้อยแล้ว สามารถกลับไปหน้าเข้าสู่ระบบเพื่อลงชื่อเข้าใช้งานได้ทันที หรือขอลิงก์ใหม่จากหน้าเข้าสู่ระบบ",
    verifying: "กำลังตรวจสอบลิงก์แบบใช้ครั้งเดียว…",
    invalidLink:
      "ลิงก์นี้ไม่ถูกต้อง หมดอายุ หรือถูกใช้งานไปแล้ว กรุณาขอลิงก์ใหม่จากหน้าเข้าสู่ระบบหรือติดต่อผู้ดูแลระบบ",
    unconfigured:
      "ระบบยืนยันตัวตนยังไม่ได้ตั้งค่า กรุณาติดต่อผู้ดูแลระบบ",
    accountLabel: "บัญชีบริษัท",
    newPasswordLabel: "รหัสผ่านใหม่",
    newPasswordHint: "อย่างน้อย 10 ตัวอักษร และต้องมีทั้งตัวอักษรภาษาอังกฤษและตัวเลข",
    confirmPasswordLabel: "ยืนยันรหัสผ่านใหม่",
    showPassword: "แสดงรหัสผ่าน",
    hidePassword: "ซ่อนรหัสผ่าน",
    submitAction: "บันทึกรหัสผ่านใหม่",
    saving: "กำลังบันทึก…",
    mismatch: "รหัสผ่านทั้งสองช่องไม่ตรงกัน",
    weak: "รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร พร้อมทั้งตัวอักษรและตัวเลข",
    alreadyExistsResetSent:
      "บัญชีนี้ถูกตั้งค่าไว้แล้ว ระบบได้ส่งอีเมลรีเซ็ตรหัสผ่านฉบับใหม่ไปยังกล่องจดหมายของคุณแล้ว กรุณาตรวจสอบอีเมลเพื่อตั้งรหัสผ่านใหม่",
    successTitle: "ตั้งรหัสผ่านเรียบร้อยแล้ว",
    successMessage:
      "คุณสามารถกลับไปหน้าเข้าสู่ระบบเพื่อลงชื่อเข้าใช้งานด้วยอีเมลและรหัสผ่านใหม่ได้ทันที",
    backToLogin: "ไปหน้าเข้าสู่ระบบ",
    internal: "สำหรับใช้งานภายในเท่านั้น",
  },
  en: {
    title: "Set new password",
    setupTitle: "Create your password",
    returnTitle: "Ready to sign in",
    description:
      "Choose a new password for signing in to OPTIMA Quotation Studio.",
    setupDescription:
      "Welcome to OPTIMA Quotation Studio. Choose your personal password to activate your account.",
    returnDescription:
      "If you have already finished setting your new password, return to the sign-in screen now, or request a new reset link from there.",
    verifying: "Verifying one-time link…",
    invalidLink:
      "This one-time link is invalid, expired, or has already been used. Request a new link from the sign-in screen or contact your administrator.",
    unconfigured:
      "Email and password authentication is not configured yet. Contact your administrator.",
    accountLabel: "Company account",
    newPasswordLabel: "New password",
    newPasswordHint: "At least 10 characters, including letters and numbers.",
    confirmPasswordLabel: "Confirm new password",
    showPassword: "Show password",
    hidePassword: "Hide password",
    submitAction: "Save new password",
    saving: "Saving…",
    mismatch: "Passwords do not match.",
    weak: "Password must be at least 10 characters and include both letters and numbers.",
    alreadyExistsResetSent:
      "This account is already set up. A fresh password reset email has been sent to your inbox — please open that link to choose a new password.",
    successTitle: "Password updated",
    successMessage:
      "You can now return to the sign-in screen and log in with your email and new password.",
    backToLogin: "Go to sign in",
    internal: "Internal use only",
  },
} as const;

function EyeIcon({ visible }: { visible: boolean }) {
  if (visible) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.89 1 12c.73-2.06 2.02-3.88 3.69-5.26" />
        <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 8a11.05 11.05 0 0 1-2.16 3.19" />
        <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function ResetPasswordClient({
  oobCode,
  setupToken = "",
  providerConfigured,
}: {
  oobCode: string;
  setupToken?: string;
  providerConfigured: boolean;
}) {
  const hasToken = Boolean(oobCode || setupToken);
  const isSetupFlow = Boolean(setupToken && !oobCode);
  const [lang, setLang] = useState<keyof typeof copy>("th");
  const [phase, setPhase] = useState<
    "verifying" | "ready" | "invalid" | "returnToLogin" | "done"
  >(!providerConfigured ? "invalid" : !hasToken ? "returnToLogin" : "verifying");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = copy[lang];

  useEffect(() => {
    if (!providerConfigured || !hasToken) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/reset-password", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "verify",
            ...(oobCode ? { oobCode } : {}),
            ...(setupToken ? { setupToken } : {}),
          }),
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
  }, [hasToken, oobCode, providerConfigured, setupToken]);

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
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm",
          ...(oobCode ? { oobCode } : {}),
          ...(setupToken ? { setupToken } : {}),
          newPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        error?: string;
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
      if (data.code === "ACCOUNT_ALREADY_EXISTS_RESET_SENT") {
        setError(t.alreadyExistsResetSent);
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
          src="/assets/quotation-studio/login-stacked-white.webp"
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
              {phase === "done"
                ? t.successTitle
                : phase === "returnToLogin"
                  ? t.returnTitle
                  : isSetupFlow
                    ? t.setupTitle
                    : t.title}
            </h1>
            <p className="qs-description">
              {phase === "done"
                ? t.successMessage
                : phase === "returnToLogin"
                  ? t.returnDescription
                  : isSetupFlow
                    ? t.setupDescription
                    : t.description}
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

            {providerConfigured && phase === "returnToLogin" && (
              <div className="qs-auth-form">
                <Link className="qs-sign-in-action" href="/">
                  {t.backToLogin}
                </Link>
              </div>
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
                  <div className="relative flex items-center">
                    <input
                      id="qs-new-password"
                      className="qs-local-input pr-11"
                      type={showNewPassword ? "text" : "password"}
                      autoComplete="new-password"
                      maxLength={128}
                      value={newPassword}
                      disabled={busy}
                      onChange={(event) => {
                        setNewPassword(event.target.value);
                        if (error) setError("");
                      }}
                    />
                    <button
                      type="button"
                      className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-md border-0 bg-transparent text-[#5F6784] hover:bg-[#F4F6FB] hover:text-[#1F4397]"
                      aria-label={showNewPassword ? t.hidePassword : t.showPassword}
                      aria-pressed={showNewPassword}
                      disabled={busy}
                      onClick={() => setShowNewPassword((prev) => !prev)}
                    >
                      <EyeIcon visible={showNewPassword} />
                    </button>
                  </div>
                  <span className="qs-help mt-0">
                    {t.newPasswordHint}
                  </span>
                </div>
                <div className="qs-field">
                  <label className="qs-local-label" htmlFor="qs-confirm-password">
                    {t.confirmPasswordLabel}
                  </label>
                  <div className="relative flex items-center">
                    <input
                      id="qs-confirm-password"
                      className="qs-local-input pr-11"
                      type={showConfirmPassword ? "text" : "password"}
                      autoComplete="new-password"
                      maxLength={128}
                      value={confirmPassword}
                      disabled={busy}
                      onChange={(event) => {
                        setConfirmPassword(event.target.value);
                        if (error) setError("");
                      }}
                    />
                    <button
                      type="button"
                      className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-md border-0 bg-transparent text-[#5F6784] hover:bg-[#F4F6FB] hover:text-[#1F4397]"
                      aria-label={showConfirmPassword ? t.hidePassword : t.showPassword}
                      aria-pressed={showConfirmPassword}
                      disabled={busy}
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                    >
                      <EyeIcon visible={showConfirmPassword} />
                    </button>
                  </div>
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
