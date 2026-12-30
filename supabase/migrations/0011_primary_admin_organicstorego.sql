-- Make organicstorego@gmail.com the primary admin in Supabase (without hardcoding in app code).
-- 1. Auto-assign role = 'admin' in public.handle_new_user() when organicstorego@gmail.com registers.
-- 2. Backfill / promote organicstorego@gmail.com in public.profiles if already present in auth.users.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full_name text;
  v_phone text;
  v_role text;
begin
  v_full_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    ''
  );
  v_phone := coalesce(
    nullif(new.phone, ''),
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    ''
  );
  v_role := case
    when lower(coalesce(new.email, '')) = 'organicstorego@gmail.com' then 'admin'
    else 'customer'
  end;

  insert into public.profiles (id, full_name, email, phone, role)
  values (
    new.id,
    v_full_name,
    new.email,
    v_phone,
    v_role
  )
  on conflict (id) do update
    set
      email = coalesce(excluded.email, public.profiles.email),
      full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
      phone = coalesce(nullif(public.profiles.phone, ''), excluded.phone),
      role = case
        when lower(coalesce(excluded.email, '')) = 'organicstorego@gmail.com' then 'admin'
        else public.profiles.role
      end;

  insert into public.notification_preferences (user_id, order_updates, offers, newsletter)
  values (new.id, true, true, false)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

-- Promote organicstorego@gmail.com if the user already exists in auth.users / public.profiles
insert into public.profiles (id, full_name, email, phone, role)
select
  u.id,
  coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), 'GoOrganic Admin'),
  u.email,
  coalesce(nullif(u.phone, ''), nullif(u.raw_user_meta_data ->> 'phone', ''), ''),
  'admin'
from auth.users u
where lower(coalesce(u.email, '')) = 'organicstorego@gmail.com'
on conflict (id) do update
  set role = 'admin',
      email = excluded.email;
