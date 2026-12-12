"use client";

import { useState } from "react";
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
} from "firebase/auth";
import { getFirebaseAuthClient } from "../lib/firebase-client";

const copy = {
  th: {
    signInTitle: "เข้าสู่ระบบ",
    signInDescription:
      "เข้าสู่ระบบด้วยบัญชี Google / Gmail ของบริษัท (@optima-training.com)",
    googleSignInAction: "เข้าสู่ระบบด้วย Google (Gmail)",
    googleSigningIn: "กำลังเชื่อมต่อ Google…",
    unconfiguredNotice:
      "ระบบยืนยันตัวตนยังไม่ได้ตั้งค่า กรุณาติดต่อผู้ดูแลระบบเพื่อเชื่อมผู้ให้บริการก่อนเข้าใช้งาน",
    sessionExpiredNotice:
      "เซสชันหมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้งเพื่อเชื่อมต่อข้อมูลอย่างปลอดภัย",
    googleDomainError:
      "กรุณาเลือกบัญชี Google ของบริษัท (@optima-training.com) เท่านั้น",
    googleNotAuthorizedError:
      "อีเมลบริษัทนี้ยังไม่ได้รับสิทธิ์หรือถูกปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ",
    googlePopupBlockedError:
      "เบราว์เซอร์บล็อกหน้าต่างเข้าสู่ระบบ Google กรุณาอนุญาตป๊อปอัปหรือเปิดแอปในแท็บใหม่แล้วลองอีกครั้ง",
    googleFailedError:
      "ไม่สามารถเข้าสู่ระบบด้วย Google ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
    originError:
      "ไม่สามารถยืนยันโดเมนของหน้าต่างนี้ได้ กรุณารีเฟรชหน้าเว็บหรือเปิดแอปในแท็บใหม่แล้วลองอีกครั้ง",
    cookieBlockedError:
      "ยืนยันตัวตนสำเร็จแล้ว แต่เบราว์เซอร์บล็อกคุกกี้ในกรอบแสดงผลนี้ กรุณาเปิดแอปในแท็บใหม่เพื่อเข้าสู่ระบบ",
    openInNewTab: "เปิดในแท็บใหม่",
    rateLimitError:
      "มีการลองใช้งานหลายครั้งเกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
    serviceUnavailable:
      "บริการยืนยันตัวตนไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง",
    help: "ไม่มีระบบสมัครสมาชิกเอง — ผู้ดูแลระบบ (Admin) ต้องเพิ่มอีเมลและกำหนดสิทธิ์ก่อนเข้าใช้งาน",
    internal: "สำหรับใช้งานภายในเท่านั้น",
  },
  en: {
    signInTitle: "Sign in",
    signInDescription:
      "Sign in with your company Google / Gmail account (@optima-training.com).",
    googleSignInAction: "Sign in with Google (Gmail)",
    googleSigningIn: "Connecting to Google…",
    unconfiguredNotice:
      "Authentication is not configured yet. Contact your administrator to connect the identity provider before signing in.",
    sessionExpiredNotice:
      "Your session has expired. Please sign in again to reconnect to Cloud Firestore.",
    googleDomainError:
      "Please choose your company Google account (@optima-training.com).",
    googleNotAuthorizedError:
      "This company email is not authorized or has been disabled. Contact your administrator.",
    googlePopupBlockedError:
      "Your browser blocked the Google sign-in popup. Allow popups or open the app in a new tab and try again.",
    googleFailedError:
      "Could not complete Google sign-in right now. Please try again.",
    originError:
      "Could not verify the current window origin. Please refresh or open the app in a new tab and try again.",
    cookieBlockedError:
      "Authentication succeeded, but your browser blocked session cookies inside this embedded frame. Open the app in a new tab to sign in.",
    openInNewTab: "Open in new tab",
    rateLimitError:
      "Too many attempts. Please wait a few minutes and try again.",
    serviceUnavailable:
      "Authentication service is temporarily unavailable. Please try again.",
    help: "Self-registration is disabled. An administrator must add your account and assign access first.",
    internal: "Internal use only",
  },
} as const;

function GoogleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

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
  sessionExpired = false,
}: {
  providerConfigured?: boolean;
  passwordResetDone?: boolean;
  sessionExpired?: boolean;
}) {
  const [lang, setLang] = useState<keyof typeof copy>("th");
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState("");
  const [cookieBlockedUrl, setCookieBlockedUrl] = useState("");
  const t = copy[lang];

  async function verifySessionAndNavigate(): Promise<boolean> {
    try {
      const verifySession = await fetch("/api/auth/session", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!verifySession.ok) {
        setError(t.cookieBlockedError);
        setCookieBlockedUrl(window.location.href);
        return false;
      }
    } catch {
      // Fall through to normal reload if check fails transiently.
    }
    window.location.assign("/");
    return true;
  }

  async function handleGoogleSignIn() {
    if (!providerConfigured || googleBusy) return;
    setGoogleBusy(true);
    setError("");
    setCookieBlockedUrl("");
    try {
      const auth = getFirebaseAuthClient();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        hd: "optima-training.com",
        prompt: "select_account",
      });
      const credential = await signInWithPopup(auth, provider);
      const idToken = await credential.user.getIdToken(true);
      const refreshToken =
        typeof credential.user.refreshToken === "string"
          ? credential.user.refreshToken
          : undefined;

      const response = await fetch("/api/auth/google", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken, refreshToken }),
      });

      if (response.ok) {
        await verifySessionAndNavigate();
        return;
      }

      const data = (await response.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
      };

      if (
        data.code === "CORPORATE_DOMAIN_REQUIRED" ||
        data.code === "NOT_ENROLLED" ||
        data.code === "DISABLED" ||
        data.code === "ACCOUNT_REVOKED"
      ) {
        await firebaseSignOut(auth).catch(() => {});
      }

      if (data.code === "CORPORATE_DOMAIN_REQUIRED") {
        setError(t.googleDomainError);
        return;
      }
      if (
        data.code === "NOT_ENROLLED" ||
        data.code === "DISABLED" ||
        data.code === "ACCOUNT_REVOKED"
      ) {
        setError(t.googleNotAuthorizedError);
        return;
      }
      if (response.status === 403 && data.code === "ORIGIN_MISMATCH") {
        setError(t.originError);
        return;
      }
      if (response.status === 429) {
        setError(t.rateLimitError);
        return;
      }
      if (response.status >= 500) {
        setError(t.serviceUnavailable);
        return;
      }
      setError(t.googleFailedError);
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        return;
      }
      if (code === "auth/popup-blocked") {
        setError(t.googlePopupBlockedError);
        setCookieBlockedUrl(window.location.href);
        return;
      }
      setError(t.googleFailedError);
    } finally {
      setGoogleBusy(false);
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
            <h1 id="qs-sign-in-title">{t.signInTitle}</h1>
            <p className="qs-description">{t.signInDescription}</p>

            {!providerConfigured && (
              <p className="qs-status-notice" role="status">
                {t.unconfiguredNotice}
              </p>
            )}

            {sessionExpired && (
              <p className="qs-status-notice mb-4" role="status">
                {t.sessionExpiredNotice}
              </p>
            )}

            <div className="flex flex-col gap-4">
              <button
                type="button"
                data-testid="google-signin-button"
                className="flex h-12 w-full items-center justify-center gap-3 rounded-lg border border-[#CBD5E8] bg-white px-5 text-base font-semibold text-[#1B2438] shadow-xs transition hover:border-[#1F4397] hover:bg-[#F5F8FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F4397] disabled:cursor-not-allowed disabled:opacity-60"
                disabled={!providerConfigured || googleBusy}
                onClick={handleGoogleSignIn}
              >
                <GoogleIcon />
                <span>{googleBusy ? t.googleSigningIn : t.googleSignInAction}</span>
              </button>

              {error && (
                <p className="qs-local-error" role="alert">
                  {error}
                </p>
              )}

              {cookieBlockedUrl && (
                <a
                  className="qs-local-submit flex items-center justify-center no-underline"
                  href={cookieBlockedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.openInNewTab}
                </a>
              )}
            </div>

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
