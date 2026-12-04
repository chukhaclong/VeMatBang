-- Schema lưu trữ bản vẽ & cấu hình Mặt Bằng Studio trên Supabase (PostgreSQL)

create table if not exists public.mat_bang_plans (
  id text primary key,
  title text not null default 'Mặt bằng mặc định',
  items jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.mat_bang_plans enable row level security;

-- Cho phép ứng dụng web (anon key) đọc / ghi bản vẽ theo id
drop policy if exists "Allow anon read mat_bang_plans" on public.mat_bang_plans;
create policy "Allow anon read mat_bang_plans"
  on public.mat_bang_plans for select
  to anon, authenticated
  using (true);

drop policy if exists "Allow anon upsert mat_bang_plans" on public.mat_bang_plans;
create policy "Allow anon upsert mat_bang_plans"
  on public.mat_bang_plans for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Allow anon update mat_bang_plans" on public.mat_bang_plans;
create policy "Allow anon update mat_bang_plans"
  on public.mat_bang_plans for update
  to anon, authenticated
  using (true)
  with check (true);
