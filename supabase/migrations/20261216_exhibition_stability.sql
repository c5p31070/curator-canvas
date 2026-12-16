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

alter policy "editors can update exhibitions" on public.exhibitions
    using (public.current_team_role(team_id) in ('owner','editor'))
    with check (public.current_team_role(team_id) in ('owner','editor') and updated_by = auth.uid());
alter policy "editors can delete exhibitions" on public.exhibitions
    using (public.current_team_role(team_id) in ('owner','editor'));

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
