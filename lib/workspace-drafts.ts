/** Client-only document identity. Never included in a saved document payload. */
export type DraftDocument = { id?: string; documentType: "QUOTATION" | "INVOICE" | "RECEIPT"; documentNo: string; relatedQuotationId: string; relatedInvoiceNo: string; historyVersion?: boolean };
export type DraftEntry<T extends DraftDocument> = { family: string; state: T };
export type DraftRegistry<T extends DraftDocument> = { activeKey: string; entries: Record<string, DraftEntry<T>> };

const identifier = () => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID is restricted to secure contexts; local HTTP previews still
  // provide getRandomValues. Keep draft identities cryptographically random.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2,"0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
};
const keyFor = (document: DraftDocument) => document.id ? `${document.documentType}:${document.id}` : `${document.documentType}:draft:${identifier()}`;
const familyFor = (document: DraftDocument, key: string) => document.documentType === "QUOTATION" ? document.id ? `quotation:${document.id}` : key : document.relatedQuotationId ? `quotation:${document.relatedQuotationId}` : key;

export function createDraftRegistry<T extends DraftDocument>(initial: T, previous: Partial<Record<T["documentType"], T>> = {}): DraftRegistry<T> {
  const entries: DraftRegistry<T>["entries"] = {};
  const initialKey = keyFor(initial);
  const initialFamily = familyFor(initial, initialKey);
  for (const draft of Object.values(previous) as T[]) {
    if (!draft || draft.documentType === initial.documentType && draft.id === initial.id) continue;
    const key = keyFor(draft);
    // Legacy unlinked tabs belong to the current workspace. Explicit references
    // always take precedence, so unrelated saved document families never merge.
    const family = draft.documentType === "QUOTATION" && draft.id || draft.relatedQuotationId ? familyFor(draft, key) : initialFamily;
    entries[key] = { family, state: draft };
  }
  entries[initialKey] = { family: initialFamily, state: initial };
  return { activeKey: initialKey, entries };
}

export function rememberDraft<T extends DraftDocument>(registry: DraftRegistry<T>, state: T) {
  if (state.historyVersion) return;
  const oldKey = registry.activeKey;
  const previous = registry.entries[oldKey];
  const key = state.id ? `${state.documentType}:${state.id}` : oldKey;
  let family = previous?.family ?? familyFor(state, key);
  if (state.documentType === "QUOTATION" && state.id || state.relatedQuotationId) {
    const nextFamily = familyFor(state, key);
    if (state.documentType === "QUOTATION" && nextFamily !== family) {
      for (const entry of Object.values(registry.entries)) if (entry.family === family) entry.family = nextFamily;
    }
    family = nextFamily;
  }
  if (key !== oldKey) delete registry.entries[oldKey];
  registry.activeKey = key;
  registry.entries[key] = { family, state };
}

export function activateDraft<T extends DraftDocument>(registry: DraftRegistry<T>, state: T, family?: string) {
  const key = keyFor(state);
  const existing = registry.entries[key];
  registry.activeKey = key;
  registry.entries[key] = { family: family ?? existing?.family ?? familyFor(state, key), state };
}

export function findFamilyDraft<T extends DraftDocument>(registry: DraftRegistry<T>, type: T["documentType"], source: T): { key: string; state: T } | null {
  const family = registry.entries[registry.activeKey]?.family;
  const candidates = Object.entries(registry.entries).filter(([, entry]) => entry.state.documentType === type);
  const match = candidates.reverse().find(([, entry]) => {
    if (type === "QUOTATION" && source.relatedQuotationId) return entry.state.id === source.relatedQuotationId;
    if (type === "INVOICE" && source.documentType === "RECEIPT" && source.relatedInvoiceNo) return entry.state.documentNo === source.relatedInvoiceNo.trim();
    if (type === "RECEIPT" && source.documentType === "INVOICE" && source.id) return entry.state.relatedInvoiceNo.trim() === source.documentNo;
    if (entry.family !== family) return false;
    return true;
  });
  return match ? { key: match[0], state: match[1].state } : null;
}
