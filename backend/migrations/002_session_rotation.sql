-- Refresh token rotation with reuse detection.
--
-- One row in `sessions` is one signed-in device. Each refresh replaces
-- refresh_token_hash with the hash of a newly issued token and moves the old hash
-- to previous_token_hash. Presenting the previous token again after the short
-- grace window means a copy of it exists somewhere else, so the whole session is
-- revoked. Hashes only; raw tokens are never stored.
--
-- Rows written before this migration hold sha256(JWT refresh token). They keep
-- working: the browser still presents that same string, it simply gets rotated
-- into an opaque token on first use.

alter table sessions
    add column previous_token_hash text,
    add column rotated_at          timestamptz,
    add column last_used_at        timestamptz,
    add column absolute_expires_at timestamptz,
    add column revoked_at          timestamptz,
    add column revoked_reason      text;

-- Hard cap on a session's life no matter how often it is refreshed.
update sessions set absolute_expires_at = created_at + interval '30 days' where absolute_expires_at is null;
alter table sessions alter column absolute_expires_at set not null;
alter table sessions alter column absolute_expires_at set default now() + interval '30 days';

create index sessions_previous_token_idx on sessions (previous_token_hash) where previous_token_hash is not null;
