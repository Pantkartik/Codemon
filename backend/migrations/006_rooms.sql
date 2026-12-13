-- Rooms (shared editor sessions) become durable records.
--
-- Until now a room lived only in server memory and was deleted the moment its last socket left, so an
-- owner who refreshed the page lost their room and, on rejoining, was treated like any other visitor
-- (asked to wait for an admin who no longer existed). A room now remembers who created it.
--
-- passkey_hash is an HMAC-SHA256 of the passkey, keyed with a server-side secret (never the passkey
-- itself). HMAC rather than a salted hash is deliberate: passkeys must be globally unique, and the
-- unique index needs a deterministic value to compare.
create table rooms (
    id           text primary key check (char_length(id) between 1 and 64),
    type         text        not null check (type in ('public', 'private')),
    owner_id     uuid        not null references users(id) on delete cascade,
    passkey_hash text        unique,
    created_at   timestamptz not null default now(),
    -- a private room must have a passkey; a public room must not
    check ((type = 'private') = (passkey_hash is not null))
);

create index rooms_owner_idx on rooms (owner_id);

-- Same posture as every other table: no access through Supabase's public REST API; only the backend's
-- privileged connection reads or writes rooms.
alter table rooms enable row level security;
