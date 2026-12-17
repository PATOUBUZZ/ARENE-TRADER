-- =====================================================================
-- TradeArena — SCHÉMA SUPABASE (PostgreSQL)
-- ---------------------------------------------------------------------
-- À exécuter UNE FOIS dans : Supabase › SQL Editor › New query › Run
--
-- Contenu :
--   1. Fonctions utilitaires
--   2. Tables (profils, trades, capital, formations, affrontements…)
--   3. Triggers (rôle/statut imposés côté serveur, nettoyage)
--   4. Fonctions appelées par l'application (likes, suppression de compte)
--   5. Vue trade_stats (chiffres des trades privés pour les classements)
--   6. Sécurité : Row Level Security (RLS)
--   7. Stockage des captures d'écran (bucket « screenshots »)
--   8. Temps réel (Realtime)
--
-- 👉 Avant d'exécuter : remplacez « VOTRE_EMAIL@exemple.com » (section 2)
--    par l'adresse qui doit être ADMINISTRATEUR.
--
-- Les dates sont des timestamps JavaScript (millisecondes, type bigint),
-- comme dans l'application.
-- =====================================================================


-- =====================================================================
-- 1. FONCTIONS UTILITAIRES
-- =====================================================================
create or replace function public.ms_now() returns bigint
language sql stable as $$ select (extract(epoch from now()) * 1000)::bigint $$;


-- =====================================================================
-- 2. TABLES
-- =====================================================================

-- E-mails qui deviennent administrateurs à leur première connexion
create table if not exists public.admin_emails (
  email text primary key
);
insert into public.admin_emails (email) values ('VOTRE_EMAIL@exemple.com')
  on conflict do nothing;

-- Réglages du site (une seule ligne, contenu JSON libre)
create table if not exists public.settings (
  id   int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb
);
insert into public.settings (id, data) values (1, '{}'::jsonb) on conflict do nothing;

-- Profils publics (pas de lien obligatoire vers auth.users : les profils
-- de démonstration n'ont pas de compte de connexion)
create table if not exists public.profiles (
  id                uuid primary key,
  name              text not null default 'Trader',
  role              text not null default 'trader' check (role in ('trader', 'admin')),
  status            text not null default 'active' check (status in ('active', 'pending', 'banned')),
  bio               text default '',
  market            text default '',
  strategy          text default '',
  color             text default '#4c8dff',
  currency          text default 'USD',
  initial_capital   double precision default 1000,
  start_date        bigint default public.ms_now(),
  goal_capital      double precision default 0,
  public            boolean default true,
  show_amounts      boolean default true,
  default_public    boolean default true,
  theme             text default 'dark',
  completed_courses text[] default '{}',
  last_login        bigint,
  created_at        bigint default public.ms_now(),
  updated_at        bigint
);

-- Données privées : e-mail et clé API (lisibles par la personne et les admins uniquement)
create table if not exists public.profile_private (
  id         uuid primary key references public.profiles (id) on delete cascade,
  email      text,
  api_key    text unique,
  created_at bigint default public.ms_now(),
  updated_at bigint
);

-- Journal de trading
create table if not exists public.trades (
  id         text primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  date       bigint not null,
  market     text default '',
  symbol     text not null,
  direction  text default 'long' check (direction in ('long', 'short')),
  size       double precision,
  entry      double precision,
  exit       double precision,
  sl         double precision,
  tp         double precision,
  multiplier double precision default 1,
  pnl        double precision not null default 0,
  fees       double precision default 0,
  setup      text default '',
  timeframe  text default '',
  emotion    text default '',
  discipline int default 0,
  tags       text[] default '{}',
  notes      text default '',
  lessons    text default '',
  images     text[] default '{}',
  public     boolean default true,
  hidden     boolean default false,          -- masqué par la modération
  likes      text[] default '{}',
  source     text default 'manual',          -- manual | csv | api | demo
  created_at bigint default public.ms_now(),
  updated_at bigint
);
create index if not exists trades_user_date_idx on public.trades (user_id, date);

-- Mouvements de capital
create table if not exists public.cashflows (
  id         text primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  type       text not null check (type in ('deposit', 'withdrawal', 'adjustment')),
  amount     double precision not null,
  date       bigint not null,
  note       text default '',
  source     text default 'manuel',
  created_at bigint default public.ms_now(),
  updated_at bigint
);
create index if not exists cashflows_user_idx on public.cashflows (user_id, date);

-- Formations en ligne
create table if not exists public.courses (
  id           text primary key,
  title        text not null,
  description  text default '',
  category     text default '',
  level        text default '',
  duration     int default 0,
  video_url    text default '',
  content      text default '',
  published    boolean default true,
  members_only boolean default false,
  position     int default 0,
  created_at   bigint default public.ms_now(),
  updated_at   bigint
);

-- Affrontements entre traders
create table if not exists public.battles (
  id           text primary key,
  title        text not null,
  description  text default '',
  participants text[] not null default '{}',   -- identifiants des profils
  start_at     bigint not null,
  end_at       bigint not null,
  metric       text default 'score' check (metric in ('score', 'ret')),
  public       boolean default true,
  approved     boolean default true,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   bigint default public.ms_now(),
  updated_at   bigint
);

-- Annonces du bandeau défilant
create table if not exists public.announcements (
  id         text primary key,
  text       text not null,
  active     boolean default true,
  created_at bigint default public.ms_now(),
  updated_at bigint
);

-- Commentaires sur les trades
create table if not exists public.comments (
  id         text primary key,
  trade_id   text not null references public.trades (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  text       text not null check (char_length(text) <= 1000),
  created_at bigint default public.ms_now(),
  updated_at bigint
);
create index if not exists comments_trade_idx on public.comments (trade_id);

-- Journal d'activité (lisible par les admins)
create table if not exists public.logs (
  id         text primary key,
  user_id    uuid references public.profiles (id) on delete set null,
  action     text not null,
  detail     text default '',
  created_at bigint default public.ms_now()
);
create index if not exists logs_created_idx on public.logs (created_at desc);


-- =====================================================================
-- 3. FONCTIONS DE SÉCURITÉ & TRIGGERS
-- =====================================================================

-- L'utilisateur connecté est-il un administrateur actif ?
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and role = 'admin' and status = 'active');
$$;

-- Le profil est-il visible publiquement (actif + public) ?
create or replace function public.profile_visible(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = p_user and status = 'active' and public);
$$;

-- Rôle et statut décidés par le SERVEUR (impossible de se nommer admin soi-même)
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  v_email text;
  v_settings jsonb;
begin
  if public.is_admin() then
    return new;                              -- un admin peut tout modifier
  end if;
  if tg_op = 'INSERT' then
    select email into v_email from auth.users where id = new.id;
    select data into v_settings from public.settings where id = 1;
    if exists (select 1 from public.admin_emails where lower(email) = lower(v_email)) then
      new.role := 'admin';
      new.status := 'active';
    else
      new.role := 'trader';
      new.status := case when coalesce((v_settings ->> 'requireApproval')::boolean, false)
                         then 'pending' else 'active' end;
    end if;
  else
    new.role := old.role;                    -- un trader ne change ni son rôle…
    new.status := old.status;                -- …ni son statut
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.profiles_guard();

-- Quand un profil est supprimé : le retirer des affrontements
create or replace function public.on_profile_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.battles set participants = array_remove(participants, old.id::text)
    where old.id::text = any (participants);
  delete from public.battles where cardinality(participants) < 2;
  return old;
end $$;

drop trigger if exists profiles_after_delete on public.profiles;
create trigger profiles_after_delete after delete on public.profiles
  for each row execute function public.on_profile_deleted();


-- =====================================================================
-- 4. FONCTIONS APPELÉES PAR L'APPLICATION (supabase.rpc)
-- =====================================================================

-- J'aime / je n'aime plus un trade (un trader ne peut pas modifier le trade d'un autre)
create or replace function public.toggle_like(p_trade text) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v_likes text[];
  v_me text := auth.uid()::text;
begin
  if v_me is null then raise exception 'Connexion requise'; end if;
  update public.trades
     set likes = case when v_me = any (likes) then array_remove(likes, v_me)
                      else array_append(likes, v_me) end
   where id = p_trade
     and ((public and not hidden and public.profile_visible(user_id)) or user_id = auth.uid())
  returning likes into v_likes;
  return v_likes;
end $$;

-- Suppression de son propre compte (profil + données + compte de connexion)
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  delete from public.profiles where id = auth.uid();
  delete from auth.users where id = auth.uid();
end $$;

-- Suppression d'un utilisateur par un administrateur
create or replace function public.admin_delete_user(p_user uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Réservé aux administrateurs'; end if;
  if p_user = auth.uid() then raise exception 'Vous ne pouvez pas supprimer votre propre compte ici'; end if;
  delete from public.profiles where id = p_user;
  delete from auth.users where id = p_user;
end $$;

revoke execute on function public.delete_my_account() from anon;
revoke execute on function public.admin_delete_user(uuid) from anon;
revoke execute on function public.toggle_like(text) from anon;


-- =====================================================================
-- 5. VUE trade_stats
-- ---------------------------------------------------------------------
-- Les trades PRIVÉS d'un trader restent cachés (notes, captures…), mais
-- leurs chiffres doivent compter dans sa courbe de capital, sinon un
-- trader pourrait masquer ses pertes pour gagner un affrontement.
-- Cette vue expose uniquement les chiffres, pour les profils publics.
-- (Vue exécutée avec les droits de son propriétaire : c'est voulu.)
-- =====================================================================
create or replace view public.trade_stats as
  select id, user_id, date, symbol, direction, setup, pnl, fees, entry, exit, sl
    from public.trades
   where public.profile_visible(user_id);
grant select on public.trade_stats to anon, authenticated;


-- =====================================================================
-- 6. ROW LEVEL SECURITY (qui peut lire / écrire quoi)
-- =====================================================================
alter table public.admin_emails    enable row level security;   -- aucune règle : invisible depuis l'app
alter table public.settings        enable row level security;
alter table public.profiles        enable row level security;
alter table public.profile_private enable row level security;
alter table public.trades          enable row level security;
alter table public.cashflows       enable row level security;
alter table public.courses         enable row level security;
alter table public.battles         enable row level security;
alter table public.announcements   enable row level security;
alter table public.comments        enable row level security;
alter table public.logs            enable row level security;

-- Supprime les anciennes règles (permet de relancer le script)
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- Réglages : lecture pour tous, écriture admin
create policy settings_read  on public.settings for select using (true);
create policy settings_write on public.settings for all using (public.is_admin()) with check (public.is_admin());

-- Profils : lecture pour tous (aucune donnée sensible), écriture par soi-même ou un admin
create policy profiles_read   on public.profiles for select using (true);
create policy profiles_insert on public.profiles for insert with check (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update using (id = auth.uid() or public.is_admin());
create policy profiles_delete on public.profiles for delete using (id = auth.uid() or public.is_admin());

-- Données privées : soi-même ou admin
create policy private_all on public.profile_private for all
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

-- Trades : publics visibles par tous ; privés visibles par leur auteur et les admins
create policy trades_read on public.trades for select using (
  (public and not hidden and public.profile_visible(user_id)) or user_id = auth.uid() or public.is_admin());
create policy trades_insert on public.trades for insert with check (user_id = auth.uid() or public.is_admin());
create policy trades_update on public.trades for update using (user_id = auth.uid() or public.is_admin());
create policy trades_delete on public.trades for delete using (user_id = auth.uid() or public.is_admin());

-- Capital : visible pour les profils publics (courbes), modifiable par son auteur
create policy cash_read on public.cashflows for select using (
  public.profile_visible(user_id) or user_id = auth.uid() or public.is_admin());
create policy cash_insert on public.cashflows for insert with check (user_id = auth.uid() or public.is_admin());
create policy cash_update on public.cashflows for update using (user_id = auth.uid() or public.is_admin());
create policy cash_delete on public.cashflows for delete using (user_id = auth.uid() or public.is_admin());

-- Formations : publiées visibles par tous, gestion par les admins
create policy courses_read  on public.courses for select using (published or public.is_admin());
create policy courses_write on public.courses for all using (public.is_admin()) with check (public.is_admin());

-- Affrontements : validation obligatoire si le réglage « battleApproval » est actif
create policy battles_read on public.battles for select using (
  (approved and public) or auth.uid()::text = any (participants) or created_by = auth.uid() or public.is_admin());
create policy battles_insert on public.battles for insert with check (
  public.is_admin() or (
    created_by = auth.uid()
    and (approved = false or not coalesce((select (data ->> 'battleApproval')::boolean from public.settings where id = 1), false))));
create policy battles_update on public.battles for update using (created_by = auth.uid() or public.is_admin());
create policy battles_delete on public.battles for delete using (created_by = auth.uid() or public.is_admin());

-- Annonces : lecture pour tous, gestion admin
create policy ann_read  on public.announcements for select using (true);
create policy ann_write on public.announcements for all using (public.is_admin()) with check (public.is_admin());

-- Commentaires
create policy comments_read   on public.comments for select using (true);
create policy comments_insert on public.comments for insert with check (user_id = auth.uid() or public.is_admin());
create policy comments_delete on public.comments for delete using (user_id = auth.uid() or public.is_admin());

-- Journal d'activité : écriture par l'utilisateur connecté, lecture admin
create policy logs_insert on public.logs for insert with check (user_id is null or user_id = auth.uid() or public.is_admin());
create policy logs_read   on public.logs for select using (public.is_admin());
create policy logs_delete on public.logs for delete using (public.is_admin());


-- =====================================================================
-- 7. STOCKAGE DES CAPTURES D'ÉCRAN
-- ---------------------------------------------------------------------
-- Bucket public en lecture ; chaque trader écrit dans un dossier
-- portant son identifiant : <user_id>/<image>.jpg
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('screenshots', 'screenshots', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true;

drop policy if exists screenshots_insert on storage.objects;
drop policy if exists screenshots_delete on storage.objects;
create policy screenshots_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'screenshots' and (storage.foldername(name))[1] = auth.uid()::text);
create policy screenshots_delete on storage.objects for delete to authenticated
  using (bucket_id = 'screenshots' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));


-- =====================================================================
-- 8. TEMPS RÉEL : les pages se mettent à jour pour tous les visiteurs
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['profiles', 'profile_private', 'trades', 'cashflows', 'courses',
                           'battles', 'announcements', 'comments', 'logs', 'settings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ✅ Terminé. Connectez-vous sur le site avec l'e-mail déclaré dans admin_emails,
--    puis « Administration › Données › Données de démo » si vous voulez des exemples.
