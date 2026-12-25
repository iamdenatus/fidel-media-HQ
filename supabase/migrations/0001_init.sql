-- FIDEL MEDIA HQ: schema, row level security and editorial rules.
-- Run once in the Supabase SQL editor (or `supabase db push`).

create table public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'editor' check (role in ('admin','editor')),
  created_at timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as
$$ select exists(select 1 from members where user_id = auth.uid()) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists(select 1 from members where user_id = auth.uid() and role = 'admin') $$;

-- The first signed-in user becomes the owner. Everyone after that has no access until an admin adds them.
create or replace function public.claim_ownership() returns text
language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  lock table members in exclusive mode;
  if not exists(select 1 from members) then
    insert into members(user_id, email, role)
    values (auth.uid(), (select email from auth.users where id = auth.uid()), 'admin');
  end if;
  select role into r from members where user_id = auth.uid();
  return r;
end $$;

create table public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.research (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('tech','spatial')),
  topic text not null check (length(topic) between 2 and 300),
  summary text not null default '',
  claims jsonb not null default '[]',
  gaps jsonb not null default '[]',
  ai_provider text,
  created_at timestamptz not null default now(),
  unique (id, agent)
);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  research_id uuid not null,
  agent text not null,
  ref text not null,
  title text not null,
  url text not null check (url ~* '^https?://'),
  publisher text,
  kind text not null default 'web',
  excerpt text,
  accessed_at timestamptz not null default now(),
  foreign key (research_id, agent) references public.research(id, agent) on delete cascade
);

create table public.knowledge (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('tech','spatial')),
  title text not null check (length(title) between 1 and 300),
  body text not null default '',
  source_url text check (source_url is null or source_url = '' or source_url ~* '^https?://'),
  created_at timestamptz not null default now()
);

create table public.ideas (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('tech','spatial')),
  title text not null,
  angle text not null default '',
  series text,
  research_id uuid,
  created_at timestamptz not null default now(),
  foreign key (research_id, agent) references public.research(id, agent) on delete set null (research_id)
);

create table public.content (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('tech','spatial')),
  research_id uuid,
  title text not null check (length(title) between 1 and 300),
  series text,
  format text not null default 'short' check (format in ('youtube','short','reel','carousel','linkedin')),
  platform text not null default 'youtube' check (platform in ('youtube','instagram','linkedin')),
  language text not null default 'sw' check (language in ('sw','en')),
  data jsonb not null default '{}',
  quality jsonb,
  status text not null default 'draft' check (status in ('draft','pending','approved','scheduled','published','failed')),
  approved_at timestamptz,
  approved_by uuid,
  scheduled_at timestamptz,
  ai_provider text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, agent),
  -- An agent can only build on its own research.
  foreign key (research_id, agent) references public.research(id, agent) on delete set null (research_id)
);

-- Nothing is published without approval; editing approved work sends it back to draft.
create or replace function public.enforce_approval() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if new.status not in ('draft','pending') then raise exception 'New content must start as draft'; end if;
    new.approved_at := null; new.approved_by := null;
    return new;
  end if;
  new.approved_at := old.approved_at; new.approved_by := old.approved_by;
  if (new.data is distinct from old.data or new.title is distinct from old.title
      or new.format is distinct from old.format or new.language is distinct from old.language)
     and old.status <> 'published' then
    new.status := 'draft'; new.approved_at := null; new.approved_by := null;
    return new;
  end if;
  if old.status = 'published' and (new.data is distinct from old.data or new.title is distinct from old.title) then
    raise exception 'Published content is locked. Add a correction instead.';
  end if;
  if new.status = 'approved' and old.status <> 'approved' then
    if not is_admin() then raise exception 'Only an admin can approve content'; end if;
    new.approved_at := now(); new.approved_by := auth.uid();
  end if;
  if new.status in ('draft','pending') then new.approved_at := null; new.approved_by := null; end if;
  if new.status in ('scheduled','published','failed') and new.approved_at is null then
    raise exception 'Content must be approved first';
  end if;
  return new;
end $$;

create trigger content_approval before insert or update on public.content
for each row execute function public.enforce_approval();

create table public.corrections (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.content(id) on delete cascade,
  note text not null check (length(note) > 3),
  created_at timestamptz not null default now()
);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('tech','spatial')),
  content_id uuid references public.content(id) on delete set null,
  name text not null,
  path text not null,
  mime text not null,
  credit text not null,
  license text not null check (license in ('own','licensed','public_domain','cc','generated')),
  created_at timestamptz not null default now()
);

create table public.publications (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null,
  agent text not null,
  platform text not null check (platform in ('youtube','instagram','linkedin')),
  method text not null check (method in ('manual','api')),
  status text not null check (status in ('published','failed')),
  url text check (url is null or url = '' or url ~* '^https?://'),
  error text,
  created_at timestamptz not null default now(),
  foreign key (content_id, agent) references public.content(id, agent) on delete cascade
);

create table public.metrics (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.publications(id) on delete cascade,
  recorded_on date not null default current_date,
  views bigint check (views >= 0),
  likes bigint check (likes >= 0),
  comments bigint check (comments >= 0),
  shares bigint check (shares >= 0),
  followers bigint check (followers >= 0),
  source text not null default 'manual',
  unique (publication_id, recorded_on)
);

create table public.slots (
  id uuid primary key default gen_random_uuid(),
  agent text not null check (agent in ('tech','spatial')),
  weekday int not null check (weekday between 0 and 6), -- 0 = Sunday
  at_time time not null default '18:00',
  label text not null,
  platforms text[] not null default '{youtube}',
  every_weeks int not null default 1 check (every_weeks between 1 and 8),
  starts_on date not null default current_date,
  active boolean not null default true
);

insert into public.slots(agent, weekday, label) values
 ('tech',1,'Tech Apps review'),
 ('spatial',2,'Spatial Technology'),
 ('tech',3,'Hidden Features'),
 ('spatial',4,'Geospatial Innovation'),
 ('tech',5,'Trending Technology'),
 ('spatial',6,'Spatial Case Study'),
 ('tech',0,'Weekly Discoveries and Highlights');

create table public.logs (
  id bigint generated always as identity primary key,
  level text not null default 'info',
  event text not null,
  detail text,
  created_at timestamptz not null default now()
);

-- Row level security: members only, everywhere.
do $$ declare t text; begin
  foreach t in array array['settings','research','sources','knowledge','ideas','content','corrections','media','publications','metrics','slots','logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy member_all on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', t);
  end loop;
end $$;

alter table public.members enable row level security;
create policy members_read on public.members for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy members_admin on public.members for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;
revoke execute on function public.claim_ownership() from public;
grant execute on function public.claim_ownership(), public.is_member(), public.is_admin() to authenticated;
