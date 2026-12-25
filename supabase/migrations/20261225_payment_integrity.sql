-- Payment recording in one transaction each, so the browser check and the
-- Paystack webhook can never credit the same payment twice.
-- Run before deploying the functions in supabase/functions.
begin;

create unique index if not exists crs_sub_payment_success_ref
  on public.subscription_payments (reference) where status = 'success';
create unique index if not exists crs_fee_online_tx
  on public.fees (parent_transaction_id) where parent_transaction_id is not null;

create or replace function public.crs_apply_subscription_payment(
  p_school uuid, p_plan text, p_cycle text, p_amount numeric, p_reference text, p_method text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_plan record; v_sub record; v_end timestamptz; v_invoice text; v_event text;
  v_rank constant jsonb := '{"bronze":1,"silver":2,"gold":3}';
begin
  -- One payment per reference at a time.
  perform pg_advisory_xact_lock(hashtext(p_reference));
  if exists (select 1 from subscription_payments where reference = p_reference and status = 'success') then
    return jsonb_build_object('already_processed', true);
  end if;
  select * into v_plan from subscription_plans where key = p_plan and is_active;
  if not found then raise exception 'Unknown or inactive plan'; end if;
  select * into v_sub from subscriptions where school_id = p_school for update;
  if not found then raise exception 'This school has no subscription record'; end if;

  v_end := greatest(v_sub.current_period_end, now())
           + case when p_cycle = 'yearly' then interval '365 days' else interval '30 days' end;
  v_invoice := 'INV-' || to_char(now(), 'YYYY') || '-' || upper(right(p_reference, 8));

  update subscriptions set plan = p_plan, status = 'active', billing_cycle = p_cycle,
    current_period_end = v_end, student_limit = v_plan.student_limit, staff_limit = v_plan.staff_limit,
    grace_period_end = null, cancelled_at = null, updated_at = now()
  where school_id = p_school;

  update subscription_payments set school_id = p_school, plan = p_plan, billing_cycle = p_cycle,
    amount = p_amount, status = 'success', invoice_number = v_invoice, paid_at = now()
  where reference = p_reference;
  if not found then
    insert into subscription_payments (school_id, plan, billing_cycle, amount, currency, payment_method, reference, status, invoice_number, paid_at)
    values (p_school, p_plan, p_cycle, p_amount, 'GHS', p_method, p_reference, 'success', v_invoice, now());
  end if;

  v_event := case when v_sub.plan = p_plan then 'renewed'
                  when (v_rank ->> p_plan)::int > (v_rank ->> v_sub.plan)::int then 'upgraded'
                  else 'downgraded' end;
  insert into subscription_history (school_id, event_type, from_plan, to_plan, details)
  values (p_school, v_event, v_sub.plan, p_plan, p_note || ' Reference ' || p_reference || '.');

  return jsonb_build_object('already_processed', false, 'new_period_end', v_end, 'invoice_number', v_invoice);
end $$;

create or replace function public.crs_finalize_parent_payment(
  p_reference text, p_paystack_id text, p_provider_fee numeric, p_channel text, p_response text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t record; v_fee uuid; v_student text; v_amount text;
begin
  select * into t from parent_payment_transactions where reference = p_reference for update;
  if not found then raise exception 'Transaction not found'; end if;
  if t.status in ('success', 'refunded', 'partially_refunded') then
    return jsonb_build_object('already_processed', true);
  end if;

  update parent_payment_transactions set status = 'success', paystack_transaction_id = p_paystack_id,
    provider_fee_amount = p_provider_fee, payment_channel = p_channel, gateway_response = p_response,
    verified_at = now(), updated_at = now()
  where id = t.id;

  select full_name into v_student from students where id = t.student_id;

  insert into fees (school_id, student_id, student, amount, paid, category, academic_year, term,
                    payment_method, transaction_id, cashier_name, payment_date, parent_transaction_id)
  values (t.school_id, t.student_id, v_student, t.fee_amount, true, t.category, t.academic_year, t.term,
          'Paystack (Online)', t.reference, 'Online Payment (Parent)', now(), t.id)
  returning id into v_fee;

  v_amount := 'GHS ' || to_char(t.fee_amount, 'FM999,999,990.00');
  insert into notifications (school_id, role, target_email, type, title, message, link_page) values
    (t.school_id, null, t.parent_email, 'fee_received', 'Payment successful',
     'Your payment of ' || v_amount || ' for ' || t.category || ' was successful. Reference: ' || t.reference || '.', 'parent-dashboard'),
    (t.school_id, 'admin', null, 'fee_received', 'Online fee payment received',
     coalesce(v_student, 'A student') || ' - ' || t.category || ': ' || v_amount || ' paid online.', 'fees'),
    (t.school_id, 'accountant', null, 'fee_received', 'Online fee payment received',
     coalesce(v_student, 'A student') || ' - ' || t.category || ': ' || v_amount || ' paid online.', 'fees');

  insert into audit_logs (school_id, user_name, user_role, action, module, details, status)
  values (t.school_id, t.parent_email, 'parent', 'Online Fee Payment Received', 'Fees',
          t.category || ': ' || v_amount || ' via Paystack (Ref: ' || t.reference || ').', 'success');

  return jsonb_build_object('already_processed', false, 'fee_row_id', v_fee);
end $$;

revoke all on function public.crs_apply_subscription_payment(uuid, text, text, numeric, text, text, text) from public, anon, authenticated;
revoke all on function public.crs_finalize_parent_payment(text, text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.crs_apply_subscription_payment(uuid, text, text, numeric, text, text, text) to service_role;
grant execute on function public.crs_finalize_parent_payment(text, text, numeric, text, text) to service_role;

commit;
