import { json, cleanEmail, isEmail, checkPassword, makePassword, sha256, randomHex, isBlocked, recordFail, clearFails, clientKey, passwordProblem } from './util.js';
import { getSession, startSession, endSession } from './auth.js';
import { mailConfigured, sendMessages, siteUrl, wrap } from './mail.js';
import { esc } from './util.js';
import { parentExtras, handleParentFeatures } from './features.js';
import { parentForms, handleParentForms } from './forms.js';
import { savePhoto } from './photos.js';

const PARENT_SESSION_SECONDS = 90 * 24 * 3600;
const TOKEN_SECONDS = 7 * 24 * 3600;

// Creates a one-time "set your password" link for a parent.
export async function createSetupLink(env, request, parentId) {
  const token = randomHex(32);
  await env.DB.prepare('DELETE FROM password_tokens WHERE parent_id=?').bind(parentId).run();
  await env.DB.prepare('INSERT INTO password_tokens(token_hash,parent_id,expires_at) VALUES(?,?,?)').bind(await sha256(token), parentId, Math.floor(Date.now() / 1000) + TOKEN_SECONDS).run();
  return siteUrl(env, request) + '/#setup=' + token;
}

export async function emailSetupLinks(env, request, items) {
  // items: [{parent, link, reset}]
  if (!mailConfigured(env)) return { sent: 0, failed: items.length, error: 'Email is not configured.' };
  const msgs = items.map(({ parent, link, reset }) => {
    const hi = parent.name ? `Hi ${parent.name},` : 'Hello,';
    const lead = reset ? 'Use the button below to choose a new password for your MFU parent portal account.' : 'You have been invited to the MFU parent portal, where you can follow your child\'s progress and see upcoming evaluations, competitions and forms.';
    return {
      to: parent.email,
      subject: reset ? 'Reset your MFU parent portal password' : 'Your MFU parent portal invitation',
      html: wrap(`<p style="margin:0 0 14px">${esc(hi)}</p><p style="margin:0 0 18px;line-height:1.55">${esc(lead)}</p><p style="margin:0 0 18px"><a href="${esc(link)}" style="display:inline-block;background:#f26b21;color:#fff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:8px">Set my password</a></p><p style="color:#536075;font-size:13px;margin:0">This link works for 7 days. Sign in with this email address afterwards.</p>`),
      text: `${hi}\n\n${lead}\n\nSet your password: ${link}\n\nThis link works for 7 days.`
    };
  });
  return sendMessages(env, msgs, { cc: false });
}

async function childrenFor(env, parentId) {
  const students = (await env.DB.prepare("SELECT s.id,s.first_name,s.last_name,s.center_id,s.photo_url,s.pole_level,s.rope_level,s.yoga_level FROM parent_students ps JOIN students s ON s.id=ps.student_id WHERE ps.parent_id=? AND COALESCE(s.active,1)=1 ORDER BY s.first_name").bind(parentId).all()).results;
  const out = [];
  for (const s of students) out.push(await studentDetail(env, s));
  return out;
}

// Everything a parent sees about one child. The admin/coach student profile reuses it.
export async function studentDetail(env, s) {
  {
    const [batches, agg, recent, skills, routines] = await env.DB.batch([
      env.DB.prepare("SELECT b.name,b.days,b.start_time,b.end_time,0 AS drop_in FROM batch_students bs JOIN batches b ON b.id=bs.batch_id WHERE bs.student_id=? UNION SELECT b.name,b.days,b.start_time,b.end_time,1 FROM student_attendance sa JOIN batches b ON b.id=sa.batch_id WHERE sa.student_id=? AND sa.drop_in=1 AND sa.attendance_date>=date('now','-90 days') AND NOT EXISTS(SELECT 1 FROM batch_students x WHERE x.batch_id=sa.batch_id AND x.student_id=sa.student_id) ORDER BY 1").bind(s.id, s.id),
      env.DB.prepare("SELECT status,COUNT(*) n FROM student_attendance WHERE student_id=? AND attendance_date>=date('now','-90 days') GROUP BY status").bind(s.id),
      env.DB.prepare('SELECT sa.attendance_date,sa.status,sa.drop_in,b.name AS batch FROM student_attendance sa LEFT JOIN batches b ON b.id=sa.batch_id WHERE sa.student_id=? ORDER BY sa.attendance_date DESC LIMIT 8').bind(s.id),
      env.DB.prepare("SELECT sk.id,sk.apparatus,sk.level,COALESCE(sk.general,0) AS general,sk.name,sk.description,sk.video_url,sk.image_url,COALESCE(p.status,'not_started') AS status,p.started_date,p.mastered_date FROM skills sk LEFT JOIN student_skill_progress p ON p.skill_id=sk.id AND p.student_id=? WHERE COALESCE(sk.active,1)=1 AND (COALESCE(sk.general,0)=0 OR p.status IN ('learning','mastered')) ORDER BY sk.apparatus,sk.level,sk.sort_order,sk.name").bind(s.id),
      env.DB.prepare('SELECT apparatus,content,photo_url FROM routines WHERE student_id=?').bind(s.id)
    ]);
    const att = { present: 0, late: 0, absent: 0, excused: 0 };
    for (const r of agg.results) att[r.status] = r.n;
    return { ...s, batches: batches.results, attendance: att, recent_attendance: recent.results, skills: skills.results, routines: routines.results };
  }
}

export async function handleParent(path, method, request, env) {
  const sub = path.replace(/^parent\/?/, '');
  const body = method === 'POST' && sub !== 'photo' ? await request.json().catch(() => ({})) : {}; // a photo upload is raw image bytes

  if (sub === 'login' && method === 'POST') {
    const email = cleanEmail(body.email), key = 'parent:' + email + ':' + clientKey(request);
    if (await isBlocked(env, key)) return json({ error: 'Too many attempts. Please wait 15 minutes and try again.' }, 429);
    const p = isEmail(email) ? await env.DB.prepare('SELECT id,password_hash,password_salt,active FROM parents WHERE email=?').bind(email).first() : null;
    const ok = p && p.active !== 0 && typeof body.password === 'string' && await checkPassword(body.password, p.password_salt, p.password_hash);
    if (!ok) { await recordFail(env, key); return json({ error: 'Incorrect email or password.' }, 401); }
    await clearFails(env, key);
    await env.DB.prepare("UPDATE parents SET last_login=datetime('now') WHERE id=?").bind(p.id).run();
    return json({ ok: true, role: 'parent' }, 200, { 'set-cookie': await startSession(env, 'parent', PARENT_SESSION_SECONDS, p.id) });
  }

  if (sub === 'forgot' && method === 'POST') {
    const email = cleanEmail(body.email), key = 'forgot:' + clientKey(request);
    const generic = json({ ok: true, message: 'If that email has a parent account, a link to set a password is on its way.' });
    if (!isEmail(email) || await isBlocked(env, key, 5, 3600)) return generic;
    await recordFail(env, key, 3600);
    const p = await env.DB.prepare('SELECT id,email,name,password_hash FROM parents WHERE email=? AND COALESCE(active,1)=1').bind(email).first();
    if (p && mailConfigured(env)) await emailSetupLinks(env, request, [{ parent: p, link: await createSetupLink(env, request, p.id), reset: !!p.password_hash }]);
    return generic;
  }

  if (sub === 'set-password' && method === 'POST') {
    const pw = body.password;
    if (typeof body.token !== 'string') return json({ error: 'This link is not valid.' }, 400);
    const th = await sha256(body.token);
    const row = await env.DB.prepare('SELECT t.parent_id,t.expires_at,p.email FROM password_tokens t JOIN parents p ON p.id=t.parent_id WHERE t.token_hash=?').bind(th).first();
    if (!row || row.expires_at < Math.floor(Date.now() / 1000)) return json({ error: 'This link has expired. Ask for a new one from the sign-in page.' }, 400);
    { const bad = passwordProblem(pw, row.email); if (bad) return json({ error: bad }, 400); }
    const { salt, hash } = await makePassword(pw);
    await env.DB.batch([
      env.DB.prepare('UPDATE parents SET password_hash=?,password_salt=?,last_login=datetime(\'now\') WHERE id=?').bind(hash, salt, row.parent_id),
      env.DB.prepare('DELETE FROM password_tokens WHERE parent_id=?').bind(row.parent_id),
      env.DB.prepare("DELETE FROM sessions WHERE role='parent' AND parent_id=?").bind(row.parent_id)
    ]);
    return json({ ok: true, role: 'parent' }, 200, { 'set-cookie': await startSession(env, 'parent', PARENT_SESSION_SECONDS, row.parent_id) });
  }

  // Everything below needs a parent session.
  const s = await getSession(request, env);
  if (!s || s.role !== 'parent' || !s.parent_id) return json({ error: 'Please sign in.' }, 401);
  const parent = await env.DB.prepare('SELECT id,email,name,COALESCE(digest_off,0) AS digest_off FROM parents WHERE id=? AND COALESCE(active,1)=1').bind(s.parent_id).first();
  if (!parent) { await endSession(request, env); return json({ error: 'Please sign in.' }, 401); }

  if (sub === 'password' && method === 'POST') {
    const cur = await env.DB.prepare('SELECT password_hash,password_salt FROM parents WHERE id=?').bind(parent.id).first();
    if (!(await checkPassword(String(body.current || ''), cur.password_salt, cur.password_hash))) return json({ error: 'Your current password is incorrect.' }, 400);
    { const bad = passwordProblem(body.password, parent.email); if (bad) return json({ error: bad }, 400); }
    const { salt, hash } = await makePassword(body.password);
    await env.DB.prepare('UPDATE parents SET password_hash=?,password_salt=? WHERE id=?').bind(hash, salt, parent.id).run();
    return json({ ok: true });
  }

  // A parent can add or replace the photo of their own child only.
  if (sub === 'photo' && method === 'POST') {
    const sid = new URL(request.url).searchParams.get('student_id');
    if (!await env.DB.prepare('SELECT 1 FROM parent_students WHERE parent_id=? AND student_id=?').bind(parent.id, sid).first()) return json({ error: 'Not your child.' }, 403);
    return savePhoto(env, 'student', sid, request);
  }

  // First sign-in: ask only for what MFU does not have yet (the same things the sign-up form asks for).
  const PARENT_FIELDS = ['name', 'phone', 'address', 'emergency_name', 'emergency_phone'];
  if (sub === 'profile' && method === 'GET') {
    const [me, kids, centers] = (await env.DB.batch([
      env.DB.prepare('SELECT name,phone,address,emergency_name,emergency_phone FROM parents WHERE id=?').bind(parent.id),
      env.DB.prepare('SELECT s.id,s.first_name,s.last_name,s.dob,s.gender,s.center_id FROM parent_students ps JOIN students s ON s.id=ps.student_id WHERE ps.parent_id=? AND COALESCE(s.active,1)=1 ORDER BY s.first_name').bind(parent.id),
      env.DB.prepare('SELECT id,name FROM centers ORDER BY name')
    ])).map(r => r.results);
    const missing = PARENT_FIELDS.filter(k => !String(me[0]?.[k] || '').trim());
    const children = kids.map(k => ({ id: k.id, name: k.first_name + ' ' + (k.last_name || ''), missing: ['dob', 'gender', 'center_id'].filter(f => !k[f]) })).filter(k => k.missing.length);
    return json({ missing, children, centers });
  }
  if (sub === 'profile' && method === 'POST') {
    const str = (v, n) => String(v ?? '').trim().slice(0, n);
    const sets = PARENT_FIELDS.filter(k => str(body[k], 500));
    // Only blank fields are filled, so this form can never overwrite what MFU already has.
    const st = sets.map(k => env.DB.prepare(`UPDATE parents SET ${k}=? WHERE id=? AND COALESCE(TRIM(${k}),'')=''`).bind(str(body[k], k === 'address' ? 500 : 120), parent.id));
    const centers = new Set((await env.DB.prepare('SELECT id FROM centers').all()).results.map(c => c.id));
    for (const k of Array.isArray(body.children) ? body.children.slice(0, 20) : []) {
      if (!await env.DB.prepare('SELECT 1 FROM parent_students WHERE parent_id=? AND student_id=?').bind(parent.id, k?.id).first()) continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(k.dob || '') && k.dob <= new Date().toISOString().slice(0, 10)) st.push(env.DB.prepare('UPDATE students SET dob=? WHERE id=? AND dob IS NULL').bind(k.dob, k.id));
      if (k.gender === 'Male' || k.gender === 'Female') st.push(env.DB.prepare('UPDATE students SET gender=? WHERE id=? AND gender IS NULL').bind(k.gender, k.id));
      if (centers.has(k.center_id)) st.push(env.DB.prepare('UPDATE students SET center_id=? WHERE id=? AND center_id IS NULL').bind(k.center_id, k.id));
    }
    if (st.length) await env.DB.batch(st);
    return json({ ok: true, saved: st.length });
  }

  if (sub === 'tour' && method === 'POST') {
    await env.DB.prepare('UPDATE parents SET tour_done=1 WHERE id=?').bind(parent.id).run();
    return json({ ok: true });
  }

  if (sub === 'digest' && method === 'POST') { await env.DB.prepare('UPDATE parents SET digest_off=? WHERE id=?').bind(body.on ? 0 : 1, parent.id).run(); return json({ ok: true }); }
  if (sub === 'home' && method === 'GET') return json(await portalBody(env, parent, await childrenFor(env, parent.id)));

  { const f = await handleParentFeatures(sub, method, body, env, request, parent); if (f) return f; }
  { const f = await handleParentForms(sub, method, body, env, parent); if (f) return f; }

  return json({ error: 'Unknown API route.' }, 404);
}

// The portal a parent (or a student, about themselves) sees: their children, every event and demo, links, shop,
// forms, and the pyramid plans and running order for each demo their child is in.
export async function portalBody(env, parent, children) {
  {
    // Every scheduled event and demo shows to every parent; demos their child is in are marked.
    const [events, demos] = (await env.DB.batch([
      env.DB.prepare("SELECT id,title,event_type,event_date,event_time,location,center_id,details,signup_url FROM events WHERE event_date>=date('now','-1 day')"),
      env.DB.prepare("SELECT id,title,demo_date,start_time,arrive_time,location,details FROM demos WHERE demo_date>=date('now','-1 day')")
    ])).map(r => r.results);
    const links = (await env.DB.prepare('SELECT id,title,url,category,description FROM links ORDER BY category,title').all()).results;
    const shop = (await env.DB.prepare('SELECT id,title,url,category,price,description FROM shop_items ORDER BY category,title').all()).results;
    const extras = await parentExtras(env, parent, children);
    const going = new Set(children.flatMap(c => c.demos.map(d => d.id)));
    for (const d of demos) events.push({ id: d.id, title: d.title, event_type: 'demo', event_date: d.demo_date, event_time: d.start_time, arrive_time: going.has(d.id) ? d.arrive_time : null, location: d.location, details: d.details, going: going.has(d.id) });
    if (going.size) for (const p of (await env.DB.prepare(`SELECT id,title,practice_date,start_time,location,notes FROM practices WHERE practice_date>=date('now','-1 day') AND demo_id IN (${[...going].map(() => '?').join(',')})`).bind(...going).all()).results)
      events.push({ id: p.id, title: p.title, event_type: 'practice', event_date: p.practice_date, event_time: p.start_time, location: p.location, details: p.notes, going: true });
    events.sort((a, b) => (a.event_date + (a.event_time || '')).localeCompare(b.event_date + (b.event_time || '')));
    const forms = await parentForms(env, parent, children);
    return { parent, children, events, links, shop, forms, plans: await demoPlans(env, [...going]), ...extras };
  }
}

// Pyramids (with every spot) and the running order for the given demos, for families to see.
async function demoPlans(env, demoIds) {
  if (!demoIds.length) return {};
  const q = demoIds.map(() => '?').join(',');
  const [pyrs, lineup] = (await env.DB.batch([
    env.DB.prepare(`SELECT id,name,kind,apparatus,demo_id,sort_order FROM pyramids WHERE demo_id IN (${q}) ORDER BY sort_order`).bind(...demoIds),
    env.DB.prepare(`SELECT l.demo_id,l.kind,l.ref_id,l.duration,l.song_title,CASE l.kind WHEN 'pyramid' THEN p.name WHEN 'solo' THEN s.first_name||' '||COALESCE(s.last_name,'') ELSE r.title END AS label FROM demo_lineup l LEFT JOIN pyramids p ON l.kind='pyramid' AND p.id=l.ref_id LEFT JOIN students s ON l.kind='solo' AND s.id=l.ref_id LEFT JOIN demo_routines r ON l.kind='routine' AND r.id=l.ref_id WHERE l.demo_id IN (${q}) ORDER BY l.sort_order`).bind(...demoIds)
  ])).map(r => r.results);
  const spots = pyrs.length ? (await env.DB.prepare(`SELECT sp.pyramid_id,sp.position,sp.place,sp.x,sp.y,sp.student_id,COALESCE(sk.name,sp.skill_name) AS skill,s.first_name||' '||COALESCE(s.last_name,'') AS student FROM pyramid_spots sp LEFT JOIN skills sk ON sk.id=sp.skill_id LEFT JOIN students s ON s.id=sp.student_id WHERE sp.pyramid_id IN (${pyrs.map(() => '?').join(',')}) ORDER BY sp.position`).bind(...pyrs.map(p => p.id)).all()).results : [];
  return Object.fromEntries(demoIds.map(d => [d, { pyramids: pyrs.filter(p => p.demo_id === d).map(p => ({ ...p, spots: spots.filter(s => s.pyramid_id === p.id) })), lineup: lineup.filter(l => l.demo_id === d) }]));
}
