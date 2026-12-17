import { describe, expect, it } from "vitest";
import { effectiveQuoteStatus, quoteTotals } from "./cyber-quotes";

describe("cyber quotation pricing", () => {
  it("applies item quantities, monetary discounts and tax to the discounted amount", () => {
    expect(quoteTotals([{ service: "Assessment", quantity: 2, unit_price: 100, discount: 20, tax: 18 }, { service: "Training", quantity: 3, unit_price: 50, discount: 0, tax: 0 }])).toEqual({ subtotal: 350, discount_total: 20, tax_total: 32.4, total: 362.4 });
  });
  it("rounds each line's tax to cents", () => {
    expect(quoteTotals([{ service: "Review", quantity: 3, unit_price: 0.33, discount: 0, tax: 18 }]).total).toBe(1.17);
  });
  it("rejects a discount larger than the line", () => {
    expect(() => quoteTotals([{ service: "Review", quantity: 1, unit_price: 10, discount: 11, tax: 0 }])).toThrow("Discount cannot exceed");
  });
  it("requires a positive quantity", () => {
    expect(() => quoteTotals([{ service: "Review", quantity: 0, unit_price: 10, discount: 0, tax: 0 }])).toThrow();
  });
});
describe("quotation validity", () => {
  it("expires unanswered sent quotations after the validity date", () => {
    expect(effectiveQuoteStatus("sent", "2026-12-16", "2026-12-17")).toBe("expired");
    expect(effectiveQuoteStatus("sent", "2026-12-17", "2026-12-17")).toBe("sent");
  });
  it("does not expire an already accepted quotation", () => {
    expect(effectiveQuoteStatus("accepted", "2026-12-16", "2026-12-17")).toBe("accepted");
  });
});