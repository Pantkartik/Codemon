-- Codemon initial schema. Applied by `npm run migrate`; never edit after release,
-- add 002_*.sql instead.

create table users (
    id            uuid primary key default gen_random_uuid(),
    username      text        not null check (username ~ '^[A-Za-z0-9_-]{3,24}$'),
    email         text        not null check (email = lower(email)),
    password_hash text        not null,
    is_verified   boolean     not null default false,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);
create unique index users_username_key on users (username);
create unique index users_email_key    on users (email);

-- Refresh tokens are stored as SHA-256 digests, never raw.
create table sessions (
    id                 uuid primary key default gen_random_uuid(),
    user_id            uuid        not null references users (id) on delete cascade,
    refresh_token_hash text        not null unique,
    is_valid           boolean     not null default true,
    user_agent         text,
    ip_address         text,
    expires_at         timestamptz not null,
    created_at         timestamptz not null default now()
);
create index sessions_user_idx    on sessions (user_id);
create index sessions_expires_idx on sessions (expires_at);

create table otps (
    id         uuid primary key default gen_random_uuid(),
    email      text        not null,
    otp_hash   text        not null,
    attempts   integer     not null default 0,
    created_at timestamptz not null default now()
);
create index otps_email_idx on otps (email, created_at desc);

create table organizations (
    id           uuid primary key default gen_random_uuid(),
    name         text        not null,
    code         text        not null unique,
    owner_id     uuid        not null references users (id),
    -- Denormalised seat counter. The member limit is enforced by a conditional
    -- UPDATE on this row, whose row lock serialises concurrent joins.
    member_count integer     not null default 1 check (member_count >= 0),
    created_at   timestamptz not null default now()
);

create table memberships (
    org_id    uuid        not null references organizations (id) on delete cascade,
    user_id   uuid        not null references users (id) on delete cascade,
    role      text        not null check (role in ('owner', 'admin', 'member')),
    joined_at timestamptz not null default now(),
    primary key (org_id, user_id)
);
create index memberships_user_idx on memberships (user_id);
-- Exactly one owner per organization, enforced by the database.
create unique index memberships_one_owner on memberships (org_id) where role = 'owner';

create table invites (
    id         uuid primary key default gen_random_uuid(),
    org_id     uuid        not null references organizations (id) on delete cascade,
    token_hash text        not null unique,
    created_by uuid        not null references users (id),
    expires_at timestamptz not null,
    max_uses   integer     not null check (max_uses > 0),
    uses       integer     not null default 0 check (uses >= 0 and uses <= max_uses),
    revoked_at timestamptz,
    created_at timestamptz not null default now()
);
create index invites_org_idx on invites (org_id);

-- Collaborative document snapshots (Yjs state), keyed by document name.
create table yjs_documents (
    name       text primary key,
    state      bytea       not null,
    updated_at timestamptz not null default now()
);

-- Supabase exposes the public schema through its REST API using the anon key.
-- Enabling RLS with no policies denies all of that access. The backend connects
-- with a privileged role that bypasses RLS, so it is unaffected.
alter table users          enable row level security;
alter table sessions       enable row level security;
alter table otps           enable row level security;
alter table organizations  enable row level security;
alter table memberships    enable row level security;
alter table invites        enable row level security;
alter table yjs_documents  enable row level security;
