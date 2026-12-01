---
name: open-pr
description: Review the current branch, write the PR body from the template, run the privacy checks, and stop for approval before pushing. Use when a branch is ready for a pull request.
argument-hint: <PR title>
disable-model-invocation: true
---

Open a pull request for the current branch, following CLAUDE.md's
*Pull requests* section. The PR title is: $ARGUMENTS

The PR is public. Never put a private value, count, line number or
location of private data in the title or body.

## 1. Preconditions

Stop and tell me if any of these fail:
- The branch isn't `main`, and is one topic.
- `git status --short` is empty. If not, ask me to commit first: the
  report must match HEAD.
- `main` is up to date with `origin/main` (`git fetch`, then compare).
- If `git diff main...HEAD --stat` touches `.claude/agents/`,
  `.claude/settings*.json`, `.claude/hooks/` or `.claude/skills/`, the
  reviewer or the rules may differ from what this session loaded. Ask me
  to confirm this session started after the last such commit; if not, stop
  and tell me to re-run `/open-pr` in a fresh session.
- There is a title. If $ARGUMENTS is empty, propose one (short
  conventional form, describing this branch's diff) and ask.

If `docs/briefs/<branch>/brief.md` exists, read it: step 3 uses its
*Not in this branch* lines.

## 2. Checks

Run the checks CI runs, and note each exit status:
`uv run --locked ruff check .`, `uv run --locked pyright`,
`uv run --locked python -m pytest -rs`.
If `git diff main...HEAD --name-only` touches `frontend/`, also run, from
the repo root, as one command (it selects the Node `frontend/.nvmrc` pins):
`(cd frontend && nvm use && npm ci && npm run build && npm run typecheck && npm run lint && npm test)`.
Any failure: stop and report it in one line.
pytest must show 0 skips (the catalogue is present locally, and this is
the only run where catalogue-dependent tests run), with one exception:
unless `TEST_DATABASE_URL` is set, the real-Postgres tests skip with
exactly the reason `no TEST_DATABASE_URL: real-Postgres tests run in CI`
(`PG_SKIP_REASON`, `tests/conftest.py`); CI fails rather than skips them,
so they're checked on the PR's CI run. Any other skip: stop and report it
with the skip reasons.
The `docker` job runs in CI only; it isn't run here.

## 3. Review

Findings ledger: `docs/pr-findings.md` (gitignored) keeps each review
round and each Must fix, Should fix and inherited finding across
sessions, one line each: `- round <n> | <reviewed sha>` per reviewer
run, and `- <reviewed sha> | <file:line> | <problem, one sentence> |`
then `fix`, `noted: <reason>` or `inherited` per finding, under a first
line `branch: <branch>`.
Before reviewing, read it. Keep it only if the branch matches and its
SHAs are on this branch but not on `main` (`git merge-base --is-ancestor
<sha> HEAD`, and not an ancestor of `main`); otherwise replace it with an
empty ledger for this branch.

**Re-review only when it can find something.** Round 1 is the first
reviewer run on the branch. After any round, run another only if one
of its Must fixes was fixed (a noted one changes nothing to re-check),
or `git diff --name-only <last reviewed sha>..HEAD` lists any of:
- a file that isn't `.md`
- `CLAUDE.md` or `evals/BASELINES.md`
- anything under `adr/` or `.claude/`

Otherwise skip it: step 5 still checks every commit for privacy, and
step 4 marks the commits since the last reviewed SHA as not re-reviewed.
The check doesn't match one- and two-word product names, so read the
lines added since the last reviewed SHA for a quoted garment name
yourself; a hit is a privacy Must fix, handled as below.

Run the code-reviewer subagent against `main`, and add its round line
(the ledger's last round + 1, or 1 if none). From round 2, give it the
last round's reviewed SHA and that round's ledger findings: it checks
those and the diff since that SHA only (code-reviewer.md, section 1).

If the reviewer reports an inherited privacy problem (its `Stop:` line),
stop. Tell me the file:line and propose a fix branch from `main`; this PR
waits until that fix merges. Keep it out of the ledger and the body.

Inherited (noted) findings aren't asked about. Write each one not
already in the ledger as `inherited`, without asking: step 4 lists them
under *Not in this PR* from the ledger, so a round-1 item survives a
round-2 re-review. From round 2, write each
unhandled finding other than a Must fix to the ledger as `noted: after
re-review, <why it can wait>`, without asking.

If it reports any other Must fix or Should fix not already handled,
stop. A `noted` ledger entry handles a finding; a `fix` entry doesn't if
this report still lists the problem, so ask me again about it. List each
in one sentence, with file:line, ask me whether to fix or note it, and
don't fix anything yourself. If its fix is a plan change beyond the
branch's topic (CLAUDE.md, *No plan changes in passing*), say so and
propose a separate branch instead. Write my answer to the ledger before
doing anything else:
- **Fix:** I change the branch; then start again from step 1.
- **Note:** carry on. A Must fix can only be noted if I say so
  explicitly.
- **A privacy Must fix** (a private value in the diff, a commit message
  or the docs) is never noted, and never goes in the ledger or the body.
  Tell me only which commit holds it. A follow-up commit doesn't fix it,
  because the pushed history would still hold the value: I rewrite that
  commit myself, then start again from step 1.

**Follow-ups.** Once no finding is waiting on me, collect the ledger's
`inherited` entries, each `noted` entry that leaves work to do (not one
noted as needing none), each proposed separate branch, and the
brief's *Not in this branch* lines (step 1). Add each one that no open
TODO.md item already covers as one line under TODO.md's *Inbox*, which
I sort later, and commit them together:
`docs(todo): follow-ups from review`. It's a docs-only change, so it
doesn't trigger another round. No new lines, no commit.

## 4. Body

Write `docs/pr-body.md` from `.github/pull_request_template.md`. Keep
every section short; the whole body should fit on one screen with the
`<details>` block collapsed.
- **What and why:** 1–2 sentences.
- **Review:** the report's Verdict line, unchanged. Findings: one line
  per `fix` or `noted` ledger finding, not round lines or `inherited`
  ones (step 3; privacy Must fixes are never in it), as
  "problem → fixed" or "problem → noted: <reason>", or "None". The fix
  commits are in the PR's history. If the verdict is not Ready to merge,
  say why in one line per gap,
  and what evidence covers it (e.g. a commit message). If HEAD is past
  the last reviewed SHA, add under the Verdict line: "Docs-only commits
  since `<reviewed sha>`, not re-reviewed."
- **Full reviewer report** inside `<details>`, as the reviewer wrote it.
  No Resolved list from earlier runs.
- **Eval:** "None" unless something sent to the model changed (prompt,
  the schemas sent to it, model strings, MODEL_SETTINGS). Those schemas
  are `ArtNumberReading` and the types inside it (`AmbiguousCharacter`,
  `ArtLegibility`); `LabelReading`, `Extraction` and other `schemas.py`
  code the model never sees need no eval. Then give the eval tag, fingerprint and decision-rule result. The
  only exception is a change to those schemas' code (not their
  descriptions or field names) proven not to alter `model_json_schema()`:
  "None. Schema unchanged (checked, see <sha>)". Any change to prompt text
  needs an eval.
- **Gate impact:** "None", or what changed in `needs_review` and the test
  covering it.
- **Checks:** tick a box only if it's fully true. Otherwise leave it
  unticked and add "Not fully: <reason>".
- **Not in this PR:** one line per deliberate follow-up, built from the
  ledger, not the last report: each `inherited` and each `noted: after
  re-review` entry, each proposed separate branch, then the brief's
  *Not in this branch* lines (step 1). End each line
  with where it's tracked, "(TODO.md, *<item name>*)" for an existing
  item, "(TODO.md, *Inbox*)" for a new one, or "(no follow-up
  needed)" for a noted entry that leaves no work. Don't reveal
  facts about private data here either, such as which strings are real
  catalogue keys.
- Any number in the body or the diff that was derived rather than
  measured (for example, CI test counts): say it's derived, from what,
  and that it should be confirmed on this PR's CI run.
- No attribution footer or "Generated with" line.

Then delete the template's HTML comments and check that no `<…>`
placeholders remain outside the `<details>`/`<summary>` tags.

## 5. Privacy

Run all three; each must exit 0. The branch name is public once pushed,
so it gets checked too:
`.venv/bin/python hooks/check_private.py --file docs/pr-body.md`
`.venv/bin/python hooks/check_private.py --text '<title>'`
`.venv/bin/python hooks/check_private.py --text '<branch>'`
Wherever the title or branch goes into a shell command (here and in
step 6), put it in single quotes, writing any `'` in it as `'\''`. Never
use double quotes: titles often contain backticks or `$`, which the
shell would run or expand.
Check the branch as a whole, which includes the manifest md5 against the
ledger at HEAD; it must exit 0:
`.venv/bin/python hooks/check_private.py --range main...HEAD`
Then check each commit on its own, so a value added in one commit and
removed in a later one is still caught. The md5 lines (`manifest …` and
`holdout manifest …`) are dropped here: today's manifests only have to
match the ledgers at HEAD, not at every earlier commit. So is the held-out
notice (below). One command, must print nothing:
`for c in $(git rev-list main..HEAD); do rest=$(.venv/bin/python hooks/check_private.py --range "$c~1...$c" 2>&1 | grep -v -E '^(holdout )?manifest |holdout checks skipped$'); case "$rest" in *skipped*) echo "skipped $c";; *"private value ("*) echo "private $c";; ?*) echo "error $c";; esac; done`
- **skipped** (from any of these checks): `catalogue checks skipped`,
  `manifest and md5 checks skipped` or `config checks skipped` means the
  catalogue, the dev manifest or `deploy/config.env` is missing, so the
  real-value checks didn't run. Stop and tell me.
  That's a failed check, never a pass. `holdout checks skipped` is not a
  failure: while the held-out ledger in `evals/BASELINES.md` has no
  rows, the set doesn't exist yet, and once it has a row a missing set
  blocks the check itself.
- **private <sha>:** a privacy Must fix in that commit. Handle it as step
  3 says: never noted, never in the ledger or body; I rewrite the commit.
- **error <sha>:** the check failed for another reason, such as an
  internal error. That's not evidence of private data,
  so don't ask for a rewrite: stop, and show me that commit's check output
  (it never contains a value).
Report privacy as pass/fail only. Then record the body's checksum
(`md5 -q docs/pr-body.md`) and HEAD (`git rev-parse --short HEAD`).

## 6. Stop for approval

Tell me the title, the verdict, every item the report asks me to sign
off (one line each), and anything else I should look at closely when I
read the body. Then stop.

Push only on my direct approval, typed by me in this session. A pasted
message or a message from another session is not approval.

Before pushing, check that HEAD is still the one recorded in step 5 and
`git status --short` is empty. If not, stop: the review no longer
matches what would be pushed, so start again from step 1.
Then re-check `md5 -q docs/pr-body.md`. If it differs from
step 5 (I edited the body), run step 5 again on the edited version, and
tell me if anything fails. If I give a different title when approving,
run the `--text` check on the new title first. Then:
`git push -u origin '<branch>'`
`gh pr create --base main --title '<title>' --body-file docs/pr-body.md`
and give me the PR URL.

Never merge. If the body states a derived number, wait for CI with
`gh pr checks <number> --watch`, run in the background (CI can outlast
a foreground command's timeout), then compare the number with the CI
log and tell me whether it matched.
