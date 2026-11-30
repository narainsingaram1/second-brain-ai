-- PostgREST 14 automatically retries SQLSTATE 40001. A stale workspace revision
-- requires the client to fetch a new revision, so send HTTP 409 without an API retry.
do $$
declare
  target regprocedure;
  definition text;
  old_code constant text := 'using errcode = ''40001''';
  conflict_code constant text := 'using errcode = ''PT409''';
begin
  foreach target in array array[
    'public.save_brain(jsonb,bigint,uuid)'::regprocedure,
    'public.save_brain_prefs(jsonb,bigint)'::regprocedure,
    'public.save_brain_prefs_patch(jsonb,text[],bigint)'::regprocedure,
    'public.brains_guard_layout()'::regprocedure
  ] loop
    definition := pg_get_functiondef(target);
    if strpos(definition, old_code) > 0 then
      execute replace(definition, old_code, conflict_code);
    elsif strpos(definition, conflict_code) = 0 then
      raise exception 'Expected revision conflict handler in %', target;
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
