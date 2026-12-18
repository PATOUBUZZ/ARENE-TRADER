-- =====================================================================
-- TradeArena — schéma de la base NEON (PostgreSQL)
-- ---------------------------------------------------------------------
-- À exécuter UNE fois dans Neon › SQL Editor (ou psql).
-- Le script est ré-exécutable : il ne détruit aucune donnée existante.
--
-- Conventions :
--   • identifiants  : texte (uuid pour les utilisateurs, id courts sinon)
--   • dates         : bigint = millisecondes depuis 1970 (comme Date.now())
--   • listes        : jsonb  (tags, images, likes, participants…)
--   • montants/prix : double precision
--
-- La sécurité n'est PAS gérée par la base (pas de RLS) : seul le code
-- serveur Cloudflare (functions/ + src/) a accès à la base, avec la
-- chaîne DATABASE_URL gardée secrète. Les règles d'accès sont dans
-- src/rules.js et src/bootstrap.js.
-- =====================================================================

-- Compteur de version : incrémenté à chaque écriture.
-- Les navigateurs l'interrogent (GET /api/version) pour savoir s'il
-- faut recharger les données (« temps réel » par interrogation).
create table if not exists meta (
  id int primary key,
  v  bigint not null default 0
);
insert into meta (id, v) values (1, 0) on conflict (id) do nothing;

-- Réglages du site (une seule ligne, id = 1)
create table if not exists settings (
  id   int primary key,
  data jsonb not null default '{}'::jsonb
);
insert into settings (id, data) values (1, '{}'::jsonb) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Utilisateurs (traders et administrateurs)
-- ---------------------------------------------------------------------
create table if not exists users (
  id                text primary key,
  email             text unique,
  name              text not null default '',
  role              text not null default 'trader' check (role in ('trader', 'admin')),
  status            text not null default 'active' check (status in ('active', 'pending', 'banned')),
  bio               text not null default '',
  market            text not null default '',
  strategy          text not null default '',
  color             text not null default '#4c8dff',
  currency          text not null default 'USD',
  initial_capital   double precision not null default 1000,
  start_date        bigint,
  goal_capital      double precision not null default 0,
  "public"          boolean not null default true,     -- profil visible publiquement
  show_amounts      boolean not null default true,     -- montants visibles (sinon %)
  default_public    boolean not null default true,     -- visibilité par défaut des trades
  theme             text not null default 'dark',
  api_key           text unique,                       -- clé du webhook d'import
  completed_courses jsonb not null default '[]'::jsonb,
  last_login        bigint,
  created_at        bigint,
  updated_at        bigint
);

-- ---------------------------------------------------------------------
-- Journal : trades
-- ---------------------------------------------------------------------
create table if not exists trades (
  id          text primary key,
  user_id     text not null references users(id) on delete cascade,
  "date"      bigint not null,
  market      text not null default '',
  symbol      text not null default '',
  direction   text not null default 'long',
  "size"      double precision,
  entry       double precision,
  "exit"      double precision,
  sl          double precision,
  tp          double precision,
  multiplier  double precision,
  pnl         double precision not null default 0,
  fees        double precision not null default 0,
  setup       text not null default '',
  timeframe   text not null default '',
  emotion     text not null default '',
  discipline  int not null default 0,
  tags        jsonb not null default '[]'::jsonb,
  notes       text not null default '',
  lessons     text not null default '',
  images      jsonb not null default '[]'::jsonb,      -- clés R2 des captures
  "public"    boolean not null default true,
  hidden      boolean not null default false,          -- masqué par la modération
  likes       jsonb not null default '[]'::jsonb,      -- ids des utilisateurs
  source      text not null default 'manual',
  created_at  bigint,
  updated_at  bigint
);
create index if not exists trades_user_date on trades (user_id, "date");

-- ---------------------------------------------------------------------
-- Mouvements de capital : dépôts, retraits, ajustements de solde
-- ---------------------------------------------------------------------
create table if not exists cashflows (
  id         text primary key,
  user_id    text not null references users(id) on delete cascade,
  "type"     text not null check ("type" in ('deposit', 'withdrawal', 'adjustment')),
  amount     double precision not null default 0,
  "date"     bigint not null,
  note       text not null default '',
  source     text not null default 'manuel',
  created_at bigint,
  updated_at bigint
);
create index if not exists cashflows_user_date on cashflows (user_id, "date");

-- ---------------------------------------------------------------------
-- Formations en ligne
-- ---------------------------------------------------------------------
create table if not exists courses (
  id           text primary key,
  title        text not null default '',
  description  text not null default '',
  category     text not null default '',
  level        text not null default '',
  duration     int not null default 0,
  video_url    text not null default '',
  content      text not null default '',
  published    boolean not null default true,
  members_only boolean not null default false,
  "position"   int not null default 0,                 -- ordre d'affichage
  created_at   bigint,
  updated_at   bigint
);

-- ---------------------------------------------------------------------
-- Affrontements entre traders
-- ---------------------------------------------------------------------
create table if not exists battles (
  id           text primary key,
  title        text not null default '',
  description  text not null default '',
  participants jsonb not null default '[]'::jsonb,     -- ids des traders
  start_at     bigint not null,
  end_at       bigint not null,
  metric       text not null default 'score' check (metric in ('score', 'ret')),
  "public"     boolean not null default true,
  approved     boolean not null default true,
  created_by   text references users(id) on delete set null,
  created_at   bigint,
  updated_at   bigint
);

-- Annonces du bandeau défilant
create table if not exists announcements (
  id         text primary key,
  "text"     text not null default '',
  active     boolean not null default true,
  created_at bigint,
  updated_at bigint
);

-- Commentaires sur les trades
create table if not exists comments (
  id         text primary key,
  trade_id   text not null references trades(id) on delete cascade,
  user_id    text not null references users(id) on delete cascade,
  "text"     text not null default '',
  created_at bigint,
  updated_at bigint
);
create index if not exists comments_trade on comments (trade_id);

-- Journal d'activité (visible par les administrateurs)
create table if not exists logs (
  id         text primary key,
  user_id    text,
  action     text not null default '',
  detail     text not null default '',
  created_at bigint
);
create index if not exists logs_created on logs (created_at desc);

-- ---------------------------------------------------------------------
-- Connexion sans mot de passe
-- ---------------------------------------------------------------------
-- Codes à usage unique (stockés HACHÉS, jamais en clair)
create table if not exists otps (
  email      text primary key,
  code_hash  text not null,
  exp        bigint not null,
  tries      int not null default 0,
  created_at bigint not null
);
-- Historique des demandes de code (limitation anti-abus)
create table if not exists otp_requests (
  id    bigserial primary key,
  email text not null,
  at    bigint not null
);
create index if not exists otp_requests_email_at on otp_requests (email, at);

-- Sessions (cookie HttpOnly ; seul le hachage du jeton est stocké)
create table if not exists sessions (
  token_hash text primary key,
  user_id    text not null references users(id) on delete cascade,
  exp        bigint not null,
  created_at bigint not null
);
create index if not exists sessions_user on sessions (user_id);

-- ---------------------------------------------------------------------
-- Nettoyage automatique quand un utilisateur est supprimé :
--   • retiré des affrontements (supprimés s'il reste < 2 participants)
--   • retiré des « j'aime »
-- (trades, mouvements, commentaires et sessions : ON DELETE CASCADE)
-- ---------------------------------------------------------------------
create or replace function tradearena_user_deleted() returns trigger
language plpgsql as $$
begin
  update battles set participants = participants - old.id where participants ? old.id;
  delete from battles where jsonb_array_length(participants) < 2;
  update trades set likes = likes - old.id where likes ? old.id;
  update meta set v = v + 1 where id = 1;
  return old;
end $$;

drop trigger if exists trg_tradearena_user_deleted on users;
create trigger trg_tradearena_user_deleted
  after delete on users
  for each row execute function tradearena_user_deleted();

-- Vérification : doit afficher les 13 tables
select table_name from information_schema.tables
where table_schema = 'public'
  and table_name in ('meta','settings','users','trades','cashflows','courses','battles',
                     'announcements','comments','logs','otps','otp_requests','sessions')
order by table_name;
