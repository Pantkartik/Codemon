-- Bug tracker: reports, comments, assignment requests, in-app notifications, and the
-- "tester" project role.
--
-- As before, every child carries org_id and references its parent through a composite
-- foreign key, so rows cannot point across organizations. A bug's milestone must belong to the
-- same project (composite key including project_id), enforced here and not only in code.

-- The Code Tester role: may view, file bugs and comment; cannot plan or resolve.
alter table project_members drop constraint project_members_role_check;
alter table project_members add  constraint project_members_role_check check (role in ('lead', 'contributor', 'tester', 'viewer'));
alter table project_teams   drop constraint project_teams_role_check;
alter table project_teams   add  constraint project_teams_role_check   check (role in ('contributor', 'tester', 'viewer'));

-- Per-project bug counter. Bumped inside the same transaction that inserts the bug, so numbers
-- (ENG-1, ENG-2, ...) are gap-free per project and never duplicated under concurrency: the UPDATE
-- takes a row lock on the project.
alter table projects add column bug_seq integer not null default 0 check (bug_seq >= 0);

alter table milestones add constraint milestones_id_project_org_key unique (id, project_id, org_id);

create table bugs (
    id            uuid primary key default gen_random_uuid(),
    project_id    uuid        not null,
    org_id        uuid        not null,
    number        integer     not null check (number > 0),
    title         text        not null check (char_length(title) between 5 and 120),
    type          text        not null check (type in ('functional', 'ui', 'performance', 'security', 'crash', 'data', 'other')),
    severity      text        not null check (severity in ('low', 'medium', 'high', 'critical')),
    priority      text        not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
    status        text        not null default 'open' check (status in ('open', 'triaged', 'in_progress', 'resolved', 'closed', 'reopened')),
    steps         text        not null check (char_length(steps) between 1 and 4000),
    expected      text        not null check (char_length(expected) between 1 and 2000),
    actual        text        not null check (char_length(actual) between 1 and 2000),
    environment   text        not null default '' check (char_length(environment) <= 500),
    code_ref      text        not null default '' check (char_length(code_ref) <= 300),
    reporter_id   uuid        references users (id) on delete set null,
    resolver_id   uuid        references users (id) on delete set null,
    milestone_id  uuid,
    created_at    timestamptz(3) not null default now(),
    updated_at    timestamptz(3) not null default now(),
    closed_at     timestamptz,
    unique (id, org_id),
    unique (project_id, number),
    foreign key (project_id, org_id) references projects (id, org_id) on delete cascade,
    -- Deleting a milestone unlinks its bugs (PostgreSQL 15+: only milestone_id is nulled).
    foreign key (milestone_id, project_id, org_id) references milestones (id, project_id, org_id) on delete set null (milestone_id)
);
create index bugs_project_idx   on bugs (project_id, created_at desc, id desc);
create index bugs_status_idx    on bugs (project_id, status);
create index bugs_milestone_idx on bugs (milestone_id) where milestone_id is not null;
create index bugs_resolver_idx  on bugs (resolver_id) where resolver_id is not null;

create table bug_comments (
    id         uuid primary key default gen_random_uuid(),
    bug_id     uuid        not null,
    org_id     uuid        not null,
    author_id  uuid        references users (id) on delete set null,
    body       text        not null check (char_length(body) between 1 and 4000),
    created_at timestamptz(3) not null default now(),
    foreign key (bug_id, org_id) references bugs (id, org_id) on delete cascade
);
create index bug_comments_bug_idx on bug_comments (bug_id, created_at, id);

-- "I would like to fix this". An administrator (project lead or org admin) approves one; the approved
-- person becomes the bug's resolver. At most one pending request per person per bug.
create table bug_assignment_requests (
    id           uuid primary key default gen_random_uuid(),
    bug_id       uuid        not null,
    org_id       uuid        not null,
    requester_id uuid        not null references users (id) on delete cascade,
    message      text        not null default '' check (char_length(message) <= 500),
    status       text        not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    decided_by   uuid        references users (id) on delete set null,
    decided_at   timestamptz,
    created_at   timestamptz(3) not null default now(),
    foreign key (bug_id, org_id) references bugs (id, org_id) on delete cascade,
    check ((status = 'pending') = (decided_at is null))
);
create unique index bug_requests_one_pending on bug_assignment_requests (bug_id, requester_id) where status = 'pending';
create index bug_requests_bug_idx on bug_assignment_requests (bug_id, created_at desc);

-- In-app notifications. Read access is re-checked against the user's current project access when listed,
-- so losing access hides them.
create table notifications (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid        not null references users (id) on delete cascade,
    org_id     uuid        not null,
    bug_id     uuid        not null,
    comment_id uuid        references bug_comments (id) on delete cascade,
    actor_id   uuid        references users (id) on delete set null,
    type       text        not null check (type in ('mention', 'assignment_approved', 'assignment_rejected')),
    created_at timestamptz(3) not null default now(),
    read_at    timestamptz,
    foreign key (bug_id, org_id) references bugs (id, org_id) on delete cascade
);
create index notifications_user_idx on notifications (user_id, created_at desc, id desc);
create index notifications_unread_idx on notifications (user_id) where read_at is null;

alter table bugs                    enable row level security;
alter table bug_comments            enable row level security;
alter table bug_assignment_requests enable row level security;
alter table notifications           enable row level security;
