import { recordedBeforeVatMinor, type FinancialRecord } from "./reconciliation";

// A reference is evidence of the saved version used, not a live link whose
// historical identity changes when the source is amended. Financial totals on
// the child remain independent and are never copied from this snapshot.
export type ReferenceSnapshot = {
  sourceId: string; sourceRevision: number; sourceDocumentNo: string;
  sourceType: string; sourceStatus: string; issueDate: string;
  clientCompany: string; currency: string; totalMinor: number;
  beforeVatMinor: number; capturedAt: string;
};
export type ReferenceSnapshots = { quotation?: ReferenceSnapshot; invoice?: ReferenceSnapshot };
export function captureReference(row: FinancialRecord & {revision:number;issueDate:string;clientCompany:string;currency:string}, now:string): ReferenceSnapshot {
  return {sourceId:row.id,sourceRevision:row.revision,sourceDocumentNo:row.documentNo,sourceType:row.documentType,sourceStatus:row.status,issueDate:row.issueDate,clientCompany:row.clientCompany,currency:row.currency,totalMinor:row.totalMinor,beforeVatMinor:recordedBeforeVatMinor(row),capturedAt:now};
}
