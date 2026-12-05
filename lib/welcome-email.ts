import nodemailer from "nodemailer";

export interface WelcomeEmailInput {
  recipientEmail: string;
  role: "ADMIN" | "USER";
  setupUrl: string;
  invitedByEmail: string;
  expiresHours?: number;
}

export interface RenderedWelcomeEmail {
  subject: string;
  html: string;
  text: string;
}

export interface MailProviderStatus {
  configured: boolean;
  provider: "resend" | "smtp" | "none";
  fromAddress: string;
}

export interface SendWelcomeEmailResult {
  sent: boolean;
  provider: "resend" | "smtp" | "none";
  messageId?: string;
  error?: string;
  rendered: RenderedWelcomeEmail;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHttpUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Fall through to safe blank anchor.
  }
  return "https://optima-training.com";
}

export function getMailProviderStatus(): MailProviderStatus {
  const resendKey = (process.env.RESEND_API_KEY ?? "").trim();
  const smtpHost = (process.env.SMTP_HOST ?? "").trim();
  const smtpUser = (process.env.SMTP_USER ?? "").trim();
  const fromAddress =
    (process.env.OPTIMA_MAIL_FROM ?? "").trim() ||
    (smtpUser ? `OPTIMA Quotation Studio <${smtpUser}>` : "OPTIMA Quotation Studio <noreply@optima-training.com>");

  if (resendKey) {
    return { configured: true, provider: "resend", fromAddress };
  }
  if (smtpHost) {
    return { configured: true, provider: "smtp", fromAddress };
  }
  return { configured: false, provider: "none", fromAddress };
}

export function renderBilingualWelcomeEmail(input: WelcomeEmailInput): RenderedWelcomeEmail {
  const safeEmail = escapeHtml(input.recipientEmail);
  const safeInviter = escapeHtml(input.invitedByEmail);
  const safeUrl = sanitizeHttpUrl(input.setupUrl);
  const safeUrlHtml = escapeHtml(safeUrl);
  const expiresHours = Math.max(1, Math.min(72, input.expiresHours ?? 24));
  const roleTh =
    input.role === "ADMIN"
      ? "ผู้ดูแลระบบ (ADMIN)"
      : "ผู้ใช้งานทั่วไป (USER)";
  const roleEn =
    input.role === "ADMIN" ? "Administrator (ADMIN)" : "Standard User (USER)";

  const subject =
    "ยินดีต้อนรับสู่ OPTIMA Quotation Studio — ตั้งรหัสผ่านเพื่อเริ่มใช้งาน | Welcome to OPTIMA Quotation Studio";

  const text = [
    "OPTIMA Quotation Studio — การเปิดสิทธิ์บัญชีใหม่ / New Account Invitation",
    "================================================================",
    "",
    "สวัสดีครับ/ค่ะ,",
    "",
    `บัญชีบริษัทของคุณ (${input.recipientEmail}) ได้รับการเพิ่มเข้าสู่ระบบ OPTIMA Quotation Studio แล้ว`,
    `สิทธิ์การใช้งาน: ${roleTh}`,
    `ดำเนินการโดย: ${input.invitedByEmail}`,
    "",
    "กรุณาคลิกลิงก์ด้านล่างเพื่อตั้งรหัสผ่านส่วนตัวของคุณ (ลิงก์แบบใช้ครั้งเดียว มีอายุ " +
      expiresHours +
      " ชั่วโมง):",
    safeUrl,
    "",
    "----------------------------------------------------------------",
    "",
    "Hello,",
    "",
    `Your company account (${input.recipientEmail}) has been added to OPTIMA Quotation Studio.`,
    `Assigned role: ${roleEn}`,
    `Added by: ${input.invitedByEmail}`,
    "",
    `Use the one-time link below to create your password (valid for ${expiresHours} hours):`,
    safeUrl,
    "",
    "----------------------------------------------------------------",
    "หากคุณไม่ได้คาดหวังอีเมลนี้ กรุณาติดต่อผู้ดูแลระบบของ OPTIMA Consulting Ltd.",
    "If you did not expect this invitation, please contact your OPTIMA Consulting Ltd. administrator.",
    "",
    "OPTIMA Consulting Ltd. · Built on practice. Proven at work.",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans Thai',Helvetica,Arial,sans-serif;color:#1e2d4d;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f4f6fa;">
    บัญชีของคุณพร้อมใช้งานบน OPTIMA Quotation Studio แล้ว กรุณาตั้งรหัสผ่านภายใน ${expiresHours} ชั่วโมง · Your OPTIMA Quotation Studio account is ready.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f6fa;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #dce2ec;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="height:4px;background-color:#1f3864;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #eef1f6;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="font-size:18px;font-weight:700;letter-spacing:0.06em;color:#1f3864;">
                    OPTIMA <span style="font-weight:500;letter-spacing:0.01em;color:#5d6b85;">Quotation Studio</span>
                  </td>
                  <td align="right" style="font-size:12px;color:#6b7892;">
                    Internal Access
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 12px 32px;">
              <h1 style="margin:0 0 10px 0;font-size:20px;line-height:1.35;font-weight:700;color:#1f3864;">
                ยินดีต้อนรับสู่ OPTIMA Quotation Studio
              </h1>
              <p style="margin:0 0 18px 0;font-size:14.5px;line-height:1.65;color:#33415c;">
                บัญชีบริษัทของคุณได้รับการเพิ่มเข้าสู่ระบบเรียบร้อยแล้ว กรุณาตั้งรหัสผ่านส่วนตัวเพื่อเริ่มสร้างและจัดการใบเสนอราคา ใบแจ้งหนี้ และใบเสร็จรับเงินของบริษัท
              </p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f7f9fc;border:1px solid #e2e8f2;border-radius:8px;margin-bottom:22px;">
                <tr>
                  <td style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:13.5px;line-height:1.6;">
                      <tr>
                        <td style="color:#62708a;padding:2px 0;width:38%;">บัญชีบริษัท / Account</td>
                        <td style="color:#1f3864;font-weight:600;padding:2px 0;">${safeEmail}</td>
                      </tr>
                      <tr>
                        <td style="color:#62708a;padding:2px 0;">สิทธิ์การใช้งาน / Role</td>
                        <td style="color:#1f3864;font-weight:600;padding:2px 0;">${escapeHtml(roleTh)}</td>
                      </tr>
                      <tr>
                        <td style="color:#62708a;padding:2px 0;">อายุลิงก์ / Link validity</td>
                        <td style="color:#1f3864;padding:2px 0;">${expiresHours} ชั่วโมง (ใช้ได้ครั้งเดียว) · ${expiresHours} hours (one-time use)</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;">
                <tr>
                  <td align="center" bgcolor="#d41c58" style="border-radius:8px;">
                    <a href="${safeUrlHtml}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:14.5px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">
                      ตั้งรหัสผ่านเพื่อเริ่มใช้งาน &nbsp;/&nbsp; Set Your Password
                    </a>
                  </td>
                </tr>
              </table>
              <hr style="border:none;border-top:1px solid #e7ecf4;margin:20px 0;" />
              <h2 style="margin:0 0 8px 0;font-size:16px;line-height:1.4;font-weight:700;color:#1f3864;">
                Welcome to OPTIMA Quotation Studio
              </h2>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.65;color:#42526e;">
                Your company account (<strong>${safeEmail}</strong>) has been activated with <strong>${escapeHtml(roleEn)}</strong> access by ${safeInviter}. Click the button above to choose your personal password and sign in. For your security, this link works once and expires in ${expiresHours} hours.
              </p>
              <p style="margin:0 0 6px 0;font-size:12.5px;line-height:1.5;color:#62708a;">
                หากปุ่มด้านบนไม่ทำงาน กรุณาคัดลอกลิงก์นี้ไปวางในเบราว์เซอร์ / If the button does not open, copy and paste this URL into your browser:
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;color:#1f4397;">
                <a href="${safeUrlHtml}" target="_blank" rel="noopener noreferrer" style="color:#1f4397;text-decoration:underline;">${safeUrlHtml}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px 24px 32px;background-color:#fafbfe;border-top:1px solid #eef1f6;font-size:12px;line-height:1.6;color:#6b7892;">
              <div>หากคุณไม่ได้ขอรับสิทธิ์นี้ กรุณาติดต่อผู้ดูแลระบบของ OPTIMA Consulting Ltd.</div>
              <div>If you did not expect this message, please contact your OPTIMA Consulting Ltd. administrator.</div>
              <div style="margin-top:8px;color:#8894ab;">© 2027 OPTIMA Consulting Ltd. · Built on practice. Proven at work.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

export async function sendWelcomeInviteEmail(
  input: WelcomeEmailInput,
): Promise<SendWelcomeEmailResult> {
  const rendered = renderBilingualWelcomeEmail(input);
  const status = getMailProviderStatus();
  const replyTo = (process.env.OPTIMA_MAIL_REPLY_TO ?? "").trim() || input.invitedByEmail;

  if (!status.configured) {
    return {
      sent: false,
      provider: "none",
      error: "MAIL_PROVIDER_NOT_CONFIGURED",
      rendered,
    };
  }

  if (status.provider === "resend") {
    const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          from: status.fromAddress,
          to: [input.recipientEmail],
          reply_to: replyTo,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          headers: {
            "X-Auto-Response-Suppress": "OOF, AutoReply",
          },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      const data = (await response.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!response.ok) {
        return {
          sent: false,
          provider: "resend",
          error: data.message || `RESEND_HTTP_${response.status}`,
          rendered,
        };
      }
      return {
        sent: true,
        provider: "resend",
        messageId: data.id,
        rendered,
      };
    } catch (error) {
      return {
        sent: false,
        provider: "resend",
        error: error instanceof Error ? error.message : "RESEND_REQUEST_FAILED",
        rendered,
      };
    }
  }

  // SMTP transport via nodemailer
  const host = (process.env.SMTP_HOST ?? "").trim();
  const port = Number.parseInt((process.env.SMTP_PORT ?? "587").trim(), 10) || 587;
  const secureEnv = (process.env.SMTP_SECURE ?? "").trim().toLowerCase();
  const secure = secureEnv ? secureEnv === "true" : port === 465;
  const user = (process.env.SMTP_USER ?? "").trim();
  const pass = (process.env.SMTP_PASS ?? "").trim();

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
    const info = await transporter.sendMail({
      from: status.fromAddress,
      to: input.recipientEmail,
      replyTo,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      headers: {
        "X-Auto-Response-Suppress": "OOF, AutoReply",
      },
    });
    return {
      sent: true,
      provider: "smtp",
      messageId: info.messageId,
      rendered,
    };
  } catch (error) {
    return {
      sent: false,
      provider: "smtp",
      error: error instanceof Error ? error.message : "SMTP_SEND_FAILED",
      rendered,
    };
  }
}
