-- チーム・利用権限・展覧会データを管理するテーブルとアクセス制御、初期管理者の設定を作成します。
-- Run this in Supabase SQL Editor after creating the initial administrator user.
-- Replace the email and team name in the final block before running it.

create table if not exists public.teams (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    floor_scale double precision not null default 0.5 check (floor_scale > 0 and floor_scale < 1000000),
    public_floor_scale double precision check (public_floor_scale > 0 and public_floor_scale < 1000000),
    venue_walls jsonb,
    venue_walls_revision bigint not null default 0,
    created_by uuid not null references auth.users(id) on delete restrict,
    created_at timestamptz not null default now()
);

alter table public.teams
    add column if not exists public_floor_scale double precision check (public_floor_scale > 0 and public_floor_scale < 1000000),
    add column if not exists venue_walls jsonb,
    add column if not exists venue_walls_revision bigint not null default 0;

create table if not exists public.team_members (
    team_id uuid not null references public.teams(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    role text not null check (role in ('owner', 'editor', 'viewer', 'guest')),
    created_at timestamptz not null default now(),
    primary key (team_id, user_id)
);

create index if not exists team_members_user_id_idx on public.team_members(user_id);

create table if not exists public.exhibitions (
    id uuid primary key default gen_random_uuid(),
    team_id uuid not null references public.teams(id) on delete cascade,
    title text not null,
    data jsonb not null,
    updated_by uuid references auth.users(id) on delete set null,
    updated_at timestamptz not null default now()
);

create index if not exists exhibitions_team_updated_idx
    on public.exhibitions(team_id, updated_at desc);

create or replace function public.current_team_role(target_team_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select m.role
    from public.team_members as m
    where m.team_id = target_team_id and m.user_id = (select auth.uid())
    limit 1
$$;

create or replace function public.is_team_member(target_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.team_members as m
        where m.team_id = target_team_id and m.user_id = (select auth.uid())
    )
$$;

revoke all on function public.current_team_role(uuid) from public;
revoke all on function public.is_team_member(uuid) from public;
grant execute on function public.current_team_role(uuid) to authenticated;
grant execute on function public.is_team_member(uuid) to authenticated;

-- Used by the owner-only invite-member Edge Function for accounts created in advance.
create or replace function public.find_confirmed_invite_user(target_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
    select id from auth.users
    where lower(email) = lower(target_email) and email_confirmed_at is not null
    limit 1
$$;

revoke all on function public.find_confirmed_invite_user(text) from public, anon, authenticated;
grant execute on function public.find_confirmed_invite_user(text) to service_role;

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.exhibitions enable row level security;

revoke all on public.teams, public.team_members, public.exhibitions from anon, authenticated;
grant select on public.teams, public.team_members to authenticated;
grant update (floor_scale) on public.teams to authenticated;
grant update (public_floor_scale) on public.teams to authenticated;
-- Existing projects: run migrations/20261026_shared_venue_walls.sql first.
grant update (venue_walls, venue_walls_revision) on public.teams to authenticated;
grant select, insert, update, delete on public.exhibitions to authenticated;

drop policy if exists "team members can view their team" on public.teams;
create policy "team members can view their team"
    on public.teams for select to authenticated
    using ((select public.is_team_member(id)));

drop policy if exists "editors can update team scale" on public.teams;
create policy "editors can update team scale"
    on public.teams for update to authenticated
    using ((select public.current_team_role(id)) in ('owner', 'editor'))
    with check ((select public.current_team_role(id)) in ('owner', 'editor'));

-- For Realtime notifications, also run migrations/20261020_shared_floor_scale.sql.

drop policy if exists "team members can view membership" on public.team_members;
create policy "team members can view membership"
    on public.team_members for select to authenticated
    using ((select public.is_team_member(team_id)));

drop policy if exists "team members can view exhibitions" on public.exhibitions;
create policy "team members can view exhibitions"
    on public.exhibitions for select to authenticated
    using ((select public.is_team_member(team_id)));

drop policy if exists "editors can create exhibitions" on public.exhibitions;
create policy "editors can create exhibitions"
    on public.exhibitions for insert to authenticated
    with check (
        (select public.current_team_role(team_id)) in ('owner', 'editor', 'guest')
        and updated_by = (select auth.uid())
    );

drop policy if exists "editors can update exhibitions" on public.exhibitions;
create policy "editors can update exhibitions"
    on public.exhibitions for update to authenticated
    using (public.current_team_role(team_id) in ('owner','editor'))
    with check (public.current_team_role(team_id) in ('owner','editor') and updated_by = auth.uid());

drop policy if exists "editors can delete exhibitions" on public.exhibitions;
create policy "editors can delete exhibitions"
    on public.exhibitions for delete to authenticated
    using (public.current_team_role(team_id) in ('owner','editor'));

-- 共有照明を階別に新設し、保存済み展覧会の変更と削除を管理者・編集者に限定する。
-- 既存の展覧会、チーム、縮尺にはデータ更新を行わない。
begin;

create table if not exists public.venue_lighting (
    team_id uuid not null references public.teams(id) on delete cascade,
    floor_id text not null,
    equipment jsonb not null check (jsonb_typeof(equipment) = 'array'),
    revision bigint not null default 1,
    primary key (team_id, floor_id)
);
alter table public.venue_lighting enable row level security;
revoke all on public.venue_lighting from public, anon, authenticated;
grant select, insert, update (equipment, revision) on public.venue_lighting to authenticated;

drop policy if exists lighting_read on public.venue_lighting;
create policy lighting_read on public.venue_lighting for select to authenticated
    using (public.is_team_member(team_id));
drop policy if exists lighting_edit on public.venue_lighting;
create policy lighting_edit on public.venue_lighting for all to authenticated
    using (public.current_team_role(team_id) in ('owner','editor'))
    with check (public.current_team_role(team_id) in ('owner','editor'));

-- 端末時計のずれや同一ミリ秒の連続更新でも、前回と異なる更新日時を返す。
create or replace function public.stamp_exhibition_update()
returns trigger language plpgsql set search_path = '' as $$
begin
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
    return new;
end;
$$;
drop trigger if exists stamp_exhibition_update on public.exhibitions;
create trigger stamp_exhibition_update before update on public.exhibitions
    for each row execute function public.stamp_exhibition_update();
commit;

-- Bootstrap the first administrator after creating their invited user in Authentication > Users.
-- Replace the email and team name, then run this block once.
do $$
declare
    admin_email text := 'c5p31070@bunkyo.ac.jp';
    team_name text := '展覧会チーム';
    admin_id uuid;
    new_team_id uuid;
begin
    select id into admin_id from auth.users where lower(email) = lower(admin_email) limit 1;
    if admin_id is null then
        raise exception 'Admin user not found. Create the invited user in Supabase Auth first.';
    end if;
    insert into public.teams(name, created_by) values (team_name, admin_id)
    returning id into new_team_id;
    insert into public.team_members(team_id, user_id, role)
    values (new_team_id, admin_id, 'owner');
end $$;
