import { chatGPTSignOutPath, getSessionAuthResult } from "./chatgpt-auth";
import Workspace from "./workspace";
import SiteGate from "./site-gate";
import StudioLogin from "./studio-login";
import { accessRole, isSuperAdminEmail } from "../lib/authorization";
import { isPasswordAuthConfigured } from "../lib/auth-provider";
import { getSessionFirebaseIdToken } from "../lib/auth-session";
import {
  isFirestoreRecordStoreEnabled,
  runWithFirestoreToken,
} from "../lib/firestore-context";
import { storageReady } from "../db";
import { withStartupDeadline } from "../lib/startup";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const auth = await getSessionAuthResult();
  return {
    title:
      auth.status === "authenticated"
        ? "OPTIMA Quotation Studio"
        : "Sign in · OPTIMA Quotation Studio",
  };
}

export default async function Home(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await getSessionAuthResult();
  if (auth.status === "unauthenticated") {
    const resolvedParams = props?.searchParams ? await props.searchParams : undefined;
    const rawReset = resolvedParams?.passwordReset;
    const passwordResetDone =
      rawReset === "1" || (Array.isArray(rawReset) && rawReset[0] === "1");
    return (
      <StudioLogin
        providerConfigured={isPasswordAuthConfigured()}
        passwordResetDone={passwordResetDone}
      />
    );
  }

  if (auth.status === "revoked_by_admin") {
    return (
      <SiteGate
        title="บัญชีนี้ถูกระงับสิทธิ์การใช้งาน"
        message={`บัญชี ${auth.user.email} ถูกปิดใช้งานหรือเพิกถอนสิทธิ์ กรุณาติดต่อผู้ดูแลระบบ`}
        english="This account has been disabled or revoked. Sign out to switch accounts."
        href={chatGPTSignOutPath("/")}
        action="ออกจากระบบ / Sign out"
      />
    );
  }

  const user = auth.user;
  const firebaseIdToken = await getSessionFirebaseIdToken(auth.session);
  if (isFirestoreRecordStoreEnabled() && !firebaseIdToken) {
    return (
      <StudioLogin
        providerConfigured={isPasswordAuthConfigured()}
        sessionExpired
      />
    );
  }

  let ready = false;
  let role: "ADMIN" | "USER" | null = null;
  try {
    // Check the verified manifest only at startup. Full collection checks belong
    // to storage-status and each record read, not to the first visible page.
    [ready, role] = await withStartupDeadline(
      runWithFirestoreToken(firebaseIdToken, () =>
        Promise.all([storageReady(), accessRole(user, firebaseIdToken)]),
      ),
    );
  } catch (error) {
    console.error("OPTIMA_STARTUP_UNAVAILABLE", error);
    return (
      <SiteGate
        title="ยังเปิดระบบไม่ได้"
        message="การเชื่อมต่อข้อมูลขัดข้อง กรุณาลองใหม่ ข้อมูลเดิมไม่ได้ถูกล้าง"
        english="Record storage is temporarily unavailable. Retry or contact your administrator."
        href="/"
        action="ลองใหม่ / Retry"
      />
    );
  }
  if (!ready) {
    return (
      <SiteGate
        title="ระบบจัดเก็บข้อมูลยังไม่พร้อม"
        message="พักการบันทึกเพื่อปกป้องเอกสารเดิม กรุณาลองใหม่หรือติดต่อผู้ดูแล"
        english="Record storage is not ready. Existing records are protected; saves are paused."
        href="/"
        action="ลองใหม่ / Retry"
      />
    );
  }
  if (!role) {
    return (
      <SiteGate
        title="อีเมลนี้ยังไม่ได้รับสิทธิ์"
        message={`กรุณาติดต่อ Admin เพื่อเพิ่มสิทธิ์ให้ ${user.email}`}
        english="This email is not authorized. Sign out to use another approved account."
        href={chatGPTSignOutPath("/")}
        action="ออกจากระบบ / Sign out"
      />
    );
  }
  return (
    <Workspace
      user={{ displayName: user.displayName, email: user.email }}
      role={role}
      isSuperAdmin={isSuperAdminEmail(user.email)}
      signOutPath={chatGPTSignOutPath("/")}
    />
  );
}
