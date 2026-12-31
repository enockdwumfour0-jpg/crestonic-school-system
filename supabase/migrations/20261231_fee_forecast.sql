-- Fee collection forecast (Gold). Apply after 20261231_campuses.sql.
-- Plain arithmetic on the school's own records: recent monthly collections carried
-- forward three months, never more than is still owed.
create or replace function public.crs_fee_forecast() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_school uuid := public.get_my_school_id_by_email();
  v_role text := public.crs_role();
  v_this date := date_trunc('month', now() at time zone 'Africa/Accra')::date;
  v_from date; v_first date; v_months jsonb; v_avg numeric; v_n integer; v_payments integer;
  v_owed numeric; v_owing integer; v_current numeric;
begin
  if v_school is null or not public.crs_school_ok()
     or not (v_role = 'admin' or (v_role = 'accountant' and public.crs_perm('view_fees'))) then
    return null;
  end if;
  if not exists (select 1 from public.subscriptions where school_id = v_school and plan = 'gold'
                   and status in ('active', 'trial')) then
    return null;
  end if;

  -- Money received, one row per payment, limited to the campus in view.
  with paid as (
    select date_trunc('month', f.payment_date)::date as m, coalesce(f.amount, nullif(f.amount_paid, 0), 0) as amount
      from public.fees f
     where f.school_id = v_school and f.paid and f.payment_date is not null
       and f.payment_date <= (now() at time zone 'Africa/Accra')::date
       and (public.crs_campus_scope() is null or public.crs_student_visible(f.student_id))
  )
  select min(m), coalesce(sum(amount) filter (where m = v_this), 0) into v_first, v_current from paid;

  -- Up to six whole months, starting no earlier than the first payment on record.
  v_from := greatest(v_first, (v_this - interval '6 months')::date);
  select coalesce(jsonb_agg(jsonb_build_object('month', to_char(g.m, 'YYYY-MM'), 'amount', t.total) order by g.m), '[]'),
         avg(t.total), count(*), coalesce(sum(t.n), 0)
    into v_months, v_avg, v_n, v_payments
    from generate_series(v_from::timestamp, (v_this - interval '1 month')::timestamp, interval '1 month') g(m)
    cross join lateral (
      select coalesce(sum(coalesce(f.amount, nullif(f.amount_paid, 0), 0)), 0) as total, count(f.id) as n
        from public.fees f
       where f.school_id = v_school and f.paid and date_trunc('month', f.payment_date)::date = g.m::date
         and (public.crs_campus_scope() is null or public.crs_student_visible(f.student_id))
    ) t
   where v_first is not null;

  -- Balances are worked out the same way parents see them.
  select coalesce(sum(c.balance), 0), count(distinct s.id) filter (where c.balance > 0)
    into v_owed, v_owing
    from public.students s cross join lateral public.crs_student_charges(s.id) c
   where s.school_id = v_school and coalesce(s.status, 'active') = 'active'
     and (public.crs_campus_scope() is null or s.campus_id = public.crs_campus_scope());

  return jsonb_build_object(
    'outstanding', v_owed, 'students_owing', v_owing, 'this_month', v_current,
    'months', v_months, 'average', round(v_avg, 2),
    'next_three', case when v_n > 0 then least(round(v_avg * 3, 2), v_owed) end,
    'rough', v_n < 6 or v_payments < 30);
end $$;
revoke execute on function public.crs_fee_forecast() from public, anon;
grant execute on function public.crs_fee_forecast() to authenticated;
