import ResetPasswordClient from "./reset-password-client";
import { isPasswordAuthConfigured } from "../../lib/auth-provider";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Set or reset password · OPTIMA Quotation Studio",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ oobCode?: string }>;
}) {
  const params = await searchParams;
  const oobCode = typeof params.oobCode === "string" ? params.oobCode.trim() : "";
  return (
    <ResetPasswordClient
      oobCode={oobCode}
      providerConfigured={isPasswordAuthConfigured()}
    />
  );
}
