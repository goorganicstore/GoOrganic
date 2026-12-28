-- Enforce unique non-empty phone numbers on profiles so customers can
-- sign in unambiguously using either email or registered mobile number.

create unique index if not exists idx_profiles_phone_unique
  on public.profiles (phone)
  where phone <> '';
