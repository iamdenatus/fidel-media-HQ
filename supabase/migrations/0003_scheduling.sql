-- Publishing schedule, reminders and push notifications. Additive only.

create table public.schedule_items (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.content(id) on delete cascade,
  platform text not null check (platform in ('youtube','instagram','linkedin')),
  publish_at timestamptz not null,
  state text not null default 'planned' check (state in ('planned','paused','cancelled','published','failed')),
  auto_publish boolean not null default false,
  basis text not null default 'manual' check (basis in ('manual','estimate','measured')),
  attempts int not null default 0,
  claimed_at timestamptz,
  last_error text,
  published_url text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);
-- One live entry per content and platform: no double scheduling, no double upload.
create unique index schedule_one_live on public.schedule_items(content_id, platform) where state in ('planned','paused','failed');

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  endpoint text not null unique check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.schedule_items(id) on delete cascade,
  kind text not null check (kind in ('soon','due','missed','published','failed')),
  due_key timestamptz not null,
  title text not null,
  body text not null,
  url text not null default '/calendar',
  delivered int not null default 0,
  attempts int not null default 0,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (item_id, kind, due_key)
);

alter table public.schedule_items enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notifications enable row level security;
create policy member_all on public.schedule_items for all to authenticated using (public.is_member()) with check (public.is_member());
create policy member_all on public.notifications for all to authenticated using (public.is_member()) with check (public.is_member());
create policy own_devices on public.push_subscriptions for all to authenticated
  using (public.is_member() and user_id = auth.uid()) with check (public.is_member() and user_id = auth.uid());
grant select, insert, update, delete on public.schedule_items, public.push_subscriptions, public.notifications to authenticated;
revoke all on public.schedule_items, public.push_subscriptions, public.notifications from anon;

-- Publishing by hand or by API closes the matching schedule entry.
create function public.close_schedule() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'published' then
    update schedule_items set state = 'published', published_url = new.url, published_at = new.created_at, last_error = null
    where content_id = new.content_id and platform = new.platform and state in ('planned','paused','failed');
  end if;
  return new;
end $$;
create trigger publication_closes_schedule after insert on public.publications for each row execute function public.close_schedule();

-- The background job has no signed-in user. It proves itself with a secret; only its hash is stored, outside the API.
create schema if not exists private;
create table private.worker_auth (hash text primary key);
create function private.check_worker(secret text) returns void language plpgsql security definer set search_path = private, public as $$
begin
  if not exists (select 1 from private.worker_auth where hash = encode(sha256(convert_to(secret, 'utf8')), 'hex')) then
    raise exception 'Not allowed';
  end if;
end $$;

create function public.worker_tick(secret text) returns jsonb language plpgsql security definer set search_path = public as $$
declare claimed jsonb;
begin
  perform private.check_worker(secret);
  insert into notifications(item_id, kind, due_key, title, body, url)
  select s.id, k.kind, s.publish_at,
    case k.kind when 'soon' then 'In 30 minutes: ' when 'due' then 'Time to publish: ' else 'Missed: ' end || left(c.title, 80),
    initcap(s.platform) || ' at ' || to_char(s.publish_at at time zone 'Africa/Dar_es_Salaam', 'HH24:MI, DD Mon') ||
      case when c.status in ('draft','pending') then '. It still needs your review and approval.'
           when k.kind = 'missed' then '. It is still waiting for you.'
           when s.auto_publish and s.platform = 'linkedin' then '. It will post automatically.'
           else '. Open to publish.' end,
    case when c.status in ('draft','pending') then '/studio/' || c.id else '/calendar' end
  from schedule_items s join content c on c.id = s.content_id
  cross join (values ('soon'), ('due'), ('missed')) k(kind)
  where s.state = 'planned' and case k.kind
    when 'soon' then now() >= s.publish_at - interval '30 minutes' and now() < s.publish_at
    when 'due' then now() >= s.publish_at and now() < s.publish_at + interval '1 hour'
    else now() >= s.publish_at + interval '1 hour' and now() < s.publish_at + interval '7 days' end
  on conflict (item_id, kind, due_key) do nothing;

  -- Claim before posting, so two runs can never post the same item.
  with due as (
    update schedule_items s set claimed_at = now(), attempts = attempts + 1
    from content c
    where c.id = s.content_id and s.state = 'planned' and s.auto_publish and s.platform = 'linkedin'
      and s.claimed_at is null and s.attempts < 3 and s.publish_at <= now() and s.publish_at > now() - interval '1 day'
      and c.status in ('approved','scheduled','failed')
      and not exists (select 1 from publications p where p.content_id = c.id and p.platform = s.platform and p.status = 'published')
    returning s.id item_id, concat_ws(E'\n\n', coalesce(nullif(c.data->>'linkedin',''), c.data->>'caption'),
      (select string_agg(h, ' ') from jsonb_array_elements_text(coalesce(c.data->'hashtags','[]')) h)) post
  ) select coalesce(jsonb_agg(to_jsonb(due)), '[]') into claimed from due;

  return jsonb_build_object(
    'publish', claimed,
    'pending', (select coalesce(jsonb_agg(to_jsonb(n)), '[]') from (select id, title, body, url from notifications
       where delivered_at is null and attempts < 5 and created_at > now() - interval '1 day' order by created_at limit 5) n),
    'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)), '[]')
       from push_subscriptions p join members m on m.user_id = p.user_id),
    'plan', case when coalesce((select value->>'auto' from settings where key = 'schedule'), 'true') = 'false' then null else jsonb_build_object(
       'content', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'format', c.format, 'platform', c.platform)), '[]') from content c
          where c.status = 'approved' and not exists (select 1 from schedule_items s where s.content_id = c.id)
            and not exists (select 1 from publications p where p.content_id = c.id and p.status = 'published')),
       'items', (select coalesce(jsonb_agg(jsonb_build_object('platform', platform, 'publish_at', publish_at)), '[]') from schedule_items
          where state in ('planned','paused') and publish_at > now() - interval '1 day'),
       'history', (select coalesce(jsonb_agg(jsonb_build_object('platform', p.platform, 'published_at', coalesce(s.published_at, p.created_at), 'views', m.views, 'recorded_on', m.recorded_on)), '[]')
          from publications p
          join lateral (select views, recorded_on from metrics where publication_id = p.id and views is not null order by recorded_on desc limit 1) m on true
          left join schedule_items s on s.content_id = p.content_id and s.platform = p.platform and s.state = 'published'
          where p.status = 'published')) end
  );
end $$;

create function public.worker_report(secret text, report jsonb) returns void language plpgsql security definer set search_path = public as $$
declare r jsonb; s schedule_items; c content;
begin
  perform private.check_worker(secret);
  for r in select * from jsonb_array_elements(coalesce(report->'sent', '[]')) loop
    update notifications set attempts = attempts + 1, delivered = (r->>'delivered')::int, last_error = r->>'error',
      delivered_at = case when (r->>'delivered')::int > 0 then now() end where id = (r->>'id')::uuid;
  end loop;
  delete from push_subscriptions where endpoint in (select jsonb_array_elements_text(coalesce(report->'gone', '[]')));
  for r in select * from jsonb_array_elements(coalesce(report->'published', '[]')) loop
    select * into s from schedule_items where id = (r->>'item_id')::uuid;
    select * into c from content where id = s.content_id;
    continue when c.id is null;
    if (r->>'ok')::boolean then
      insert into publications(content_id, agent, platform, method, status, url) values (c.id, c.agent, s.platform, 'api', 'published', nullif(r->>'url',''));
      update content set status = 'published' where id = c.id;
    elsif (r->>'retry')::boolean and s.attempts < 3 then
      update schedule_items set claimed_at = null, last_error = r->>'error' where id = s.id;
    else
      update schedule_items set state = 'failed', last_error = r->>'error' where id = s.id;
      insert into publications(content_id, agent, platform, method, status, error) values (c.id, c.agent, s.platform, 'api', 'failed', r->>'error');
    end if;
    if (r->>'ok')::boolean or not (r->>'retry')::boolean or s.attempts >= 3 then
      insert into notifications(item_id, kind, due_key, title, body)
      values (s.id, case when (r->>'ok')::boolean then 'published' else 'failed' end, s.publish_at,
        case when (r->>'ok')::boolean then 'Published: ' else 'Publishing failed: ' end || left(c.title, 80),
        coalesce(nullif(r->>'error',''), 'Posted to ' || initcap(s.platform))) on conflict (item_id, kind, due_key) do nothing;
    end if;
  end loop;
  for r in select * from jsonb_array_elements(coalesce(report->'planned', '[]')) loop
    insert into schedule_items(content_id, platform, publish_at, basis)
    values ((r->>'content_id')::uuid, r->>'platform', (r->>'publish_at')::timestamptz, r->>'basis') on conflict do nothing;
  end loop;
end $$;

revoke execute on function public.worker_tick(text), public.worker_report(text, jsonb) from public;
grant execute on function public.worker_tick(text), public.worker_report(text, jsonb) to anon;
