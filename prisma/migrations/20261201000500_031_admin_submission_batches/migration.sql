create table admin_submission_batches (
  id uuid primary key,
  attempt_ids uuid[] not null,
  ready_at timestamptz not null,
  completed_at timestamptz,
  finalized integer check (finalized >= 0)
);

create function request_admin_submission_batch(p_id uuid) returns jsonb
language plpgsql set search_path = public as $$
declare
  batch admin_submission_batches;
  targets uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('admin_submission_batches', 0));
  select * into batch from admin_submission_batches where completed_at is null order by ready_at desc limit 1;
  if not found then
    targets := request_admin_submissions();
    if cardinality(targets) = 0 then return null; end if;
    insert into admin_submission_batches(id, attempt_ids, ready_at)
      values (p_id, targets, clock_timestamp() + interval '12 seconds')
      returning * into batch;
  end if;
  return jsonb_build_object(
    'id', batch.id,
    'total', cardinality(batch.attempt_ids),
    'finalized', coalesce(batch.finalized, 0),
    'completed', batch.completed_at is not null
  );
end;
$$;

create function process_admin_submission_batch(p_id uuid) returns jsonb
language plpgsql set search_path = public as $$
declare
  batch admin_submission_batches;
  finished integer;
begin
  select * into batch from admin_submission_batches
  where p_id is null or id = p_id order by ready_at desc limit 1;
  if not found then return null; end if;

  if batch.completed_at is null and batch.ready_at <= statement_timestamp() then
    select * into batch from admin_submission_batches where id = batch.id for update;
    if batch.completed_at is null then
      finished := finalize_admin_submissions(batch.attempt_ids);
      update admin_submission_batches set completed_at = clock_timestamp(), finalized = finished
        where id = batch.id returning * into batch;
    end if;
  end if;
  finished := batch.finalized;
  if finished is null then
    select count(*) into finished from exam_attempts
    where id = any(batch.attempt_ids) and status <> 'in_progress';
  end if;
  return jsonb_build_object(
    'id', batch.id,
    'total', cardinality(batch.attempt_ids),
    'finalized', finished,
    'completed', batch.completed_at is not null
  );
end;
$$;
