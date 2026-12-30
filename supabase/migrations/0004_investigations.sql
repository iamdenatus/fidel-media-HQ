-- Evidence from application investigations lives with its research record. Additive only.
alter table public.research add column if not exists investigation jsonb;
