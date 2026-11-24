/* MFU coach assistant: one conversation. Ask anything about the tracker, say what happened in class, take attendance,
   post an announcement or schedule a demo practice; follow-up questions use what was said before. Every change it
   prepares is shown to check and edit, and nothing saves until the coach taps Save.
   Voice: the recording goes to Gemini with every student and skill name, so names come out spelled as in the tracker;
   the browser's own speech-to-text shows the words live where it can.
   Loaded after features.js (uses window.mfuMetrics and window.MFU_parsePlain, plus api, esc, toast, hero, nameOf, todayStr, fmtShort, fmtTime, PAGES, state, titles, $, $$). */
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ANDROID = /android/i.test(navigator.userAgent); // Android cannot listen twice at once: record only, no live words
  const TIMED = new Set(['dasrang_1min', 'rope_climb_1min', 'pole_climb_1min', 'sadhi_adhi_1min']); // saved as timed sets, which also update fitness
  const SL = { learning: 'Learning', mastered: 'Completed' }, STAT = ['present', 'late', 'absent', 'excused'];
  const MAX_SECONDS = 180;
  const model = r => r.model ? esc(r.model.split('/').slice(1).join('/')) : '';

  // Recording -> 16 kHz mono WAV, base64 (Gemini reads WAV; browsers record WebM or MP4).
  async function toWav(blob) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer()); ctx.close();
    const rate = 16000, off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * rate)), rate), src = off.createBufferSource();
    src.buffer = buf; src.connect(off.destination); src.start();
    const pcm = (await off.startRendering()).getChannelData(0), v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const tag = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, pcm.length * 2, true);
    pcm.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
    const bytes = new Uint8Array(v.buffer); let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  PAGES.assistant = async () => {
    const [students, skills, batches] = await Promise.all([api('students'), api('skills?include=general'), api('batches')]);
    const S = new Map(students.map(s => [s.id, s])), K = new Map(skills.map(s => [s.id, s])), B = new Map(batches.map(b => [b.id, b]));
    const metrics = window.mfuMetrics(), metricName = k => metrics.find(m => m[0] === k)?.[1] || k;
    const A = state.asst ||= { chat: [], text: '' };
    if (!Array.isArray(A.chat)) A.chat = []; // older saved state from the menu version
    $('#content').innerHTML = hero('Coach assistant', 'Ask about anything in the tracker, tell it what happened in class, or take attendance. Talk or type, and ask follow-up questions. Nothing saves until you check it.', '<button type="button" class="btn secondary" id="anew">New conversation</button>') +
      `<section class="card asst-chat"><div class="chat-log asst-log" id="alog" aria-live="polite"></div>
        <form id="aform" class="asst-compose">
          <textarea id="atext" rows="2" placeholder="Ask a question, or say what happened in class" aria-label="Message">${esc(A.text)}</textarea>
          <div class="asst-tools"><button type="button" class="btn secondary" id="mic">Talk</button><span class="asst-live" id="live" hidden><i></i><span id="livetxt">Listening</span></span><button class="btn" id="asend">Send</button></div>
          <p class="muted asst-interim" id="interim"></p>
        </form></section>`;
    const log = $('#alog'), box = $('#atext');
    box.oninput = () => { A.text = box.value; };
    box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#aform').requestSubmit(); } };
    $('#anew').onclick = () => { A.chat = []; A.text = ''; show('assistant'); };

    /* ---- the conversation ---- */
    const EXAMPLES = ['Who in the Monday batch has not started Ulti Bagli Tedhi?', 'Riya did 32 dasrang and got Sadhi Adhi. Dev is working on his grip.', 'Monday batch today: everyone here except Kabir, Anika came late.', 'Tell the Diwali demo kids practice is Friday at 5 at Edison.'];
    const paint = () => {
      log.innerHTML = A.chat.length ? A.chat.map((m, i) => m.role === 'user' ? `<div class="bubble me">${esc(m.content)}</div>` : `<div class="bubble asst-reply" data-turn="${i}"></div>`).join('')
        : `<div class="asst-empty"><p class="muted">Try asking:</p>${EXAMPLES.map(x => `<button type="button" class="link-btn asst-ex">${esc(x)}</button>`).join('')}</div>`;
      $$('.asst-ex').forEach(b => b.onclick = () => { box.value = A.text = b.textContent; box.focus(); });
      A.chat.forEach((m, i) => m.role === 'assistant' && reply(log.querySelector(`[data-turn="${i}"]`), m));
      if (A.chat.length) $('#aform').scrollIntoView({ block: 'end', behavior: 'smooth' }); // the newest answer sits just above the box
    };
    // What the next request remembers of an answer: its words, plus what it prepared.
    const memory = m => [m.content, m.result?.actions?.length ? `(Prepared ${m.result.actions.length} class-note change${m.result.actions.length === 1 ? '' : 's'} for the coach to check.)` : '',
      ...(m.result?.attendance || []).map(a => `(Prepared attendance for ${B.get(a.batch_id)?.name || 'a batch'} on ${a.date}.)`)].filter(Boolean).join(' ');

    $('#aform').onsubmit = async e => {
      e.preventDefault();
      if (rec.on) await rec.stop(); // finish writing down what was said first
      const text = box.value.trim(); if (!text) return toast('Say or type something first');
      A.chat.push({ role: 'user', content: text }); box.value = A.text = '';
      const waiting = { role: 'assistant', content: '', pending: true }; A.chat.push(waiting); paint();
      const btn = $('#asend'); btn.disabled = true;
      const t0 = Date.now(), tick = setInterval(() => { const el = log.querySelector('.asst-wait'); if (el) el.textContent = `Thinking… ${Math.round((Date.now() - t0) / 1000)}s`; }, 1000);
      try {
        const messages = A.chat.filter(m => !m.pending && !m.error).map(m => ({ role: m.role, content: m.role === 'user' ? m.content : memory(m) }));
        const r = await api('assistant', { method: 'POST', body: JSON.stringify({ messages, metrics, today: todayStr() }), signal: AbortSignal.timeout(28000) });
        Object.assign(waiting, { content: r.answer || 'Here is what I prepared.', result: r, pending: false });
      } catch (err) {
        // No AI key or every free model busy: the keyword matcher still finds skill updates in class notes.
        const { changes } = window.MFU_parsePlain(text, students, skills);
        const msg = err.name === 'TimeoutError' || err.name === 'AbortError' ? 'The AI took too long.' : err.message;
        Object.assign(waiting, changes.length
          ? { content: msg + ' I matched the skills by keywords instead; check them below.', result: { actions: changes.map(c => ({ type: 'skill', student: c.student.id, skill: c.skill.id, status: c.status === 'mastered' ? 'mastered' : 'learning', heard: '' })), attendance: [], tasks: [], unclear: [] }, pending: false }
          : { content: msg + ' Try again, or say a bit less at once.', error: true, pending: false });
      } finally { clearInterval(tick); btn.disabled = false; paint(); box.focus(); }
    };

    // One answer: its text, then a card for each kind of change it prepared.
    function reply(el, m) {
      if (m.pending) { el.innerHTML = '<span class="muted asst-wait">Thinking…</span>'; return; }
      const r = m.result || {};
      el.innerHTML = `<p class="asst-answer">${esc(m.content)}</p>` +
        (r.actions?.length ? '<div class="asst-card" data-notes></div>' : '') +
        (r.attendance || []).map((_, i) => `<div class="asst-card" data-att="${i}"></div>`).join('') +
        (r.tasks || []).map((_, i) => `<div class="asst-card" data-task="${i}"></div>`).join('') +
        (r.unclear?.length ? `<div class="notice warn-n"><b>Not sure about</b><ul>${r.unclear.map(u => `<li>${esc(u)}</li>`).join('')}</ul></div>` : '') +
        (r.model ? `<small class="muted">${model(r)}</small>` : '');
      if (r.actions?.length) notesCard(el.querySelector('[data-notes]'), r);
      (r.attendance || []).forEach((a, i) => attCard(el.querySelector(`[data-att="${i}"]`), a));
      (r.tasks || []).forEach((t, i) => taskCard(el.querySelector(`[data-task="${i}"]`), t));
    }

    /* ---- class notes: skills, counts and notes, each ticked and editable ---- */
    function notesCard(el, r) {
      const acts = r.actions;
      if (r.saved) { el.innerHTML = `<p class="chip ok">Saved ${r.saved} change${r.saved === 1 ? '' : 's'}</p>`; return; }
      const line = (a, i) => {
        const what = a.type === 'skill' ? `<select data-k="status" data-i="${i}" aria-label="Status">${Object.entries(SL).map(([k, v]) => `<option value="${k}" ${k === a.status ? 'selected' : ''}>${v}</option>`).join('')}</select> <b>${esc(K.get(a.skill)?.name || '')}</b> <span class="muted">${esc(K.get(a.skill)?.apparatus || '')}</span>`
          : a.type === 'count' ? `<b>${esc(metricName(a.metric))}</b> <input type="number" min="0" max="1000" step="any" value="${a.value}" data-k="value" data-i="${i}" class="asst-num" aria-label="Count">`
          : `Note: <input value="${esc(a.worked_on)}" data-k="worked_on" data-i="${i}" aria-label="Worked on">${a.next_steps ? ` Next: <input value="${esc(a.next_steps)}" data-k="next_steps" data-i="${i}" aria-label="Next steps">` : ''}`;
        return `<label class="pick asst-item ${a.doubt ? 'doubt' : ''}"><input type="checkbox" data-pick="${i}" ${a.off ?? a.doubt ? '' : 'checked'}><span><span class="asst-what"><b>${esc(nameOf(S.get(a.student)))}</b> · ${what}</span>${a.heard ? `<small>“${esc(a.heard)}”</small>` : ''}${a.doubt ? `<small class="asst-doubt">Double-check: ${esc(a.doubt)}</small>` : ''}</span></label>`;
      };
      el.innerHTML = `<h4>Class notes to save</h4><small class="muted">Untick anything wrong, or fix it here.</small><div class="asst-list section-gap-sm">${acts.map(line).join('')}</div><div class="modal-actions"><button type="button" class="btn" data-save>Save checked changes</button></div>`;
      el.querySelectorAll('[data-k]').forEach(x => x.onchange = () => { const a = acts[+x.dataset.i]; a[x.dataset.k] = x.dataset.k === 'value' ? Number(x.value) : x.value; });
      el.querySelectorAll('[data-pick]').forEach(x => x.onchange = () => { acts[+x.dataset.pick].off = !x.checked; });
      el.querySelector('[data-save]').onclick = async e => {
        const chosen = acts.filter((_, i) => el.querySelector(`[data-pick="${i}"]`).checked);
        if (!chosen.length) return toast('Nothing ticked');
        e.target.disabled = true; const date = todayStr(); let done = 0;
        try {
          // Skills: one call per student, keeping any start date already recorded.
          for (const sid of new Set(chosen.filter(a => a.type === 'skill').map(a => a.student))) {
            const prog = new Map((await api('student-progress?student_id=' + encodeURIComponent(sid))).map(p => [p.skill_id, p]));
            const list = chosen.filter(a => a.type === 'skill' && a.student === sid);
            await api('student-progress', { method: 'POST', body: JSON.stringify({ student_id: sid, changes: list.map(a => ({ skill_id: a.skill, status: a.status, started_date: prog.get(a.skill)?.started_date || date, mastered_date: a.status === 'mastered' ? prog.get(a.skill)?.mastered_date || date : null })) }) });
            done += list.length;
          }
          for (const a of chosen.filter(a => a.type === 'count')) {
            if (TIMED.has(a.metric)) await api('rep-sessions', { method: 'POST', body: JSON.stringify({ student_id: a.student, exercise: a.metric, record_date: date, total: Math.round(a.value), taps: [] }) });
            else await api('fitness', { method: 'POST', body: JSON.stringify({ student_id: a.student, record_date: date, values: { [a.metric]: a.value } }) });
            done++;
          }
          for (const a of chosen.filter(a => a.type === 'note')) { await api('student-notes', { method: 'POST', body: JSON.stringify({ student_id: a.student, worked_on: a.worked_on, next_steps: a.next_steps }) }); done++; }
          r.saved = done; toast(`Saved ${done} change${done === 1 ? '' : 's'}`); notesCard(el, r);
        } catch (err) { toast(`Saved ${done}, then stopped: ${err.message}`); e.target.disabled = false; }
      };
    }

    /* ---- attendance: the batch's whole roster with the AI's marks filled in; drop-ins added ---- */
    async function attCard(el, a) {
      const batch = B.get(a.batch_id);
      if (a.saved) { el.innerHTML = `<p class="chip ok">Attendance saved for ${esc(batch?.name || 'the batch')}</p>`; return; }
      el.innerHTML = '<p class="muted">Loading the roster…</p>';
      if (!a.rows) {
        const now = await api('attendance?batch_id=' + encodeURIComponent(a.batch_id) + '&date=' + a.date).catch(() => null);
        if (!now) { el.innerHTML = '<p class="error">Could not load that batch. Take attendance on the Attendance page.</p>'; return; }
        const mark = (kind, id) => a.marks.find(m => m.kind === kind && m.id === id);
        const row = (kind, id, nm, saved, drop) => { const m = mark(kind, id), guess = m && !m.doubt ? m.status : a.rest && !drop && !m ? a.rest : saved || ''; return { kind, id, name: nm, status: guess, drop, heard: m?.heard || '', changed: guess !== (saved || '') }; };
        a.rows = [
          ...now.students.map(s => row('student', s.student_id, s.first_name + ' ' + s.last_name, s.status, s.drop_in)),
          ...a.marks.filter(m => m.kind === 'student' && !now.students.some(s => s.student_id === m.id)).map(m => row('student', m.id, nameOf(S.get(m.id) || {}), '', true)),
          ...now.coaches.map(c => row('coach', c.coach_id, c.name, c.status, c.drop_in)),
          ...a.marks.filter(m => m.kind === 'coach' && !now.coaches.some(c => c.coach_id === m.id)).map(m => row('coach', m.id, 'Coach', '', true))
        ];
      }
      const rows = a.rows;
      const one = (x, i) => `<div class="asst-row ${x.changed ? 'changed' : ''}"><div><b>${esc(x.name)}</b>${x.kind === 'coach' ? ' <span class="chip">Coach</span>' : ''}${x.drop ? ' <span class="chip drop">Drop-in</span>' : ''}${x.heard ? `<small>“${esc(x.heard)}”</small>` : ''}</div><div class="att-marks">${STAT.map(k => `<button type="button" class="att-mark m-${k}" aria-checked="${k === x.status}" data-r="${i}" data-s="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div></div>`;
      el.innerHTML = `<h4>Attendance · ${esc(batch?.name || 'Batch')}</h4><small class="muted">${esc(fmtShort(a.date))}${a.rest ? ' · everyone not named: ' + a.rest : ''} · tap to fix anything, then save.</small>
        <div class="asst-list section-gap-sm">${rows.map(one).join('')}</div>
        <div class="modal-actions"><span class="muted">${rows.filter(x => x.status).length} of ${rows.length} marked</span><button type="button" class="btn" data-save>Save attendance</button></div>`;
      el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { rows[+b.dataset.r].status = b.dataset.s; rows[+b.dataset.r].changed = true; attCard(el, a); });
      el.querySelector('[data-save]').onclick = async e => {
        const pick = k => rows.filter(x => x.kind === k && x.status); e.target.disabled = true;
        try {
          const res = await api('attendance', { method: 'POST', body: JSON.stringify({ batch_id: a.batch_id, date: a.date, records: pick('student').map(x => ({ student_id: x.id, status: x.status })), coaches: pick('coach').map(x => ({ coach_id: x.id, status: x.status })) }) });
          toast(`Saved ${res.saved} student${res.saved === 1 ? '' : 's'} and ${res.coaches} coach${res.coaches === 1 ? '' : 'es'}`); a.saved = true; attCard(el, a);
        } catch (err) { toast(err.message); e.target.disabled = false; }
      };
    }

    /* ---- an announcement or a demo practice, posted when the coach taps the button ---- */
    function taskCard(el, t) {
      el.innerHTML = `<h4>${t.type === 'practice' ? 'Schedule a practice' : 'Post an announcement'}</h4>
        <small class="muted">${t.type === 'practice' ? esc(fmtShort(t.date)) + (t.start_time ? ' · ' + esc(fmtTime(t.start_time)) : '') + (t.location ? ' · ' + esc(t.location) : '') : esc(t.title)}</small>
        ${t.type === 'practice' ? (t.notes ? `<p>${esc(t.notes)}</p>` : '') + '<p class="muted">Emails the kids in the demo and their families, shows in their announcements and posts in the demo chat.</p>' : `<p style="white-space:pre-line">${esc(t.body)}</p><p class="muted">Shows to all parents. No email is sent.</p>`}
        <div class="card-actions">${t.done ? '<span class="chip ok">Done</span>' : `<button type="button" class="btn small" data-do>${t.type === 'practice' ? 'Schedule it' : 'Post it'}</button>`}</div>`;
      el.querySelector('[data-do]') && (el.querySelector('[data-do]').onclick = async e => {
        e.target.disabled = true;
        try {
          if (t.type === 'practice') { const x = await api('demos/' + t.demo_id + '/practice', { method: 'POST', body: JSON.stringify(t) }); toast(x.skipped ? 'Practice posted. Email is not connected.' : `Practice posted · ${x.emailed} emailed`); }
          else { await api('announcements', { method: 'POST', body: JSON.stringify({ title: t.title, body: t.body, audience: 'parents' }) }); toast('Announcement posted'); }
          t.done = true; taskCard(el, t);
        } catch (err) { toast(err.message); e.target.disabled = false; }
      });
    }

    /* ---- voice: Talk records; Stop sends the recording to be written down with the tracker's names ---- */
    const rec = { on: false, stop: async () => {} };
    const micBtn = $('#mic'), live = $('#live'), livetxt = $('#livetxt'), interim = $('#interim');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { micBtn.hidden = true; }
    micBtn.onclick = () => rec.on ? rec.stop() : start();
    async function start() {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch { return toast('Allow the microphone for this site to talk.'); }
      const before = box.value.trim(), chunks = [], mr = new MediaRecorder(stream);
      let words = null, heardLive = '', timer;
      mr.ondataavailable = e => e.data.size && chunks.push(e.data);
      if (SR && !ANDROID) { // live words while talking; replaced by the clearer version afterwards
        words = new SR(); words.continuous = true; words.interimResults = true; words.lang = 'en-IN';
        words.onresult = e => { let t = ''; heardLive = ''; for (let i = 0; i < e.results.length; i++) (e.results[i].isFinal ? (heardLive += e.results[i][0].transcript + ' ') : (t += e.results[i][0].transcript)); box.value = [before, heardLive.trim()].filter(Boolean).join(' '); interim.textContent = t; };
        words.onerror = () => {}; words.onend = () => { if (rec.on) try { words.start(); } catch { /* stopped */ } };
        try { words.start(); } catch { words = null; }
      }
      mr.start(); rec.on = true; micBtn.textContent = 'Stop'; live.hidden = false; livetxt.textContent = words ? 'Listening' : 'Recording';
      timer = setTimeout(() => rec.stop(), MAX_SECONDS * 1000);
      rec.stop = () => new Promise(done => {
        clearTimeout(timer); rec.on = false; words?.stop(); interim.textContent = '';
        mr.onstop = async () => {
          stream.getTracks().forEach(t => t.stop());
          micBtn.textContent = 'Talk'; micBtn.disabled = true; livetxt.textContent = 'Writing it down…';
          try {
            const r = await api('assistant', { method: 'POST', body: JSON.stringify({ mode: 'hear', audio: await toWav(new Blob(chunks, { type: mr.mimeType })) }), signal: AbortSignal.timeout(30000) });
            box.value = [before, r.text].filter(Boolean).join(' ');
          } catch (err) {
            if (!heardLive.trim()) toast('Could not write that down: ' + err.message);
          } finally { A.text = box.value; micBtn.disabled = false; live.hidden = true; box.focus(); done(); }
        };
        mr.stop();
      });
    }

    paint();
  };
  titles.assistant = 'Coach assistant';
})();
