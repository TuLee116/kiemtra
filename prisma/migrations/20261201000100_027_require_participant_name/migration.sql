create function normalize_exam_participant_name(p_name text) returns text
language sql immutable strict set search_path = public as $$
  select lower(normalize(btrim(regexp_replace(p_name, '[[:space:] ]+', ' ', 'g')), NFC));
$$;

create function check_exam_attempt_participant_name() returns trigger
language plpgsql set search_path = public as $$
declare
  v_name text;
begin
  select participant_name into v_name
  from participant_email_allowlist
  where email = new.normalized_email
  for share;
  if not found then raise exception 'email_not_allowed'; end if;
  if coalesce(normalize_exam_participant_name(v_name), '') = ''
    or normalize_exam_participant_name(new.full_name) is distinct from normalize_exam_participant_name(v_name) then
    raise exception 'participant_identity_mismatch';
  end if;
  new.participant_list_name := v_name;
  return new;
end $$;

create trigger check_exam_attempt_participant_name_before_insert
before insert on exam_attempts
for each row execute function check_exam_attempt_participant_name();
