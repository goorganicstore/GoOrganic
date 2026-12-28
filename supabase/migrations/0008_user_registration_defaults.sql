-- Provision default notification preferences and safely coalesce phone/name
-- whenever a new user registers via Supabase Auth (email or OAuth).

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full_name text;
  v_phone text;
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

  insert into public.profiles (id, full_name, email, phone, role)
  values (
    new.id,
    v_full_name,
    new.email,
    v_phone,
    'customer'
  )
  on conflict (id) do update
    set
      email = coalesce(excluded.email, public.profiles.email),
      full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
      phone = coalesce(nullif(public.profiles.phone, ''), excluded.phone);

  insert into public.notification_preferences (user_id, order_updates, offers, newsletter)
  values (new.id, true, true, false)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

-- Backfill notification_preferences for any existing auth/profile users
insert into public.notification_preferences (user_id, order_updates, offers, newsletter)
select id, true, true, false
from public.profiles
on conflict (user_id) do nothing;
