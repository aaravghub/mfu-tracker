/* Routines: find a kid by name, and score a routine while the routine timer runs.
   Two codes: Basic (1 a skill, 0.5 half, 0 skipped) and MFI (A 0.2, B 0.4, C 0.6, difficulty capped at 3.40).
   Basic takes 0.1 off for an extra touch or touching the ground; MFI uses the Code of Points deductions below. */
(() => {
  const VALUE = { A: 0.2, B: 0.4, C: 0.6 }, MARK = { full: 1, half: 0.5, skip: 0 }, MFI_CAP = 3.4;
  // [key, label, basic value (null = not used), MFI value]. MFI values: Code of Points rule 8 (an "up to" deduction uses its maximum) and rules 3.7, 5.2.
  const DEDUCTIONS = [['touch', 'Extra touch', 0.1, 0.1], ['ground', 'Touched the ground', 0.1, 0.2], ['form', 'Form fault (posture, bent knees or elbows, head, low amplitude)', null, 0.1],
    ['pause', 'Pause over 2 seconds', null, 0.1], ['swing', 'Extra swing', null, 0.2], ['catch', 'Slipped catch', null, 0.2], ['break', 'Break in continuity', null, 0.2],
    ['retry', 'Second attempt at an element', null, 0.2], ['repeat', 'Element repeated a third time', null, 0.2], ['balance', 'Lost balance', null, 0.5], ['fall', 'Fall to the ground', null, 0.5], ['help', 'Coach helped', null, 0.5]];
  // Optional set must take 60-90 s; seconds outside that cost 0.1 / 0.2 / 0.3 / 0.5 (rule 4.3).
  const timeDeduction = sec => sec <= 0 ? 0 : sec <= 2 ? 0.1 : sec <= 5 ? 0.2 : sec <= 9 ? 0.3 : 0.5;
  // A skill's group: the one set in the skill library, else from its level (1-2 A, 3-4 B, 5 C).
  // shortcut: level is a stand-in until a coach sets each skill's group from the official MFI element list.
  // MFI element classes (Mallakhamb Federation (Regd.) India, Code of Points, School Games 2008 edition, "Difficulty").
  const MFI = {
    pole: {
      A: 'Sadhi Udi; Nakikas; Ghoda One leg takeoff; Khanda Mount; Bagali Tedhi; Bajarang; Hanuman Dhwaj; Bandar Pakad; Guru Pakad; Gurupakkad; Tedhi Natarajasan with outer hand; Paschimottanasan; Padhastasan; Akarnadhanurasan; Mayurasan; Naukasan; Koormasan; Bagali Pharara; Hatacha Pharara; Ghoda Balance; Dasarang; Dasrang; Tedhi Vel; Hand Phirki; Leg Phirki; Phiraki; Tabakfad; Gurupakad Phirki; Suidora One Leg; Angsafa; Phirki Catch; Hand Hold Catch; Sitting Catch; Binhati Udi; Mayurpankhi Throw; Bandari Udi; Hatacha Pharara Cut; Mayurasan Cut',
      B: 'Side Back Salto Catch; Kasav Adhi; Ghoda both leg takeoff; Khalachi Khanda Free; Jump to Bajrang Hold; Clear Arm Pit Mount; Clear Armpit Support; T Balance; One leg Gurupakkad; Gurupakkad One leg; Straddle L; Ekpadshirasan; Kukkutasan; Tedhi Natarajasan with inner hand; Hanumanasan; Hastapadangusthasan; Veerbhadrasan; One hand Mayurasan; Back Balance; Abdominal Balance; Bagali Plank; Hatacha Pharara Horizontal; Half Arm Balance; Vrischikasan from Bagali Pharara; Payacha Pharara; Toe Balance; Back fish; Shoulder Plank; One Hand Dasarang; One Hand Tedhi Vel; Machhali Ghana; Angsafa twist to adhi; Tabakfad Dasarang; Shidi; Both Leg Suidora; Khandi Suidora; Khandi Dasarang; Bagali Pharara to Back Balance; Short Arm to One Hand Mayurasan; Shoulder Plank to Abdominal balance; Bagali to Ghoda Balance; Bent leg Hand Press to Hand Stand; Bajrang Catch; Gurupakkad Catch; Adhi to Bajrang; Adhi to Bandar; Bandar Catch; Bandar to Shoulder Plank; Short Arm Catch; Mayurasan Catch; Squat Catch; Sliding Catch; Abdominal Balance Catch; Short Arm Tedhi; Hanuman Dhwaj Catch; Binhati Udi half turn; Mayurpankhi half turn; Bandari half turn; Short Arm Cut; One Hand Mayurasan Cut; Abdominal Balance Cut',
      C: 'Back Salto Backward; Forehead Mount; Front Catch; Jump to Gurupakkad Hold; Kasav Pakkad half turn Tedhi; One hand Straddle L; Chakorasan; Natarajasan Hand leg hold; Standing Natarajasan; Durvasasan; Standing Split; Y lever; Kandapeedasan; One hand Bagali Plank; Full Arm Balance; Vrischikasan from Short Arm Balance; Vrischikasan from Full Arm Balance; Hand Stand Plank; Free Dasarang; Teli Ghana full turn to adhi; One Hand Tabakfad Dasarang; One hand Straddle L to Short Arm Balance; Straddle L to Handstand; Hatacha Pharara to Short Arm Balance; Short Arm Balance Veerbhadrasan; HandStand Catch; One Hand Mayurasan Catch; Khadi Zap; half turn Khadi Zap; One Hand Mayurasan Tedhi; Chakorasan Catch; Bajrang to Bajrang; Veerbhadrasan to half turn; full turn Khadi Zap; Hanuman Dhwaj reverse Catch; Binhati full turn; Gainer Back; Mayurpankhi full turn; Bandari to Gainer Back; Bajrang Front Salto; Back Salto; Hanuman Dhwaj Back; Front Salto; Gainer Front; Mayurasan Front; Handstand Push Back; Mayurasan Back Salto'
    },
    rope: {
      A: 'Simple Climb; Jump and Catch; Sadhi Udi; Shirshasan; Lower Cross; Upper Cross; Paschimottanasan; Padhastasan; Straddle L; Vel Clear; Paschimottanasan to Sadhi Udi; Upper Cross to Sadhi Udi; Side Plank to Straddle; Mayurpankhi; Sadhi Udi to Dismount',
      B: 'Free Climb; Shidi; Vel Climb One hand Support; Jump to half Turn Straddle L; Nishani; Dwipadshirasan; Natarajasan; Y Lever; Front Lever; Padmasan; Ekpadshirasan; Bajrang; Wadi; Vadi; Rikeb; Suptatrivikramasan; Gurupakkad; Waghul Udi; Side Plank; Shavasan; Nidrasan; Shayanasan; Dhanurasan; Front Balance; Dislocations; Inlocations; Angasafa Straight Legs; Sadhi Udi to Lower Cross; Lower Cross to Sadhi Udi; Upper Cross to Bajrang; Padhastasan Wadi; Side Plank drop to L; Mayurpankhi half Turn; Gurupakkad Dismount',
      C: 'Front Salto Catch; full Turn Catch; Galphas; Needle Scale; Back Fish; Hand Hold Balance; Grand Circle; Upper Cross to Lower Cross; Lower Cross to Bajrang; Lower Cross to Wadi; Lower Cross to Rikeb; Sadhi Udi to Bajrang; Sadhi Udi to Rikeb; Wadi to Bajrang; Wadi to Rikeb; Vadi to Rikeb; Sadhi Udi to Wadi; Bajrang to Wadi; Clear free turn to Rikeb; Nidrasan to Rikeb; Nidrasan to Wadi; Nidrasan to Vadi; Nidrasan to Bajrang; Angasafa to Cut Catch; Gurupakkad Cut Catch; Mayurpankhi full Turn; Lower Cross Back Salto; Back Salto; Straddle Back; Rikeb Back; Bajrang Back; Bajrang half Turn Front Salto'
    }
  };
  const MFI_LIST = Object.entries(MFI).flatMap(([apparatus, g]) => Object.entries(g).flatMap(([group, s]) => s.split('; ').map(name => ({ apparatus, name, difficulty: group }))));
  const groupOf = s => /^[ABC]$/.test(s?.difficulty || '') ? s.difficulty : Number(s?.level) >= 5 ? 'C' : Number(s?.level) >= 3 ? 'B' : 'A';
  const round = n => Math.round(n * 100) / 100;
  // items: [{ group, mark }]; returns the parts so the screen can show its working.
  // counts: { touch: 2, fall: 1, ... }; offSec: seconds under 60 or over 90 (MFI only).
  function score(items, code, counts = {}, offSec = 0) {
    const raw = items.reduce((t, i) => t + (MARK[i.mark] ?? 0) * (code === 'mfi' ? VALUE[i.group] || 0 : 1), 0);
    const skills = round(code === 'mfi' ? Math.min(MFI_CAP, raw) : raw), deductions = round(DEDUCTIONS.reduce((t, [k, , b, m]) => t + (counts[k] || 0) * ((code === 'mfi' ? m : b) || 0), 0) + (code === 'mfi' ? timeDeduction(offSec) : 0));
    return { skills, deductions, total: round(Math.max(0, skills - deductions)), max: code === 'mfi' ? round(Math.min(MFI_CAP, items.reduce((t, i) => t + (VALUE[i.group] || 0), 0))) : items.length };
  }
  // "3. Dronasan (left)" -> the library skill it names, if any: exact name first, then the longest name it contains.
  const norm = t => t.toLowerCase().replace(/^\s*(\d+[.)]|[-*•])\s*/, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // A routine line is a library skill's name, or a custom skill tagged "Name [B, catch]".
  // Types follow the MFI groups of exercise (mounts, hold parts, acrobatic elements, catches, dismounts), plus transitions.
  const KINDS = ['mount', 'hold', 'transition', 'acrobatic', 'catch', 'dismount'], TAG = new RegExp(`\\s*\\[([ABC])\\s*,\\s*(${KINDS.join('|')})\\]\\s*$`, 'i');
  function parseLine(line, lib) {
    const text = line.replace(/^\s*(\d+[.)]|[-*•])\s*/, ''), t = text.match(TAG), name = (t ? text.slice(0, t.index) : text).trim();
    const skill = lib.find(k => norm(k.name) === norm(name));
    return { name: skill ? skill.name : name, skill, group: t ? t[1].toUpperCase() : skill ? groupOf(skill) : '', kind: t ? t[2].toLowerCase() : '' };
  }
  const lineOf = i => i.skill ? i.skill.name : `${i.name} [${i.group}, ${i.kind}]`;
  function matchSkill(line, skills) {
    const n = norm(line); if (!n) return null;
    return skills.find(s => norm(s.name) === n) || skills.filter(s => norm(s.name).length > 3 && n.includes(norm(s.name))).sort((a, b) => b.name.length - a.name.length)[0] || null;
  }
  window.mfuGroupOf = groupOf;
  window.mfuRoutineScore = { score, DEDUCTIONS, parseLine, lineOf, matchSkill, groupOf, MFI_LIST };
  if (typeof PAGES === 'undefined') return; // loaded by a test

  // Type part of a name to narrow the student list.
  const nameSearch = (input, select, students) => {
    input.oninput = () => {
      const q = input.value.trim().toLowerCase(), keep = select.value, shown = students.filter(s => nameOf(s).toLowerCase().includes(q));
      select.innerHTML = `<option value="">${shown.length ? 'Choose student' : 'No match'}</option>` + shown.map(s => `<option value="${esc(s.id)}">${esc(nameOf(s))}</option>`).join('');
      if (shown.length === 1) { select.value = shown[0].id; select.onchange?.(); } else if (shown.some(s => s.id === keep)) select.value = keep;
    };
  };
  const byName = list => list.filter(s => s.active !== 0).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));

  // Routines are built from the skill library. A skill not in it must say its group (A/B/C) and whether it is a catch, transition or hold.
  PAGES.routines = async () => {
    const [students, list, skills] = await Promise.all([api('students').then(byName), api('routines'), api('skills?include=general')]);
    $('#content').innerHTML = welcome('Student routines', 'Build each kid\'s pole and rope routine from the skill library.') + `<div class="card"><div class="form-grid">
      <label>Find a student<input id="rq" type="search" placeholder="Type a name" autocomplete="off"></label><label>Student<select id="rstudent"></select></label>
      <label class="wide">Routine type<select id="rtype"><option value="pole">Pole routine</option><option value="rope">Rope routine</option></select></label></div>
      <div id="rb" class="section-gap"><p class="muted">Choose a student.</p></div>
      <div class="section-gap"><b>Routine photo</b><div id="rphoto"></div></div>
      <div class="modal-actions"><button class="btn" id="save-routine">Save routine</button></div></div>`;
    const sel = $('#rstudent');
    sel.innerHTML = '<option value="">Choose student</option>' + students.map(s => `<option value="${esc(s.id)}">${esc(nameOf(s))}</option>`).join('');
    nameSearch($('#rq'), sel, students);
    let items = [], lib = [];
    const draw = () => {
      $('#rb').innerHTML = `<ol class="rs-list rb-list">${items.map((i, k) => `<li class="${!i.skill && (!i.group || !i.kind) ? 'rb-missing' : ''}"><span class="rs-name">${esc(i.name)}${i.skill ? ` <small class="muted">· library · Group ${groupOf(i.skill)}</small>` : ''}</span>
          ${i.skill ? '<span></span>' : `<span class="rb-tag"><select data-g="${k}" aria-label="Group for ${esc(i.name)}"><option value="">Group?</option>${['A', 'B', 'C'].map(g => `<option ${i.group === g ? 'selected' : ''}>${g}</option>`).join('')}</select><select data-kind="${k}" aria-label="Type for ${esc(i.name)}"><option value="">Type?</option>${KINDS.map(t => `<option value="${t}" ${i.kind === t ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></span>`}
          <span class="rs-marks">${i.skill ? '' : `<button type="button" class="btn secondary small" data-lib="${k}">Add to library</button>`}<button type="button" class="icon-btn" data-mv="${k}|-1" ${k ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" class="icon-btn" data-mv="${k}|1" ${k < items.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button><button type="button" class="icon-btn" data-rm="${k}" aria-label="Remove">✕</button></span></li>`).join('')}</ol>
        ${items.length ? '' : '<p class="muted">No skills yet.</p>'}
        <div class="rb-add"><input id="rb-new" list="rb-skills" placeholder="Pick a skill from the library, or type a new one" autocomplete="off"><datalist id="rb-skills">${lib.map(k => `<option value="${esc(k.name)}">Group ${groupOf(k)}</option>`).join('')}</datalist><button type="button" class="btn secondary" id="rb-addbtn">Add skill</button></div>
        <p class="muted">A skill that is not in the library needs its group (A, B or C) and whether it is a catch, transition or hold.</p>`;
    };
    const load = () => {
      const sid = sel.value, app = $('#rtype').value;
      lib = skills.filter(k => k.apparatus === app);
      if (!sid) { items = []; $('#rb').innerHTML = '<p class="muted">Choose a student.</p>'; $('#rphoto').replaceChildren(); return; }
      const r = list.find(x => x.student_id === sid && x.apparatus === app);
      items = (r?.content || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => parseLine(l, lib));
      draw();
      $('#rphoto').replaceChildren(mfuPhotoBlock(r?.photo_url, { alt: 'Routine photo', route: 'photo?kind=routine&id=' + encodeURIComponent(sid + '--' + app) }));
    };
    // A routine's own skill joins the library as a general skill (no level), keeping its group and type.
    const addToLibrary = async i => {
      if (!i.group || !i.kind) return toast('Set the group and type for ' + i.name + ' first');
      const body = { apparatus: $('#rtype').value, name: i.name, level: 1, general: 1, difficulty: i.group, description: 'Added from a routine · ' + i.kind[0].toUpperCase() + i.kind.slice(1) };
      try { const r = await api('skills', { method: 'POST', body: JSON.stringify(body) }); i.skill = { id: r.id, ...body }; skills.push(i.skill); lib.push(i.skill); toast(i.name + ' added to the skill library'); draw(); } catch (err) { toast(err.message); }
    };
    const add = () => {
      const v = $('#rb-new').value.trim(); if (!v) return;
      items.push(parseLine(v, lib)); draw(); $('#rb-new').focus();
    };
    $('#rb').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'rb-addbtn') return add();
      if (b.dataset.lib) return addToLibrary(items[+b.dataset.lib]);
      if (b.dataset.rm) items.splice(+b.dataset.rm, 1);
      else if (b.dataset.mv) { const [k, d] = b.dataset.mv.split('|').map(Number); [items[k], items[k + d]] = [items[k + d], items[k]]; }
      else return;
      draw();
    };
    $('#rb').onchange = e => { const t = e.target; if (t.dataset.g) items[+t.dataset.g].group = t.value; else if (t.dataset.kind) items[+t.dataset.kind].kind = t.value; else return; t.closest('li').classList.toggle('rb-missing', !items[+(t.dataset.g ?? t.dataset.kind)].group || !items[+(t.dataset.g ?? t.dataset.kind)].kind); };
    $('#rb').onkeydown = e => { if (e.target.id === 'rb-new' && e.key === 'Enter') { e.preventDefault(); add(); } };
    sel.onchange = load; $('#rtype').onchange = load;
    $('#save-routine').onclick = async () => {
      const sid = sel.value; if (!sid) return toast('Choose a student');
      const missing = items.filter(i => !i.skill && (!i.group || !i.kind));
      if (missing.length) { draw(); return toast('Set the group and type for: ' + missing.map(i => i.name).join(', ')); }
      const app = $('#rtype').value, old = list.find(x => x.student_id === sid && x.apparatus === app), content = items.map(lineOf).join('\n');
      try {
        const res = await api('routines' + (old ? '/' + old.id : ''), { method: old ? 'PUT' : 'POST', body: JSON.stringify({ student_id: sid, apparatus: app, content }) });
        if (old) old.content = content; else list.push({ id: res.id, student_id: sid, apparatus: app, content });
        toast('Routine saved');
      } catch (err) { toast(err.message); }
    };
  };

  const _timers = PAGES.timers;
  PAGES.timers = async () => {
    await _timers();
    const [students, routineList, skills] = await Promise.all([api('students').then(byName), api('routines'), api('skills?include=general')]);
    $('.timer-grid').insertAdjacentHTML('afterend', `<div class="card section-gap" id="rscore"><h3>Score the routine</h3>
      <div class="form-grid"><label>Find a student<input id="rs-q" type="search" placeholder="Type a name" autocomplete="off"></label><label>Student<select id="rs-student"></select></label>
      <label>Routine<select id="rs-app"><option value="pole">Pole</option><option value="rope">Rope</option></select></label>
      <label>Scoring<select id="rs-code"><option value="basic">Basic: 1 a skill, ½ for half</option><option value="mfi">MFI: A 0.2 · B 0.4 · C 0.6</option></select></label></div>
      <div id="rs-body"><p class="muted">Pick a student to see their routine.</p></div></div>`);
    const sel = $('#rs-student');
    sel.innerHTML = '<option value="">Choose student</option>' + students.map(s => `<option value="${esc(s.id)}">${esc(nameOf(s))}</option>`).join('');
    nameSearch($('#rs-q'), sel, students);
    $('#rs-code').value = state.rsCode || 'basic';
    let items = [], counts = {};
    const paint = () => {
      const code = $('#rs-code').value, r = score(items, code, counts, code === 'mfi' ? +($('#rs-time')?.value || 0) : 0);
      $('#rs-total').innerHTML = `<b>${r.total.toFixed(code === 'mfi' ? 2 : 1)}</b><small>${code === 'mfi' ? `difficulty ${r.skills.toFixed(2)} of ${r.max.toFixed(2)}` : `${r.skills} of ${r.max} skills`} · deductions −${r.deductions.toFixed(1)}</small>`;
      $('#rs-deduct').innerHTML = DEDUCTIONS.filter(d => (code === 'mfi' ? d[3] : d[2]) != null).map(([k, label, b, m]) => `<div><span>${label} <b>${counts[k] || 0}</b></span><button type="button" class="btn secondary small" data-d="${k}|1">+ −${(code === 'mfi' ? m : b).toFixed(1)}</button><button type="button" class="icon-btn" data-d="${k}|-1" aria-label="Undo ${label}">↶</button></div>`).join('');
      $('#rs-timewrap').hidden = code !== 'mfi';
      $$('#rs-list li').forEach((li, k) => { li.dataset.mark = items[k].mark || ''; li.querySelectorAll('[data-g]').forEach(b => b.classList.toggle('on', b.dataset.g === items[k].group)); });
    };
    const load = () => {
      const sid = sel.value, app = $('#rs-app').value, r = routineList.find(x => x.student_id === sid && x.apparatus === app);
      const lines = (r?.content || '').split('\n').map(l => l.trim()).filter(Boolean), lib = skills.filter(s => s.apparatus === app);
      counts = {};
      // Library skill or tagged custom skill first; old free-text lines fall back to the closest library name.
      items = lines.map(line => { const p = parseLine(line, lib), s = p.skill || (p.group ? null : matchSkill(line, lib)); return { text: p.name + (p.kind ? ' · ' + p.kind : ''), skill: s?.name, tagged: !!p.kind, group: p.group || (s ? groupOf(s) : 'A'), mark: '' }; });
      if (!sid) return $('#rs-body').innerHTML = '<p class="muted">Pick a student to see their routine.</p>';
      if (!lines.length) return $('#rs-body').innerHTML = `<p class="muted">No ${app} routine written for this student yet. Add it on the Routines page.</p>`;
      $('#rs-body').innerHTML = `<p class="muted">Tap ✓ done, ½ halfway or ✕ skipped as they go. The A/B/C group comes from the skill library; tap another to change it for this run.</p>
        <ol class="rs-list" id="rs-list">${items.map((i, k) => `<li><span class="rs-name">${esc(i.text)}${i.skill || i.tagged ? '' : ' <small class="muted">· not in library</small>'}</span>
          <span class="rs-groups">${['A', 'B', 'C'].map(g => `<button type="button" class="rs-g" data-g="${g}" data-k="${k}" aria-label="Group ${g}">${g}</button>`).join('')}</span>
          <span class="rs-marks"><button type="button" class="rs-m full" data-m="full" data-k="${k}" aria-label="Done">✓</button><button type="button" class="rs-m half" data-m="half" data-k="${k}" aria-label="Halfway">½</button><button type="button" class="rs-m skip" data-m="skip" data-k="${k}" aria-label="Skipped">✕</button></span></li>`).join('')}</ol>
        <h4>Deductions</h4><div class="rs-deduct" id="rs-deduct"></div>
        <label id="rs-timewrap" class="rs-time">Seconds under 60 or over 90<input id="rs-time" type="number" min="0" max="120" value="0" inputmode="numeric"></label>
        <div class="rs-total" id="rs-total" aria-live="polite"></div>
        <div class="card-actions"><button type="button" class="btn secondary" id="rs-clear">Clear marks</button></div>`;
      paint();
    };
    $('#rscore').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m) { const i = items[+b.dataset.k]; i.mark = i.mark === b.dataset.m ? '' : b.dataset.m; }
      else if (b.dataset.g) items[+b.dataset.k].group = b.dataset.g;
      else if (b.dataset.d) { const [k, n] = b.dataset.d.split('|'); counts[k] = Math.max(0, (counts[k] || 0) + +n); }
      else if (b.id === 'rs-clear') { items.forEach(i => i.mark = ''); counts = {}; if ($('#rs-time')) $('#rs-time').value = 0; }
      else return;
      paint();
    };
    $('#rscore').oninput = e => { if (e.target.id === 'rs-time') paint(); };
    sel.onchange = load; $('#rs-app').onchange = load;
    $('#rs-code').onchange = () => { state.rsCode = $('#rs-code').value; if (items.length) paint(); };
  };
})();
