-- Partial B-tree indexes for Stripe webhook lookups by subscription or customer ID.
-- Eliminates full-table scans on public.subscriptions during invoice and subscription webhooks.
-- Undo:
--   DROP INDEX IF EXISTS public.idx_subscriptions_provider_sub_id;
--   DROP INDEX IF EXISTS public.idx_subscriptions_provider_cust_id;

CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_sub_id
  ON public.subscriptions (payment_provider_sub_id)
  WHERE payment_provider_sub_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_cust_id
  ON public.subscriptions (payment_provider_cust_id)
  WHERE payment_provider_cust_id IS NOT NULL;
