# Changelog

## 0.24.10

### Changed

- Clarify when Retitle keeps or omits an inferred ticket prefix. Title selection behavior is unchanged.

## 0.24.9

### Fixed

- Automated repository-boundary authorization replays no longer choose a title ticket. Retitle prefers checkout-linked evidence over unrelated peer mentions. Without a checkout match, several links to one GitHub repository can still yield the latest ticket's prefix; conflicting repository scopes or different unqualified identifiers leave it unnumbered.

## 0.24.8

### Fixed

- After returning to checkout work, Retitle ignores loosely matching local issues and descriptions shared by several references. It omits the prefix when no ticket qualifies.

## 0.24.7

### Fixed

- Retitle no longer carries an earlier upstream issue or PR into a new request targeting the current checkout.

## 0.24.6

### Changed

- Document how Enter runs the highlighted `/retitle` command and Tab opens its argument menu. Command behavior is unchanged.

## 0.24.5

### Fixed

- `/retitle` considers newer user context instead of always using an older ticket subject. It keeps the ticket reference and reports when generation cannot refresh the title.

## 0.24.4

### Fixed

- Show `status`, `analytics`, and `mode` after `/retitle ` or Tab completion, with no empty option. Press Enter on `/retitle` without the space to regenerate directly.

## 0.24.3

### Fixed

- Press Enter on `/retitle` to regenerate directly, even with a trailing space. Argument suggestions appear once you start typing an option.

## 0.24.2

### Fixed

- Raw JSON tool output, such as a list of running sessions, no longer supplies a ticket or description for the session title. Issue and PR references in ordinary prose still work.

## 0.24.1

### Changed

- Analytics abbreviates large token counts, such as `1.01M tokens` or `4.04B tokens`. Use `/retitle analytics details` or `omp-retitle analytics details` for exact counts. Token shares still use the unrounded totals.

## 0.24.0

### Added

- `/retitle analytics` breaks out tokens, token share, and estimated USD for Retitle, OMP native session titles, and task labels. Shares use the local OMP usage index and exclude unindexed activity.

### Changed

- Retitle skips automatic titles for OMP subagents. Foreground titles, on-demand retitling, and OMP's own task labels are unchanged.

## 0.23.0

### Added

- Use `/retitle mode manual` to stop automatic title-model calls without losing on-demand titles, status, or analytics. The same preference is available in Settings → Plugins → omp-retitle and from the shell with `omp-retitle mode manual`. Automatic mode remains the default.

## 0.22.2

### Changed

- Weekly title analytics no longer keeps old request details in memory while assembling the report. History and usage totals are unchanged.

## 0.22.1

### Changed

- Completing a turn in a manually named session no longer scans the conversation to prepare a title.

## 0.22.0

### Changed

- Rebuilding a todo list no longer forces a title refresh. Changed tickets still update automatically; use `/retitle` to refresh a title on demand.

## 0.21.2

### Fixed

- When OMP reports that the model declined to suggest a title, keep the title unchanged without an outage warning. `/retitle status` explains the decision and analytics counts it as a decline.

## 0.21.1

### Fixed

- Automatic retitling now stops waiting before OMP's 30-second event timeout and keeps an existing title if inference times out. `/retitle` still allows 30 seconds.

## 0.21.0

### Changed

- `/retitle status` now shows the plugin version loaded in the current process on its first line. Process and module paths remain in `/retitle status details`.

## 0.20.1

### Fixed

- `/retitle` no longer mistakes a ticket's checkout path and head revision for its subject. It uses an earlier readable subject for that ticket or asks OMP for a description.

## 0.20.0

### Changed

- Compaction no longer requests a title when the plugin already knows the task hasn't changed. `/retitle` still forces a refresh.
- Title generation tolerates passive bookkeeping while preserving conversation, branch, session, and manual-title checks. `/retitle analytics` and `omp-retitle analytics` group superseded requests by the recorded guard; older records have no reason.

## 0.19.0

### Changed

- Replace the standalone `omp-retitle-analytics` executable with `omp-retitle analytics`. Update scripts to use the new invocation; there is no legacy alias. Run `omp-retitle --help` for usage. The interactive `/retitle analytics` command is unchanged.

## 0.18.0

### Added

- Agents and scripts can run `omp-retitle-analytics` to read the same profile-local report as `/retitle analytics` on standard output, without starting an OMP session.

## 0.17.0

### Changed

- `/retitle status` now leads with the session title, who controls it, and the latest recorded change. Use `/retitle status details` for process information, prompt configuration, repair diagnostics, and title history. Both commands are read-only.

## 0.16.0

### Added

- When OMP returns no usable title, correlate the warning with local `/retitle analytics`. The report distinguishes OMP’s last reported reason from each attempt’s stop reason and whether it returned visible text, without storing the prompt, model output, or raw error.

## 0.15.0

### Changed

- Renamed the GitHub repository and plugin from `omp-auto-retitle` to `omp-retitle`. Uninstall the former package before installing the new one. `/retitle`, manual title ownership, and existing usage records are unchanged.

## 0.14.3

### Fixed

- Keep Markdown file-and-line citations from displacing the task in default session titles. A citation-only review finding no longer replaces an earlier readable ticket subject.

## 0.14.2

### Fixed

- Allow title requests up to 30 seconds instead of cancelling at ten seconds. Preserve immediate cancellation for superseded work, title ownership, and rejection of late results; no retries or model changes.

## 0.14.1

### Changed

- Replace repeated analytics metric blocks with a compact, plain-language summary. Show token totals, response time, model identity, and relevant warnings without diagnostic noise; retain full local usage records.

## 0.14.0

### Added

- Track local, cross-session title-generation usage and expose `/retitle analytics` for request frequency, outcomes, latency, and provider-reported tokens by model and day.
- Retain usage from billed retries and late results without storing conversation text or generated titles; explicitly report missing telemetry instead of treating it as zero.

## 0.13.2

### Fixed

- Restore extension loading on OMP 18.19 by using the host-resolved agent directory for title policies; preserve named profiles and honor explicit agent-directory overrides.

## 0.13.1

### Changed

- Strengthen regression checks that manual titles and explicit ticket subjects skip inference, so generation-error recovery cannot hide an unexpected model call. Runtime behavior is unchanged.

## 0.13.0

### Changed

- Keep useful default titles when inference fails: retain an accepted same-task title or use a bounded original-request excerpt without inventing ticket descriptions or overriding custom prompts.
- Limit title waits to 10 seconds, cancel host inference where supported, and discard superseded or shutdown requests even on hosts that ignore cancellation.
- Distinguish fallback, unavailable, stale, protected, and unchanged results in `/retitle` and retain generation outcomes in `/retitle status`.
- Retry unsuccessful automatic generation at the next completed turn rather than consuming the refresh opportunity before acceptance.

## 0.12.1

### Fixed

- Keep raw Python/JSON tracker metadata out of direct ticket titles; retain a readable ticket subject or generate a task description through OMP's configured title route.

## 0.12.0

### Changed

- Put ticket information first in default titles: `WRAPX-123: Some Stuff — wrap`, with the repository after the task description.
- Without a ticket, use `Some Stuff — wrap`; omit optional separators when their identity field is absent.
- Make `{prefix}` the optional ticket-only prefix and add `{suffix}` for the optional repository suffix. Custom formats using `{prefix}` should add `{suffix}` to retain the repository; explicit raw-field formats and full-title prompts keep their ordering.

## 0.11.1

### Changed

- Organize plain JavaScript source, tests, and the bundled prompt into responsibility-focused directories.
- Separate extension registration, lifecycle decisions, generation ownership, native repair, status rendering, pure context handling, and OMP policy loading.
- Use explanatory operation/state names and flatter control flow while preserving title behavior and existing regression scenarios.

## 0.11.0

### Added

- Customize session titles with project- or user-level `TITLE_SYSTEM.md`, retaining the bundled default when no nonblank override exists.
- Use optional `format` frontmatter for deterministic repository/ticket/description ordering, or plain Markdown for a complete-title prompt.
- Apply prompt edits on the next generation or `/retitle`, and report the next-generation prompt source/mode in `/retitle status`.

### Changed

- Store the default policy in a packaged Markdown asset while retaining default title layout, explicit-subject optimization, ownership, and automatic cadence.

## 0.10.1

### Fixed

- Load version metadata once through `node:fs` instead of a static JSON import, preserving loaded-version reporting while passing OMP's installer legacy-loader validation.

## 0.10.0

### Added

- `/retitle status` reports the version loaded in the current process, process/load identity, current ownership and context, observer/pending-work state, accepted title, repair diagnostics, and recent persisted title writer triggers.
- Argument autocomplete for `status`; unknown `/retitle` arguments report usage without generation.

### Fixed

- Restore an auto-overwritten title at the next same-task completed-turn boundary when conversation progress made immediate listener repair unsafe, without another title-model call.

## 0.9.0

### Changed

- Generate useful titles after the first completed agent run, successful replans, and active repository/ticket changes instead of waiting for compaction.
- Keep ordinary same-task follow-ups free of additional title-model calls, while retaining compaction and `/retitle` refreshes.
- Use explicitly supplied ticket subjects directly, avoiding model-generated workflow labels and unnecessary title calls.
- Restore current plugin titles after late native automatic title writes without another model call or global configuration changes.

### Fixed

- Do not mistake image, screenshot, or attachment indices for GitHub issue numbers.
- Treat title-history metadata separately from conversation changes when checking request freshness.

## 0.8.0

### Changed

- Identify sessions with a deterministic repository and Jira/GitHub issue or PR prefix, followed by a generated task or question description.
- Retain bounded ticket/PR excerpts from selected-branch conversation and tool results, including descriptions beyond the old prose-prefix limits.
- Supply task-description guidance through OMP's title-specific system prompt without changing model selection or local/online policy.

## 0.7.8

### Changed

- Align behavioral tests with shared naming and Arrange/Act/Assert conventions without changing runtime behavior.
- Document the separate test-alignment gate so passing behavioral tests is not mistaken for complete pre-merge verification.

## 0.7.7

### Fixed

- Prevent older overlapping title generations from overwriting a newer request's result.
- Discard results after a session switch, branch switch/advance, or manual rename during generation.
- Preserve multiline goals and cap every context source so original intent, recent feedback, and compaction history fit OMP's title-input budget.
- Keep repeated compaction summaries in latest-occurrence order.

### Changed

- Replace prompt-wording and wiring checks with behavioral context and real in-memory session regressions.
- Add a maintainer knowledge base and focused repository guidance covering architecture, compatibility, language tradeoffs, QA, and GitHub-source releases.
