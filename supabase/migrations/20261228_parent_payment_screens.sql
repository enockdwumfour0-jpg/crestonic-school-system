begin;

-- A proof says which charge it was paid towards.
alter table public.payment_proofs
  add column if not exists category text,
  add column if not exists academic_year text,
  add column if not exists term text;

-- What a child has been charged, has paid and still owes, per charge.
-- One calculation for the parent screen, the online payment check and proof approval.
create or replace function public.crs_student_charges(p_student uuid)
returns table (category text, academic_year text, term text, assessed numeric, paid numeric, balance numeric)
language plpgsql stable security definer set search_path = public as $$
declare st record; v_year text;
begin
  select s.id, s.school_id, s.class, lower(s.parent_email) parent_email into st from students s where s.id = p_student;
  if not found then return; end if;

  if coalesce(auth.role(), '') <> 'service_role' and not (
       public.crs_school_ok() and (
         public.crs_role() = 'super_admin'
         or (public.crs_school() = st.school_id::text and (
              public.crs_role() = 'admin'
              or (public.crs_role() = 'accountant' and public.crs_perm('view_fees'))
              or (public.crs_role() = 'parent' and st.parent_email = lower(auth.jwt() ->> 'email'))))))
  then
    raise exception 'Not allowed';
  end if;

  -- Fee structures apply for the school's latest year only; older debts come from the fee records.
  select max(f.academic_year) into v_year from fee_structures f
   where f.school_id = st.school_id and (coalesce(f.class, '') = '' or f.class = st.class);

  return query
  with s as (
    select distinct on (lower(trim(c.name)), coalesce(f.term, ''))
           lower(trim(c.name)) k, c.name::text cat, f.academic_year y, coalesce(f.term, '') t, f.amount
      from fee_structures f join fee_categories c on c.id = f.category_id
     where f.school_id = st.school_id and f.academic_year = v_year
       and (coalesce(f.class, '') = '' or f.class = st.class)
     order by lower(trim(c.name)), coalesce(f.term, ''), (coalesce(f.class, '') <> '') desc, f.created_at desc
  ), r as (
    select lower(trim(coalesce(f.category, 'Tuition'))) k, coalesce(f.category, 'Tuition') cat,
           coalesce(f.academic_year, '') y, coalesce(f.term, '') rt, f.amount, f.total_amount, f.paid
      from fees f where f.student_id = st.id and f.school_id = st.school_id
  ), g as (
    select r.k, r.y,
           case when exists (select 1 from s where s.k = r.k and s.y = r.y and s.t = r.rt) then r.rt
                when exists (select 1 from s where s.k = r.k and s.y = r.y and s.t = '') then ''
                else r.rt end t,
           max(r.cat) cat, max(r.total_amount) total,
           coalesce(sum(r.amount) filter (where r.paid), 0) paid_sum,
           coalesce(sum(r.amount) filter (where r.paid is not true), 0) unpaid_sum
      from r group by 1, 2, 3
  ), m as (
    select coalesce(s.cat, g.cat) cat, coalesce(s.y, g.y) y, coalesce(s.t, g.t) t,
           -- A total recorded for this student (discounts, scholarships) wins over the class fee.
           coalesce(nullif(g.total, 0), s.amount, g.paid_sum + g.unpaid_sum) assessed,
           coalesce(g.paid_sum, 0) paid_sum
      from s full join g on g.k = s.k and g.y = s.y and g.t = s.t
  )
  select m.cat, nullif(m.y, ''), nullif(m.t, ''), m.assessed, m.paid_sum, greatest(m.assessed - m.paid_sum, 0)
    from m order by 2 desc nulls last, 3 nulls first, 1;
end $$;

revoke all on function public.crs_student_charges(uuid) from public, anon;
grant execute on function public.crs_student_charges(uuid) to authenticated, service_role;

-- Check a new proof, then tell the school about it.
create or replace function public.crs_proof_submitted()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_student text;
begin
  if coalesce(auth.role(), '') = 'authenticated' then
    if new.proof_file_path not like new.school_id::text || '/%' or not exists (
         select 1 from storage.objects o where o.bucket_id = 'payment-proofs' and o.name = new.proof_file_path
            and o.owner_id = auth.uid()::text) then
      raise exception 'Please upload the payment proof again';
    end if;
    if (select count(*) from payment_proofs p where p.student_id = new.student_id and p.status = 'pending') >= 5 then
      raise exception 'Too many proofs are waiting for review. Please wait for the school to respond.';
    end if;
  end if;

  select full_name into v_student from students where id = new.student_id;
  insert into notifications (school_id, role, type, title, message, link_page)
  select new.school_id, x, 'fee_received', 'Payment proof to review',
         coalesce(v_student, 'A student') || ': GHS ' || to_char(new.amount, 'FM999,999,990.00') || ' submitted by a parent.', 'online-payments'
    from unnest(array['admin', 'accountant']) x;
  insert into audit_logs (school_id, user_name, user_role, action, module, details, status)
  values (new.school_id, new.parent_email, 'parent', 'Payment Proof Submitted', 'Fees',
          coalesce(v_student, 'A student') || ': GHS ' || to_char(new.amount, 'FM999,999,990.00'), 'success');
  return new;
end $$;

drop trigger if exists crs_proof_submitted on public.payment_proofs;
create trigger crs_proof_submitted before insert on public.payment_proofs
  for each row execute function public.crs_proof_submitted();

-- Approval must create the fee record and close the proof together, so it only happens here.
drop policy if exists crs_proof_no_direct_update on public.payment_proofs;
create policy crs_proof_no_direct_update on public.payment_proofs as restrictive for update to authenticated using (false);

create or replace function public.crs_review_payment_proof(
  p_proof uuid, p_approve boolean, p_note text, p_category text, p_academic_year text, p_term text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p record; v_fee uuid; v_student text; v_amount text; v_me record; v_cat text;
begin
  select u.id, u.role::text as role, u.school_id, u.email, u.full_name into v_me
    from users u where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1;
  select * into p from payment_proofs where id = p_proof for update;
  if v_me.id is null or p.id is null or not public.crs_school_ok()
     or v_me.school_id is distinct from p.school_id
     or not (v_me.role = 'admin' or (v_me.role = 'accountant' and public.crs_perm('view_fees') and public.crs_perm('record_payments'))) then
    raise exception 'You are not allowed to review this payment proof';
  end if;
  if p.status <> 'pending' then raise exception 'This proof has already been reviewed'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Please give the parent a reason'; end if;

  select full_name into v_student from students where id = p.student_id;
  v_cat := coalesce(nullif(trim(p_category), ''), p.category);
  v_amount := 'GHS ' || to_char(p.amount, 'FM999,999,990.00');

  if p_approve then
    if v_cat is null then raise exception 'Choose the fee this payment is for'; end if;
    if coalesce(trim(p.reference_number), '') <> '' then
      -- Serialise approvals that share a reference so it cannot be credited twice.
      perform pg_advisory_xact_lock(hashtext(p.school_id::text || lower(trim(p.reference_number))));
      if exists (select 1 from fees f where f.school_id = p.school_id and lower(trim(f.transaction_id)) = lower(trim(p.reference_number))) then
        raise exception 'A payment with this reference number is already recorded';
      end if;
    end if;
    insert into fees (school_id, student_id, student, amount, paid, category, academic_year, term,
                      payment_method, transaction_id, cashier_name, payment_date, notes)
    values (p.school_id, p.student_id, v_student, p.amount, true, v_cat,
            coalesce(nullif(trim(p_academic_year), ''), p.academic_year), coalesce(nullif(trim(p_term), ''), p.term),
            coalesce(p.payment_method, 'Bank Transfer'), nullif(trim(p.reference_number), ''),
            coalesce(v_me.full_name, v_me.email), coalesce(p.payment_date::date, current_date), 'Approved from parent payment proof')
    returning id into v_fee;
  end if;

  update payment_proofs set status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_by = v_me.email, review_note = nullif(trim(p_note), ''), reviewed_at = now(), linked_fee_id = v_fee,
    category = v_cat
  where id = p.id;

  insert into notifications (school_id, target_email, type, title, message, link_page)
  values (p.school_id, p.parent_email, 'fee_received',
          case when p_approve then 'Payment confirmed' else 'Payment proof not accepted' end,
          case when p_approve then 'The school confirmed your payment of ' || v_amount || '.'
               else 'Your proof of ' || v_amount || ' was not accepted: ' || trim(p_note) end, 'parent-dashboard');
  insert into audit_logs (school_id, user_name, user_role, action, module, details, status)
  values (p.school_id, v_me.email, v_me.role,
          case when p_approve then 'Payment Proof Approved' else 'Payment Proof Rejected' end, 'Fees',
          coalesce(v_student, 'A student') || ': ' || v_amount || coalesce(' - ' || nullif(trim(p_note), ''), ''), 'success');
  return jsonb_build_object('approved', p_approve, 'fee_row_id', v_fee);
end $$;

revoke all on function public.crs_review_payment_proof(uuid, boolean, text, text, text, text) from public, anon;
grant execute on function public.crs_review_payment_proof(uuid, boolean, text, text, text, text) to authenticated;

commit;
