import { json } from './util.js';

// Coach assistant: free AI models only. One conversation that answers questions from the whole tracker and prepares
// changes (skills, counts, notes, attendance, announcements, demo practices). Nothing is saved here; the browser shows
// each change and saves only what the coach confirms.

const OR_MODELS_URL = 'https://openrouter.ai/api/v1/models';
// shortcut: Groq model names are fixed; update them here if Groq renames its free models.
const GROQ_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai';
const STATUSES = new Set(['learning', 'mastered']);
let orCache = { at: 0, list: [] }, gemCache = { at: 0, list: [] }, lastGood = '';

// The Flash models this Gemini key can use right now, newest first (full Flash before Lite: better at matching names).
// Asked from Google and refreshed hourly, so a renamed or retired model never breaks the assistant.
async function geminiModels(key) {
  if (Date.now() - gemCache.at < 36e5 && gemCache.list.length) return gemCache.list;
  const r = await fetch(GEMINI + '/models', { headers: { authorization: 'Bearer ' + key } }).then(x => x.json()).catch(() => null);
  const ver = id => Number(/gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] || 0);
  const list = (r?.data || []).map(m => String(m.id).replace(/^models\//, ''))
    .filter(id => /^gemini-[\d.]+-flash/.test(id) && !/image|tts|audio|live|embed|thinking|exp/.test(id))
    // Lite first: it answers in seconds; the full Flash models think first and can take over 10 s on a long roster.
    .sort((a, b) => b.includes('lite') - a.includes('lite') || ver(b) - ver(a) || a.includes('preview') - b.includes('preview') || a.length - b.length)
    .slice(0, 4);
  gemCache = { at: Date.now(), list: list.length ? list : ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] };
  return gemCache.list;
}

// Every model OpenRouter currently prices at $0, biggest context first. Refreshed hourly, so new free models join on their own.
async function openRouterFree() {
  if (Date.now() - orCache.at < 36e5 && orCache.list.length) return orCache.list;
  const r = await fetch(OR_MODELS_URL).then(x => x.json()).catch(() => null);
  const size = id => Number(/(\d+(?:\.\d+)?)b\b/i.exec(id)?.[1] || 100); // parameter count from the name; unknown counts as large
  const list = (r?.data || []).filter(m => (m.id.endsWith(':free') || (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0 && Number(m.pricing?.request || 0) === 0))
      && (m.architecture?.output_modalities || ['text']).join() === 'text' && size(m.id) >= 8) // chat models only, none too small to follow the format
    .sort((a, b) => (b.id === 'openrouter/free') - (a.id === 'openrouter/free') || (b.context_length || 0) - (a.context_length || 0)).slice(0, 20).map(m => m.id);
  if (list.length) orCache = { at: Date.now(), list };
  return orCache.list;
}

async function candidates(env) {
  const out = [];
  // Fast providers first (answers in a few seconds); OpenRouter's free models are often queued, so they are the backup.
  if (env.GROQ_API_KEY) for (const m of GROQ_MODELS) out.push({ url: 'https://api.groq.com/openai/v1/chat/completions', key: env.GROQ_API_KEY, model: m, name: 'groq/' + m });
  if (env.GEMINI_API_KEY) for (const m of await geminiModels(env.GEMINI_API_KEY)) out.push({ url: GEMINI + '/chat/completions', key: env.GEMINI_API_KEY, model: m, name: 'gemini/' + m, extra: { reasoning_effort: 'low' }, race: true });
  if (env.OPENROUTER_API_KEY) for (const m of await openRouterFree()) out.push({ url: 'https://openrouter.ai/api/v1/chat/completions', key: env.OPENROUTER_API_KEY, model: m, name: 'openrouter/' + m });
  // Start with whichever model answered last time, so a model that ran out is not retried first.
  const i = out.findIndex(c => c.name === lastGood);
  return i > 0 ? [...out.slice(i), ...out.slice(0, i)] : out;
}

// One model call. Resolves to { data, model } or throws an Error saying why it failed.
async function callOne(c, messages, ms, stop) {
  let r;
  try { r = await fetch(c.url, { method: 'POST', signal: AbortSignal.any([AbortSignal.timeout(ms), stop]), headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.key }, body: JSON.stringify({ model: c.model, messages, temperature: 0, ...c.extra }) }); }
  catch (e) { throw Error(e.name === 'TimeoutError' ? 'too slow' : stop.aborted ? 'cancelled' : 'network error'); }
  if (!r.ok) throw Error(`${r.status} ${String((await r.json().catch(() => ({})))?.error?.message || '').slice(0, 120)}`);
  const data = extractJson((await r.json().catch(() => null))?.choices?.[0]?.message?.content || '');
  if (!data) throw Error('answer was not JSON');
  return { data, model: c.name };
}

// Asks the fast models (Gemini) all at once and takes the first good answer, cancelling the rest; then tries the
// others (OpenRouter's free models) one by one. Never past `deadline`; `tried` says why each model failed.
export async function askFree(env, messages, { skip = '', deadline = Date.now() + 20000 } = {}) {
  const list = (await candidates(env)).filter(c => c.name !== skip), tried = [];
  const racers = list.filter(c => c.race).slice(0, 3), rest = list.filter(c => !racers.includes(c));
  const note = c => e => { tried.push(`${c.name}: ${e.message}`); throw e; };
  if (racers.length) {
    const stop = new AbortController();
    try { const win = await Promise.any(racers.map(c => callOne(c, messages, deadline - Date.now(), stop.signal).catch(note(c)))); stop.abort(); lastGood = win.model; return win; }
    catch { /* every racer failed: fall through to the others */ }
  }
  for (const c of rest) {
    const left = deadline - Date.now();
    if (left < 1500) break;
    try { const win = await callOne(c, messages, Math.min(left, 12000), new AbortController().signal); lastGood = win.model; return win; }
    catch (e) { tried.push(`${c.name}: ${e.message}`); }
  }
  return { data: null, tried };
}

// Models often wrap JSON in prose or code fences; take the outermost object.
export function extractJson(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

// Short codes (s1, k1, b1) stand in for long ids in the prompt: smaller prompts and answers, so free models reply in seconds.
export function shortCodes(prefix, rows) {
  const to = new Map(), from = new Map();
  rows.forEach((r, i) => { to.set(r.id, prefix + (i + 1)); from.set(prefix + (i + 1), r.id); });
  return { to, from };
}

// Turns the model's codes back into ids and spreads "students": [...] or "batch" + "except" into one action per student.
export function expandActions(raw, { student, skill, batch, rosters }) {
  const actions = [];
  for (const a of Array.isArray(raw?.actions) ? raw.actions.slice(0, 200) : []) {
    const except = new Set((Array.isArray(a.except) ? a.except : []).map(c => student.from.get(c)));
    const who = a.batch ? [...(rosters.get(batch.from.get(a.batch)) || [])].filter(id => !except.has(id))
      : (Array.isArray(a.students) ? a.students : [a.student]).map(c => student.from.get(c) || c);
    const { students, batch: _b, except: _e, ...rest } = a;
    for (const id of who) actions.push({ ...rest, student: id, skill: skill.from.get(a.skill) || a.skill });
  }
  return { ...raw, actions };
}

// Same skill on pole and rope, however it is spelled ("Angsafa", "Angasafa Pole"): drop pole/rope, non-letters and every "a".
export const skillKey = n => String(n || '').toLowerCase().replace(/\b(pole|rope)\b/g, '').replace(/[^a-z]/g, '').replace(/a/g, '');

// Keeps only actions that point at real students, skills and metrics with sane values. Everything else becomes a note to the coach.
export function validate(raw, { students, skills, metrics }) {
  const S = new Map(students.map(s => [s.id, s])), K = new Map(skills.map(s => [s.id, s])), M = new Set(metrics);
  // A skill named without "rope" is the pole one when the pole has it too (curriculum skills before general ones).
  const pole = new Map();
  for (const k of [...skills].sort((x, y) => (x.general || 0) - (y.general || 0))) if (k.apparatus === 'pole' && k.name && !pole.has(skillKey(k.name))) pole.set(skillKey(k.name), k.id);
  const toPole = (id, heard) => { const k = K.get(id); return k?.apparatus === 'rope' && k.name && !/\brope\b/i.test(heard) ? pole.get(skillKey(k.name)) || id : id; };
  const actions = [], unclear = (Array.isArray(raw?.unclear) ? raw.unclear : []).map(String).slice(0, 20);
  for (const a of Array.isArray(raw?.actions) ? raw.actions.slice(0, 200) : []) {
    const heard = String(a?.heard || '').slice(0, 300), who = S.get(a?.student);
    if (!who) { unclear.push(`No student matched${heard ? ` in “${heard}”` : ''}.`); continue; }
    if (a.type === 'skill' && K.has(a.skill) && STATUSES.has(a.status)) actions.push({ type: 'skill', student: who.id, skill: toPole(a.skill, heard), status: a.status, heard });
    else if (a.type === 'count' && M.has(a.metric) && Number.isFinite(+a.value) && +a.value >= 0 && +a.value <= 1000) actions.push({ type: 'count', student: who.id, metric: a.metric, value: Math.round(+a.value * 10) / 10, heard });
    else if (a.type === 'note' && (a.worked_on || a.next_steps)) actions.push({ type: 'note', student: who.id, worked_on: String(a.worked_on || '').slice(0, 2000), next_steps: String(a.next_steps || '').slice(0, 2000), heard });
    else unclear.push(`Couldn't use “${heard || a?.type || 'an item'}”: the skill, test or value didn't match.`);
  }
  return { actions, unclear };
}

// Attendance: a status for everyone not mentioned ("rest") plus each person named. Only real students and coaches survive.
const ATT = new Set(['present', 'late', 'absent', 'excused']);
export function validateAttendance(raw, { students, coaches }) {
  const ids = { student: new Set(students.map(s => s.id)), coach: new Set(coaches.map(c => c.id)) };
  const unclear = (Array.isArray(raw?.unclear) ? raw.unclear : []).map(String).slice(0, 20), marks = [], seen = new Set();
  for (const m of Array.isArray(raw?.marks) ? raw.marks.slice(0, 300) : []) {
    const heard = String(m?.heard || '').slice(0, 300), kind = m?.kind === 'coach' ? 'coach' : 'student';
    if (!ids[kind].has(m?.id) || !ATT.has(m?.status)) { unclear.push(`Couldn't use “${heard || 'an item'}”: no ${kind} or status matched.`); continue; }
    if (seen.has(kind + m.id)) continue;
    seen.add(kind + m.id); marks.push({ kind, id: m.id, status: m.status, heard });
  }
  return { rest: ATT.has(raw?.rest) ? raw.rest : null, marks, unclear };
}

const NAMES = `Names and skill names are often misspelled or misheard by speech recognition (for example "lower bagli tedhi" for "Ulti Bagli Tedhi", "das rang" for "Dasrang", "sadi adi" for "Sadhi Adhi"). Match each one to the closest name in the data by sound and spelling. When the coach names a batch or center, or the conversation is about one, match people to its kids first: if only one of them is close, it is that kid, without asking. Ask only when two kids fit equally well. A skill named on both pole and rope means the pole skill unless the coach says rope.`;

// One assistant for everything: questions, class notes, attendance, announcements and demo practices, with follow-ups.
const CHAT_PROMPT = `You are the assistant inside MFU Tracker, used by Mallakhamb coaches. You are talking with one coach. Earlier messages are the conversation so far, so follow-ups ("who else?", "what about rope?", "mark them present too") refer to it.
You do two things:
1. Answer questions from the DATA below. Be short and specific: names, numbers, dates. Plain sentences or a short list, no markdown symbols. If the data does not have the answer, say so; never invent people, dates or numbers. Students (the kids) and parents are different people: questions about kids, a batch or a class are answered with students only; mention parents only when asked about parents.
2. Prepare changes when the coach tells you what happened in class or asks you to do something. You never save anything yourself: the coach checks each change and saves it. Say briefly in "answer" what you prepared.
${NAMES}
Skills: each student lists the skill codes they are learning and have mastered; a student with neither for a skill has not started it. In "answer" always write names, never codes.
Return only JSON: {"answer":"...","actions":[...],"unclear":["..."]}. Actions use the codes in the data:
- {"type":"skill","student":"s1","skill":"k1","status":"learning"|"mastered","heard":"<the words>"}  (working on, started, practising = learning; got it, learned, completed, can do = mastered)
- {"type":"count","student":"s1","metric":"<test key>","value":<number>,"heard":"..."}  (e.g. "Riya did 32 dasrang" = dasrang_1min 32; seconds for holds)
- {"type":"note","student":"s1","worked_on":"...","next_steps":"...","heard":"..."}  (general comments that are not a skill or a count)
  For several students use "students":["s1","s2"]; for a whole batch use "batch":"b1" and put anyone left out in "except":["s5"].
- {"type":"attendance","batch":"b1","date":"YYYY-MM-DD","rest":"present"|"absent"|null,"marks":[{"kind":"student"|"coach","id":"s1 or c1","status":"present"|"late"|"absent"|"excused","heard":"..."}]}  (date is today unless the coach says another day; "rest" is everyone in the batch not named: "everyone's here except..." = present, "only X and Y came" = absent; sick or injured = excused; kids from other batches who came go in "marks" as drop-ins. If you cannot tell which batch, ask in "answer" and prepare no attendance.)
- {"type":"announcement","title":"...","body":"..."}  (an announcement to parents)
- {"type":"practice","demo":"d1","date":"YYYY-MM-DD","start_time":"HH:MM","end_time":"HH:MM","location":"...","notes":"..."}  (a practice for a demo)
If something the coach said matches nothing in the data, write it in "unclear" instead of guessing.`;

const CHECK = `You double-check an assistant. Given a coach's words and the actions it proposed, list the actions the words do not clearly support (wrong student, wrong skill, wrong number, wrong status) and anything the coach clearly asked for that is missing. Return only JSON: {"wrong":[{"index":<number>,"why":"..."}],"missing":["..."]}.`;

// One query at a time so a missing table or column loses only its own section, never the whole answer.
const rowsOf = async (env, sql) => { try { return (await env.DB.prepare(sql).all()).results; } catch { return []; } };
const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

export async function snapshot(env, today = new Date().toISOString().slice(0, 10)) {
  const [centers, coaches, batches, bs, bc, students, links, att, absent, skills, prog, fit, notes, events, demos, ds, practices, meetings, reqs, anns, scores, spots] = await Promise.all([
    'SELECT id,name FROM centers',
    'SELECT id,name,center_id FROM coaches WHERE COALESCE(active,1)=1',
    'SELECT id,name,days,start_time,center_id FROM batches WHERE COALESCE(active,1)=1',
    'SELECT batch_id,student_id FROM batch_students',
    'SELECT batch_id,coach_id FROM batch_coaches',
    'SELECT id,first_name,last_name,center_id,pole_level,rope_level,yoga_level,parent_name,gender FROM students WHERE COALESCE(active,1)=1 ORDER BY first_name,last_name',
    "SELECT ps.student_id,p.name,p.id AS parent_id FROM parent_students ps JOIN parents p ON p.id=ps.parent_id WHERE COALESCE(p.name,'')<>''",
    "SELECT student_id,status,COUNT(*) AS n FROM student_attendance WHERE attendance_date>=date('now','-60 days') GROUP BY student_id,status",
    "SELECT student_id,MAX(attendance_date) AS d FROM student_attendance WHERE status='absent' GROUP BY student_id",
    'SELECT id,apparatus,level,name,COALESCE(general,0) AS general FROM skills WHERE COALESCE(active,1)=1 ORDER BY apparatus,general,level,name',
    "SELECT student_id,skill_id,status FROM student_skill_progress WHERE status IN ('learning','mastered')",
    'SELECT f.student_id,f.metric,f.value,f.record_date FROM fitness_records f JOIN (SELECT student_id,metric,MAX(record_date) AS d FROM fitness_records GROUP BY student_id,metric) m ON m.student_id=f.student_id AND m.metric=f.metric AND m.d=f.record_date',
    "SELECT n.created_at,n.worked_on,n.next_steps,n.author_name,s.first_name||' '||COALESCE(s.last_name,'') AS student FROM student_notes n JOIN students s ON s.id=n.student_id ORDER BY n.created_at DESC LIMIT 40",
    "SELECT title,event_type,event_date,event_time,location FROM events WHERE event_date>=date('now','-30 days') ORDER BY event_date LIMIT 60",
    "SELECT id,title,demo_date,start_time,arrive_time,location FROM demos WHERE demo_date>=date('now','-30 days') ORDER BY demo_date LIMIT 30",
    'SELECT demo_id,student_id FROM demo_students',
    "SELECT title,practice_date,start_time,end_time,location FROM practices WHERE practice_date>=date('now','-1 day') ORDER BY practice_date LIMIT 40",
    "SELECT title,meeting_date,start_time,location FROM meetings WHERE meeting_date>=date('now','-1 day') ORDER BY meeting_date LIMIT 40",
    "SELECT r.kind,r.subject,r.status,r.created_at,p.name AS parent,s.first_name||' '||COALESCE(s.last_name,'') AS student FROM parent_requests r LEFT JOIN parents p ON p.id=r.parent_id LEFT JOIN students s ON s.id=r.student_id WHERE COALESCE(r.status,'open')<>'closed' ORDER BY r.created_at DESC LIMIT 40",
    'SELECT title,body,created_at FROM announcements ORDER BY created_at DESC LIMIT 12',
    "SELECT e.title,e.event_date,c.apparatus,c.score,s.first_name||' '||COALESCE(s.last_name,'') AS student FROM comp_scores c JOIN events e ON e.id=c.event_id JOIN students s ON s.id=c.student_id ORDER BY e.event_date DESC LIMIT 300",
    "SELECT py.demo_id,py.name AS pyramid,COALESCE(k.name,sp.skill_name) AS skill,s.first_name||' '||COALESCE(s.last_name,'') AS student FROM pyramid_spots sp JOIN pyramids py ON py.id=sp.pyramid_id LEFT JOIN skills k ON k.id=sp.skill_id LEFT JOIN students s ON s.id=sp.student_id WHERE py.demo_id IS NOT NULL ORDER BY py.sort_order,sp.position"
  ].map(q => rowsOf(env, q)));
  const by = (rows, key) => { const m = new Map(); for (const r of rows) (m.get(r[key]) || m.set(r[key], []).get(r[key])).push(r); return m; };
  const cn = new Map(centers.map(c => [c.id, c.name])), sn = new Map(students.map(s => [s.id, s.first_name + ' ' + (s.last_name || '')])), bn = new Map(batches.map(b => [b.id, b.name])), kn = new Map(coaches.map(c => [c.id, c.name]));
  const sb = by(bs, 'student_id'), bsB = by(bs, 'batch_id'), bcB = by(bc, 'batch_id'), pl = by(links, 'student_id'), at = by(att, 'student_id'), pr = by(prog, 'student_id'), ft = by(fit, 'student_id'), dsD = by(ds, 'demo_id'), spD = by(spots, 'demo_id');
  const ab = new Map(absent.map(r => [r.student_id, r.d]));
  // Short codes stand in for ids: smaller prompts, and the model can point at exactly one person, batch or skill.
  const st = shortCodes('s', students), kc = shortCodes('k', skills), bcd = shortCodes('b', batches), cc = shortCodes('c', coaches), demoCodes = shortCodes('d', demos);
  const rosters = new Map(batches.map(b => [b.id, new Set((bsB.get(b.id) || []).map(x => x.student_id).filter(id => st.to.has(id)))]));
  const skillCodes = (id, status) => (pr.get(id) || []).filter(p => p.status === status && kc.to.has(p.skill_id)).map(p => kc.to.get(p.skill_id)).join(' ');
  const cut = (v, n) => String(v || '').replace(/\s+/g, ' ').slice(0, n);
  const text = [
    'Today: ' + today + ' (' + new Date(today + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }) + ')',
    'Centers: ' + centers.map(c => c.name).join(', '),
    'Coaches (code|name|center|batches):\n' + coaches.map(c => `${cc.to.get(c.id)}|${c.name}|${cn.get(c.center_id) || ''}|${bc.filter(x => x.coach_id === c.id).map(x => bn.get(x.batch_id)).filter(Boolean).join(', ')}`).join('\n'),
    'Batches (code|name|center|days|start|coaches|kids in it):\n' + batches.map(b => `${bcd.to.get(b.id)}|${b.name}|${cn.get(b.center_id) || ''}|${b.days || ''}|${b.start_time || ''}|${(bcB.get(b.id) || []).map(x => kn.get(x.coach_id)).filter(Boolean).join(', ')}|${(bsB.get(b.id) || []).map(x => sn.get(x.student_id)).filter(Boolean).join(', ')}`).join('\n'),
    'Skills (code|apparatus|level|name):\n' + skills.map(k => `${kc.to.get(k.id)}|${k.apparatus}|${k.general ? 'general' : 'L' + k.level}|${k.name}`).join('\n'),
    'Students, the kids (code|name|center|levels pole/rope/yoga|batches|attendance last 60 days present/late/absent/excused|last absent|skill codes learning|skill codes mastered|latest fitness):\n' + students.map(s => {
      const a = Object.fromEntries((at.get(s.id) || []).map(r => [r.status, r.n]));
      return [st.to.get(s.id), sn.get(s.id), cn.get(s.center_id) || '', `${s.pole_level}/${s.rope_level}/${s.yoga_level}`, (sb.get(s.id) || []).map(x => bn.get(x.batch_id)).filter(Boolean).join(', '),
        `${a.present || 0}/${a.late || 0}/${a.absent || 0}/${a.excused || 0}`, ab.get(s.id) || '', skillCodes(s.id, 'learning'), skillCodes(s.id, 'mastered'),
        (ft.get(s.id) || []).map(f => `${f.metric}=${f.value}`).join(' ')].join('|');
    }).join('\n'),
    // Parents apart from the kids, so a question about a batch's kids never pulls parents in.
    'Parents (parent|their kids):\n' + (() => { const m = new Map(); for (const s of students) { const names = new Set([s.parent_name, ...(pl.get(s.id) || []).map(x => x.name)].filter(Boolean)); for (const n of names) (m.get(n) || m.set(n, []).get(n)).push(sn.get(s.id)); } return [...m].map(([p, kids]) => `${p}|${kids.join(', ')}`).join('\n'); })(),
    'Events (date|type|title|time|place):\n' + events.map(e => `${e.event_date}|${e.event_type}|${e.title}|${e.event_time || ''}|${e.location || ''}`).join('\n'),
    'Demos (code|date|title|start|arrive by|place|kids in it):\n' + demos.map(d => `${demoCodes.to.get(d.id)}|${d.demo_date}|${d.title}|${d.start_time || ''}|${d.arrive_time || ''}|${d.location || ''}|${(dsD.get(d.id) || []).map(x => sn.get(x.student_id)).filter(Boolean).join(', ')}`).join('\n'),
    'Demo pyramids (demo code|pyramid|spots as kid: skill):\n' + demos.filter(d => spD.has(d.id)).flatMap(d => [...by(spD.get(d.id), 'pyramid')].map(([name, sp]) => `${demoCodes.to.get(d.id)}|${name}|${sp.map(x => (x.student?.trim() || 'open') + ': ' + (x.skill || '?')).join('; ')}`)).join('\n'),
    'Practices (date|title|time|place):\n' + practices.map(p => `${p.practice_date}|${p.title}|${p.start_time || ''}${p.end_time ? '-' + p.end_time : ''}|${p.location || ''}`).join('\n'),
    'Meetings (date|title|time|place):\n' + meetings.map(m => `${m.meeting_date}|${m.title}|${m.start_time || ''}|${m.location || ''}`).join('\n'),
    'Open parent requests (date|kind|parent|student|subject):\n' + reqs.map(r => `${cut(r.created_at, 10)}|${r.kind || ''}|${r.parent || ''}|${r.student || ''}|${cut(r.subject, 100)}`).join('\n'),
    'Recent coach notes (date|student|worked on|next steps|by):\n' + notes.map(n => `${cut(n.created_at, 10)}|${n.student}|${cut(n.worked_on, 140)}|${cut(n.next_steps, 140)}|${n.author_name || ''}`).join('\n'),
    'Recent announcements (date|title|text):\n' + anns.map(a => `${cut(a.created_at, 10)}|${a.title}|${cut(a.body, 160)}`).join('\n'),
    'Competition scores (date|event|student|apparatus|score):\n' + scores.map(c => `${c.event_date}|${c.title}|${c.student}|${c.apparatus}|${c.score}`).join('\n')
  ].join('\n\n');
  return { text, demoCodes, st, kc, bc: bcd, cc, rosters, students, skills, coaches, batches };
}

// Keeps only announcement and practice actions the app can really do, with clean values.
export function validateAsk(raw, demoCodes) {
  const str = (v, n) => String(v ?? '').trim().slice(0, n), time = v => /^\d{2}:\d{2}$/.test(v || '') ? v : '';
  const actions = [];
  for (const a of (Array.isArray(raw?.actions) ? raw.actions : []).slice(0, 20)) {
    if (a?.type === 'announcement' && str(a.title, 200)) actions.push({ type: 'announcement', title: str(a.title, 200), body: str(a.body, 6000) });
    else if (a?.type === 'practice' && demoCodes.from.has(a.demo) && isDate(a.date)) actions.push({ type: 'practice', demo_id: demoCodes.from.get(a.demo), date: a.date, start_time: time(a.start_time), end_time: time(a.end_time), location: str(a.location, 200), notes: str(a.notes, 2000) });
  }
  return { answer: str(raw?.answer, 6000), actions };
}

// Splits one model reply into what the browser shows: the answer, class-note changes, attendance and tasks.
export function splitReply(data, snap, metricKeys, today) {
  const raw = Array.isArray(data?.actions) ? data.actions.slice(0, 200) : [];
  const notes = validate(expandActions({ actions: raw.filter(a => ['skill', 'count', 'note'].includes(a?.type)), unclear: data?.unclear }, { student: snap.st, skill: snap.kc, batch: snap.bc, rosters: snap.rosters }), { students: snap.students, skills: snap.skills, metrics: metricKeys });
  const attendance = raw.filter(a => a?.type === 'attendance' && snap.bc.from.has(a.batch)).slice(0, 4).map(a => {
    const marks = (Array.isArray(a.marks) ? a.marks : []).map(m => ({ ...m, id: (m?.kind === 'coach' ? snap.cc : snap.st).from.get(m?.id) || m?.id }));
    const v = validateAttendance({ ...a, marks, unclear: [] }, { students: snap.students, coaches: snap.coaches });
    notes.unclear.push(...v.unclear);
    return { batch_id: snap.bc.from.get(a.batch), date: isDate(a.date) ? a.date : today, rest: v.rest, marks: v.marks };
  });
  const tasks = validateAsk({ actions: raw }, snap.demoCodes).actions;
  return { answer: String(data?.answer || '').trim().slice(0, 6000), actions: notes.actions, attendance, tasks, unclear: notes.unclear.slice(0, 20) };
}

async function chat(env, body) {
  const msgs = (Array.isArray(body.messages) ? body.messages : [{ role: 'user', content: body.text }])
    .filter(m => (m?.role === 'user' || m?.role === 'assistant') && String(m.content || '').trim())
    .slice(-12).map(m => ({ role: m.role, content: String(m.content).slice(0, 6000) }));
  if (msgs.at(-1)?.role !== 'user') return json({ error: 'Say or type something first.' }, 400);
  const metrics = (Array.isArray(body.metrics) ? body.metrics : []).filter(m => Array.isArray(m) && /^[a-z0-9_]{1,40}$/.test(m[0])).slice(0, 60);
  const today = isDate(body.today) ? body.today : new Date().toISOString().slice(0, 10), deadline = Date.now() + 22000;
  const snap = await snapshot(env, today);
  const data = snap.text + '\n\nTests (key|name):\n' + metrics.map(m => m[0] + '|' + String(m[1]).slice(0, 60)).join('\n');
  const first = await askFree(env, [{ role: 'system', content: CHAT_PROMPT + '\n\nDATA\n' + data }, ...msgs], { deadline });
  if (!first.data) return json({ error: 'No free AI model answered in time. ' + first.tried.join(' · '), tried: first.tried }, 503);
  const out = splitReply(first.data, snap, metrics.map(m => m[0]), today);
  if (!out.answer && !out.actions.length && !out.attendance.length && !out.tasks.length) return json({ error: 'The assistant gave an empty answer. Try again in other words.' }, 502);

  // Second look at class-note changes, preferably by a different free model, when there is time left.
  if (out.actions.length && deadline - Date.now() > 5000) {
    const names = new Map(snap.students.map(s => [s.id, s.first_name + ' ' + (s.last_name || '')])), sk = new Map(snap.skills.map(s => [s.id, s.name]));
    const listed = out.actions.map((a, i) => `${i}: ${names.get(a.student)} ${a.type === 'skill' ? a.status + ' ' + sk.get(a.skill) : a.type === 'count' ? a.metric + ' = ' + a.value : 'note: ' + a.worked_on + ' ' + a.next_steps}`).join('\n');
    const check = await askFree(env, [{ role: 'system', content: CHECK }, { role: 'user', content: `Coach said:\n${msgs.at(-1).content}\n\nProposed actions:\n${listed}` }], { skip: first.model, deadline });
    for (const w of Array.isArray(check.data?.wrong) ? check.data.wrong : []) if (out.actions[w?.index]) out.actions[w.index].doubt = String(w.why || 'The double-check was not sure about this one.').slice(0, 200);
    for (const m of (Array.isArray(check.data?.missing) ? check.data.missing : []).slice(0, 10)) out.unclear.push('Possibly missed: ' + String(m).slice(0, 200));
  }
  return json({ ...out, model: first.model });
}

// Voice: the recording goes to a Gemini model with every student, coach, batch and skill name, so it writes names
// the way they are spelled here instead of guessing English words.
const HEAR = `Write down exactly what this Mallakhamb coach says, in English, as plain sentences. They talk about students, coaches, batches and Mallakhamb skills. Whenever a word sounds like one of the names below, spell it exactly as listed. Do not answer or add anything. Return only JSON: {"text":"..."}.`;
async function hear(env, body) {
  if (!env.GEMINI_API_KEY) return json({ error: 'Clear voice needs a GEMINI_API_KEY secret in Cloudflare.' }, 503);
  const audio = String(body.audio || '');
  if (!/^[A-Za-z0-9+/=]{100,}$/.test(audio.slice(0, 200)) || audio.length > 9e6) return json({ error: 'That recording could not be read. Keep it under 3 minutes.' }, 400);
  const [students, coaches, batches, skills] = await Promise.all([
    "SELECT first_name||' '||COALESCE(last_name,'') AS n FROM students WHERE COALESCE(active,1)=1",
    'SELECT name AS n FROM coaches WHERE COALESCE(active,1)=1', 'SELECT name AS n FROM batches WHERE COALESCE(active,1)=1',
    'SELECT DISTINCT name AS n FROM skills WHERE COALESCE(active,1)=1'
  ].map(q => rowsOf(env, q)));
  const list = (t, rows) => t + ': ' + rows.map(r => String(r.n).trim()).filter(Boolean).join(', ');
  const vocab = [list('Students', students), list('Coaches', coaches), list('Batches', batches), list('Skills', skills)].join('\n');
  const messages = [{ role: 'system', content: HEAR + '\n\n' + vocab }, { role: 'user', content: [{ type: 'input_audio', input_audio: { data: audio, format: 'wav' } }] }];
  const deadline = Date.now() + 24000, tried = [];
  for (const m of await geminiModels(env.GEMINI_API_KEY)) {
    const left = deadline - Date.now(); if (left < 2000) break;
    try { const w = await callOne({ url: GEMINI + '/chat/completions', key: env.GEMINI_API_KEY, model: m, name: 'gemini/' + m, extra: { reasoning_effort: 'low' } }, messages, Math.min(left, 18000), new AbortController().signal); return json({ text: String(w.data.text || '').trim().slice(0, 20000), model: w.model }); }
    catch (e) { tried.push(m + ': ' + e.message); }
  }
  return json({ error: 'Could not turn the recording into text. ' + tried.join(' · ') }, 503);
}

export async function handleAssistant(path, method, request, env) {
  if (path !== 'assistant' || method !== 'POST') return null;
  if (!env.OPENROUTER_API_KEY && !env.GROQ_API_KEY && !env.GEMINI_API_KEY) return json({ error: 'The AI assistant needs a free OPENROUTER_API_KEY (or GROQ_API_KEY / GEMINI_API_KEY) secret in Cloudflare.', setup: true }, 503);
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: 'Say or type something first.' }, 400);
  return body.mode === 'hear' ? hear(env, body) : chat(env, body);
}
