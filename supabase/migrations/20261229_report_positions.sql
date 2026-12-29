-- Report card positions, calculated when the card is printed.
-- Parents can only read their own child's rows, so the ranking has to happen here.
-- Returns ranks only, never another pupil's name or score.
create or replace function public.report_positions(p_student_id uuid)
returns table (result_id uuid, term text, academic_year text, subject_position int, class_position int)
language sql stable security definer set search_path = public as $$
  with me as (
    select s.id, s.school_id, s.class,
           (public.get_my_school_id_by_email() = s.school_id
            and public.get_my_role_by_email() in ('admin','teacher')) as is_staff
    from students s
    where s.id = p_student_id
      and public.crs_school_ok()
      and ( (public.get_my_school_id_by_email() = s.school_id
             and public.get_my_role_by_email() in ('admin','teacher'))
            or lower(s.parent_email) = lower(auth.jwt() ->> 'email') )
  ),
  mine as (
    -- older entries have no academic year; count them with that term's latest year
    select r.id, r.term,
           coalesce(r.academic_year, max(r.academic_year) over (partition by r.term)) as academic_year,
           r.subject, r.score, r.created_at
    from results r join me on r.student_id = me.id and r.school_id = me.school_id
    where me.is_staff or r.status = 'approved'
  ),
  -- approved scores of classmates, latest entry per pupil, year and subject
  peers as (
    select distinct on (r.student_id, r.term, r.academic_year, lower(trim(r.subject)))
           r.student_id, r.term, r.academic_year, lower(trim(r.subject)) as subj, r.score
    from me
    join students s on s.school_id = me.school_id and s.class = me.class and s.id <> me.id
    join results r on r.student_id = s.id and r.school_id = me.school_id
    where r.status = 'approved' and r.score is not null
    order by r.student_id, r.term, r.academic_year, lower(trim(r.subject)), r.created_at desc
  ),
  periods as (select distinct m.term, m.academic_year from mine m),
  my_totals as (
    select x.term, x.academic_year, sum(x.score) as total
    from (
      select distinct on (m.term, m.academic_year, lower(trim(m.subject)))
             m.term, m.academic_year, m.score
      from mine m where m.score is not null
      order by m.term, m.academic_year, lower(trim(m.subject)), m.created_at desc
    ) x
    group by x.term, x.academic_year
  ),
  peer_totals as (
    select d.term, d.academic_year, y.student_id, sum(y.score) as total
    from periods d
    cross join lateral (
      select distinct on (p.student_id, p.subj) p.student_id, p.score
      from peers p
      where p.term = d.term
        and (p.academic_year is null or d.academic_year is null or p.academic_year = d.academic_year)
      order by p.student_id, p.subj, p.academic_year desc nulls last
    ) y
    group by d.term, d.academic_year, y.student_id
  )
  select m.id, m.term, m.academic_year,
    case when m.score is not null then 1 + (
      select count(distinct p.score)::int from peers p
      where p.term = m.term and p.subj = lower(trim(m.subject)) and p.score > m.score
        and (p.academic_year is null or m.academic_year is null or p.academic_year = m.academic_year)
    ) end,
    case when t.total is not null then 1 + (
      select count(distinct pt.total)::int from peer_totals pt
      where pt.term = m.term and pt.academic_year is not distinct from m.academic_year and pt.total > t.total
    ) end
  from mine m
  left join my_totals t on t.term = m.term and t.academic_year is not distinct from m.academic_year
$$;

revoke all on function public.report_positions(uuid) from public, anon;
grant execute on function public.report_positions(uuid) to authenticated;
