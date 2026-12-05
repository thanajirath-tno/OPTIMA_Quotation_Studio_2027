import { requireApiAdmin } from "../../../../lib/authorization";
import { generateItBriefPdf } from "../../../../lib/it-brief-pdf";

export const dynamic = "force-dynamic";

const FILENAME = "OPTIMA-Quotation-Studio-IT-Security-PDPA-Brief.pdf";

export async function GET(request: Request) {
  const auth = await requireApiAdmin(request);
  if (!auth.ok) return auth.response;

  const pdfBytes = await generateItBriefPdf();
  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${FILENAME}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
