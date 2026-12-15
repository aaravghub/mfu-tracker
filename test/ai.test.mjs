import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, extractJson } from '../functions/_lib/ai.js';

const ctx = { students: [{ id: 's1' }, { id: 's2' }], skills: [{ id: 'k1' }], metrics: ['dasrang_1min'] };

test('keeps real actions and turns made-up ones into notes for the coach', () => {
  const r = validate({ actions: [
    { type: 'skill', student: 's1', skill: 'k1', status: 'mastered', heard: 'Riya got ulti bagli tedhi' },
    { type: 'count', student: 's2', metric: 'dasrang_1min', value: '32', heard: 'Dev 32 dasrang' },
    { type: 'skill', student: 'ghost', skill: 'k1', status: 'learning', heard: 'Zed' },
    { type: 'count', student: 's1', metric: 'made_up', value: 5 },
    { type: 'count', student: 's1', metric: 'dasrang_1min', value: 99999 }
  ], unclear: ['Two Riyas'] }, ctx);
  assert.deepEqual(r.actions.map(a => a.type + ':' + a.student), ['skill:s1', 'count:s2']);
  assert.equal(r.actions[1].value, 32);
  assert.equal(r.unclear.length, 4);
});

test('reads JSON wrapped in prose or code fences', () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"actions":[]}\n```'), { actions: [] });
  assert.equal(extractJson('no json here'), null);
});

import { validateAttendance } from '../functions/_lib/ai.js';
test('attendance keeps real people and statuses, once each', () => {
  const r = validateAttendance({ rest: 'present', marks: [
    { kind: 'student', id: 's1', status: 'absent', heard: 'Riya not here' },
    { kind: 'student', id: 's1', status: 'late' },
    { kind: 'coach', id: 'c1', status: 'present' },
    { kind: 'student', id: 'nobody', status: 'present', heard: 'Zed' },
    { kind: 'student', id: 's2', status: 'asleep' }
  ] }, { students: [{ id: 's1' }, { id: 's2' }], coaches: [{ id: 'c1' }] });
  assert.equal(r.rest, 'present');
  assert.deepEqual(r.marks.map(m => m.kind + m.id + m.status), ['students1absent', 'coachc1present']);
  assert.equal(r.unclear.length, 2);
  assert.equal(validateAttendance({ rest: 'maybe' }, { students: [], coaches: [] }).rest, null);
});

import { shortCodes, expandActions } from '../functions/_lib/ai.js';
test('a whole batch minus one becomes one action per student, with real ids', () => {
  const student = shortCodes('s', [{ id: 'uuid-a' }, { id: 'uuid-b' }, { id: 'uuid-c' }]);
  const skill = shortCodes('k', [{ id: 'skill-x' }]), batch = shortCodes('b', [{ id: 'mon' }]);
  const rosters = new Map([['mon', new Set(['uuid-a', 'uuid-b', 'uuid-c'])]]);
  const r = expandActions({ actions: [
    { type: 'skill', batch: 'b1', except: ['s2'], skill: 'k1', status: 'mastered', heard: 'everyone but B' },
    { type: 'count', students: ['s3'], metric: 'dasrang_1min', value: 30 }
  ] }, { student, skill, batch, rosters });
  assert.deepEqual(r.actions.map(a => a.student + ':' + (a.skill || a.metric)), ['uuid-a:skill-x', 'uuid-c:skill-x', 'uuid-c:dasrang_1min']);
  assert.equal(r.actions[0].batch, undefined);
});

test('ask mode keeps only real, well-formed actions', async () => {
  const { validateAsk, shortCodes } = await import('../functions/_lib/ai.js');
  const codes = shortCodes('d', [{ id: 'demo-a' }]);
  const r = validateAsk({ answer: ' Done. ', actions: [
    { type: 'practice', demo: 'd1', date: '2026-11-20', start_time: '17:00', end_time: 'late', location: 'Edison' },
    { type: 'practice', demo: 'd9', date: '2026-11-20' },          // unknown demo
    { type: 'practice', demo: 'd1', date: 'Friday' },               // not a date
    { type: 'announcement', title: 'No class Monday', body: 'Holiday.' },
    { type: 'delete_student', student: 's1' }                        // not something it may do
  ] }, codes);
  assert.equal(r.answer, 'Done.');
  assert.deepEqual(r.actions, [
    { type: 'practice', demo_id: 'demo-a', date: '2026-11-20', start_time: '17:00', end_time: '', location: 'Edison', notes: '' },
    { type: 'announcement', title: 'No class Monday', body: 'Holiday.' }
  ]);
});

test('weekly email: week starts Sunday morning US time; empty weeks send nothing', async () => {
  const { weekKey, buildDigest } = await import('../functions/_lib/digest.js');
  assert.equal(weekKey(Date.parse('2026-11-15T14:59:00Z')), '2026-11-08'); // Sunday, before 15:00 UTC: still last week
  assert.equal(weekKey(Date.parse('2026-11-15T15:00:00Z')), '2026-11-15');
  assert.equal(weekKey(Date.parse('2026-11-21T23:00:00Z')), '2026-11-15'); // Saturday
  const kid = { first_name: 'Riya', attendance: {}, mastered: [], notes: [] };
  assert.equal(buildDigest({ email: 'p@example.com', name: 'Meena Shah' }, [kid], 'https://x.test'), null);
  const m = buildDigest({ email: 'p@example.com', name: 'Meena Shah', upcoming: [] }, [{ ...kid, attendance: { present: 2, absent: 1 }, mastered: ['Bagli <b>'] }], 'https://x.test');
  assert.equal(m.subject, "Riya's week at MFU");
  assert.match(m.text, /Came to 2 of 3 classes this week \(1 missed\)/);
  assert.match(m.html, /Bagli &lt;b&gt;/); // names are escaped
});

test('one-tap links: only a parent gets a personal link, and only the bare site link changes', async () => {
  const { oneTap } = await import('../functions/_lib/mail.js');
  const saved = [];
  const env = { SITE_URL: 'https://mfu.example', DB: {
    prepare: sql => ({ sql, bind: (...b) => ({ sql, b }), all: async () => ({ results: [{ id: 'p1', e: 'mom@example.com' }] }) }),
    batch: async st => { saved.push(...st.filter(s => s.sql.startsWith('INSERT'))); }
  } };
  const html = '<a href="https://mfu.example">Open</a> <a href="https://mfu.example/#setup=abc">Set password</a> <a href="https://mfu-tracker.pages.dev/">Site</a> <a href="https://mfu.example.evil.com">x</a>';
  const [mom, coach] = await oneTap(env, [{ to: 'Mom@Example.com', html, text: 'Open: https://mfu.example' }, { to: 'coach@example.com', html, text: '' }]);
  const token = /#go=([a-f0-9]{64})/.exec(mom.html)[1];
  assert.equal(mom.html, `<a href="https://mfu.example/#go=${token}">Open</a> <a href="https://mfu.example/#setup=abc">Set password</a> <a href="https://mfu-tracker.pages.dev/#go=${token}">Site</a> <a href="https://mfu.example.evil.com">x</a>`);
  assert.equal(mom.text, 'Open: https://mfu.example/#go=' + token);
  assert.equal(coach.html, html);                       // not a parent: untouched
  assert.equal(saved.length, 1);
  assert.equal(saved[0].b[1], 'p1');
  assert.notEqual(saved[0].b[0], token);                // only the hash is stored
});

test('ask data: batches list their kids, parents are kept apart, and skill status uses codes', async () => {
  const { snapshot } = await import('../functions/_lib/ai.js');
  const T = {
    'FROM centers': [{ id: 'c1', name: 'Princeton' }],
    'FROM batches': [{ id: 'b1', name: 'Monday Pole', center_id: 'c1', days: 'Mon' }],
    'FROM batch_students': [{ batch_id: 'b1', student_id: 's1' }, { batch_id: 'b1', student_id: 's2' }],
    'FROM students': [{ id: 's1', first_name: 'Riya', last_name: 'Shah', center_id: 'c1', pole_level: 1, rope_level: 1, yoga_level: 1, parent_name: 'Meena Shah' }, { id: 's2', first_name: 'Dev', last_name: 'Rao', center_id: 'c1', pole_level: 1, rope_level: 1, yoga_level: 1 }],
    'FROM skills': [{ id: 'k-a', apparatus: 'pole', level: 1, name: 'Dive', general: 0 }, { id: 'k-b', apparatus: 'pole', level: 2, name: 'Ulti Bagli Tedhi', general: 0 }],
    'FROM student_skill_progress': [{ student_id: 's1', skill_id: 'k-a', status: 'mastered' }, { student_id: 's1', skill_id: 'k-b', status: 'learning' }]
  };
  const env = { DB: { prepare: sql => ({ all: async () => ({ results: Object.entries(T).find(([k]) => sql.includes(k) && !sql.includes('JOIN parents') && !(k === 'FROM students' && !sql.startsWith('SELECT id,first_name')))?.[1] || [] }) }) } };
  const { text } = await snapshot(env);
  assert.match(text, /Monday Pole\|Princeton\|Mon\|\|\|Riya Shah, Dev Rao/);
  assert.match(text, /k2\|pole\|L2\|Ulti Bagli Tedhi/);
  assert.match(text, /Riya Shah\|Princeton\|1\/1\/1\|Monday Pole\|0\/0\/0\/0\|\|k2\|k1\|/); // learning k2, mastered k1
  assert.match(text, /Dev Rao\|Princeton\|1\/1\/1\|Monday Pole\|0\/0\/0\/0\|\|\|\|/);         // has started nothing
  assert.match(text, /Parents \(parent\|their kids\):\nMeena Shah\|Riya Shah/);
  assert.doesNotMatch(text.split('Students, the kids')[1].split('\n\n')[0], /Meena/);   // no parents in the kids list
});

test('one chat reply splits into notes, attendance and tasks, keeping only real people', async () => {
  const { splitReply, shortCodes } = await import('../functions/_lib/ai.js');
  const students = [{ id: 'A', first_name: 'Riya' }, { id: 'B', first_name: 'Dev' }], coaches = [{ id: 'C', name: 'Meena' }];
  const snap = { st: shortCodes('s', students), kc: shortCodes('k', [{ id: 'K' }]), bc: shortCodes('b', [{ id: 'BAT' }]), cc: shortCodes('c', coaches), demoCodes: shortCodes('d', [{ id: 'D' }]),
    rosters: new Map([['BAT', new Set(['A', 'B'])]]), students, skills: [{ id: 'K' }], coaches };
  const r = splitReply({ answer: ' Done. ', unclear: [], actions: [
    { type: 'skill', student: 's1', skill: 'k1', status: 'mastered', heard: 'riya got it' },
    { type: 'attendance', batch: 'b1', date: 'Friday', rest: 'present', marks: [{ kind: 'student', id: 's2', status: 'absent' }, { kind: 'coach', id: 'c1', status: 'present' }, { kind: 'student', id: 's9', status: 'late' }] },
    { type: 'attendance', batch: 'b7', rest: 'present', marks: [] },          // no such batch
    { type: 'announcement', title: 'No class Monday', body: '' }
  ] }, snap, [], '2026-11-23');
  assert.equal(r.answer, 'Done.');
  assert.deepEqual(r.actions.map(a => [a.type, a.student, a.skill, a.status]), [['skill', 'A', 'K', 'mastered']]);
  assert.equal(r.attendance.length, 1);
  assert.deepEqual(r.attendance[0], { batch_id: 'BAT', date: '2026-11-23', rest: 'present', marks: [{ kind: 'student', id: 'B', status: 'absent', heard: '' }, { kind: 'coach', id: 'C', status: 'present', heard: '' }] });
  assert.ok(r.unclear.some(u => /no student/.test(u)));                    // the made-up kid is reported, not marked
  assert.deepEqual(r.tasks, [{ type: 'announcement', title: 'No class Monday', body: '' }]);
});

test('a skill on both apparatus means pole unless the coach says rope', async () => {
  const { validate } = await import('../functions/_lib/ai.js');
  const skills = [{ id: 'r', apparatus: 'rope', name: 'Angsafa' }, { id: 'pg', apparatus: 'pole', name: 'Angsafa', general: 1 }, { id: 'p', apparatus: 'pole', name: 'Angasafa Pole' }, { id: 'v', apparatus: 'rope', name: 'Vadi' }];
  const ctx = { students: [{ id: 's1' }], skills, metrics: [] };
  const one = (skill, heard) => validate({ actions: [{ type: 'skill', student: 's1', skill, status: 'learning', heard }] }, ctx).actions[0].skill;
  assert.equal(one('r', 'Riya got angsafa'), 'p');
  assert.equal(one('r', 'Riya got rope angsafa'), 'r');
  assert.equal(one('v', 'Riya vadi'), 'v');
});
