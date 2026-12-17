export type QuoteItem = { service: string; quantity: number; unit_price: number; discount: number; tax: number };
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Discount is an amount per line; tax is a percentage of the discounted line. */
export function quoteTotals(items: QuoteItem[]) {
  let subtotal = 0, discount_total = 0, tax_total = 0;
  if (items.length < 1 || items.length > 100) throw new Error("Add between 1 and 100 service items");
  for (const item of items) {
    const { quantity, unit_price, discount, tax } = item;
    if (!item.service.trim() || ![quantity, unit_price, discount, tax].every(Number.isFinite) || quantity <= 0 || quantity > 1_000_000 || unit_price < 0 || unit_price > 1_000_000_000 || discount < 0 || tax < 0 || tax > 100) throw new Error("Check the service name, quantity and pricing");
    const gross = money(quantity * unit_price), deduction = money(discount);
    if (deduction > gross) throw new Error("Discount cannot exceed the item amount");
    subtotal += gross;
    discount_total += deduction;
    tax_total += money((gross - deduction) * tax / 100);
  }
  return { subtotal: money(subtotal), discount_total: money(discount_total), tax_total: money(tax_total), total: money(subtotal - discount_total + tax_total) };
}

export function effectiveQuoteStatus(status: string, validUntil: string, today: string) {
  return status === "sent" && validUntil < today ? "expired" : status;
}

export function quoteItems(value: unknown): QuoteItem[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => ({ service: String(item.service ?? ""), quantity: Number(item.quantity), unit_price: Number(item.unit_price), discount: Number(item.discount), tax: Number(item.tax) }));
}