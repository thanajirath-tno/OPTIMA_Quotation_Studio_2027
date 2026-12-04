import { chatGPTSignInPath, chatGPTSignOutPath, getChatGPTUser } from "./chatgpt-auth";
import Workspace from "./workspace";
import SiteGate from "./site-gate";
import StudioLogin from "./studio-login";
import { accessRole } from "../lib/authorization";
import { storageReady } from "../db";
import { withStartupDeadline } from "../lib/startup";
export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: await getChatGPTUser() ? "OPTIMA Quotation Studio" : "Sign in · OPTIMA Quotation Studio" };
}
export default async function Home() {
  const user = await getChatGPTUser();
  if (!user) return <StudioLogin signInPath={chatGPTSignInPath("/")} localMode={!process.env.OPTIMA_IAP_AUDIENCE} />;
  let ready = false;
  let role: "ADMIN" | "USER" | null = null;
  try {
    // Check the verified manifest only at startup. Full collection checks belong
    // to storage-status and each record read, not to the first visible page.
    [ready, role] = await withStartupDeadline(Promise.all([storageReady(), accessRole(user)]));
  } catch (error) {
    console.error("OPTIMA_STARTUP_UNAVAILABLE", error);
    return <SiteGate title="ยังเปิดระบบไม่ได้" message="การเชื่อมต่อข้อมูลขัดข้อง กรุณาลองใหม่ ข้อมูลเดิมไม่ได้ถูกล้าง" english="Record storage is temporarily unavailable. Retry or contact your administrator." href="/" action="ลองใหม่ / Retry"/>;
  }
  if (!ready) return <SiteGate title="ระบบจัดเก็บข้อมูลยังไม่พร้อม" message="พักการบันทึกเพื่อปกป้องเอกสารเดิม กรุณาลองใหม่หรือติดต่อผู้ดูแล" english="Record storage is not ready. Existing records are protected; saves are paused." href="/" action="ลองใหม่ / Retry"/>;
  if (!role) return <SiteGate title="อีเมลนี้ยังไม่ได้รับสิทธิ์" message={`กรุณาติดต่อ Admin เพื่อเพิ่มสิทธิ์ให้ ${user.email}`} english="This email is not authorized. Sign out to use another approved account." href={chatGPTSignOutPath("/")} action="ออกจากระบบ / Sign out"/>;
  return <Workspace user={{displayName:user.displayName,email:user.email}} role={role} signOutPath={chatGPTSignOutPath("/")}/>;
}
