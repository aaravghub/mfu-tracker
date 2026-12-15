// Creates/upgrades tables automatically on first request so no manual D1 steps are needed.
let ready = null;

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS google_oauth_states (state_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS student_skill_progress (id TEXT PRIMARY KEY, student_id TEXT REFERENCES students(id) ON DELETE CASCADE, skill_id TEXT REFERENCES skills(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'not_started' CHECK(status IN ('not_started','learning','mastered')), UNIQUE(student_id,skill_id))`,
  `CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, category TEXT DEFAULT 'Forms', description TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS shop_items (id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, category TEXT DEFAULT 'Gear', price TEXT DEFAULT '', description TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS parents (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT DEFAULT '', password_hash TEXT, password_salt TEXT, active INTEGER DEFAULT 1, last_login TEXT, invited_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS parent_students (parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE CASCADE, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, PRIMARY KEY(parent_id,student_id))`,
  `CREATE TABLE IF NOT EXISTS password_tokens (token_hash TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS email_log (id TEXT PRIMARY KEY, subject TEXT, audience TEXT, total INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, failed INTEGER DEFAULT 0, is_test INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  // Coach accounts, meetings, demos, evaluations, competitions, notes, fitness, photos, requests, announcements.
  `CREATE TABLE IF NOT EXISTS coach_centers (coach_id TEXT NOT NULL REFERENCES coaches(id) ON DELETE CASCADE, center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE CASCADE, PRIMARY KEY(coach_id,center_id))`,
  `CREATE TABLE IF NOT EXISTS practices (id TEXT PRIMARY KEY, demo_id TEXT REFERENCES demos(id) ON DELETE CASCADE, title TEXT NOT NULL, practice_date TEXT NOT NULL, start_time TEXT, end_time TEXT, location TEXT, notes TEXT, created_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS magic_links (token_hash TEXT PRIMARY KEY, parent_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS coach_invites (token_hash TEXT PRIMARY KEY, created_by TEXT, expires_at INTEGER NOT NULL, used_at INTEGER, coach_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS coach_password_tokens (token_hash TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES coaches(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, meeting_date TEXT NOT NULL, start_time TEXT, end_time TEXT, location TEXT, description TEXT DEFAULT '', meet_url TEXT, calendar_event_id TEXT, calendar_url TEXT, attendees TEXT DEFAULT '[]', request_id TEXT, created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS demos (id TEXT PRIMARY KEY, title TEXT NOT NULL, demo_date TEXT NOT NULL, start_time TEXT, end_time TEXT, arrive_time TEXT, location TEXT, center_id TEXT, details TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS demo_students (demo_id TEXT NOT NULL REFERENCES demos(id) ON DELETE CASCADE, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, status TEXT, PRIMARY KEY(demo_id,student_id))`,
  `CREATE TABLE IF NOT EXISTS demo_routines (id TEXT PRIMARY KEY, demo_id TEXT NOT NULL REFERENCES demos(id) ON DELETE CASCADE, title TEXT NOT NULL, apparatus TEXT DEFAULT 'group', content TEXT DEFAULT '', video_url TEXT, student_ids TEXT DEFAULT '[]', sort_order INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS eval_participants (event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, coach_id TEXT REFERENCES coaches(id) ON DELETE SET NULL, status TEXT, PRIMARY KEY(event_id,student_id))`,
  `CREATE TABLE IF NOT EXISTS eval_evaluators (event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, apparatus TEXT NOT NULL, coach_id TEXT, coach2_id TEXT, skip INTEGER DEFAULT 0, PRIMARY KEY(event_id,student_id,apparatus))`,
  `CREATE TABLE IF NOT EXISTS eval_reports (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, apparatus TEXT NOT NULL, from_level INTEGER, target_level INTEGER NOT NULL, coach_id TEXT REFERENCES coaches(id) ON DELETE SET NULL, outcome TEXT NOT NULL DEFAULT 'not_passed', notes TEXT DEFAULT '', updated_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(event_id,student_id,apparatus))`,
  `CREATE TABLE IF NOT EXISTS eval_results (report_id TEXT NOT NULL REFERENCES eval_reports(id) ON DELETE CASCADE, skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE, result TEXT NOT NULL CHECK(result IN ('pass','partial','fail')), PRIMARY KEY(report_id,skill_id))`,
  `CREATE TABLE IF NOT EXISTS comp_scores (event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, apparatus TEXT NOT NULL CHECK(apparatus IN ('pole','rope')), score REAL NOT NULL, PRIMARY KEY(event_id,student_id,apparatus))`,
  `CREATE TABLE IF NOT EXISTS student_photos (id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, url TEXT NOT NULL, caption TEXT DEFAULT '', taken_date TEXT, added_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS student_notes (id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, batch_id TEXT REFERENCES batches(id) ON DELETE SET NULL, worked_on TEXT DEFAULT '', next_steps TEXT DEFAULT '', author_name TEXT, coach_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS fitness_records (id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, batch_id TEXT REFERENCES batches(id) ON DELETE SET NULL, record_date TEXT NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL, added_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(student_id,record_date,metric))`,
  `CREATE TABLE IF NOT EXISTS rep_sessions (id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, exercise TEXT NOT NULL, record_date TEXT NOT NULL, total INTEGER NOT NULL, duration INTEGER NOT NULL DEFAULT 60, taps TEXT DEFAULT '[]', added_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS exercises (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT DEFAULT 'Core', level INTEGER, description TEXT DEFAULT '', video_url TEXT, default_reps TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS exercise_sets (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT DEFAULT 'Core', level INTEGER, description TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS set_items (set_id TEXT NOT NULL REFERENCES exercise_sets(id) ON DELETE CASCADE, exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE, reps TEXT DEFAULT '', sort_order INTEGER DEFAULT 0, PRIMARY KEY(set_id,exercise_id))`,
  `CREATE TABLE IF NOT EXISTS home_assignments (id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, set_id TEXT REFERENCES exercise_sets(id) ON DELETE CASCADE, exercise_id TEXT REFERENCES exercises(id) ON DELETE CASCADE, reps TEXT DEFAULT '', note TEXT DEFAULT '', frequency TEXT DEFAULT 'Daily', until_date TEXT, assigned_by TEXT, active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS home_checkins (assignment_id TEXT NOT NULL REFERENCES home_assignments(id) ON DELETE CASCADE, done_date TEXT NOT NULL, PRIMARY KEY(assignment_id,done_date))`,
  `CREATE TABLE IF NOT EXISTS request_files (id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES parent_requests(id) ON DELETE CASCADE, name TEXT NOT NULL, type TEXT, size INTEGER, data BLOB NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS signups (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('parent','coach')), name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE, phone TEXT, address TEXT, emergency_name TEXT, emergency_phone TEXT, age INTEGER, children TEXT DEFAULT '[]', password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reviewed_by TEXT, reviewed_at TEXT, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS forms (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', kind TEXT NOT NULL DEFAULT 'general', event_id TEXT, demo_id TEXT, fields TEXT NOT NULL DEFAULT '[]', per_child INTEGER DEFAULT 1, audience TEXT NOT NULL DEFAULT 'parents', closes_on TEXT, status TEXT NOT NULL DEFAULT 'open', created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS form_responses (id TEXT PRIMARY KEY, form_id TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE, parent_id TEXT, student_id TEXT REFERENCES students(id) ON DELETE CASCADE, name TEXT, email TEXT, answers TEXT NOT NULL DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS parent_requests (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE CASCADE, student_id TEXT REFERENCES students(id) ON DELETE SET NULL, kind TEXT NOT NULL CHECK(kind IN ('meeting','question')), subject TEXT NOT NULL, message TEXT DEFAULT '', preferred_times TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'open', reply TEXT, replied_by TEXT, replied_at TEXT, meeting_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS metric_photos (metric TEXT PRIMARY KEY, image_url TEXT)`,
  `CREATE TABLE IF NOT EXISTS pyramids (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'full', people INTEGER DEFAULT 2, notes TEXT DEFAULT '', image_url TEXT, demo_id TEXT REFERENCES demos(id) ON DELETE SET NULL, sort_order INTEGER DEFAULT 0, base_id TEXT, created_by TEXT, created_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS pyramid_spots (id TEXT PRIMARY KEY, pyramid_id TEXT NOT NULL REFERENCES pyramids(id) ON DELETE CASCADE, position INTEGER NOT NULL, skill_id TEXT, skill_name TEXT, place TEXT NOT NULL DEFAULT 'ground', x REAL DEFAULT 0.5, y REAL DEFAULT 0, student_id TEXT REFERENCES students(id) ON DELETE SET NULL)`,
  `CREATE TABLE IF NOT EXISTS student_demo_routines (student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE, apparatus TEXT DEFAULT 'pole', content TEXT DEFAULT '', video_url TEXT, updated_at INTEGER, updated_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS demo_lineup (id TEXT PRIMARY KEY, demo_id TEXT NOT NULL REFERENCES demos(id) ON DELETE CASCADE, kind TEXT NOT NULL, ref_id TEXT NOT NULL, sort_order INTEGER NOT NULL, duration INTEGER DEFAULT 0, song_title TEXT, song_url TEXT)`,
  `CREATE TABLE IF NOT EXISTS login_codes (email TEXT NOT NULL, role TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, tries INTEGER DEFAULT 0, PRIMARY KEY(email,role))`,
  `CREATE TABLE IF NOT EXISTS student_requests (id TEXT PRIMARY KEY, first_name TEXT NOT NULL, last_name TEXT, dob TEXT, email TEXT NOT NULL, parent_email TEXT, password_hash TEXT, password_salt TEXT, status TEXT NOT NULL DEFAULT 'pending', student_id TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, author_key TEXT NOT NULL, author_name TEXT, author_role TEXT, body TEXT NOT NULL, pinned INTEGER DEFAULT 0, poll_id TEXT, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS polls (id TEXT PRIMARY KEY, chat TEXT, question TEXT NOT NULL, options TEXT NOT NULL, multi INTEGER DEFAULT 0, closed INTEGER DEFAULT 0, created_by TEXT, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS poll_votes (poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE, voter TEXT NOT NULL, voter_name TEXT, choice INTEGER NOT NULL, PRIMARY KEY(poll_id,voter,choice))`,
  `CREATE TABLE IF NOT EXISTS announcements (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT DEFAULT '', audience TEXT NOT NULL DEFAULT 'all' CHECK(audience IN ('all','parents','coaches')), center_id TEXT, pinned INTEGER DEFAULT 0, created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`
];

// [table, column, definition]
const COLUMNS = [
  ['events', 'signup_url', 'TEXT'],
  ['events', 'event_time', 'TEXT'],
  ['events', 'location', 'TEXT'],
  ['events', 'sheet_id', 'TEXT'],
  ['events', 'sheet_url', 'TEXT'],
  ['events', 'sheet_shared', 'TEXT'],
  ['sessions', 'parent_id', 'TEXT'],
  ['sessions', 'last_seen', 'INTEGER'],
  ['student_attendance', 'drop_in', 'INTEGER DEFAULT 0'],
  ['student_skill_progress', 'started_date', 'TEXT'],
  ['student_skill_progress', 'mastered_date', 'TEXT'],
  ['coaches', 'password_hash', 'TEXT'],
  ['coaches', 'password_salt', 'TEXT'],
  ['coaches', 'last_login', 'TEXT'],
  ['coaches', 'invited_at', 'TEXT'],
  ['coaches', 'tour_done', 'INTEGER DEFAULT 0'],
  ['parents', 'tour_done', 'INTEGER DEFAULT 0'],
  ['eval_participants', 'coach2_id', 'TEXT'],
  ['eval_reports', 'coach2_id', 'TEXT'],
  ['eval_reports', 'updated_by', 'TEXT'],
  ['events', 'finalized_at', 'TEXT'],
  ['events', 'finalized_by', 'TEXT'],
  ['parents', 'phone', 'TEXT'],
  ['parents', 'address', 'TEXT'],
  ['parents', 'emergency_name', 'TEXT'],
  ['parents', 'emergency_phone', 'TEXT'],
  ['students', 'age', 'INTEGER'],
  ['coaches', 'age', 'INTEGER'],
  ['students', 'dob', 'TEXT'],
  ['signups', 'dob', 'TEXT'],
  ['signups', 'gender', 'TEXT'],
  ['students', 'gender', 'TEXT'],
  ['coaches', 'dob', 'TEXT'],
  ['coaches', 'gender', 'TEXT'],
  ['announcements', 'form_id', 'TEXT'],
  ['skills', 'general', 'INTEGER DEFAULT 0'],
  ['pyramids', 'apparatus', "TEXT DEFAULT 'pole'"],
  ['students', 'email', 'TEXT'],
  ['students', 'password_hash', 'TEXT'],
  ['students', 'password_salt', 'TEXT'],
  ['students', 'last_login', 'TEXT'],
  ['students', 'tour_done', 'INTEGER DEFAULT 0'],
  ['announcements', 'demo_id', 'TEXT'],
  ['parents', 'digest_week', 'TEXT'],
  ['parents', 'digest_off', 'INTEGER DEFAULT 0'],
  // Routine scoring: A, B or C element group. Empty = worked out from the skill's level.
  ['skills', 'difficulty', 'TEXT']
];

// D1 bills every row a query scans. These let lookups by student, date or coach read only the matching rows.
const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_att_student_date ON student_attendance(student_id,attendance_date)',
  'CREATE INDEX IF NOT EXISTS idx_att_date ON student_attendance(attendance_date)',
  'CREATE INDEX IF NOT EXISTS idx_att_batch_date ON student_attendance(batch_id,attendance_date)',
  'CREATE INDEX IF NOT EXISTS idx_coach_att_coach ON coach_attendance(coach_id,attendance_date)',
  'CREATE INDEX IF NOT EXISTS idx_bs_student ON batch_students(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_bc_coach ON batch_coaches(coach_id)',
  'CREATE INDEX IF NOT EXISTS idx_cc_center ON coach_centers(center_id)',
  'CREATE INDEX IF NOT EXISTS idx_ps_student ON parent_students(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_rep_student_date ON rep_sessions(student_id,record_date)',
  'CREATE INDEX IF NOT EXISTS idx_rep_date ON rep_sessions(record_date)',
  'CREATE INDEX IF NOT EXISTS idx_fit_student_metric ON fitness_records(student_id,metric,record_date)',
  'CREATE INDEX IF NOT EXISTS idx_fit_date ON fitness_records(record_date)',
  'CREATE INDEX IF NOT EXISTS idx_ssp_skill ON student_skill_progress(skill_id)',
  'CREATE INDEX IF NOT EXISTS idx_notes_student ON student_notes(student_id,created_at)',
  'CREATE INDEX IF NOT EXISTS idx_photos_student ON student_photos(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_demo_students_student ON demo_students(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_ep_student ON eval_participants(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_er_student ON eval_reports(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_comp_student ON comp_scores(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_home_student ON home_assignments(student_id)',
  'CREATE INDEX IF NOT EXISTS idx_form_resp_form ON form_responses(form_id)',
  'CREATE INDEX IF NOT EXISTS idx_requests_parent ON parent_requests(parent_id)',
  'CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_chat_msgs ON chat_messages(chat,id)',
  'CREATE INDEX IF NOT EXISTS idx_chat_pinned ON chat_messages(chat,pinned)',
  'CREATE INDEX IF NOT EXISTS idx_polls_chat ON polls(chat,created_at)',
  'CREATE INDEX IF NOT EXISTS idx_pyramids_demo ON pyramids(demo_id,sort_order)',
  'CREATE INDEX IF NOT EXISTS idx_spots_pyramid ON pyramid_spots(pyramid_id,position)',
  'CREATE INDEX IF NOT EXISTS idx_lineup_demo ON demo_lineup(demo_id,sort_order)',
  'CREATE INDEX IF NOT EXISTS idx_students_email ON students(email)',
  'CREATE INDEX IF NOT EXISTS idx_practices_date ON practices(practice_date)'
];

// Bump when STATEMENTS, COLUMNS or INDEXES change. A cold start then costs one read instead of ~90 queries.
const SCHEMA_VERSION = '2026-12-14.1';

// The original sessions table only allowed admin and parent roles. Rebuild it once so coach sessions fit, keeping everyone signed in.
async function upgradeSessions(env) {
  const row = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='sessions'").first();
  if (!row || /coach_id/.test(row.sql)) return;
  const cols = (await env.DB.prepare('PRAGMA table_info(sessions)').all()).results.map(r => r.name);
  await env.DB.batch([
    env.DB.prepare('DROP TABLE IF EXISTS sessions_v2'),
    env.DB.prepare('CREATE TABLE sessions_v2 (token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, student_id TEXT, expires_at INTEGER NOT NULL, parent_id TEXT, coach_id TEXT)'),
    env.DB.prepare(`INSERT INTO sessions_v2(token_hash,role,student_id,expires_at,parent_id) SELECT token_hash,role,student_id,expires_at,${cols.includes('parent_id') ? 'parent_id' : 'NULL'} FROM sessions`),
    env.DB.prepare('DROP TABLE sessions'),
    env.DB.prepare('ALTER TABLE sessions_v2 RENAME TO sessions')
  ]);
}

// Evaluation results first allowed only pass/fail. Rebuild once to allow "partial", keeping every saved result.
async function upgradeEvalResults(env) {
  const row = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='eval_results'").first();
  if (!row || /partial/.test(row.sql)) return;
  await env.DB.batch([
    env.DB.prepare('DROP TABLE IF EXISTS eval_results_v2'),
    env.DB.prepare("CREATE TABLE eval_results_v2 (report_id TEXT NOT NULL REFERENCES eval_reports(id) ON DELETE CASCADE, skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE, result TEXT NOT NULL CHECK(result IN ('pass','partial','fail')), PRIMARY KEY(report_id,skill_id))"),
    env.DB.prepare('INSERT INTO eval_results_v2(report_id,skill_id,result) SELECT report_id,skill_id,result FROM eval_results'),
    env.DB.prepare('DROP TABLE eval_results'),
    env.DB.prepare('ALTER TABLE eval_results_v2 RENAME TO eval_results')
  ]);
}

export function ensureSchema(env) {
  if (!ready) {
    ready = (async () => {
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS schema_meta (k TEXT PRIMARY KEY, v TEXT)').run();
      const cur = await env.DB.prepare("SELECT v FROM schema_meta WHERE k='version'").first();
      if (cur?.v === SCHEMA_VERSION) return;
      for (const sql of STATEMENTS) await env.DB.prepare(sql).run();
      await upgradeSessions(env);
      for (const [table, col, def] of COLUMNS) {
        const have = (await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results.map(r => r.name);
        if (have.length && !have.includes(col)) await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run();
      }
      await upgradeEvalResults(env);
      for (const sql of INDEXES) await env.DB.prepare(sql).run();
      await env.DB.prepare("INSERT INTO schema_meta(k,v) VALUES('version',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(SCHEMA_VERSION).run();
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}
