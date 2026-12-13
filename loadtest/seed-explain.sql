-- Seeds a LOCAL scratch database with a "large" Codemon dataset so EXPLAIN ANALYZE has something to chew on.
-- 2,000 users, 1 org, 20 projects (one with 20,000 bugs and 200,000 timeline events, the rest 1,000 bugs / 5,000 events),
-- 30,000 notifications for one user. Run only against a database you can throw away.
--   createdb codemon_explain && DATABASE_URL=... npm run migrate (in backend/) && psql codemon_explain -f seed-explain.sql
\set ON_ERROR_STOP on
insert into users (username, email, password_hash, is_verified)
  select 'seed' || g, 'seed' || g || '@seed.invalid', 'x', true from generate_series(1, 2000) g;
insert into organizations (name, code, owner_id, member_count)
  select 'Seed org', 'SEEDCODE', id, 1 from users where username = 'seed1';
insert into memberships (org_id, user_id, role)
  select (select id from organizations), id, case when username = 'seed1' then 'owner' else 'member' end from users;
update organizations set member_count = 2000;
insert into projects (org_id, key, name, created_by)
  select (select id from organizations), 'P' || lpad(g::text, 2, '0'), 'Project ' || g, (select id from users where username = 'seed1') from generate_series(1, 20) g;
insert into project_members (project_id, org_id, user_id, role)
  select p.id, p.org_id, u.id, 'contributor' from projects p cross join (select id from users limit 200) u;
-- bugs
insert into bugs (project_id, org_id, number, title, type, severity, status, steps, expected, actual, reporter_id, created_at)
  select p.id, p.org_id, g, 'Seed bug number ' || g, 'functional', (array['low','medium','high','critical'])[1 + g % 4],
         (array['open','triaged','in_progress','resolved','closed','reopened'])[1 + g % 6], 'steps ' || repeat('x', 200), 'expected', 'actual',
         (select id from users where username = 'seed' || (1 + g % 200)), now() - (g || ' minutes')::interval
  from projects p cross join lateral generate_series(1, case when p.key = 'P01' then 20000 else 1000 end) g;
update projects p set bug_seq = (select max(number) from bugs b where b.project_id = p.id);
-- timeline: payload.bugId is how a single bug's history is found
insert into project_events (project_id, org_id, actor_id, type, payload, created_at)
  select p.id, p.org_id, (select id from users where username = 'seed' || (1 + g % 200)),
         (array['bug.created','bug.status_changed','bug.commented'])[1 + g % 3], jsonb_build_object('bugId', ((g % 20000) + 1)::text), now() - (g || ' seconds')::interval
  from projects p cross join lateral generate_series(1, case when p.key = 'P01' then 200000 else 5000 end) g;
-- notifications for seed2 on bugs of P01
insert into notifications (user_id, org_id, bug_id, actor_id, type, read_at)
  select (select id from users where username = 'seed2'), b.org_id, b.id, null, 'mention', case when random() < 0.9 then now() else null end
  from (select * from bugs order by random() limit 30000) b;
insert into sessions (user_id, refresh_token_hash, expires_at, absolute_expires_at)
  select id, md5(random()::text), now() + interval '1 day', now() + interval '30 days' from users;
analyze;
