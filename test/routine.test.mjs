import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/routine.js', import.meta.url), 'utf8'), ctx);
const { score, matchSkill, groupOf } = ctx.window.mfuRoutineScore;

test('basic code: 1 a skill, half for half, 0.1 off each touch or ground, other deductions ignored', () => {
  const r = score([{ mark: 'full' }, { mark: 'half' }, { mark: 'skip' }, { mark: '' }], 'basic', { touch: 2, ground: 1, fall: 1 });
  assert.deepEqual({ ...r }, { skills: 1.5, deductions: 0.3, total: 1.2, max: 4 });
});

test('mfi code: A/B/C values, half value for half, capped at 3.40, never below 0', () => {
  assert.equal(score([{ group: 'A', mark: 'full' }, { group: 'B', mark: 'half' }, { group: 'C', mark: 'full' }], 'mfi').skills, 1);
  assert.equal(score(Array(10).fill({ group: 'C', mark: 'full' }), 'mfi').skills, 3.4);
  assert.equal(score([{ group: 'A', mark: 'full' }], 'mfi', { fall: 1 }).total, 0);
  // MFI: ground 0.2, fall 0.5, 7 s over time 0.3
  assert.equal(score([], 'mfi', { touch: 1, ground: 1, fall: 1 }, 7).deductions, 1.1);
});

test('group from library, else from level; routine lines match library names', () => {
  assert.equal(groupOf({ level: 1 }), 'A'); assert.equal(groupOf({ level: 4 }), 'B'); assert.equal(groupOf({ level: 5 }), 'C');
  assert.equal(groupOf({ level: 1, difficulty: 'C' }), 'C');
  const lib = [{ name: 'Dronasan' }, { name: 'Dronasan Split' }, { name: 'Ulti Adhi' }];
  assert.equal(matchSkill('2. Dronasan split (left)', lib).name, 'Dronasan Split');
  assert.equal(matchSkill('ulti adhi', lib).name, 'Ulti Adhi');
  assert.equal(matchSkill('Something new', lib), null);
});

test('routine lines: library skills by name, custom skills carry group and type', () => {
  const { parseLine, lineOf } = ctx.window.mfuRoutineScore;
  const lib = [{ name: 'Khadi Zap', difficulty: 'C' }, { name: 'Dasarang', level: 5 }];
  const a = parseLine('1. khadi zap', lib);
  assert.equal(a.skill.name, 'Khadi Zap'); assert.equal(a.group, 'C'); assert.equal(lineOf(a), 'Khadi Zap');
  const b = parseLine('Spin drop [b, Catch]', lib);
  assert.equal(b.skill, undefined); assert.equal(b.group, 'B'); assert.equal(b.kind, 'catch'); assert.equal(lineOf(b), 'Spin drop [B, catch]');
  const c = parseLine('Something new', lib);
  assert.equal(c.group, ''); assert.equal(c.kind, '');
});
