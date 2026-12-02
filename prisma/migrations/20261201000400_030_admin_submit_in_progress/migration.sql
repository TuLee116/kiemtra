alter table exam_attempts add column admin_submit_requested_at timestamptz;

create function request_admin_submissions() returns uuid[]
language sql set search_path = public as $$
  with targets as (
    select id from exam_attempts where status = 'in_progress' order by id for update
  ), requested as (
    update exam_attempts a
    set admin_submit_requested_at = coalesce(a.admin_submit_requested_at, clock_timestamp())
    from targets
    where a.id = targets.id
    returning a.id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) from requested;
$$;

create function finalize_admin_submissions(p_attempt_ids uuid[]) returns integer
language plpgsql set search_path = public as $$
declare
  attempt record;
  completed integer := 0;
begin
  for attempt in
    select id, deadline_at, admin_submit_requested_at from exam_attempts
    where status = 'in_progress'
      and admin_submit_requested_at <= statement_timestamp() - interval '12 seconds'
      and (p_attempt_ids is null or id = any(p_attempt_ids))
    order by id for update
  loop
    perform finalize_attempt(attempt.id, case
      when attempt.deadline_at <= attempt.admin_submit_requested_at then 'deadline'
      else 'admin_close'
    end);
    completed := completed + 1;
  end loop;
  if p_attempt_ids is null then return completed; end if;

  select count(*) into completed from exam_attempts
  where id = any(p_attempt_ids) and status <> 'in_progress';
  return completed;
end;
$$;
