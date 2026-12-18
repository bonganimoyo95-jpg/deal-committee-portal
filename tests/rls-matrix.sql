-- M2 access test matrix. Run this in the Supabase SQL Editor (as the project owner).
-- It creates one function, runs it, and prints a row per check with pass true or false.
-- Requires that you are already an approved admin (README step 6).
--
-- Covered now: outsider (signed in, not on the members list) and admin.
-- Needs real partner accounts, so it is run during M3/M4 testing:
--   pending member, approved non-admin member, suspended member,
--   the members guard (a non-admin cannot promote themselves), and blind reveal (M8).

create or replace function public.run_rls_matrix()
returns table (check_name text, expected text, actual text, pass boolean)
language plpgsql security definer set search_path = public as $$
declare
  admin_id uuid;
  outsider_id uuid := gen_random_uuid();
  n bigint;
  total_deals bigint;
  total_members bigint;
  total_invites bigint;
  total_settings bigint;
begin
  select id into admin_id from public.members where is_admin limit 1;
  if admin_id is null then
    raise exception 'No admin found. Complete the admin step in the README first.';
  end if;

  select count(*) into total_deals from public.deals;
  select count(*) into total_members from public.members;
  select count(*) into total_invites from public.invites;
  select count(*) into total_settings from public.settings;

  -- ---------------------------------------------------------------
  -- Outsider: a signed-in user with no members row
  -- ---------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', outsider_id, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.deals;
  check_name := 'outsider reads deals'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  select count(*) into n from public.members;
  check_name := 'outsider reads members'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  select count(*) into n from public.scores;
  check_name := 'outsider reads scores'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  select count(*) into n from public.deal_contacts;
  check_name := 'outsider reads seller contacts'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  select count(*) into n from public.invites;
  check_name := 'outsider reads invite list'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  select count(*) into n from public.settings;
  check_name := 'outsider reads settings'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  select count(*) into n from public.news_items;
  check_name := 'outsider reads news'; expected := '0'; actual := n::text; pass := (n = 0); return next;

  begin
    perform public.get_pipeline();
    check_name := 'outsider calls get_pipeline'; expected := 'error'; actual := 'no error'; pass := false; return next;
  exception when others then
    check_name := 'outsider calls get_pipeline'; expected := 'error'; actual := 'error'; pass := true; return next;
  end;

  begin
    insert into public.deals (name, created_by) values ('matrix test', outsider_id);
    check_name := 'outsider inserts a deal'; expected := 'blocked'; actual := 'inserted'; pass := false; return next;
  exception when others then
    check_name := 'outsider inserts a deal'; expected := 'blocked'; actual := 'blocked'; pass := true; return next;
  end;

  begin
    insert into public.invites (email) values ('matrix-outsider@example.com');
    check_name := 'outsider adds an invite'; expected := 'blocked'; actual := 'inserted'; pass := false; return next;
  exception when others then
    check_name := 'outsider adds an invite'; expected := 'blocked'; actual := 'blocked'; pass := true; return next;
  end;

  begin
    insert into public.scores (deal_id, member_id, factors) values (gen_random_uuid(), outsider_id, '{}'::jsonb);
    check_name := 'outsider inserts a score'; expected := 'blocked'; actual := 'inserted'; pass := false; return next;
  exception when others then
    check_name := 'outsider inserts a score'; expected := 'blocked'; actual := 'blocked'; pass := true; return next;
  end;

  reset role;

  -- ---------------------------------------------------------------
  -- Admin: approved and is_admin
  -- ---------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.deals;
  check_name := 'admin reads all deals'; expected := total_deals::text; actual := n::text; pass := (n = total_deals); return next;

  select count(*) into n from public.members;
  check_name := 'admin reads all members'; expected := total_members::text; actual := n::text; pass := (n = total_members); return next;

  select count(*) into n from public.invites;
  check_name := 'admin reads invite list'; expected := total_invites::text; actual := n::text; pass := (n = total_invites); return next;

  select count(*) into n from public.settings;
  check_name := 'admin reads settings'; expected := total_settings::text; actual := n::text; pass := (n = total_settings); return next;

  begin
    perform public.get_pipeline();
    check_name := 'admin calls get_pipeline'; expected := 'no error'; actual := 'no error'; pass := true; return next;
  exception when others then
    check_name := 'admin calls get_pipeline'; expected := 'no error'; actual := 'error'; pass := false; return next;
  end;

  reset role;

  -- ---------------------------------------------------------------
  -- Result
  -- ---------------------------------------------------------------
  check_name := 'outsider id used for tests'; expected := 'not a member'; actual := 'not a member';
  pass := not exists (select 1 from public.members where id = outsider_id); return next;
end;
$$;

select * from public.run_rls_matrix();
