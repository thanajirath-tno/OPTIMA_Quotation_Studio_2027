"use client";

import { FormEvent, useState } from "react";

const copy = {
  th: {
    title: "โหมดทดสอบระบบ (Preview)",
    description: "ข้ามการเข้าสู่ระบบด้วยอีเมล OTP ชั่วคราว เพื่อเข้าทดสอบหน้าหลักของ OPTIMA Quotation Studio ได้ทันที",
    action: "เข้าสู่ระบบเป็น Local Admin",
    localToggle: "สลับอีเมลทดสอบ (ไม่บังคับ)",
    localEmailLabel: "อีเมลทดสอบ (USER / ยังไม่ได้รับสิทธิ์)",
    localEmailPlaceholder: "staff@optima-training.com",
    localEmailAction: "เข้าสู่ระบบด้วยอีเมลนี้",
    localEmailError: "กรุณากรอกรูปแบบอีเมลให้ถูกต้อง",
    help: "ระบบเข้าสู่ระบบด้วยอีเมลบริษัท @optima-training.com + OTP จะเชื่อมต่อเมื่อพร้อม",
    internal: "สำหรับใช้งานภายในเท่านั้น",
  },
  en: {
    title: "Preview Test Mode",
    description: "Email OTP sign-in is temporarily bypassed so you can enter and test OPTIMA Quotation Studio immediately.",
    action: "Continue as Local Admin",
    localToggle: "Test another email (optional)",
    localEmailLabel: "Test email (USER / unenrolled)",
    localEmailPlaceholder: "staff@optima-training.com",
    localEmailAction: "Sign in with this email",
    localEmailError: "Enter a valid email address.",
    help: "Corporate email (@optima-training.com) + OTP sign-in will be connected next.",
    internal: "Internal use only",
  },
} as const;

function Tagline() {
  return (
    <p className="qs-tagline" lang="en">
      <span>Built on practice<span className="qs-full-stop">.</span></span>{" "}
      <strong>Proven at work<span className="qs-full-stop">.</span></strong>
    </p>
  );
}

export default function StudioLogin({
  signInPath = "/signin-with-chatgpt?return_to=%2F",
  localMode = true,
}: {
  signInPath?: string;
  localMode?: boolean;
}) {
  const [lang, setLang] = useState<keyof typeof copy>("th");
  const [showEmailSwitcher, setShowEmailSwitcher] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const t = copy[lang];

  function handleLocalEmailSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = testEmail.trim().toLowerCase();
    if (!normalized || normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setEmailError(t.localEmailError);
      return;
    }
    setEmailError("");
    const separator = signInPath.includes("?") ? "&" : "?";
    window.location.assign(`${signInPath}${separator}email=${encodeURIComponent(normalized)}`);
  }

  return (
    <main className="qs-login" lang={lang}>
      <div className="qs-brand-panel">
        <img className="qs-stacked-logo" src="/assets/quotation-studio/login-stacked.webp" alt="OPTIMA Quotation Studio" width={1440} height={1184} />
        <Tagline />
      </div>
      <section className="qs-form-panel" aria-labelledby="qs-sign-in-title">
        <div className="qs-language" role="group" aria-label={lang === "th" ? "ภาษาหน้าเข้าสู่ระบบ" : "Sign-in language"}>
          <button type="button" lang="th" aria-pressed={lang === "th"} onClick={() => setLang("th")}>ภาษาไทย</button>
          <span aria-hidden="true">/</span>
          <button type="button" lang="en" aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
        </div>
        <div className="qs-sign-in">
          <img className="qs-mobile-logo" src="/assets/quotation-studio/app-header.webp" alt="OPTIMA Quotation Studio" width={1352} height={336} />
          <div className="qs-sign-in-card">
            <h1 id="qs-sign-in-title">{t.title}</h1>
            <p className="qs-description">{t.description}</p>
            <a
              className="qs-sign-in-action"
              href={signInPath}
              target="_top"
              onClick={(event) => {
                if (typeof window !== "undefined" && window.self !== window.top) {
                  event.preventDefault();
                  window.location.assign(signInPath);
                }
              }}
            >
              {t.action}
            </a>
            {localMode && (
              <div className="qs-local-switcher">
                <button
                  type="button"
                  className="qs-local-toggle"
                  aria-expanded={showEmailSwitcher}
                  onClick={() => setShowEmailSwitcher((open) => !open)}
                >
                  {t.localToggle}
                </button>
                {showEmailSwitcher && (
                  <form className="qs-local-form" onSubmit={handleLocalEmailSignIn} noValidate>
                    <label className="qs-local-label" htmlFor="qs-local-email-input">{t.localEmailLabel}</label>
                    <input
                      id="qs-local-email-input"
                      className="qs-local-input"
                      type="email"
                      autoComplete="email"
                      placeholder={t.localEmailPlaceholder}
                      value={testEmail}
                      onChange={(event) => {
                        setTestEmail(event.target.value);
                        if (emailError) setEmailError("");
                      }}
                    />
                    {emailError && <p className="qs-local-error" role="alert">{emailError}</p>}
                    <button type="submit" className="qs-local-submit">{t.localEmailAction}</button>
                  </form>
                )}
              </div>
            )}
            <p className="qs-help">{t.help}</p>
          </div>
          <div className="qs-mobile-tagline"><Tagline /></div>
        </div>
        <footer className="qs-login-footer"><span lang="en">© 2027 OPTIMA Consulting Ltd.</span> · {t.internal}</footer>
      </section>
    </main>
  );
}
