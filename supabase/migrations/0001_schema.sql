-- Investment committee portal: tables, access rules and helper functions.
-- Run once in the Supabase SQL editor (Project > SQL editor > New query).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Only emails on this list can create an account.
create table if not exists public.invites (
  email text primary key,
  invited_by uuid,
  created_at timestamptz not null default now()
);

-- One row per signed-in person. Created automatically when an invited person signs up.
create table if not exists public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text,
  is_admin boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'approved', 'suspended')),
  title text,
  organisation text,
  skills text,
  hours_per_week numeric,
  capital_range text,
  guarantee_comfort text,
  target_industries text[] not null default '{}',
  bio text,
  profile_completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.deals (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_source text,
  name_confidence text,
  name_evidence text,
  ref text,
  location text,
  industry text,
  years_operating numeric,
  asking_price numeric,
  revenue numeric,
  sde numeric,
  ebitda numeric,
  add_backs numeric,
  existing_debt numeric,
  staff integer,
  customers integer,
  owner_hours numeric,
  seller_financing text,
  reason_for_sale text,
  included_assets text,
  lease_notes text,
  financials_placeholder boolean not null default true,
  stage text not null default 'reviewing',
  created_by uuid references public.members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Seller contact details, kept apart from the main deal record.
create table if not exists public.deal_contacts (
  deal_id uuid primary key references public.deals(id) on delete cascade,
  contact_name text,
  contact_email text,
  contact_phone text
);

-- One score per member per deal. Drafts have submitted_at = null; submitting locks the row.
create table if not exists public.scores (
  deal_id uuid references public.deals(id) on delete cascade,
  member_id uuid references public.members(id) on delete cascade,
  factors jsonb not null default '{}'::jsonb,
  dealbreaker boolean not null default false,
  dealbreaker_note text,
  rationale text,
  submitted_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (deal_id, member_id)
);

create table if not exists public.news_items (
  id uuid primary key default gen_random_uuid(),
  url text not null unique,
  title text not null,
  source text,
  published_at timestamptz,
  summary text,
  tags text[] not null default '{}',
  fetched_at timestamptz not null default now()
);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null
);

insert into public.settings (key, value)
values ('thresholds', '{"rate":9,"term":10,"ltv":80,"dscrMin":1.5,"pursue":70,"pass":50,"spread":30}')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Helper functions (security definer, so policies can use them safely)
-- ---------------------------------------------------------------------------

create or replace function public.is_approved()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where id = auth.uid() and status = 'approved');
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where id = auth.uid() and status = 'approved' and is_admin);
$$;

-- A deal is revealed when every approved member has submitted a score for it.
create or replace function public.revealed(d uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.deals where id = d)
    and exists (select 1 from public.members where status = 'approved')
    and not exists (
      select 1 from public.members m
      where m.status = 'approved'
        and not exists (
          select 1 from public.scores s
          where s.deal_id = d and s.member_id = m.id and s.submitted_at is not null
        )
    );
$$;

-- Weighted score on a 0 to 100 scale, from {"factor": {"s": 1-5, "w": weight}}.
create or replace function public.score_total(f jsonb)
returns numeric language sql immutable as $$
  select case when sum((v->>'w')::numeric) > 0
              then sum((v->>'s')::numeric * (v->>'w')::numeric) / sum((v->>'w')::numeric) * 20
         end
  from jsonb_each(f) as x(k, v);
$$;

-- ---------------------------------------------------------------------------
-- Invite-only sign-up: creating an account fails unless the email is invited.
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.invites i where lower(i.email) = lower(new.email)) then
    raise exception 'This email has not been invited to the portal.';
  end if;
  insert into public.members (id, email, status)
  values (new.id, lower(new.email), 'pending');
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Members can edit their own profile, but not their status, admin flag or email.
-- Changes made without a signed-in user (the SQL editor) pass through.
create or replace function public.members_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.status := old.status;
    new.is_admin := old.is_admin;
    new.email := old.email;
  end if;
  return new;
end $$;

drop trigger if exists members_guard on public.members;
create trigger members_guard
  before update on public.members
  for each row execute function public.members_guard();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.invites enable row level security;
alter table public.members enable row level security;
alter table public.deals enable row level security;
alter table public.deal_contacts enable row level security;
alter table public.scores enable row level security;
alter table public.news_items enable row level security;
alter table public.settings enable row level security;

drop policy if exists invites_admin on public.invites;
create policy invites_admin on public.invites
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists members_read on public.members;
create policy members_read on public.members
  for select using (id = auth.uid() or public.is_approved());
drop policy if exists members_update_own on public.members;
create policy members_update_own on public.members
  for update using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists members_update_admin on public.members;
create policy members_update_admin on public.members
  for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists deals_read on public.deals;
create policy deals_read on public.deals
  for select using (public.is_approved());
drop policy if exists deals_insert on public.deals;
create policy deals_insert on public.deals
  for insert with check (public.is_approved() and created_by = auth.uid());
drop policy if exists deals_update on public.deals;
create policy deals_update on public.deals
  for update using (public.is_approved()) with check (public.is_approved());
drop policy if exists deals_delete on public.deals;
create policy deals_delete on public.deals
  for delete using (public.is_admin());

drop policy if exists contacts_read on public.deal_contacts;
create policy contacts_read on public.deal_contacts
  for select using (public.is_approved());
drop policy if exists contacts_insert on public.deal_contacts;
create policy contacts_insert on public.deal_contacts
  for insert with check (public.is_approved());
drop policy if exists contacts_update on public.deal_contacts;
create policy contacts_update on public.deal_contacts
  for update using (public.is_approved()) with check (public.is_approved());
drop policy if exists contacts_delete on public.deal_contacts;
create policy contacts_delete on public.deal_contacts
  for delete using (public.is_admin());

-- Blind scoring: you always see your own scores. Others' scores appear only once the deal is revealed.
drop policy if exists scores_read on public.scores;
create policy scores_read on public.scores
  for select using (member_id = auth.uid() or (public.is_approved() and public.revealed(deal_id)));
drop policy if exists scores_insert on public.scores;
create policy scores_insert on public.scores
  for insert with check (member_id = auth.uid() and public.is_approved());
drop policy if exists scores_update_draft on public.scores;
create policy scores_update_draft on public.scores
  for update using (member_id = auth.uid() and submitted_at is null) with check (member_id = auth.uid());

-- News is written by the scheduled job using the service role key, which bypasses these rules.
drop policy if exists news_read on public.news_items;
create policy news_read on public.news_items
  for select using (public.is_approved());

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings
  for select using (public.is_approved());
drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings
  for all using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- Pipeline summary. Scores are aggregated here and only shown once revealed.
-- ---------------------------------------------------------------------------

create or replace function public.get_pipeline()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_approved() then
    raise exception 'Not approved';
  end if;
  return coalesce((
    select jsonb_agg(p order by p.created_at desc)
    from (
      select
        d.id, d.name, d.name_confidence, d.location, d.industry,
        d.asking_price, d.sde, d.stage, d.financials_placeholder, d.created_at,
        (select count(*) from public.scores s where s.deal_id = d.id and s.submitted_at is not null) as submitted,
        (select count(*) from public.members m where m.status = 'approved') as approved,
        public.revealed(d.id) as revealed,
        case when public.revealed(d.id) then
          (select avg(public.score_total(s.factors)) from public.scores s
             where s.deal_id = d.id and s.submitted_at is not null)
        end as avg_score,
        case when public.revealed(d.id) then
          (select bool_or(s.dealbreaker) from public.scores s
             where s.deal_id = d.id and s.submitted_at is not null)
        end as flagged
      from public.deals d
    ) p
  ), '[]'::jsonb);
end $$;
