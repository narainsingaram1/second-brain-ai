-- Connected apps beyond Google, news from them, and follow-ups. Additive: every existing record, connection and
-- credential stays valid. Apply before deploying the app version that uses them.

-- Follow-ups: what the user is waiting on (collection followUps).
create or replace function public.record_collections()
returns text[] language sql immutable set search_path = '' as $$
  select array['tasks','goals','habits','journalEntries','knowledgeItems','events','trackerItems','workspaces','healthDays',
    'workouts','workoutPlans','progressPhotos','nutritionLogs','customFoods','noteFolders','routines','studioFiles','checkIns','experiments','followUps','conversations','study.courses','study.folders','study.documents','study.decks','study.quizzes','memory']
$$;
create index if not exists brain_records_live_follow_ups on public.brain_records (user_id)
  where collection = 'followUps' and not deleted;

-- GitHub, and any app with an MCP server (mcp:<name>). Tokens and MCP addresses are sealed in user_secrets.
alter table public.user_secrets drop constraint if exists user_secrets_name_check;
alter table public.user_secrets add constraint user_secrets_name_check check (name in ('openrouter', 'google', 'github') or name ~ '^mcp:[a-z0-9-]{1,40}$');
alter table public.connections drop constraint if exists connections_provider_check;
alter table public.connections add constraint connections_provider_check check (provider in ('google', 'github') or provider ~ '^mcp:[a-z0-9-]{1,40}$');
alter table public.connections add column if not exists label text check (length(label) <= 60);
-- For an MCP app: the tools it offered when it was connected.
alter table public.connections add column if not exists config jsonb check (octet_length(config::text) <= 524288);
-- Off until the user turns it on: watching email sends its sender, subject and first line to their AI provider.
alter table public.connections add column if not exists watch boolean not null default false;
alter table public.connections add column if not exists checked_at timestamptz;

create table if not exists public.app_updates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  source text not null check (length(source) between 1 and 50),
  -- The same news is stored once, however often it is seen.
  external_id text not null check (length(external_id) between 1 and 300),
  kind text not null check (kind in ('email','reply','event','github')),
  title text not null check (length(title) between 1 and 300),
  detail text not null default '' check (length(detail) <= 500),
  link text check (link ~ '^https://' and length(link) <= 2000),
  ref text check (length(ref) <= 300),
  importance text not null check (importance in ('now','today','fyi')),
  why text not null default '' check (length(why) <= 200),
  next text not null default 'read' check (next in ('reply','task','event','read','none')),
  status text not null default 'new' check (status in ('new','seen','done')),
  happened_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (user_id, source, external_id)
);
create index if not exists app_updates_open on public.app_updates (user_id, created_at desc) where status <> 'done';
alter table public.app_updates enable row level security;
revoke all on public.app_updates from public, anon, authenticated;
grant select, insert, update, delete on public.app_updates to authenticated;
create policy app_updates_own on public.app_updates for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

do $$
begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant select on public.connections, public.app_updates to service_role;
  end if;
end;
$$;
