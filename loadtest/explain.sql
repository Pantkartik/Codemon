-- EXPLAIN (ANALYZE, BUFFERS) for the hot read queries in backend/src, with literals substituted for the parameters.
-- Run after seed-explain.sql:  psql codemon_explain -f explain.sql
\set ON_ERROR_STOP on
\pset pager off
select id as org from organizations \gset
select id as p01 from projects where key = 'P01' \gset
select id as u2 from users where username = 'seed2' \gset
select id as s2 from sessions where user_id = :'u2' limit 1 \gset
select (payload->>'bugId') as somebug from project_events where project_id = :'p01' offset 777 limit 1 \gset

\echo '== 1 session check (runs on EVERY authenticated request)'
explain (analyze, buffers, costs off, timing off) select 1 from sessions where id = :'s2' and is_valid and expires_at > now();
\echo '== 2 list my organizations'
explain (analyze, buffers, costs off, timing off) select o.*, m.role from organizations o join memberships m on m.org_id = o.id where m.user_id = :'u2' order by o.name;
\echo '== 3 list projects (access select)'
explain (analyze, buffers, costs off, timing off) select * from (select p.*, (select pm.role from project_members pm where pm.project_id = p.id and pm.user_id = :'u2') as direct_role, array(select pt.role from project_teams pt join team_members tm on tm.team_id = pt.team_id where pt.project_id = p.id and tm.user_id = :'u2') as team_roles from projects p where p.org_id = :'org') x where (true or x.direct_role is not null) order by x.created_at desc, x.id desc limit 26;
\echo '== 4 list bugs, first page, 20,000-bug project'
explain (analyze, buffers, costs off, timing off) select b.*, p.key, ru.username, su.username, m.title from bugs b join projects p on p.id = b.project_id and p.org_id = b.org_id left join users ru on ru.id = b.reporter_id left join users su on su.id = b.resolver_id left join milestones m on m.id = b.milestone_id where b.org_id = :'org' and b.project_id = :'p01' order by b.created_at desc, b.id desc limit 26;
\echo '== 5 list bugs filtered by status (open) , 20,000-bug project'
explain (analyze, buffers, costs off, timing off) select b.*, p.key, ru.username, su.username, m.title from bugs b join projects p on p.id = b.project_id and p.org_id = b.org_id left join users ru on ru.id = b.reporter_id left join users su on su.id = b.resolver_id left join milestones m on m.id = b.milestone_id where b.org_id = :'org' and b.project_id = :'p01' and b.status = any('{open}') order by b.created_at desc, b.id desc limit 26;
\echo '== 6 project timeline, first page, 200,000-event project'
explain (analyze, buffers, costs off, timing off) select e.*, u.username from project_events e left join users u on u.id = e.actor_id where e.org_id = :'org' and e.project_id = :'p01' order by e.id desc limit 26;
\echo '== 7 history of ONE bug (payload->>bugId filter), 200,000-event project'
explain (analyze, buffers, costs off, timing off) select e.*, u.username from project_events e left join users u on u.id = e.actor_id where e.org_id = :'org' and e.project_id = :'p01' and e.payload->>'bugId' = :'somebug' order by e.id desc limit 26;
\echo '== 8 notifications list (30,000 rows for this user)'
explain (analyze, buffers, costs off, timing off) select n.*, b.project_id, b.number, b.title, p.key, u.username from notifications n join bugs b on b.id = n.bug_id and b.org_id = n.org_id join projects p on p.id = b.project_id left join users u on u.id = n.actor_id where n.user_id = :'u2' and (false = false or n.read_at is null) order by n.created_at desc, n.id desc limit 26;
\echo '== 9 unread notification count'
explain (analyze, buffers, costs off, timing off) select count(*)::int from notifications where user_id = :'u2' and read_at is null;
\echo '== 10 bug counts per project (used by project detail?)'
explain (analyze, buffers, costs off, timing off) select count(*)::int from bugs where org_id = :'org' and project_id = :'p01';
