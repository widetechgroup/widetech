import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useCompany } from "@/lib/company";
import { effectiveQuoteStatus, quoteItems, quoteTotals, type QuoteItem } from "@/lib/cyber-quotes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Quote = Tables<"cyber_quotations">;
type Invoice = Tables<"cyber_invoices">;
const sel = "min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-sm";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Dar_es_Salaam" });
const blankItem = (): QuoteItem => ({ service: "", quantity: 1, unit_price: 0, discount: 0, tax: 0 });
const amount = (value: number, currency: string) => `${currency} ${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Totals({ row }: { row: Pick<Quote, "subtotal" | "discount_total" | "tax_total" | "total" | "currency"> }) {
  const { data } = useCompany();
  const usd = data && (row.currency === "USD" ? row.total : row.currency === "TZS" ? row.total / data.usd_tzs_rate : row.total / data.usd_eur_rate);
  return <div className="mt-3 space-y-1 text-sm">
    <p className="text-muted-foreground">Subtotal {amount(row.subtotal, row.currency)} · Discount {amount(row.discount_total, row.currency)} · Tax {amount(row.tax_total, row.currency)}</p>
    <p className="font-bold text-primary">Total {amount(row.total, row.currency)}</p>
    {usd != null && data && <p className="text-xs text-muted-foreground">{amount(usd, "USD")} ≈ {amount(usd * data.usd_tzs_rate, "TZS")}</p>}
  </div>;
}

function Details({ row }: { row: Quote | Invoice }) {
  return <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Services and terms</summary>
    <div className="mt-2 space-y-2">{quoteItems(row.items).map((item, i) => <div key={i} className="rounded-lg border border-border p-3">
      <p className="font-semibold">{item.service}</p><p className="text-xs text-muted-foreground">{item.quantity} × {amount(item.unit_price, row.currency)} · Discount {amount(item.discount, row.currency)} · Tax {item.tax}%</p>
    </div>)}<p className="whitespace-pre-wrap text-muted-foreground">{row.terms || "No additional terms."}</p></div>
  </details>;
}

export function CyberQuotationsBoard() { return <QuotationBoard customer={false} />; }
export function MyCyberQuotations() { return <QuotationBoard customer />; }

function QuotationBoard({ customer }: { customer: boolean }) {
  const { user } = useAuth();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Quote | "new" | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["cyber-quotations"] });
    qc.invalidateQueries({ queryKey: ["cyber-invoices"] });
  };
  const quotes = useQuery({ queryKey: ["cyber-quotations", customer, user?.id], enabled: !!user, refetchInterval: 30000,
    queryFn: async () => {
      let query = supabase.from("cyber_quotations").select("*").order("created_at", { ascending: false }).order("id").limit(100);
      if (customer) query = query.eq("customer_id", user!.id).neq("status", "draft");
      const { data, error } = await query;
      if (error) throw error;
      return data;
    } });
  const invoices = useQuery({ queryKey: ["cyber-invoices", customer, user?.id], enabled: !!user,
    queryFn: async () => {
      let query = supabase.from("cyber_invoices").select("*").order("created_at", { ascending: false }).order("id").limit(100);
      if (customer) query = query.eq("customer_id", user!.id);
      const { data, error } = await query;
      if (error) throw error;
      return data;
    } });
  const action = useMutation({ mutationFn: async ({ id, kind }: { id: string; kind: "sent" | "accepted" | "rejected" | "invoice" | "delete" }) => {
    if (kind === "invoice") {
      const { error } = await supabase.rpc("invoice_cyber_quote", { _id: id }); if (error) throw error;
    } else if (kind === "accepted" || kind === "rejected") {
      const { error } = await supabase.rpc("respond_cyber_quote", { _id: id, _status: kind }); if (error) throw error;
    } else if (kind === "delete") {
      const { error } = await supabase.from("cyber_quotations").delete().eq("id", id).select("id").single(); if (error) throw error;
    } else {
      const { error } = await supabase.from("cyber_quotations").update({ status: kind }).eq("id", id).select("id").single(); if (error) throw error;
    }
  }, onSuccess: () => { toast.success("Quotation updated"); refresh(); }, onError: (error) => toast.error(error.message) });
  return <section className="space-y-4">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"><h2 className="text-xl font-bold">Cyber quotations</h2>
      {!customer && can("cyber.create") && <Button onClick={() => setEdit("new")}>New quotation</Button>}
    </div>
    {quotes.isLoading && <p className="text-sm text-muted-foreground">Loading quotations…</p>}
    {quotes.error && <p role="alert" className="text-sm text-destructive">{quotes.error.message}</p>}
    {quotes.data?.length === 0 && <p className="glass rounded-xl p-4 text-sm text-muted-foreground">No cyber quotations yet.</p>}
    <div className="grid gap-3 md:grid-cols-2">{quotes.data?.map((row) => {
      const status = effectiveQuoteStatus(row.status, row.valid_until, today());
      const invoice = invoices.data?.find((i) => i.quotation_id === row.id);
      return <article key={row.id} className="glass rounded-xl p-4" data-testid={`quote-${row.id}`}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"><h3 className="font-semibold">{row.quotation_code}</h3><span className="text-xs capitalize text-accent">{status}</span></div>
        <p className="mt-1 text-xs text-muted-foreground">Valid through {row.valid_until}</p>
        <Totals row={row} /><Details row={row} />
        <div className="mt-3 flex flex-wrap gap-2">
          {customer && status === "sent" && <>{(["accepted", "rejected"] as const).map((kind) => <Button key={kind} disabled={action.isPending} variant={kind === "accepted" ? "default" : "outline"} onClick={() => { if (confirm(`${kind === "accepted" ? "Accept" : "Reject"} quotation ${row.quotation_code}?`)) action.mutate({ id: row.id, kind }); }}>{kind === "accepted" ? "Accept quotation" : "Reject quotation"}</Button>)}</>}
          {!customer && ["draft", "sent"].includes(row.status) && can("cyber.edit") && <Button variant="outline" onClick={() => setEdit(row)}>Edit quotation</Button>}
          {!customer && row.status === "draft" && can("cyber.edit") && <Button disabled={action.isPending} onClick={() => { if (confirm(`Send ${row.quotation_code} to the client?`)) action.mutate({ id: row.id, kind: "sent" }); }}>Send quotation</Button>}
          {!customer && row.status === "draft" && can("cyber.delete") && <Button variant="ghost" disabled={action.isPending} onClick={() => { if (confirm(`Delete draft ${row.quotation_code}?`)) action.mutate({ id: row.id, kind: "delete" }); }}>Delete draft</Button>}
          {!customer && row.status === "accepted" && can("cyber.create") && !invoice && <Button disabled={action.isPending || invoices.isLoading} onClick={() => action.mutate({ id: row.id, kind: "invoice" })}>Create invoice</Button>}
          {invoice && <span className="text-xs text-muted-foreground">Invoice {invoice.invoice_code}</span>}
        </div>
      </article>;
    })}</div>
    {quotes.data?.length === 100 && <p className="text-xs text-muted-foreground">Showing the latest 100 quotations.</p>}
    <h2 className="pt-4 text-xl font-bold">Cyber invoices</h2>
    {invoices.error && <p role="alert" className="text-sm text-destructive">{invoices.error.message}</p>}
    {invoices.isLoading && <p className="text-sm text-muted-foreground">Loading invoices…</p>}
    {invoices.data?.length === 0 && <p className="glass rounded-xl p-4 text-sm text-muted-foreground">No cyber invoices yet.</p>}
    <div className="grid gap-3 md:grid-cols-2">{invoices.data?.map((row) => <article key={row.id} className="glass rounded-xl p-4"><h3 className="font-semibold">{row.invoice_code}</h3><p className="mt-1 text-xs text-muted-foreground">Issued {new Date(row.created_at).toLocaleDateString()}</p><Totals row={row} /><Details row={row} /></article>)}</div>
    {edit && <QuotationEditor row={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
  </section>;
}

function QuotationEditor({ row, onClose, onSaved }: { row: Quote | null; onClose: () => void; onSaved: () => void }) {
  const [client, setClient] = useState(row?.customer_id ?? "");
  const [request, setRequest] = useState(row?.request_id ?? "");
  const [currency, setCurrency] = useState(row?.currency ?? "USD");
  const [items, setItems] = useState<QuoteItem[]>(row ? quoteItems(row.items) : [blankItem()]);
  const lookups = useQuery({ queryKey: ["cyber-quote-lookups"], queryFn: async () => {
    const [people, requests, services] = await Promise.all([
      supabase.from("profiles").select("id,full_name,email").order("full_name").limit(1000),
      supabase.from("cyber_service_requests").select("id,request_code,customer_id,item_name").order("created_at", { ascending: false }).limit(1000),
      supabase.from("cyber_services").select("id,name,price,currency").order("display_order").limit(1000),
    ]);
    if (people.error) throw people.error; if (requests.error) throw requests.error; if (services.error) throw services.error;
    return { people: people.data, requests: requests.data, services: services.data };
  } });
  let preview: ReturnType<typeof quoteTotals> | null = null, pricingError = "";
  try { preview = quoteTotals(items); } catch (error) { pricingError = error instanceof Error ? error.message : "Check pricing"; }
  const save = useMutation({ mutationFn: async (form: HTMLFormElement) => {
    const totals = quoteTotals(items);
    const data = new FormData(form);
    const payload = { customer_id: client, request_id: request || null, currency, items, ...totals, valid_until: String(data.get("valid_until")), terms: String(data.get("terms") ?? "").trim() };
    if (!client) throw new Error("Choose a client");
    const result = row ? await supabase.from("cyber_quotations").update(payload).eq("id", row.id).select("id").single() : await supabase.from("cyber_quotations").insert(payload).select("id").single();
    if (result.error) throw result.error;
  }, onSuccess: () => { toast.success("Quotation saved"); onSaved(); }, onError: (error) => toast.error(error.message) });
  const update = (index: number, patch: Partial<QuoteItem>) => setItems((list) => list.map((item, i) => i === index ? { ...item, ...patch } : item));
  return <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>{row ? "Edit quotation" : "New quotation"}</DialogTitle></DialogHeader>
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(e.currentTarget); }}>
      {lookups.error && <p role="alert" className="text-sm text-destructive">{lookups.error.message}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Client<select aria-label="Client" className={sel} required value={client} disabled={!!row} onChange={(e) => { setClient(e.target.value); setRequest(""); }}><option value="">Choose client</option>{lookups.data?.people.map((p) => <option key={p.id} value={p.id}>{p.full_name} — {p.email}</option>)}</select></label>
        <label className="space-y-1 text-sm">Service request<select aria-label="Service request" className={sel} value={request} onChange={(e) => setRequest(e.target.value)}><option value="">No linked request</option>{lookups.data?.requests.filter((r) => r.customer_id === client).map((r) => <option key={r.id} value={r.id}>{r.request_code} — {r.item_name}</option>)}</select></label>
        <label className="space-y-1 text-sm">Currency<select aria-label="Currency" className={sel} value={currency} onChange={(e) => setCurrency(e.target.value)}>{["USD", "TZS", "EUR"].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="space-y-1 text-sm">Valid until<Input aria-label="Valid until" name="valid_until" type="date" required defaultValue={row?.valid_until ?? new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)} /></label>
      </div>
      <p className="text-xs text-muted-foreground">Discount is an amount for the whole line. Tax is a percentage applied after discount. Changing currency does not convert entered prices.</p>
      {items.map((item, i) => <fieldset key={i} className="space-y-3 rounded-xl border border-border p-3"><legend className="px-1 text-sm font-bold">Service {i + 1}</legend>
        <select aria-label={`Catalogue service ${i + 1}`} className={sel} defaultValue="" onChange={(e) => { const service = lookups.data?.services.find((s) => s.id === e.target.value); if (service) update(i, { service: service.name, unit_price: service.currency === currency && service.price != null ? service.price : 0 }); }}><option value="">Choose catalogue service or enter a name below</option>{lookups.data?.services.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.currency})</option>)}</select>
        <Input aria-label={`Service name ${i + 1}`} placeholder="Service name" required maxLength={200} value={item.service} onChange={(e) => update(i, { service: e.target.value })} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([ ["quantity", "Quantity", 0.01], ["unit_price", "Unit price", 0], ["discount", "Discount amount", 0], ["tax", "Tax %", 0] ] as const).map(([key, label, min]) => <label key={key} className="space-y-1 text-xs">{label}<Input aria-label={`${label} ${i + 1}`} type="number" required min={min} step="0.01" max={key === "tax" ? 100 : undefined} value={item[key]} onChange={(e) => update(i, { [key]: Number(e.target.value) })} /></label>)}</div>
        {items.length > 1 && <Button type="button" variant="ghost" onClick={() => setItems((list) => list.filter((_, index) => index !== i))}>Remove service {i + 1}</Button>}
      </fieldset>)}
      <Button type="button" variant="outline" disabled={items.length >= 100} onClick={() => setItems((list) => [...list, blankItem()])}>Add service</Button>
      {preview ? <Totals row={{ ...preview, currency }} /> : <p className="text-xs text-muted-foreground">{pricingError}</p>}
      <label className="block space-y-1 text-sm">Terms and conditions<Textarea aria-label="Terms and conditions" name="terms" rows={3} maxLength={10000} defaultValue={row?.terms ?? ""} /></label>
      <Button type="submit" className="w-full" disabled={save.isPending || !lookups.data}>{save.isPending ? "Saving…" : "Save quotation"}</Button>
    </form>
  </DialogContent></Dialog>;
}