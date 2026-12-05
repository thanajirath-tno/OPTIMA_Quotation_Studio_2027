import ResetPasswordClient from "./reset-password-client";
import { isPasswordAuthConfigured } from "../../lib/auth-provider";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Set or reset password · OPTIMA Quotation Studio",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ oobCode?: string; setupToken?: string }>;
}) {
  const params = await searchParams;
  const oobCode = typeof params.oobCode === "string" ? params.oobCode.trim() : "";
  const setupToken =
    typeof params.setupToken === "string" ? params.setupToken.trim() : "";
  return (
    <ResetPasswordClient
      oobCode={oobCode}
      setupToken={setupToken}
      providerConfigured={isPasswordAuthConfigured()}
    />
  );
}
