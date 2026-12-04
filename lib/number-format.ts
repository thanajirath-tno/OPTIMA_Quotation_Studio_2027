export function formatInputNumber(value: number, minimumFractionDigits = 0, maximumFractionDigits = 12) {
  if (!Number.isFinite(value)) return "0";
  return new Intl.NumberFormat("en-US", {
    useGrouping: true,
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(value);
}

export function formatNumberDraft(value: string) {
  const [integerPart = "", decimalPart] = value.split(".");
  const normalizedInteger = (integerPart.replace(/^0+(?=\d)/, "") || "0")
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decimalPart === undefined ? normalizedInteger : `${normalizedInteger}.${decimalPart}`;
}

export function boundedNumber(value: number, min?: number, max?: number) {
  const finite = Number.isFinite(value) ? value : 0;
  return Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, finite));
}
