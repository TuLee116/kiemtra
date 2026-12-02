alter table exam_questions drop constraint exam_questions_form_no_check,
  add constraint exam_questions_form_no_check check (form_no between 1 and 9999);
alter table exam_attempts drop constraint exam_attempts_form_no_check,
  add constraint exam_attempts_form_no_check check (form_no between 1 and 9999);
alter table exam_settings add column form_plan jsonb not null default '[]'::jsonb;

update exam_settings set form_plan = (
  select jsonb_agg(jsonb_build_object('formNo', n, 'shuffle', false) order by n)
  from generate_series(1, 5) as n
) where fixed_forms_enabled;

drop trigger exam_mode_locked_before_update on exam_settings;
create or replace function prevent_exam_mode_change_after_start() returns trigger
language plpgsql set search_path = public as $$
declare
  v_forms integer[];
begin
  if old.fixed_forms_enabled is distinct from new.fixed_forms_enabled
    or old.form_plan is distinct from new.form_plan
    or (new.fixed_forms_enabled and
      (old.mc_question_count, old.essay_question_count) is distinct from (new.mc_question_count, new.essay_question_count))
  then
    if exists (select 1 from exam_attempts) then raise exception 'mode_locked'; end if;
  end if;
  if jsonb_typeof(new.form_plan) is distinct from 'array' then raise exception 'invalid_form_plan'; end if;
  if jsonb_array_length(new.form_plan) > 1000
    or exists (
      select 1 from jsonb_array_elements(new.form_plan) as p(item)
      where jsonb_typeof(item->'formNo') is distinct from 'number'
        or coalesce(item->>'formNo', '') !~ '^[1-9][0-9]{0,3}$'
        or jsonb_typeof(item->'shuffle') is distinct from 'boolean'
    ) then
    raise exception 'invalid_form_plan';
  end if;
  select array_agg(distinct (item->>'formNo')::integer) into v_forms
  from jsonb_array_elements(new.form_plan) as p(item);
  if coalesce(cardinality(v_forms), 0) <> jsonb_array_length(new.form_plan) then
    raise exception 'invalid_form_plan';
  end if;
  if new.fixed_forms_enabled and (v_forms is null or exists (
    select 1 from unnest(v_forms) as chosen(form_no)
    left join exam_questions q on q.form_no = chosen.form_no and q.active
    group by chosen.form_no
    having count(q.id) filter (where q.question_type <> 'essay') <> new.mc_question_count
      or count(q.id) filter (where q.question_type = 'essay') <> new.essay_question_count
  )) then
    raise exception 'invalid_form_plan';
  end if;
  return new;
end $$;
create trigger exam_mode_locked_before_update
before update of fixed_forms_enabled, form_plan, mc_question_count, essay_question_count on exam_settings
for each row execute function prevent_exam_mode_change_after_start();

drop function import_fixed_forms(jsonb);
create function import_fixed_forms(p_mode text, p_items jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  s exam_settings;
  v_forms integer[];
  v_order bigint;
  n integer;
begin
  select * into s from exam_settings where id = 1 for update;
  if exists (select 1 from exam_attempts) then raise exception 'locked'; end if;
  if p_mode is null or p_mode not in ('append', 'replace') then raise exception 'invalid_mode'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_forms'; end if;
  if jsonb_array_length(p_items) not between 1 and 10000 or exists (
    select 1 from jsonb_array_elements(p_items) as p(item)
    where coalesce(item->>'formNo', '') !~ '^[1-9][0-9]{0,3}$'
      or coalesce(item->>'type', '') not in ('single', 'multiple', 'essay')
  ) then raise exception 'invalid_forms'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as p(item) group by item->>'formNo'
    having count(*) filter (where item->>'type' <> 'essay') <> s.mc_question_count
      or count(*) filter (where item->>'type' = 'essay') <> s.essay_question_count
  ) then raise exception 'invalid_forms'; end if;
  select array_agg(distinct (item->>'formNo')::integer) into v_forms
  from jsonb_array_elements(p_items) as p(item);
  if p_mode = 'append' and exists (select 1 from exam_questions where form_no = any(v_forms)) then
    raise exception 'form_exists';
  end if;
  if p_mode = 'replace' then delete from exam_questions where form_no = any(v_forms); end if;
  select coalesce(max(bank_order), 0) into v_order from exam_questions;
  with input as (
    select item, v_order + ord as bank_order
    from jsonb_array_elements(p_items) with ordinality as p(item, ord)
  ), inserted as (
    insert into exam_questions(bank_order, form_no, question_text, options, question_type, points)
    select bank_order, (item->>'formNo')::integer, item->>'text', coalesce(item->'options', '[]'::jsonb),
      item->>'type', coalesce((item->>'points')::numeric, 1)
    from input order by bank_order
    returning id, bank_order
  )
  insert into question_keys(question_id, correct_option, correct_options, reference_answer)
  select q.id, coalesce(i.item->'correct'->>0, ''), coalesce(i.item->'correct', '[]'::jsonb),
    nullif(i.item->>'referenceAnswer', '')
  from inserted q join input i using (bank_order);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function import_questions(p_mode text, p_items jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_order bigint;
  n integer;
begin
  perform 1 from exam_settings where id = 1 for update;
  if exists (select 1 from exam_attempts) then raise exception 'locked'; end if;
  if p_mode is null or p_mode not in ('append', 'replace') then raise exception 'invalid_mode'; end if;
  if p_mode = 'replace' then delete from exam_questions where form_no is null; end if;
  select coalesce(max(bank_order), 0) into v_order from exam_questions;
  with input as (
    select item, v_order + ord as bank_order
    from jsonb_array_elements(p_items) with ordinality as p(item, ord)
  ), inserted as (
    insert into exam_questions(bank_order, question_text, options, question_type, points)
    select bank_order, item->>'text', coalesce(item->'options', '[]'::jsonb),
      coalesce(item->>'type', 'single'), coalesce((item->>'points')::numeric, 1)
    from input order by bank_order
    returning id, bank_order
  )
  insert into question_keys(question_id, correct_option, correct_options, reference_answer)
  select q.id, coalesce(i.item->'correct'->>0, ''), coalesce(i.item->'correct', '[]'::jsonb),
    nullif(i.item->>'referenceAnswer', '')
  from inserted q join input i using (bank_order);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function start_attempt(
  p_name text, p_email text, p_position text, p_level text,
  p_main_project text, p_token_hash text
) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  s exam_settings;
  v_order uuid[];
  v_id uuid := gen_random_uuid();
  v_deadline timestamptz;
  v_project exam_projects;
  v_email text := lower(btrim(p_email));
  v_participant_order integer;
  v_participant_name text;
  v_form integer;
  v_config jsonb;
  v_shuffle boolean;
  v_choices integer;
  v_essays integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_email, 0));
  if exists (select 1 from exam_attempts where normalized_email = v_email) then raise exception 'email_used'; end if;
  select sequence_number, participant_name into v_participant_order, v_participant_name
  from participant_email_allowlist where email = v_email for share;
  if not found then raise exception 'email_not_allowed'; end if;
  if coalesce(normalize_exam_participant_name(v_participant_name), '') = ''
    or normalize_exam_participant_name(p_name) is distinct from normalize_exam_participant_name(v_participant_name) then
    raise exception 'participant_identity_mismatch';
  end if;
  select * into v_project from exam_projects
  where lower(btrim(name)) = lower(btrim(p_main_project)) and active for share;
  if not found then raise exception 'invalid_project'; end if;
  select * into s from exam_settings where id = 1 for share;
  if not s.active then raise exception 'closed'; end if;
  if now() < s.opening_at then raise exception 'not_open'; end if;
  if now() >= s.closing_at then raise exception 'closed'; end if;
  if s.mc_question_count + s.essay_question_count not between 1 and 1000 then raise exception 'invalid_question_count'; end if;
  if s.fixed_forms_enabled then
    if jsonb_array_length(s.form_plan) = 0 then raise exception 'not_ready'; end if;
    v_config := s.form_plan -> ((v_participant_order - 1) % jsonb_array_length(s.form_plan));
    v_form := (v_config->>'formNo')::integer;
    v_shuffle := (v_config->>'shuffle')::boolean;
    select count(*) filter (where question_type <> 'essay'), count(*) filter (where question_type = 'essay'),
      array_agg(id order by question_type = 'essay', case when v_shuffle then random() end, bank_order)
    into v_choices, v_essays, v_order from exam_questions where active and form_no = v_form;
    if v_choices <> s.mc_question_count or v_essays <> s.essay_question_count then raise exception 'not_ready'; end if;
  else
    with selected_multiple_choice as (
      select id, random() as r from exam_questions
      where active and question_type in ('single', 'multiple') order by r limit s.mc_question_count
    ), selected_essay as (
      select id, random() as r from exam_questions
      where active and question_type = 'essay' order by r limit s.essay_question_count
    ), selected_questions as (
      select id, r, false as is_essay from selected_multiple_choice
      union all select id, r, true as is_essay from selected_essay
    )
    select array_agg(id order by is_essay, r) into v_order from selected_questions;
  end if;
  if coalesce(cardinality(v_order), 0) <> s.mc_question_count + s.essay_question_count then raise exception 'not_ready'; end if;
  v_deadline := least(now() + make_interval(mins => s.duration_minutes), s.closing_at);
  insert into exam_attempts(
    id, full_name, normalized_email, position, candidate_level, main_project, project_id,
    token_hash, deadline_at, question_order, participant_order, participant_list_name, form_no
  ) values (
    v_id, p_name, v_email, p_position, p_level, v_project.name, v_project.id,
    p_token_hash, v_deadline, v_order, v_participant_order, v_participant_name, v_form
  );
  return v_deadline;
end $$;
