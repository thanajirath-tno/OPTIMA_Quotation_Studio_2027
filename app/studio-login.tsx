"use client";

import { FormEvent, useState } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import { getFirebaseAuthClient } from "../lib/firebase-client";

const copy = {
  th: {
    signInTitle: "เข้าสู่ระบบ",
    signInDescription:
      "ใช้อีเมลบริษัท (@optima-training.com) และรหัสผ่านของคุณ",
    emailLabel: "อีเมลบริษัท",
    emailPlaceholder: "name@optima-training.com",
    passwordLabel: "รหัสผ่าน",
    passwordPlaceholder: "กรอกรหัสผ่านของคุณ",
    signInAction: "เข้าสู่ระบบ",
    signingIn: "กำลังตรวจสอบ…",
    forgotLink: "ลืมรหัสผ่าน หรือตั้งรหัสผ่านครั้งแรก?",
    forgotTitle: "ตั้งหรือรีเซ็ตรหัสผ่าน",
    forgotDescription:
      "กรอกอีเมลบริษัท @optima-training.com เพื่อรับลิงก์ตั้งรหัสผ่านแบบใช้ครั้งเดียวทางอีเมล",
    sendResetAction: "ส่งลิงก์ตั้งรหัสผ่าน",
    sendingReset: "กำลังส่งลิงก์…",
    backToSignIn: "กลับไปหน้าเข้าสู่ระบบ",
    unconfiguredNotice:
      "ระบบยืนยันตัวตนด้วยอีเมลและรหัสผ่านยังไม่ได้ตั้งค่า กรุณาติดต่อผู้ดูแลระบบเพื่อเชื่อมผู้ให้บริการก่อนเข้าใช้งาน",
    genericAuthError:
      "อีเมลหรือรหัสผ่านไม่ถูกต้อง หรือบัญชีนี้ยังไม่ได้รับสิทธิ์",
    rateLimitError:
      "มีการลองใช้งานหลายครั้งเกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
    serviceUnavailable:
      "บริการยืนยันตัวตนไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง",
    resetSent:
      "หากอีเมลนี้เปิดใช้งานอยู่ใน OPTIMA ระบบได้ส่งลิงก์ตั้งหรือรีเซ็ตรหัสผ่านแบบใช้ครั้งเดียวไปยังอีเมลของคุณแล้ว",
    missingFields: "กรุณากรอกอีเมลบริษัทและรหัสผ่าน",
    missingEmail: "กรุณากรอกอีเมลบริษัทของคุณ",
    help: "ไม่มีระบบสมัครสมาชิกเอง — ผู้ดูแลระบบ (Admin) ต้องเพิ่มอีเมลและกำหนดสิทธิ์ก่อนเข้าใช้งาน",
    internal: "สำหรับใช้งานภายในเท่านั้น",
  },
  en: {
    signInTitle: "Sign in",
    signInDescription:
      "Use your company email (@optima-training.com) and password.",
    emailLabel: "Company email",
    emailPlaceholder: "name@optima-training.com",
    passwordLabel: "Password",
    passwordPlaceholder: "Enter your password",
    signInAction: "Sign in",
    signingIn: "Signing in…",
    forgotLink: "Forgot password or first-time setup?",
    forgotTitle: "Set or reset password",
    forgotDescription:
      "Enter your @optima-training.com email to receive a one-time password setup or reset link.",
    sendResetAction: "Send reset link",
    sendingReset: "Sending link…",
    backToSignIn: "Back to sign in",
    unconfiguredNotice:
      "Email and password authentication is not configured yet. Contact your administrator to connect the identity provider before signing in.",
    genericAuthError:
      "Invalid email or password, or this account is not authorized.",
    rateLimitError:
      "Too many attempts. Please wait a few minutes and try again.",
    serviceUnavailable:
      "Authentication service is temporarily unavailable. Please try again.",
    resetSent:
      "If this company email is active in OPTIMA, a one-time password setup or reset link has been sent.",
    missingFields: "Enter your company email and password.",
    missingEmail: "Enter your company email address.",
    help: "Self-registration is disabled. An administrator must add your account and assign access first.",
    internal: "Internal use only",
  },
} as const;

function Tagline() {
  return (
    <p className="qs-tagline" lang="en">
      <span>
        Built on practice<span className="qs-full-stop">.</span>
      </span>{" "}
      <strong>
        Proven at work<span className="qs-full-stop">.</span>
      </strong>
    </p>
  );
}

export default function StudioLogin({
  providerConfigured = false,
}: {
  providerConfigured?: boolean;
}) {
  const [lang, setLang] = useState<keyof typeof copy>("th");
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const t = copy[lang];

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!providerConfigured || busy) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized || !password) {
      setError(t.missingFields);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized, password }),
      });
      if (response.ok) {
        try {
          await signInWithEmailAndPassword(getFirebaseAuthClient(), normalized, password);
        } catch {
          // Server session is already established; workspace handles fallback gracefully.
        }
        window.location.assign("/");
        return;
      }
      if (response.status === 429) {
        setError(t.rateLimitError);
        return;
      }
      if (response.status === 503) {
        setError(t.serviceUnavailable);
        return;
      }
      setError(t.genericAuthError);
    } catch {
      setError(t.serviceUnavailable);
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!providerConfigured || busy) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError(t.missingEmail);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized }),
      });
      if (response.status === 429) {
        setError(t.rateLimitError);
        return;
      }
      if (response.status === 503) {
        setError(t.serviceUnavailable);
        return;
      }
      setNotice(t.resetSent);
    } catch {
      setError(t.serviceUnavailable);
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
        <Tagline />
      </div>
      <section className="qs-form-panel" aria-labelledby="qs-sign-in-title">
        <div
          className="qs-language"
          role="group"
          aria-label={lang === "th" ? "ภาษาหน้าเข้าสู่ระบบ" : "Sign-in language"}
        >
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
            <h1 id="qs-sign-in-title">
              {mode === "signin" ? t.signInTitle : t.forgotTitle}
            </h1>
            <p className="qs-description">
              {mode === "signin" ? t.signInDescription : t.forgotDescription}
            </p>

            {!providerConfigured && (
              <p className="qs-status-notice" role="status">
                {t.unconfiguredNotice}
              </p>
            )}

            {mode === "signin" ? (
              <form key="signin" className="qs-auth-form" onSubmit={handleSignIn} noValidate>
                <div className="qs-field">
                  <label className="qs-local-label" htmlFor="qs-email-input">
                    {t.emailLabel}
                  </label>
                  <input
                    id="qs-email-input"
                    className="qs-local-input"
                    type="email"
                    autoComplete="username"
                    maxLength={254}
                    placeholder={t.emailPlaceholder}
                    value={email}
                    disabled={busy}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      if (error) setError("");
                    }}
                  />
                </div>
                <div className="qs-field">
                  <label className="qs-local-label" htmlFor="qs-password-input">
                    {t.passwordLabel}
                  </label>
                  <input
                    id="qs-password-input"
                    className="qs-local-input"
                    type="password"
                    autoComplete="current-password"
                    maxLength={256}
                    placeholder={t.passwordPlaceholder}
                    value={password}
                    disabled={busy}
                    onChange={(event) => {
                      setPassword(event.target.value);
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
                  disabled={!providerConfigured || busy}
                >
                  {busy ? t.signingIn : t.signInAction}
                </button>
                <button
                  type="button"
                  className="qs-local-toggle"
                  disabled={busy}
                  onClick={() => {
                    setMode("forgot");
                    setPassword("");
                    setError("");
                    setNotice("");
                  }}
                >
                  {t.forgotLink}
                </button>
              </form>
            ) : (
              <form
                key="forgot"
                className="qs-auth-form"
                onSubmit={handleForgotPassword}
                noValidate
              >
                <div className="qs-field">
                  <label className="qs-local-label" htmlFor="qs-reset-email-input">
                    {t.emailLabel}
                  </label>
                  <input
                    id="qs-reset-email-input"
                    className="qs-local-input"
                    type="email"
                    autoComplete="username"
                    maxLength={254}
                    placeholder={t.emailPlaceholder}
                    value={email}
                    disabled={busy}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      if (error) setError("");
                    }}
                  />
                </div>
                {error && (
                  <p className="qs-local-error" role="alert">
                    {error}
                  </p>
                )}
                {notice && (
                  <p className="qs-status-success" role="status">
                    {notice}
                  </p>
                )}
                <button
                  type="submit"
                  className="qs-sign-in-action"
                  disabled={!providerConfigured || busy}
                >
                  {busy ? t.sendingReset : t.sendResetAction}
                </button>
                <button
                  type="button"
                  className="qs-local-toggle"
                  disabled={busy}
                  onClick={() => {
                    setMode("signin");
                    setError("");
                    setNotice("");
                  }}
                >
                  {t.backToSignIn}
                </button>
              </form>
            )}

            <p className="qs-help">{t.help}</p>
          </div>
          <div className="qs-mobile-tagline">
            <Tagline />
          </div>
        </div>
        <footer className="qs-login-footer">
          <span lang="en">© 2027 OPTIMA Consulting Ltd.</span> · {t.internal}
        </footer>
      </section>
    </main>
  );
}
