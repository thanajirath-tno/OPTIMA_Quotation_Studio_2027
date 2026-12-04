import test from 'node:test';import assert from 'node:assert/strict';import {activityPredicate} from '../lib/activity-filter.ts';
test('Activity filters combine literal document/user searches, exact event and Bangkok calendar dates before pagination',()=>{
 const row={documentNo:'QT-202611-001',details:'50% installment',actorEmail:'Arm@Example.com',action:'UPDATED',createdAt:'2026-11-08T18:00:00.000Z'};
 assert.equal(activityPredicate(new URLSearchParams('q=50%25&user=arm&action=UPDATED&from=2026-11-09&to=2026-11-09'))(row),true);
 for(const filter of ['q=missing','action=VIEWED','user=other','to=2026-11-08','from=2026-11-10'])assert.equal(activityPredicate(new URLSearchParams(filter))(row),false);
 assert.throws(()=>activityPredicate(new URLSearchParams('from=2026-11-30&to=2026-11-01')));assert.throws(()=>activityPredicate(new URLSearchParams('from=2026-02-30')));
});
