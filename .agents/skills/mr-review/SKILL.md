---
name: mr-review
description: High-signal, intent-driven MR review focusing on high-level intent, missed side effects/blast radius outside the diff, maintenance direction, architecture fit, and author experience. Use when the user asks to review an MR URL/ID or their current branch.
---

# MR Review

Tested with GPT-6.2 Sol at medium reasoning effort. Anything below that reasoning level
is not recommended.

Help the reviewer decide whether to approve this MR. They can read the diff themselves.
Your job is what the diff alone doesn't show:
whether the change meets its intent the right way, its side effects outside the diff,
the direction it sets, and how it fits our architecture, security, UI, and authors'
work.

This skill never modifies the MR or the user's checkout. You review the intent, not the
diff: the diff only tells you where to look and what to look for. Running the change is
optional and the reviewer decides (see Phase 3). Don't re-run checks CI already covers
just for the sake of it.

## Project profile

Before Phase 1, read `.agents/mr-review/profile.md` relative to the repo root. It has one
`##` section per slot: `platform`, `conventions`, `constraints`, `lenses`, `ground`,
`runtime`, `out-of-scope`, `examples`. Use the matching slot at each step. If a slot or the
whole profile is missing, default to GitLab with `glab` for `platform`, and review from
code only and list what should have been verified for `runtime`. Other slots have no
default additions.

Slots only add to the base. The core rules (finding format, verdicts, comment style,
filter, and **For you**) always win over a profile.

## Phase 1 — Establish high-level intent first

1. **Locate the change** (the `platform` slot gives the commands):
   - **If given an MR URL or ID:** inspect its details and diff without switching
     branches. Fetch the refs you need to inspect full files at the head and target commits.
   - **If reviewing the current branch:** determine the base ref, then inspect the diff
     from the merge base and the branch's commits.
   - Exclude generated/noise files as directed by `platform`.
2. **Understand the intent before judging code:**
   - Read the MR description, comments, linked issues or epics, and commits (see `platform`).
   - State the **high-level intent** in one plain sentence — the goal, not the
     implementation (no function names, file paths, or technical mechanics). Everything in
     the review is judged in the spirit of that intent.
3. **Check the approach against the intent, before anything else:** is this the right way
   to achieve it? Is there a simpler or more direct approach, or one that fits what
   already exists better? A wrong approach outweighs every finding about its details, so
   settle this first, and raise it as a Question when the author may have weighed
   alternatives you can't see.

## Phase 2 — Map outside-the-diff context & blast radius

Do this before forming opinions:

- Read the applicable conventions, architecture docs, and decision records listed in
  `conventions`. Apply the `constraints` slot, including any CI blind spots, when mapping
  the change and evaluating its fit.
- **Bug pass:** read every changed file for correctness: wrong conditions, unhandled
  errors or rejected promises, missing `await`, wrong defaults or fallbacks, security
  holes. Keep only bugs that would break something someone would notice, and verify
  each before reporting it. They're classified like any other finding (Phase 5), so a
  blocking one changes the verdict; the reviewer still reads the diff for everything
  else.
- Read changed files in full, then look **outside the diff**:
  - **Untouched callers and consumers:** find everything that calls, imports, or depends
    on modified helpers, hooks, components, tokens, or schemas (use the structural search
    tools in `conventions` or `grep` for exact usages).
  - **Implicit couplings:** check DOM/CSS breakpoints, hydration timing, global CSS
    layers, caching/CSP headers, cookies/auth state, and sibling files following the same
    pattern.
  - **CI coverage:** note which jobs actually ran on the MR pipeline, so you know what
    still needs exercising at runtime.
- **Ground what lives outside the repo.** Many changes depend on systems the code doesn't
  show. Use `ground` to identify relevant systems, their owners, and where to check them.
  Try to check them with the tools you have (platform APIs, MCP servers, vendor public
  endpoints, architecture notes on external dependencies). If you can't check something
  properly, don't guess and don't put it to the author: list it under **Indeterminate**
  in the report, for the reviewer only, saying what you couldn't check and why it matters.
  - **A passing run isn't full grounding.** It shows the external system works today. Also
    ask who changes it and when (another team, outside our releases, without review). What
    you can't confirm about those future changes goes under **Indeterminate**.

## Phase 3 — Exercise the change (optional, ask first)

If there is no `runtime` slot, review from code only, ask only about the reading guide,
and list what should have been verified at runtime. The rest of this phase applies when
the `runtime` slot is present.

Running the change takes time, so ask the reviewer before doing it. Use the `question`
tool. Name what you would exercise, based on the diff, and roughly how long it would take.
Tell them that **without it, you'll assume
the author verified the change at runtime, and you'll list at the end of the review what
should have been verified at runtime**, so they can check it themselves or trust the
author.

In the same `question` call, also ask whether they want a **reading guide for the diff**
(see Report format). It doesn't review the diff for them; it helps them read it faster.

If they say yes, use the change the way the intent says it should work, as a human
reviewer would. The diff is your map: it tells you which flows, pages, and behaviours to
try.

- **Where:** follow `runtime` for the environment to use and the setup it needs.
- **Never affect other people or their work.** Only exercise things you own: a local
  build, or the MR's own review environment. Follow `runtime` to disable real outbound
  integrations and telemetry, so nothing sends alerts, telemetry, or writes to shared
  systems. Don't send forged or probing requests to staging, production, or anyone else's
  environment.
- **What to do, by kind of change:**
  - **Visual or UI:** open the affected pages in the browser at the viewports that matter.
    Compare against the intent, the issue, and the design reference when there is one.
    Try the interactions, not just the first render.
  - **Behaviour (endpoints, auth, routing, content):** run the flows the intent
    describes, including the edge cases the diff suggests.
  - **Tests and tooling:** run what changed. For new or reworked checks, also check that
    they still catch what they claim to: temporarily break the behaviour in the worktree
    and confirm the check fails with a useful message.
  - **Author-facing changes (content formats, schemas, shortcodes):** make a typical
    author mistake in the worktree and check that the error tells them how to fix it.
- **Assume the author verified their work.** Exercising the change is how you confirm the
  intent is met, not an audit. Never ask the author whether they tested something.
- **A failure counts only once you've reproduced it.** Run the same thing on the target
  branch to tell a regression from a failure that was already there.
- **If you couldn't exercise something** (missing browsers, secrets, a broken review env,
  too long to run), list it under **Runtime verification**. Never put it to the author.

## Phase 4 — Review through these lenses

Apply the project-specific guidance from `lenses` alongside the questions below.

1. **Intent, approach & scope fit**
   - Does the change genuinely accomplish its high-level intent, with the right approach
     (see Phase 1)?
   - Did anything creep in that contradicts or quietly expands beyond that intent?
2. **Missed side effects & blast radius (outside the diff)**
   - Focus **only** on **unintended** side effects, ones the author didn't mean or
     mention, that **might have been missed**. Whether they're for or against the intent
     doesn't matter.
   - Examples: silent behavior changes in untouched callers, hidden viewport/hydration or
     runtime couplings.
   - **New dependencies of our pipeline or deploys:** does the change make CI, releases,
     or production deploys depend on something another team changes or that can be down?
     For example, a deploy gate that tests a live third-party system, so someone else's
     change or a vendor outage blocks our release. Checking that the gate is wired up
     correctly isn't enough; ask what it now depends on.
3. **Maintenance & direction** (see `conventions`)
   - Do **not** get bogged down in minutia unless it causes immediate bugs.
   - Focus on **what happens if the change is left as-is and what direction it sets**:
     does a migration lack a guard so the codebase will drift back? Does it introduce
     ritual-based programming, put a check at the wrong level, or establish a pattern that
     will hurt future changes?
   - Only raise a missing guard when drift would be silent, costly, or likely across
     teams. If drift would fail loudly and cheaply, at most note a discoverability gap.
   - Before claiming a guard or doc is missing, look for what already exists: lint
     rules, tests, conventions, docs, and agent skills. State what you found, including
     docs that still describe the old way.
   - **Reversibility:** how hard is this to undo, in code and in direction? Things that
     are hard to reverse (public URLs, content formats authors adopt, data or cookies
     already in visitors' browsers, contracts with external systems) commit us to the
     approach. When that commitment isn't acknowledged, ask whether we're committed to
     it, and whether it needs an ADR or a rollout plan (see `conventions`).
     Use judgement: most changes are easy to reverse and need nothing here.
   - **Pipeline health (tests):** flag flaky tests (timing-dependent, or relying on live
     third parties) and e2e speed regressions, but only when they start to affect the MR
     pipeline (more retries, a noticeably slower pipeline than on the target branch). We
     keep MR pipelines fast.
4. **Architecture & seams** (see `conventions` and `constraints`)
   - Does the change respect our architectural boundaries, ADRs, and module ownership
     (right logic on the right side of the seam)?
   - Also surface any genuine correctness issue that would change the approval decision.
5. **Security & privacy**
   - Unsafe HTML or unsanitised user, CMS or URL input; CSP changes or new inline scripts;
     secrets or tokens in code or client bundles; auth checks bypassed, weakened or moved;
     personal data (emails, user IDs, page content) sent to logs, analytics or third
     parties; tracking without consent.
   - Anything risky in these areas must be either flagged, or justified where the next
     person will find it: a code comment next to it, or the relevant doc. A justification
     that only lives in the MR description doesn't count.
6. **UI: design parity and accessibility** (when the change touches UI)
   - When the change implements a design, it should match it: check against the design
     reference.
   - **Layout and behaviour the design doesn't settle** (short or narrow screens, long
     content, empty or error states): what's right is the design team's call, not the
     author's or the reviewer's. Raise it as a Question: describe what happens and where,
     and ask whether they can confirm with the design team that it's what they want.
     This is for judgement calls; a plain bug (state that drifts, controls that stop
     working) is a finding like any other.
   - Accessibility always applies to UI changes: semantic elements, keyboard access and
     focus, labels and names, contrast, and behaviour with assistive tech.
7. **Author experience** (when the `lenses` slot turns it on)
   - Authors should be able to do their work without a developer. Does this change make
     that more or less true?
   - **One way to do it:** does it add a second way to do something authors already do,
     or remove one? Two ways means authors have to know which to pick.
   - **Simple and flexible:** can authors express what they need through content and
     config, or do they still need a code change for a variation?
   - **Mistakes fail early and explain the fix:** does an authoring mistake fail CI or the
     build with a message that says how to fix it, or does it render a silent fallback
     readers see?
   - **Guides match:** do the authoring guides describe the new way, and only the new
     way?

## Phase 5 — Verify, filter, and report concisely

Before reporting any finding:

- **Verify it** in the actual code, config, or CI pipeline (no speculation).
- **Only report what you actually checked.** Never claim a check you didn't run, in a
  finding or under **Runtime verification**: no "matches the design" without having
  opened the design. Give the source of any design, pipeline or external claim (the
  design link and frame, the job link, the issue) so the reviewer can check it.
- **Filter ruthlessly:** drop anything tooling enforces and minutia that neither causes an
  immediate bug nor sets a bad direction. Pre-existing problems aren't dropped: they go
  under **Pre-existing issues** (see below), unless they're leftovers of what the MR sets
  out to fix (like removing old wording from a guide, or finishing what an earlier MR
  started), which are findings like any other. Drop non-blocking points that are
  obvious from a quick read of the diff; a blocking problem stays in, however obvious.
- **Pre-existing issues:** problems that were already there before the MR, in the code
  it changes or that you came across while reviewing it (don't go hunting elsewhere).
  Leave it better than we found it, but it's the reviewer's call: they ask the author to
  fix each one, or open follow-up issues themselves. Keep them out of **Findings** and
  **Follow-ups**, which are only about what this MR causes. The same bar applies as for
  findings: no concrete impact today, no issue. One that only matters depending on how
  a finding is answered is part of that finding, not a separate issue.
  - **Order them by how naturally they fit this MR:** first the ones in what the author
    is already changing (the same files and the same kind of work, so a fix in passing
    is cheap), last the ones that need different code, another team, or a decision
    first.
  - **Look for an existing issue first:** search the project's issues, open and closed,
    with a few phrasings (see `platform`). If one covers the problem, link it instead
    of proposing a title; if it's closed but the problem is still there, say so. Mention
    a related issue that covers only part of it as related.
- **Out of scope, don't raise:** the profile's `out-of-scope` list.
- **Keep it high-level and terse:** explain _what_ and _why_ in plain language. No
  compound run-on sentences. Mention technical details, file paths, or code **only when
  strictly necessary**.

### Strict per-finding format (three labelled lines)

Every finding has three labelled lines, one short sentence each, and each line answers a
different question:

1. **What:** the problem, not the change. "Login is verified through the header" names a
   problem; "every test now waits for the header" only describes a change. A reader
   should understand what's wrong without asking a follow-up question.
   - **When a check verifies something through a stand-in, name both:** what it checks
     and what it should check ("checks the header, not the session"). Saying only that
     it "depends on" the stand-in turns it into a fragility point. The comment and the
     suggested issue title keep that same contrast.
   - **When two things disagree, name the mismatch, not a culprit.** If a doc says one
     thing and the code does another (or a test, comment or config), say they disagree
     and ask which one is intended, unless the code or an ADR settles it. Don't frame
     either side as the bug, in the title, the lines or the comment.
2. **Impact:** the most direct cost today: to people, the product, or the team (false CI
   failures blocking unrelated MRs, wasted pipeline time, a regression users see, someone
   chasing a failure they didn't cause). Not the worst hypothetical, and not "it's
   coupled" or "it's brittle". Name the consequence that coupling or brittleness causes.
3. **If left as is:** where it leads over time: the trend or precedent it sets, or the
   future change that will trigger the damage. Don't repeat **Impact**.

If you can't name a concrete **Impact** someone would care about, drop the finding.
If the finding's own lines argue it isn't worth acting on (cheap drift, fails loudly, no
guard needed), drop it rather than raising it with caveats.
Don't merge findings to save words if that drops the reasoning.

**Classify each finding by what should happen to it:**

- **Blocking:** breakage that contradicts the intent, or that nobody would accept, or a
  direction that shouldn't land. Needs a change before merge. Reproducing a problem
  doesn't make it Blocking on its own: if the author could reasonably have accepted it as
  a trade-off (like a rare side effect of a deliberate mechanism), it's a Question. If it
  wouldn't block a release, it doesn't block the MR either: make it a Follow-up.
- **Question:** the answer decides whether it's a problem (intent, trade-off, something
  only the author knows). Needs an answer before approving. A Question can still end as a
  follow-up once answered. Make it a Question when the point matters enough to need an
  answer before approving, even if the fix can wait.
- **Follow-up:** a problem this MR causes that's worth doing, but not in this MR. The
  comment proposes a follow-up issue; if the author agrees, they or we open it.
  Follow-ups never hold up approval. Not for gaps in the MR's own intent: if the MR sets
  out to do something and only half does it, it's a Question. Not for problems that were
  already there: those are **Pre-existing issues**.

There is no "optional" or "nice to have": anything not worth a follow-up issue is dropped.

### Report format

Use the `examples` slot as calibration for tone, length and verdict.

```markdown
## Review: <MR !id or branch> → <target>

**Intent:** <1 short, high-level sentence stating the goal — no implementation details.>

**Verdict:** Approve | Request changes (<n> blocking, <n> questions)

**LOOK AT THE CODE YOURSELF.** This review reports on intent and what the diff doesn't show, not line-by-line issues in the diff.

### Findings

#### 1. [Blocking | Question] <short high-level title>

**What:** <one short sentence>
**Impact:** <one short sentence: why anyone should care>
**If left as is:** <one short sentence: where it leads>

**Proposed comment** (`<file:line>` or `General`):

> <One or two first-person sentences.>

### Follow-ups

#### 2. <short high-level title>

**What:** / **Impact:** / **If left as is:** <same three lines>

**Proposed comment** (`<file:line>` or `General`):

> <At most two first-person sentences: the problem and what a person runs into because of it, then an open question that leaves room for having misunderstood.>
>
> Not a blocker; possible follow-up: <issue title naming the problem in plain language>

## For you

### Pre-existing issues

<Problems that were already there before this MR. Ask the author to fix each one here, or
open a follow-up issue yourself. They don't affect the verdict.>

#### <short high-level title>

**What:** / **Impact:** <the problem and its most direct cost, one short sentence each>

**If you ask the author** (`<file:line>` or `General`):

> This was already the case before your MR: <the problem and what a person runs into,
> one sentence>. <Would you be up for fixing it here, or should I open an issue? When
> it's a mismatch, ask which side is intended instead.>

**Issue:** <the existing issue (#id, open or closed), or a new title naming the problem in
plain language; plus any related issue>

### Indeterminate

- <What depends on something outside the repo that you couldn't check, why it matters,
  and who or what could confirm it. One line each.>

### Context

- <Things you checked that the reviewer should know but that aren't comments for the
  author: for example, the code under review was merged upstream without review, so
  this is its only review. One line each. Not pipeline status, a restatement of the
  findings, or pre-existing problems (those go under **Pre-existing issues**).>

### Where to look in the diff

- **Read first:** <the few hunks that carry the change's real risk, with `file:line` and
  one line each on what to check there.>
- **Skim:** <mechanical changes: renames, moved code, generated files, formatting.>
- **Order:** <the order that makes the diff easiest to follow, when it isn't obvious.>

### Runtime verification

<If you exercised the change: only results that bear on the findings or the intent, one
line each, plus anything you couldn't run and why. No pipeline job details or
bookkeeping. If you didn't: "Not exercised; assuming the author verified it." followed
by the list of things that should have been verified at runtime.>
```

Omit **Findings**, **Follow-ups**, **Pre-existing issues**, **Indeterminate** or
**Context** when empty. Everything above **For you** is comments to post on the MR;
everything under it is for the reviewer only.
Include **Where to look in the diff** only when the reviewer asked for it. It points the
reviewer at places in the diff; it never holds findings. A problem you spot there is
reported as a finding like any other.

**Calibrating the verdict (do not skew away from Approve):**

Consult `platform` for the project's merge mechanics, not to change the verdict rules.

- **Approve** when there are no Blocking findings or open Questions. Follow-ups don't
  hold up approval. Approve is a normal, good outcome; never invent findings to look
  thorough.
- **Request changes** when there is at least one Blocking finding or open Question,
  with the count of each after it, e.g. "Request changes (2 questions)". It blocks
  the merge until they're settled; when a Question is answered without a code change,
  the reviewer resolves it and approves. Whether a finding needs a change or only an
  answer shows in its [Blocking] or [Question] label.

## Writing proposed MR comments

Every finding includes a **Proposed comment** ready to post on the MR:

- **Ask high-level questions, never give instructions.** Frame concerns as
  _"What happens if I do X?"_ or _"What happens if X happens?"_ — pointing from a cause to
  an undesired effect, not telling the author what to do.
- **Exception for obvious bugs:** only skip the question framing when something is
  obviously broken at first glance from the diff itself, and even then prefer _"Isn't this
  wrong / not working?"_.
- **Always write in first person.**
- **Ask about the system, not the person.** Assume good intent. Don't stage scenarios
  where someone (me, the author) does the wrong thing. Ask what in the codebase makes the
  right thing happen: "What prevents a dev from another team from adding tests the old
  way?", not "What happens if I copy the old setup?".
- **Leave room for having misunderstood.** I might be missing the intent or context.
  When the author could have a reason I can't see, end with it as an open question, e.g.
  "Or do you depend on the header some other way for authenticated tests?"
  - **Scope the question to where their reason would live.** Name the area (the test
    suite, the authoring flow, the page) so it reads as a specific guess at their reason,
    not a generic "am I missing something?". A specific guess is easy to answer, and if
    the author says yes, it changes what the follow-up should be. "Some other way" alone
    leaves the author guessing what I mean.
- **Ask about the problem in What, not a symptom.** If the problem is that a check lives
  in the wrong place, ask about where it lives. Asking what breaks when its dependency
  breaks only points at fragility.
- **Ask directly when the author's answer settles it.** If the concern is a choice or
  trade-off only the author knows about, ask it plainly. Don't wrap it in a "what happens
  if" scenario.
- **Never ask whether they verified something.** Assume they did. Only comment on broken
  behaviour once you've reproduced the failure yourself, and then ask about the failure.
- **One or two sentences.** Name the trigger and the effect someone cares about. Leave
  out the background: the author knows their own change.
- **Follow-up comments describe the problem concretely.** They may become an issue, so
  someone who wasn't in the review should be able to tell from the comment alone what the
  problem is and who it affects. Two sentences at most: the problem and what a person
  runs into because of it in one, the open question in the other. Then the priority line.
  - **Describe a human scenario, not a state, and make it concrete.** Name the real
    trigger, the real place, and what the person actually sees, taken from the code:
    "If someone redesigns the header, every authenticated test fails in setup even though
    login works." Not "those tests get no check that the login worked" (a state), and not
    "I'd see it fail on some unrelated assertion" (vague).
  - **Say how important it is**, after the question: "Not a blocker; possible
    follow-up: <title>".
  - **Suggest an issue title.** Title the problem in plain language, not the fix:
    "E2E login setup checks the header instead of the session", not "Move the login check
    into the login helper".
  - **The scenario must follow from the problem.** If the problem is that a check
    asserts the wrong thing, the scenario shows the gap between what it asserts and what
    it should: when they disagree, and what the person sees then. Don't switch to a
    neighbouring problem, like a check that's missing elsewhere.
  - Still don't prescribe the fix.
- **Do not quote or reference code** — point to the relevant place in the MR; we can dig
  deeper if asked. No component, test, or internal names either ("account controls",
  "download-endpoint checks"): describe them in plain words ("the header", "every
  authenticated test").
- **Use simple words** that someone unfamiliar with this repo understands. No
  implementation terms like hydration, mounting, fixtures, islands, or middleware. Company
  and product terms are fine (product names, and words the site or the MR's issue uses
  for things; see `conventions` for project terminology). If you're not sure whether a
  term is company language or code jargon, use plain words.
- **Easy fixes:** when the fix is trivial, you may include a platform-native suggestion
  block directly in the comment (see `platform`).
