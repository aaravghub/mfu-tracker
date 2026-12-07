# MFU Tracker

Built by [Aarav Gupta](https://aaravgupta.pages.dev).

Mallakhamb Federation USA management system starter, designed for Cloudflare Pages + Pages Functions + D1. The interface is responsive and uses the MFU orange, blue, and white palette.

## What's new
- **Parent portal**: parents sign in with their email and see only their own children — levels, skill progress, attendance, routines, upcoming evaluations/competitions (with sign-up links), forms & links, and the shop list.
- **Parents page (admin)**: create accounts from the parent emails already on student records in one click, link/unlink children, send invites or password-reset links.
- **Competitions & evaluations**: time, location, details and a sign-up link per event; one-click "Email parents".
- **Links & forms** and **Shop**: admin-managed lists parents see in their portal (liability form, registration, gear to buy, etc.).
- **Email parents**: send a message plus any events, links and shop items to everyone, one center, or specific students. Preview, test send and a send history are built in.
- **Skill progress**: mark each student's skills not started / learning / mastered from the Students page.
- Mobile-friendly menu, nicer cards, and dark mode throughout.

Database changes apply automatically on the first request after deploy — nothing to run by hand.

## Batch progress, general skills and speed
- **Batch progress** (Manage → *Batch progress*): for each batch, the star students of the latest class (2 on pole, 1 on rope) and month-by-month charts of attendance, skills started and completed, and one-minute sets. Stars come from improvement since the previous class: 1 point per extra rep in dasrang, sadhi adhi or pole climb (pole) or rope climb (rope), 3 per skill started and 5 per skill completed.
- **Timed sets update fitness**: saving a one-minute set also records that day's best count in the student's fitness results.
- **General skills**: in the Skill library, tick *General skill* for skills you want to track that are not part of a level. They show on each student's skill progress but never count toward a level or an evaluation.
- **Database reads**: indexes on attendance, timed sets, fitness and rosters mean pages read only the rows they need. Schema checks run once per schema version instead of on every cold start.

## Photos (R2)
Students, skills and fitness tests can each have a photo; skills also keep a video link. Photos are shrunk in the browser to about 300 KB, stored in the R2 bucket `mfu-photos` (binding `PHOTOS` in `wrangler.toml`), and cached for a year in the browser and at Cloudflare's edge. A photo loads only when someone opens the skill, student or test it belongs to. Usage counters in `schema_meta` stop uploads before 9.5 GB stored or 900k uploads a month, and pause uncached reads at 9M a month, inside R2's free tier. Parents add their own child's photo by tapping the circle on their child's card.

## Videos (Google Drive, not R2)
Coaches record videos inside the app (skills, and a student's Photos tab). They are recorded small, about 4–7 MB a minute, and the browser uploads them straight to the MFU Google account's Drive (free 15 GB, shared with Gmail) using the Google connection already set up for email; the app stores the Drive link. Uploads stop when less than 500 MB of Drive is left so email keeps working. Videos are viewable by anyone with the link, which is only shown inside MFU Tracker.

## Coach assistant (free AI)
Coaches talk (Start, Pause, Resume), type or paste class notes on *Coach assistant*. A free AI model turns them into skill updates, counts (dasrang, climbs, push-ups, holds…) and notes, a second free model double-checks them, and the coach ticks what is right before anything saves. Misheard Mallakhamb words ("lower bagli tedhi") are matched against the real skill and student lists.

It only uses free models: every OpenRouter model priced at $0 (the list refreshes hourly), switching to the next one when a model is rate-limited or down. Set up once:
1. Make a free account at openrouter.ai and create an API key (no card needed).
2. In Cloudflare Pages → Settings → Environment variables, add it as the secret `OPENROUTER_API_KEY`, then redeploy.

Optional extra free capacity: `GROQ_API_KEY` (console.groq.com) and `GEMINI_API_KEY` (aistudio.google.com) are used too when present. With no key, the page falls back to keyword matching for skills.

## Coaches, evaluations, meetings and more
- **Coach accounts**: on *Coach accounts*, click *Create account & invite* for any coach with an email. Coaches sign in on the **Coach** tab and can do everything the admin can except manage coach and parent accounts. Their *My dashboard* shows their batches, students, assigned evaluations, meetings and parent requests.
- **Calendar & meetings**: a month view of evaluations, competitions, demos and meetings. *New meeting* can create a Google Meet link and Google Calendar invite and email it to coaches, parents (or whole batches) and any other addresses.
- **Demos**: pick the kids going, the location and the time to arrive, email parents, then mark who came.
- **Evaluations**: add students and assign an evaluator coach, take evaluation attendance, then for each student pick the apparatus and level and tap ✓/✗ per skill. Passing raises the student's level (and marks those skills mastered); the *Summary* tab shows who increased or stayed the same and saves everything to a Google Sheet (or CSV).
- **Competition scores**: type pole and rope scores and get leaderboards. Parents see their child's score and rank.
- **Notes & fitness** (Students → *Notes & fitness*): coach notes on what the child did this batch and what's next, fitness results (dasrang per minute, push-ups, sit-ups, squats, 3-inch hold, plank, pull-ups, or your own tests) and progress photo links. The *Fitness* page enters a whole batch at once. Parents see all of this.
- **Parent requests**: parents ask a question or request a meeting from *Contact coach*. It emails the admin and every coach of that child's batches and shows on their dashboards; reply or schedule a meeting from *Parent requests*.
- **Announcements** for parents, coaches or both, optionally emailed.
- **Skill assistant**: type "Riya is working on pole level 3 dive and mastered rope mount" and confirm the skill updates it finds (keyword matching, no AI service needed).

Optional settings: `ADMIN_EMAIL` (where parent requests go; defaults to automallakhamb@gmail.com) and `TIME_ZONE` for meeting invites (defaults to `America/New_York`).

### Google Meet and Google Sheets (one time)
Meet links and Sheets export use the same Google connection as email, with two extra permissions (Calendar events and files the app creates). After deploying, sign in as admin, open `https://mfu-tracker.pages.dev/api/auth/google/start` again, approve the new permissions, and replace the `GMAIL_REFRESH_TOKEN` secret with the new token. In Google Cloud, enable the **Google Calendar API** and **Google Sheets API** for the project. Until then, meetings can still be saved and emailed without a Meet link, and evaluations can be downloaded as CSV.

## Email setup (one time)
Email is sent through the Gmail API from `automallakhamb@gmail.com`. Configure these as Cloudflare Pages secrets:
- `GOOGLE_CLIENT_ID` — OAuth client ID from Google Auth Platform
- `GOOGLE_CLIENT_SECRET` — OAuth client secret
- `GMAIL_REFRESH_TOKEN` — generated by the admin-only Google authorization flow

The Google OAuth redirect URI must be exactly `https://mfu-tracker.pages.dev/api/auth/google/callback`. Sign in as admin, then open `https://mfu-tracker.pages.dev/api/auth/google/start` to authorize Gmail. Copy the refresh token from the one-time result page into Cloudflare Pages as `GMAIL_REFRESH_TOKEN`; never commit it to GitHub. Google OAuth testing-mode refresh tokens for Gmail scopes may expire after 7 days, so this setup may need to be reauthorized weekly unless you configure the app's publishing status appropriately.

## Included modules
- Four centers: Edison, Princeton, Virginia, Connecticut
- Students and coaches
- Batches and attendance
- Pole, rope, and yoga skill library (levels 1–5)
- Competitions and evaluations
- Student routines
- 1-minute repetition counter and 1:30 routine timer
- Download link for the MFU Common Minimum Program PDF (add the supplied PDF as `public/mfu-common-minimum-program.pdf`)

## Deploy outline
1. Connect this repository to Cloudflare Pages. Build output directory: `public`.
2. Create a D1 database and run `schema.sql` against it.
3. Add the D1 binding named `DB` in Pages settings.
4. Set `ADMIN_PASSWORD` as a Pages secret.
5. Deploy.

## Important
The admin password is still shared. Parent accounts use individual passwords (PBKDF2-hashed), login attempts are rate-limited, and parents can only read data for children linked to their account. Photos are still plain links, and the app has not had an independent security review — review it before storing real children's data.