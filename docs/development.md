# Development, QA, and release

## Local development

Use Bun for the OMP runtime's TypeScript dependencies. The plugin itself is plain JavaScript ES modules; no compilation step is needed.

```sh
bun install
npm run lint
npm test
npm run release:check
```

`release:check` runs `npm run lint` followed by `npm test` (`bun test`). ESLint's recommended JavaScript rules cover the entry point, `src/`, tests, and the lint configuration with zero warnings allowed; `npm run lint` is non-fixing. There is no Docker wrapper, database, formatter, separate build gate, or CI workflow.

Project-specific verifier requirement `project:lint`: when JavaScript, `eslint.config.js`, `package.json`, or `bun.lock` changes, execute `npm run lint` from the repository root. PASS requires exit 0 under the configured recommended rules and zero-warning policy; violations are FAIL, missing tooling or an unexecuted check is BLOCKED. This names the existing command for Verifier, not a new runner or model route.

## Behavioral verification

- `tests/context/` covers bounded session context, work identity, and title formatting as separate suites.
- `tests/retitling/` separates generation ownership, automatic triggers, native repair, command diagnostics, and title-policy behavior. Shared support in `tests/support/retitle-harness.js` supplies real in-memory OMP sessions and extension registration; each scenario keeps its literal setup and assertions.
- `tests/omp/title-policy.test.js` isolates home/project configuration in subprocesses to check prompt precedence, edits, blank defaults, format parsing, and visible configuration errors.

Keep regression assertions about consumer-visible behavior and invariants. Do not pin instruction wording, dependency-version strings, registration plumbing, or implementation layout. Use a throwaway runtime probe for wiring. In-memory session fixtures do not need timers, external credentials, or cleanup hooks.

For a lifecycle change, control promise completion explicitly rather than sleeping. For context changes, fill all sections to their limits and verify that the final compaction still reaches the generator's accepted input. Live title wording is nondeterministic; assert intent and source ownership, not one exact phrase.

For runtime-import changes, exercise the installer's legacy module loader as well as direct `-e` startup. A direct process can accept a static JSON import that the installer's graph loader rejects:

```sh
bun -e 'import { installLegacyPiSpecifierShim, loadLegacyPiModule } from "./node_modules/@oh-my-pi/pi-coding-agent/src/extensibility/plugins/legacy-pi-compat.ts"; installLegacyPiSpecifierShim(); const extension = await loadLegacyPiModule("./index.js"); if (typeof extension.default !== "function") throw new Error("Missing extension factory"); console.log("Installer legacy module loader: PASS")'
```

When the shared `marlens-skills-rules-and-tools` package is installed, test changes
also require its [test-alignment verifier](https://github.com/klondikemarlen/marlens-skills-rules-and-tools/blob/main/docs/references/test-alignment-verifier-reference.md).
This structural gate is separate from passing behavioral tests. Run it before
committing local changes and against the PR base before merge:

```sh
MARLENS_TEST_ALIGNMENT_BASE=origin/main \
  node ~/.omp/plugins/node_modules/marlens-skills-rules-and-tools/verifications/test-alignment.mjs
```

## Fresh-process smoke scenarios

Tests do not prove that the installed OMP binary exposes the required internal API. Exercise an actual process before release. For source-only startup QA, `omp --no-extensions -e ./index.js` loads only this extension and avoids a duplicate installed command. To exercise automatic scheduling and settings, link the candidate with `omp plugin link <checkout>` in a disposable profile first: `-e` alone does not install the settings schema. Do not alter normal model/provider configuration.

1. Give a disposable session a concrete task with a ticket reference. After the first completed agent run, confirm a meaningful repository/ticket/task title with `source: "auto"`. Continue the same task and attach feedback labeled `Image #1`; confirm neither a false ticket nor another automatic title generation.
2. Compact a session with an established task. Confirm the title history and analytics request count do not grow from the unchanged-task compaction. Change the active ticket before compaction and verify the new task gets a title. A subsequent `/retitle` must still work.
3. Type `/reti` without submitting. Confirm autocomplete offers `/retitle` with its regeneration description. Submit it and observe `Session title regenerated` or, if already matching, `Session title unchanged`.
4. Manually rename the disposable session through OMP's `/rename` command. Confirm ordinary turns, ticket changes, and `/retitle` preserve that manual title.
5. Exercise the native title listener with a late auto write and inspect history for safe `native-repair` restoration. While a controlled generation is pending, append passive accounting or extension state and confirm its result can still be accepted. Append a real message or switch branches instead and confirm no stale result is accepted; check the recorded guard in analytics.
6. Run `/retitle status` in a fresh process with a saved title. Confirm the title and ownership are easy to find without paths or an empty-cache report. Use argument completion to open `/retitle status details` and verify the loaded version/path, observer state, and persisted history. Neither view should invoke a model or write a title. In a disposable source process, change the package manifest version after the extension loads: the existing process must retain its captured version while a new process reports the changed one.
7. Append ordinary same-task conversation progress before a native auto-title write. Confirm the detailed status explains the skipped immediate repair, then complete a turn and inspect `settled-repair` restoration without another title-model call. Manual ownership and changed task identity must still block stale restoration.
8. In a disposable project's `.omp/TITLE_SYSTEM.md`, set a format with ticket-first ordering and a Markdown description prompt. Confirm `/retitle` and the first completed run preserve that format even when the model omits identifiers. Edit the format in the same process and confirm `/retitle` applies it. Check blank-file default behavior, unreadable-file diagnostics/recovery, native overwrite repair of the custom title, and manual-title preservation. Plain Markdown without a format controls the full model output, whose exact compliance remains model-dependent. Never change model routes to obtain a passing result.
   For user-level policies, also check a disposable named profile and explicit agent-directory override. The policy must come from the host-resolved agent directory, with project policies still taking precedence. Do not change the normal profile or agent directory to run this check.
9. In a disposable source process, inject a generator that returns no output, throws, or never settles through the extension's test-only options. Confirm default no-ticket fallback, same-task title retention, the 30-second deadline, and rejection of late results. Also confirm a still-current result arriving after ten seconds is accepted. A custom policy or an unknown ticket subject must remain unchanged with an unavailable warning. Fail an automatic ticket request, then restore the native generator and complete a turn: generation must recover. Verify actual native generation separately from injected failure scenarios. Recent compiled hosts consume the cancellation signal; the pinned source may ignore it, so both wait and write ownership remain bounded.
10. In a disposable analytics directory, run a real native `/retitle`, inspect `/retitle analytics`, then reopen a new process against the same directory and confirm the counts and provider-reported token totals survive. Verify report invocation makes no model request or title write, and command/argument autocomplete offers `analytics`. Compare the recorded usage with the native callback, not a prompt-length estimate. Controlled regressions cover concurrent writers, retries, late usage, incomplete records, unavailable telemetry, and nonfatal storage failures; keep these distinct from live provider evidence. Never put raw conversation text or credential-bearing callback payloads in analytics fixtures or public evidence.

A provider-unavailable result is not successful generation evidence. Report which surfaces were observed and which remain blocked. Never claim that tests alone establish title quality across models.

## Release from GitHub source

This repository's distribution source is GitHub, not npm. Keep implementation/QA evidence in the linked issue and PR rather than committing transient execution reports. The workflow may stage and commit scoped implementation, tests, documentation, and release metadata in separate cohesive commits.

1. Create an issue with acceptance criteria, an issue-named topic branch in the current checkout, and a linked draft PR against `main`. Preserve user-owned changes and branches.
2. Implement and update `package.json` plus the [changelog](/CHANGELOG.md) on the topic branch. Run `npm run release:check` and applicable shared verification gates before merging, complete self-review and focused runtime QA, and resolve actionable feedback. Update the PR's existing evidence in place.
3. Merge with a merge commit after applicable checks/review requirements pass. Verify the intended version is in the merged GitHub source before installing; do not commit directly to `main`.
4. Before uninstalling, record the installed package name, version, and resolved Git commit from the plugin installation and its dependency lock. Resolve any abbreviated commit against `klondikemarlen/omp-retitle` and confirm that its `package.json` matches the installed name and version. Keep the working installation if its rollback revision cannot be identified.

   For the rename from `omp-auto-retitle`, run:

   ```sh
   omp plugin uninstall omp-auto-retitle
   npm run reinstall
   ```

   For subsequent releases, run:

   ```sh
   omp plugin uninstall omp-retitle
   npm run reinstall
   ```

   `reinstall` installs `github:klondikemarlen/omp-retitle` from the default branch. Do not use the old GitHub URL as a rollback target; it redirects to that same branch.
5. Verify the new version in `~/.omp/plugins/node_modules/omp-retitle/package.json` and `~/.omp/plugins/omp-plugins.lock.json`, and check the resolved commit in the dependency lock. After the rename, confirm the old package is absent. If installation fails, remove any partially installed new package. In the following command, replace `FULL_SHA_FROM_STEP_4` with the recorded 40-character commit SHA before running it:

   ```sh
   omp plugin install 'github:klondikemarlen/omp-retitle#FULL_SHA_FROM_STEP_4' --force
   ```

   Verify the restored package name and version and report the failed upgrade.
6. Start a **new OMP process** and repeat autocomplete and command behavior against the installed artifact. Existing processes retain extension modules loaded at startup; a disk update or reload claim is not installed-runtime proof. Observe manual-title preservation too.
7. Record release/install evidence in the PR. Return the checkout to synchronized `main` and remove only the merged agent-owned topic branch. Retain user-owned worktrees and branches.

No bootstrap command is required by this repository. If an external configuration repository owns additional runtime reconciliation, follow that repository's procedure when working there rather than silently editing another checkout.
