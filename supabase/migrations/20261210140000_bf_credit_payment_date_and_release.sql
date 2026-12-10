-- B/F credit applied to invoices must use the B/F as-of date as payment_date
-- (not the day staff clicked Apply). Editing the B/F date updates those
-- adjustment payments. Void/delete of an invoice releases orphaned B/F credit
-- applications so remaining brought-forward is restored.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.release_orphaned_opening_credit_payments(p_payment_ids uuid[])
returns integer
language plpgsql
as $$
declare
  removed integer := 0;
begin
  if p_payment_ids is null or cardinality(p_payment_ids) = 0 then
    return 0;
  end if;

  with doomed as (
    delete from public.payments p
    where p.id = any (p_payment_ids)
      and coalesce(p.is_adjustment, false)
      and coalesce(p.opening_balance_delta, 0) > 0
      and not exists (
        select 1 from public.payment_allocations pa where pa.payment_id = p.id
      )
    returning 1
  )
  select count(*)::integer into removed from doomed;

  return coalesce(removed, 0);
end;
$$;

create or replace function public.sync_opening_credit_payment_dates(
  p_client_id uuid,
  p_as_of date
)
returns integer
language plpgsql
as $$
declare
  updated integer := 0;
begin
  if p_client_id is null or p_as_of is null then
    return 0;
  end if;

  update public.payments p
  set
    payment_date = p_as_of,
    source_date = p_as_of
  where p.client_id = p_client_id
    and coalesce(p.is_adjustment, false)
    and coalesce(p.opening_balance_delta, 0) > 0
    and (
      p.payment_date is distinct from p_as_of
      or p.source_date is distinct from p_as_of
    );

  get diagnostics updated = row_count;
  return updated;
end;
$$;

-- ---------------------------------------------------------------------------
-- Apply B/F credit → invoices (payment_date = B/F as-of)
-- ---------------------------------------------------------------------------

create or replace function public.apply_opening_credit_to_invoice(
  p_client_id uuid,
  p_invoice_id uuid,
  p_amount numeric default null
)
returns numeric
language plpgsql
as $$
declare
  cl public.clients;
  inv public.invoices;
  available numeric(12, 2);
  remaining_bf numeric(12, 2);
  balance_due numeric(12, 2);
  to_apply numeric(12, 2);
  pay_id uuid;
  pay_date date;
begin
  select * into cl from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found';
  end if;

  remaining_bf := public.client_opening_remaining(p_client_id);
  available := round(abs(least(remaining_bf, 0)), 2);
  if available <= 0 then
    raise exception 'This client has no brought-forward credit to apply';
  end if;

  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Invoice not found';
  end if;

  if inv.client_id <> p_client_id then
    raise exception 'Invoice does not belong to this client';
  end if;

  if inv.status not in ('issued', 'partial', 'paid') then
    raise exception 'Credit can only be applied to issued invoices';
  end if;

  balance_due := round(inv.total - coalesce(inv.amount_paid, 0), 2);
  if balance_due <= 0 then
    return 0;
  end if;

  to_apply := least(available, balance_due);
  if p_amount is not null and p_amount > 0 then
    to_apply := least(to_apply, round(p_amount, 2));
  end if;

  if to_apply <= 0 then
    return 0;
  end if;

  pay_date := coalesce(cl.opening_balance_date, current_date);

  insert into public.payments (
    client_id, amount, payment_date, source_date, method, reference, notes,
    opening_balance_delta, is_adjustment
  ) values (
    p_client_id,
    to_apply,
    pay_date,
    pay_date,
    'other',
    null,
    'Applied from brought-forward credit',
    to_apply,
    true
  )
  returning id into pay_id;

  insert into public.payment_allocations (payment_id, invoice_id, amount)
  values (pay_id, inv.id, to_apply);

  perform public.refresh_invoice_payment_status(inv.id);
  return to_apply;
end;
$$;

create or replace function public.apply_opening_credit_to_invoices(
  p_client_id uuid,
  p_allocations jsonb
)
returns numeric
language plpgsql
as $$
declare
  cl public.clients;
  available numeric(12, 2);
  remaining_bf numeric(12, 2);
  remaining_credit numeric(12, 2);
  item jsonb;
  inv public.invoices;
  balance_due numeric(12, 2);
  take numeric(12, 2);
  applied numeric(12, 2) := 0;
  pay_id uuid;
  alloc_len int := 0;
  pay_date date;
begin
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'Select at least one invoice';
  end if;
  alloc_len := jsonb_array_length(p_allocations);
  if alloc_len = 0 then
    raise exception 'Select at least one invoice';
  end if;

  select * into cl from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found';
  end if;

  remaining_bf := public.client_opening_remaining(p_client_id);
  available := round(abs(least(remaining_bf, 0)), 2);
  if available <= 0 then
    raise exception 'This client has no brought-forward credit to apply';
  end if;

  remaining_credit := available;
  pay_date := coalesce(cl.opening_balance_date, current_date);

  for item in select * from jsonb_array_elements(p_allocations)
  loop
    take := round(coalesce((item->>'amount')::numeric, 0), 2);
    if take <= 0 then
      continue;
    end if;
    if take > remaining_credit then
      raise exception 'Allocated amounts exceed the brought-forward credit available';
    end if;

    select * into inv
    from public.invoices
    where id = (item->>'invoice_id')::uuid
    for update;

    if not found then
      raise exception 'Invoice not found';
    end if;
    if inv.client_id <> p_client_id then
      raise exception 'Invoice does not belong to this client';
    end if;
    if inv.status not in ('issued', 'partial', 'paid') then
      raise exception 'Credit can only be applied to issued invoices';
    end if;

    balance_due := round(inv.total - coalesce(inv.amount_paid, 0), 2);
    if take > balance_due then
      raise exception 'Allocation exceeds balance due on invoice %', coalesce(inv.number, inv.id::text);
    end if;

    insert into public.payments (
      client_id, amount, payment_date, source_date, method, reference, notes,
      opening_balance_delta, is_adjustment
    ) values (
      p_client_id,
      take,
      pay_date,
      pay_date,
      'other',
      null,
      'Applied from brought-forward credit',
      take,
      true
    )
    returning id into pay_id;

    insert into public.payment_allocations (payment_id, invoice_id, amount)
    values (pay_id, inv.id, take);

    perform public.refresh_invoice_payment_status(inv.id);

    remaining_credit := round(remaining_credit - take, 2);
    applied := round(applied + take, 2);
  end loop;

  if applied <= 0 then
    return 0;
  end if;

  return applied;
end;
$$;

-- ---------------------------------------------------------------------------
-- Void invoice — keep B/F credit release (via shared helper)
-- ---------------------------------------------------------------------------

create or replace function public.void_invoice(p_invoice_id uuid)
returns public.invoices
language plpgsql
as $$
declare
  inv public.invoices;
  line record;
  pay_ids uuid[];
  was_void boolean;
begin
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Invoice not found';
  end if;

  was_void := inv.status = 'void';

  select coalesce(array_agg(distinct payment_id), '{}') into pay_ids
  from public.payment_allocations
  where invoice_id = p_invoice_id;

  delete from public.payment_allocations
  where invoice_id = p_invoice_id;

  delete from public.balance_adjustment_allocations
  where invoice_id = p_invoice_id;

  perform public.release_orphaned_opening_credit_payments(pay_ids);

  update public.invoice_disputes
  set
    status = 'resolved',
    resolved_at = coalesce(resolved_at, now()),
    updated_at = now()
  where invoice_id = p_invoice_id
    and status = 'open';

  if was_void then
    update public.invoices
    set
      amount_paid = 0,
      updated_at = now()
    where id = p_invoice_id
    returning * into inv;
    return inv;
  end if;

  if inv.status <> 'draft' then
    for line in
      select il.*, p.tracks_stock
      from public.invoice_lines il
      left join public.products p on p.id = il.product_id
      where il.invoice_id = p_invoice_id
    loop
      if coalesce(line.tracks_stock, false) then
        insert into public.stock_movements (
          product_id, quantity_delta, reason, note, reference_type, reference_id
        ) values (
          line.product_id,
          ceil(line.quantity)::integer,
          'invoice_void',
          'Voided invoice — stock restored',
          'invoice',
          p_invoice_id
        );
      end if;
    end loop;
  end if;

  update public.invoices
  set
    status = 'void',
    amount_paid = 0,
    updated_at = now()
  where id = p_invoice_id
  returning * into inv;

  return inv;
end;
$$;

-- ---------------------------------------------------------------------------
-- Backfill existing B/F credit applications to the client's as-of date
-- ---------------------------------------------------------------------------

update public.payments p
set
  payment_date = coalesce(c.opening_balance_date, p.source_date, p.payment_date),
  source_date = coalesce(c.opening_balance_date, p.source_date, p.payment_date)
from public.clients c
where p.client_id = c.id
  and coalesce(p.is_adjustment, false)
  and coalesce(p.opening_balance_delta, 0) > 0
  and c.opening_balance_date is not null
  and (
    p.payment_date is distinct from c.opening_balance_date
    or p.source_date is distinct from c.opening_balance_date
  );

grant execute on function public.release_orphaned_opening_credit_payments(uuid[]) to authenticated;
grant execute on function public.sync_opening_credit_payment_dates(uuid, date) to authenticated;
grant execute on function public.apply_opening_credit_to_invoice(uuid, uuid, numeric) to authenticated;
grant execute on function public.apply_opening_credit_to_invoices(uuid, jsonb) to authenticated;
grant execute on function public.void_invoice(uuid) to authenticated;

notify pgrst, 'reload schema';
