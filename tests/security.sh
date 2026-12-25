#!/usr/bin/env bash
# Database rules and API guards, checked directly. Run after tests/e2e.py.
P="psql -h /tmp -p 5439 -U postgres -d fmhq -tA"
fail=0
as() { echo "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$1\"}'; $2; rollback;" | $P 2>&1; }
check() { if echo "$2" | grep -q "$3"; then echo "PASS $1"; else echo "FAIL $1: $2"; fail=1; fi; }
OWNER=11111111-1111-1111-1111-111111111111; OTHER=22222222-2222-2222-2222-222222222222
check "outsider reads nothing" "$(as $OTHER 'select count(*) from content')" '^0$'
check "outsider cannot write" "$(as $OTHER "insert into knowledge(agent,title) values('tech','x')")" 'row-level security'
check "outsider cannot self-promote" "$(as $OTHER "insert into members(user_id,role) values('$OTHER','admin')")" 'row-level security'
check "cannot publish unapproved" "$(as $OWNER "insert into content(agent,title) values('tech','t'); update content set status='published' where title='t'")" 'must be approved'
check "cannot forge approval" "$(as $OWNER "insert into content(agent,title,status,approved_at) values('tech','t','approved',now())")" 'must start as draft'
check "editing resets approval" "$(as $OWNER "insert into content(agent,title) values('tech','t'); update content set status='approved' where title='t'; update content set data='{\"a\":1}' where title='t'; select status from content where title='t'")" '^draft$'
check "agents cannot share research" "$(as $OWNER "insert into content(agent,title,research_id) select 'tech','x',id from research where agent='spatial'")" 'foreign key'
check "API needs sign-in" "$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:8788/api/research -d '{}')" 401
check "anonymous REST blocked" "$(curl -s http://127.0.0.1:8788/rest/v1/content)" 'permission denied'
exit $fail
