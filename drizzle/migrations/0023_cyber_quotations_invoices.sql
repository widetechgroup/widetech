CREATE SEQUENCE public.cyber_quote_seq;
CREATE SEQUENCE public.cyber_invoice_seq;
CREATE TABLE public.cyber_quotations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), quotation_code text NOT NULL DEFAULT '' UNIQUE,
 customer_id uuid NOT NULL REFERENCES public.profiles(id), request_id uuid REFERENCES public.cyber_service_requests(id),
 items jsonb NOT NULL DEFAULT '[]', subtotal numeric(18,2) NOT NULL DEFAULT 0, discount_total numeric(18,2) NOT NULL DEFAULT 0,
 tax_total numeric(18,2) NOT NULL DEFAULT 0, total numeric(18,2) NOT NULL DEFAULT 0,
 currency text NOT NULL DEFAULT 'USD', valid_until date NOT NULL DEFAULT (current_date + 30), terms text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'draft', created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cyber_quotes_customer_created ON public.cyber_quotations(customer_id, created_at DESC, id);
CREATE INDEX cyber_quotes_request ON public.cyber_quotations(request_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cyber_quotations TO authenticated;
GRANT ALL ON public.cyber_quotations TO service_role;
ALTER TABLE public.cyber_quotations ENABLE ROW LEVEL SECURITY;
CREATE POLICY quotes_read ON public.cyber_quotations FOR SELECT TO authenticated USING ((select public.has_permission((select auth.uid()), 'cyber.view')) OR (customer_id=(select auth.uid()) AND status <> 'draft'));
CREATE POLICY quotes_insert ON public.cyber_quotations FOR INSERT TO authenticated WITH CHECK ((select public.has_permission((select auth.uid()), 'cyber.create')));
CREATE POLICY quotes_update ON public.cyber_quotations FOR UPDATE TO authenticated USING ((select public.has_permission((select auth.uid()), 'cyber.edit'))) WITH CHECK ((select public.has_permission((select auth.uid()), 'cyber.edit')));
CREATE POLICY quotes_delete ON public.cyber_quotations FOR DELETE TO authenticated USING (status='draft' AND (select public.has_permission((select auth.uid()), 'cyber.delete')));
CREATE FUNCTION public.cyber_quote_before() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE item jsonb; quantity numeric; unit_price numeric; discount numeric; tax numeric; gross numeric; base numeric;
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.quotation_code := 'CQ-'||to_char(now(),'YYYY')||'-'||lpad(nextval('public.cyber_quote_seq')::text,5,'0');
  NEW.created_by:=auth.uid(); NEW.status:='draft';
 ELSE
  NEW.quotation_code:=OLD.quotation_code; NEW.created_by:=OLD.created_by; NEW.created_at:=OLD.created_at;
  IF OLD.status IN ('accepted','rejected','expired') THEN RAISE EXCEPTION 'Final quotations cannot be changed'; END IF;
  IF NEW.customer_id<>OLD.customer_id THEN RAISE EXCEPTION 'Quotation client cannot be changed'; END IF;
  IF NOT public.has_permission(auth.uid(),'cyber.edit') THEN
   IF OLD.customer_id IS DISTINCT FROM auth.uid() OR OLD.status<>'sent' OR NEW.status NOT IN ('accepted','rejected') OR (to_jsonb(NEW)-'status'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at') THEN RAISE EXCEPTION 'You may only respond to your own sent quotation'; END IF;
  END IF;
  IF NEW.status IN ('accepted','rejected') AND (OLD.status<>'sent' OR OLD.valid_until<current_date) THEN RAISE EXCEPTION 'Only valid sent quotations can be accepted or rejected'; END IF;
 END IF;
 IF NEW.status NOT IN ('draft','sent','accepted','rejected','expired') OR NEW.currency NOT IN ('USD','TZS','EUR') THEN RAISE EXCEPTION 'Invalid quotation status or currency'; END IF;
 IF NEW.status='sent' AND NEW.valid_until<current_date THEN RAISE EXCEPTION 'Choose a future validity date before sending'; END IF;
 IF NEW.request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cyber_service_requests WHERE id=NEW.request_id AND customer_id=NEW.customer_id) THEN RAISE EXCEPTION 'Request must belong to the quotation client'; END IF;
 IF jsonb_typeof(NEW.items)<>'array' OR jsonb_array_length(NEW.items)<1 OR jsonb_array_length(NEW.items)>100 THEN RAISE EXCEPTION 'Add between 1 and 100 service items'; END IF;
 NEW.subtotal:=0; NEW.discount_total:=0; NEW.tax_total:=0;
 FOR item IN SELECT value FROM jsonb_array_elements(NEW.items) LOOP
  quantity:=(item->>'quantity')::numeric; unit_price:=(item->>'unit_price')::numeric; discount:=(item->>'discount')::numeric; tax:=(item->>'tax')::numeric;
  IF length(trim(coalesce(item->>'service','')))=0 OR quantity IS NULL OR quantity<=0 OR quantity>1000000 OR unit_price IS NULL OR unit_price<0 OR unit_price>1000000000 OR discount IS NULL OR discount<0 OR tax IS NULL OR tax<0 OR tax>100 THEN RAISE EXCEPTION 'Invalid service item pricing'; END IF;
  gross:=round(quantity*unit_price,2); discount:=round(discount,2);
  IF discount>gross THEN RAISE EXCEPTION 'Discount cannot exceed the item amount'; END IF;
  base:=gross-discount;
  NEW.subtotal:=NEW.subtotal+gross; NEW.discount_total:=NEW.discount_total+discount; NEW.tax_total:=NEW.tax_total+round(base*tax/100,2);
 END LOOP;
 NEW.total:=NEW.subtotal-NEW.discount_total+NEW.tax_total; NEW.updated_at:=now();
 RETURN NEW;
END $$;
CREATE TRIGGER cyber_quote_validate BEFORE INSERT OR UPDATE ON public.cyber_quotations FOR EACH ROW EXECUTE FUNCTION public.cyber_quote_before();
CREATE TRIGGER cyber_quote_audit AFTER INSERT OR UPDATE OR DELETE ON public.cyber_quotations FOR EACH ROW EXECUTE FUNCTION public.write_audit_log();
GRANT USAGE ON SEQUENCE public.cyber_quote_seq TO authenticated,service_role;
CREATE FUNCTION public.respond_cyber_quote(_id uuid, _status text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR _status NOT IN ('accepted','rejected') THEN RAISE EXCEPTION 'Invalid quotation response'; END IF;
 PERFORM 1 FROM public.cyber_quotations WHERE id=_id AND customer_id=auth.uid() AND status='sent' AND valid_until>=current_date FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Quotation is unavailable or expired'; END IF;
 UPDATE public.cyber_quotations SET status=_status WHERE id=_id AND customer_id=auth.uid();
END $$;
REVOKE ALL ON FUNCTION public.respond_cyber_quote(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.respond_cyber_quote(uuid,text) TO authenticated;
CREATE TABLE public.cyber_invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_code text NOT NULL DEFAULT ('CI-'||to_char(now(),'YYYY')||'-'||lpad(nextval('public.cyber_invoice_seq')::text,5,'0')) UNIQUE,
 quotation_id uuid NOT NULL UNIQUE REFERENCES public.cyber_quotations(id), customer_id uuid NOT NULL REFERENCES public.profiles(id),
 items jsonb NOT NULL, subtotal numeric(18,2) NOT NULL, discount_total numeric(18,2) NOT NULL, tax_total numeric(18,2) NOT NULL, total numeric(18,2) NOT NULL,
 currency text NOT NULL, terms text NOT NULL DEFAULT '', created_by uuid DEFAULT auth.uid(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cyber_invoices_customer_created ON public.cyber_invoices(customer_id,created_at DESC,id);
GRANT SELECT ON public.cyber_invoices TO authenticated;
GRANT ALL ON public.cyber_invoices TO service_role;
ALTER TABLE public.cyber_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY invoices_read ON public.cyber_invoices FOR SELECT TO authenticated USING (customer_id=(select auth.uid()) OR (select public.has_permission((select auth.uid()),'cyber.view')));
CREATE TRIGGER cyber_invoice_audit AFTER INSERT ON public.cyber_invoices FOR EACH ROW EXECUTE FUNCTION public.write_audit_log();
CREATE FUNCTION public.invoice_cyber_quote(_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE q public.cyber_quotations; result uuid;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_permission(auth.uid(),'cyber.create') OR NOT public.has_permission(auth.uid(),'cyber.view') THEN RAISE EXCEPTION 'Not allowed to create invoices'; END IF;
 SELECT * INTO q FROM public.cyber_quotations WHERE id=_id AND status='accepted' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Only accepted quotations can become invoices'; END IF;
 INSERT INTO public.cyber_invoices(quotation_id,customer_id,items,subtotal,discount_total,tax_total,total,currency,terms) VALUES(q.id,q.customer_id,q.items,q.subtotal,q.discount_total,q.tax_total,q.total,q.currency,q.terms) ON CONFLICT(quotation_id) DO NOTHING;
 SELECT id INTO result FROM public.cyber_invoices WHERE quotation_id=q.id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.invoice_cyber_quote(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.invoice_cyber_quote(uuid) TO authenticated;