-- Resolve Supabase Security Advisor warnings:
-- 1. function_search_path_mutable: set explicit search_path on functions.
-- 2. rls_policy_always_true: tighten newsletter_public_subscribe INSERT check.
-- 3. anon/authenticated_security_definer_function_executable: revoke direct RPC
--    execute from anon/authenticated on trigger functions and server-only RPCs.

-- 1. Fix mutable search_path
alter function public.set_updated_at() set search_path = public;
alter function public.delivery_fee_inr(integer) set search_path = public;
alter function public.next_order_id() set search_path = public;

-- 2. Tighten newsletter_subscribers INSERT RLS policy (replace WITH CHECK (true))
drop policy if exists "newsletter_public_subscribe" on public.newsletter_subscribers;
create policy "newsletter_public_subscribe"
  on public.newsletter_subscribers for insert
  to anon, authenticated
  with check (
    email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    and status = 'subscribed'
  );

-- 3. Revoke direct RPC execution on trigger & server-only SECURITY DEFINER functions
revoke all on function public.guard_profile_role_change() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke all on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end
$$;

revoke all on function public.admin_adjust_stock(text, integer, text) from public, anon, authenticated;
grant execute on function public.admin_adjust_stock(text, integer, text) to service_role;

revoke all on function public.cancel_order_and_restore_stock(text) from public, anon, authenticated;
grant execute on function public.cancel_order_and_restore_stock(text) to service_role;

revoke all on function public.create_order_atomic(uuid, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.create_order_atomic(uuid, jsonb, jsonb, text, text) to service_role;
