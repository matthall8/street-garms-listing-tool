# Street Garms: Listing Tool

Designed and built by Matt Hall.

![Street Garms logo](assets/logosg.png)

Reads the product code from a photo of a Stone Island or C.P. Company label,
so staff can start a listing by confirming a result instead of typing it.

**Status (17 Dec 2026):** deployed on Google Cloud Run behind sign-in.
Passed its held-out test (24 of 27 labels read correctly, with 22 needed)
and its staff trial (48 of 50 confirmed unchanged, with 40 needed).

**Stack:** Python 3.13, FastAPI, Pydantic AI and Claude; React, TypeScript,
Vite and Tailwind; Postgres, Cloud Storage and Google Sheets.

**Companion work:** [street-garms-vlm-classification](https://github.com/matthall8/street-garms-vlm-classification),
a fine-tuned Florence-2 vision-language model for product cataloguing,
from research to a serverless deployment.

<img src="assets/app-screenshot.png" alt="The tool on a phone: the label photo, the ART number read from it, and Edit or Confirm" width="360">


## The problem

Every vintage item has to be catalogued by hand. Most Street Garms listings
start with the ART number, the product code on the garment's label. Staff read
it by eye, then work out the product and season. It's slow, and one misread
character can point to a different garment.

## The solution

The model transcribes; code decides; a person confirms.

1. **Transcribe:** one vision-LLM call (Pydantic AI and Claude) copies the
   ART line exactly as printed. Unreadable characters become `?`, never a
   guess.
2. **Parse and check:** deterministic code splits out the base code, decodes
   the season, and looks it up in the catalogue. Anything doubtful is flagged.
   In the deployed app the catalogue is off and the flag hidden (see
   [Limitations](#limitations)).
3. **Confirm:** staff see the ART number read from the photo and confirm or
   edit it. Only the final value goes into the Google Sheet the listings are
   made from.

```
photo of the label
  → transcribe    one model call copies the ART line
  → parse         code splits out the base code and decodes the season
  → catalogue     code looks up the product (off in the deployed app)
  → confirm       a person confirms or edits the value
  → Google Sheet  only the final value
```

Where it runs: [ADR-0008](adr/0008-phase-2-architecture.md), *Diagram*.
Terms: [GLOSSARY.md](GLOSSARY.md).

## Why it's built this way

- **The model doesn't interpret.** 21% of reads would have gone out wrong
  with no flag when the model interpreted the label's fields: a replay of
  the 2026-10-08 development baseline (28 photos of 10 garments, 3 reads
  each; small and in-sample). Moving every judgement into code made errors
  visible and testable
  ([ADR-0001](adr/0001-model-vs-code-responsibilities.md), *Evidence*).
- **Not an agent loop.** One constrained call per photo passed the held-out
  test; a loop would add cost and failure modes.
- **Measured, not eyeballed.** Saved reads replay through the code at no API
  cost, and in phase 1 a change to what the model sees counted only if it
  passed a sign test fixed before the run
  ([ADR-0006](adr/0006-decision-rule-for-prompt-changes.md)). The pass mark
  and test rules were fixed before the held-out set was run, and staff
  confirm every result during the trial
  ([ADR-0002](adr/0002-phase-1-acceptance.md)).

Decisions and their reasons: [adr/](adr/README.md).

## Results

| date | set | measure | result |
|---|---|---|---|
| 2026-10-30 | development set, run 0 | garment-sides with the base code read correctly | 32 of 36 (89%) |
| 2026-11-06 | held-out set, gate run | garment-sides with the base code read correctly | 24 of 27, with 22 needed: passed |
| 2026-12-11 to 16 | staff trial, production | unique ART numbers confirmed unchanged | 48 of 50 (96%), with 40 needed: passed |

The base code is the part of the ART number that identifies the design and
season; a garment-side is a garment's front or back label.

Each item cost about 1.5p in the staff trial
([evals/BASELINES.md](evals/BASELINES.md), *Staff trial*). On the
deployed service a read takes 1.4–3.0s on a warm instance (4 test uploads);
a cold start adds about 13s.

The held-out set is small and nearly all one format family, so the pass means
good enough to try with staff, not a proven 80%
([ADR-0002](adr/0002-phase-1-acceptance.md), *Decision*). Full results,
deploy measurements and the sets' limits:
[evals/BASELINES.md](evals/BASELINES.md).

## Staff trial

The staff member in the trial said yes to using it instead of typing ART
numbers ([ADR-0007](adr/0007-phase-2-acceptance.md), *Gate*). Staff only
edit the errors they catch, so the edit rate is a floor on errors
([ADR-0007](adr/0007-phase-2-acceptance.md), *Stated limits*). Results:
[evals/BASELINES.md](evals/BASELINES.md), *Staff trial*.

## Limitations

Most serious first.

- **Silent wrong titles.** A misread that forms another real code matches the
  catalogue exactly and isn't flagged: 10 of 12,829 synthetic misreads do
  (`TestCorrectionSafety` in [tests/test_resolve.py](tests/test_resolve.py)).
- **Formats barely tested.** Stone Island alphanumeric codes are tested on one
  held-out garment-side, and C.P. Company transitional codes not at all.
- **Missed front labels.** In run 0, every miss was a front label read as
  `not_visible`: no code was invented, so each miss failed safely
  ([evals/BASELINES.md](evals/BASELINES.md)).
- **Catalogue off in the deployed app.** The staff trial measured the read
  alone, as the gate did, so staff confirm a code, not a product
  ([ADR-0007](adr/0007-phase-2-acceptance.md)).
- **Operations.** No rate limit. Tokens are logged on every upload, but the
  cost per read isn't worked out from them yet.

## Privacy and safety

- The catalogue, eval photos and ground truth never enter git; hooks check
  every commit against the real values ([hooks/README.md](hooks/README.md)).
- The deployed app sits behind Google sign-in, open to named accounts only.
- Trial records and photos are stored in London; when they're deleted:
  [ADR-0009](adr/0009-trial-data-and-privacy.md), *D1*. Each photo is also
  sent to Anthropic for its read.

## How it's built

I built it with Claude Code, under these controls:

- **[CLAUDE.md](CLAUDE.md) is the rule set:** architecture, domain invariants
  and working rules, such as committing before an eval run and never
  weakening a test to make it pass.
- **A reviewer subagent** ([.claude/agents/code-reviewer.md](.claude/agents/code-reviewer.md))
  reviews every branch against `main`, CLAUDE.md and the ADRs before a PR.
- **Privacy hooks and CI on every PR.** The hooks check each commit locally
  against the real private values, which CI never sees; CI lints, type-checks
  and tests the backend and frontend and builds the Docker image.
- **A ruleset on `main`:** every change arrives by PR with green CI, with no
  force pushes. Agents never merge.
- **These are pattern matches, not a guarantee.** A command phrased another
  way, or a read through the shell, can get past the hooks and agent
  permissions, so the rules also stay in CLAUDE.md as instructions, and the
  reviewer flags any change to the hooks.

## Running it

```bash
uv sync                                     # needs uv; creates .venv from uv.lock
cp .env.example .env                        # add ANTHROPIC_API_KEY
git config core.hooksPath hooks             # privacy hooks, once per clone
.venv/bin/python main.py <label.jpg>        # CLI: one read, prints JSON
.venv/bin/uvicorn --factory app:create_app  # web: the API, and the frontend at / once built
.venv/bin/python -m pytest                  # offline, no API key
```

The catalogue, eval photos and manifest are private. Tests that need the
catalogue skip rather than fail, so a fresh clone runs green without it.
Every other command, the frontend's included: [CLAUDE.md](CLAUDE.md),
*Commands*.

## Licence

All rights reserved.
