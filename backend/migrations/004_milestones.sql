-- Milestones per project, with a checklist of tasks whose completion drives progress.
--
-- Progress is never stored: it is computed on read from the linked work, so it
-- cannot drift. In this migration the linked work is the milestone's own task
-- checklist; the bug tracker later adds a nullable milestone link on bugs and the
-- same computation counts resolved bugs as well.
--
-- As in 003, every child carries org_id and references its parent through a
-- composite foreign key, so rows cannot point across organizations.

create table milestones (
    id           uuid primary key default gen_random_uuid(),
    project_id   uuid        not null,
    org_id       uuid        not null,
    title        text        not null check (char_length(title) between 3 and 80),
    description  text        not null default '' check (char_length(description) <= 2000),
    -- Calendar date with no time zone: "due on the 14th" means the same everywhere.
    due_date     date,
    status       text        not null default 'open' check (status in ('open', 'closed')),
    created_by   uuid        references users (id) on delete set null,
    created_at   timestamptz(3) not null default now(),
    closed_at    timestamptz,
    unique (id, org_id),
    foreign key (project_id, org_id) references projects (id, org_id) on delete cascade,
    check ((status = 'closed') = (closed_at is not null))
);
create index milestones_project_idx on milestones (project_id, created_at desc, id desc);

create table milestone_tasks (
    id           uuid primary key default gen_random_uuid(),
    milestone_id uuid        not null,
    org_id       uuid        not null,
    title        text        not null check (char_length(title) between 1 and 140),
    done         boolean     not null default false,
    done_at      timestamptz,
    done_by      uuid        references users (id) on delete set null,
    created_by   uuid        references users (id) on delete set null,
    created_at   timestamptz(3) not null default now(),
    foreign key (milestone_id, org_id) references milestones (id, org_id) on delete cascade,
    check (done = (done_at is not null))
);
create index milestone_tasks_milestone_idx on milestone_tasks (milestone_id, created_at, id);

alter table milestones      enable row level security;
alter table milestone_tasks enable row level security;
