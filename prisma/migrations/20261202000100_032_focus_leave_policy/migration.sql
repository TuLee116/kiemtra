-- Leave-screen policy: short absences only warn; the attempt is auto-submitted when an absence
-- exceeds leave_grace_seconds or the number of absences exceeds leave_max_warnings.
alter table exam_settings
  add column if not exists leave_grace_seconds integer not null default 15,
  add column if not exists leave_max_warnings integer not null default 3;

alter table exam_settings drop constraint if exists exam_settings_leave_grace_seconds_check;
alter table exam_settings add constraint exam_settings_leave_grace_seconds_check
  check (leave_grace_seconds between 0 and 300);
alter table exam_settings drop constraint if exists exam_settings_leave_max_warnings_check;
alter table exam_settings add constraint exam_settings_leave_max_warnings_check
  check (leave_max_warnings between 0 and 20);

create index if not exists exam_events_attempt_type_idx on exam_events(attempt_id, event_type);

-- Records one absence and reports whether it breaks the policy. Only counts in-progress attempts.
create or replace function record_focus_leave(p_attempt uuid, p_duration_ms integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_grace integer;
  v_max integer;
  v_count integer;
begin
  select status into v_status from exam_attempts where id = p_attempt for update;
  if v_status is null then return jsonb_build_object('status', 'not_found'); end if;
  select leave_grace_seconds, leave_max_warnings into v_grace, v_max from exam_settings where id = 1;
  if v_status = 'in_progress' then
    insert into exam_events(attempt_id, event_type, metadata)
    values (p_attempt, 'focus_leave', jsonb_build_object('duration_ms', greatest(p_duration_ms, 0)));
  end if;
  select count(*)::integer into v_count from exam_events where attempt_id = p_attempt and event_type = 'focus_leave';
  return jsonb_build_object(
    'status', v_status,
    'count', v_count,
    'graceSeconds', v_grace,
    'maxWarnings', v_max,
    'violation', v_count > v_max or greatest(p_duration_ms, 0) > v_grace * 1000
  );
end $$;
