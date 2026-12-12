-- Projects, teams and the append-only project event log.
--
-- Every child table carries org_id and references its parents through composite
-- foreign keys that include it. That makes cross-organization links impossible
-- in the database itself: a team from organization B cannot be assigned to a
-- project in organization A, and only people who are members of the organization
-- can hold a project or team role. Removing someone from the organization
-- cascades through their team and project rows.

create table teams (
    id          uuid primary key default gen_random_uuid(),
    org_id      uuid        not null references organizations (id) on delete cascade,
    name        text        not null check (char_length(name) between 2 and 48),
    description text        not null default '' check (char_length(description) <= 500),
    created_by  uuid        references users (id) on delete set null,
    -- Millisecond precision: these columns are keyset cursors and must round-trip through JS Dates.
    created_at  timestamptz(3) not null default now(),
    unique (id, org_id)
);
create unique index teams_org_name_key on teams (org_id, lower(name));
create index teams_org_created_idx on teams (org_id, created_at desc, id desc);

create table team_members (
    team_id  uuid        not null,
    org_id   uuid        not null,
    user_id  uuid        not null,
    role     text        not null default 'member' check (role in ('lead', 'member')),
    added_at timestamptz not null default now(),
    primary key (team_id, user_id),
    foreign key (team_id, org_id) references teams (id, org_id) on delete cascade,
    foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index team_members_user_idx on team_members (user_id, org_id);

create table projects (
    id          uuid primary key default gen_random_uuid(),
    org_id      uuid        not null references organizations (id) on delete cascade,
    key         text        not null check (key ~ '^[A-Z][A-Z0-9]{1,5}$'),
    name        text        not null check (char_length(name) between 3 and 64),
    description text        not null default '' check (char_length(description) <= 2000),
    status      text        not null default 'active' check (status in ('active', 'archived')),
    created_by  uuid        references users (id) on delete set null,
    -- Millisecond precision: these columns are keyset cursors and must round-trip through JS Dates.
    created_at  timestamptz(3) not null default now(),
    archived_at timestamptz,
    unique (id, org_id),
    check ((status = 'archived') = (archived_at is not null))
);
create unique index projects_org_key_key on projects (org_id, key);
create index projects_org_created_idx on projects (org_id, created_at desc, id desc);

create table project_members (
    project_id uuid        not null,
    org_id     uuid        not null,
    user_id    uuid        not null,
    role       text        not null check (role in ('lead', 'contributor', 'viewer')),
    added_at   timestamptz not null default now(),
    primary key (project_id, user_id),
    foreign key (project_id, org_id) references projects (id, org_id) on delete cascade,
    foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index project_members_user_idx on project_members (user_id, org_id);

create table project_teams (
    project_id  uuid        not null,
    team_id     uuid        not null,
    org_id      uuid        not null,
    role        text        not null check (role in ('contributor', 'viewer')),
    assigned_at timestamptz not null default now(),
    primary key (project_id, team_id),
    foreign key (project_id, org_id) references projects (id, org_id) on delete cascade,
    foreign key (team_id, org_id)    references teams    (id, org_id) on delete cascade
);
create index project_teams_team_idx on project_teams (team_id);

-- Append-only history. Written in the same transaction as the change it records,
-- so it cannot disagree with the data. The project timeline (and later the bug
-- activity feed) reads from here. actor_id is nulled, not cascaded, when a user
-- is deleted, so history survives.
create table project_events (
    id         bigint generated always as identity primary key,
    project_id uuid        not null,
    org_id     uuid        not null,
    actor_id   uuid        references users (id) on delete set null,
    type       text        not null check (char_length(type) between 3 and 64),
    payload    jsonb       not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    foreign key (project_id, org_id) references projects (id, org_id) on delete cascade
);
create index project_events_project_idx on project_events (project_id, id desc);

alter table teams           enable row level security;
alter table team_members    enable row level security;
alter table projects        enable row level security;
alter table project_members enable row level security;
alter table project_teams   enable row level security;
alter table project_events  enable row level security;
