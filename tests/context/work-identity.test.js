import assert from "node:assert/strict"
import { test } from "node:test"

import { buildSessionTitleContext } from "../../src/context/session-context.js"
import { formatSessionTitle } from "../../src/context/title-format.js"

function contextFor(entries) {
  return { sessionManager: { getBranch: () => entries } }
}

function userMessage(content) {
  return { type: "message", message: { role: "user", content } }
}

test("when a ticket reference is beyond prose limits, preserve it with its description", () => {
  // Arrange
  const ctx = contextFor([
    userMessage(`Please update this workflow. ${"Background ".repeat(30)}\nImplement reconciliation import\nhttps://github.com/acme/bank/issues/150`),
  ])

  // Act
  const { input } = buildSessionTitleContext({}, ctx)

  // Assert
  assert.match(input, /acme\/bank #150/)
  assert.match(input, /Implement reconciliation import/)
})

test("when feedback mentions an image after the real issue, keep the issue reference", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("Improve https://github.com/acme/omp-retitle/issues/8\n[Image #1] observe this title before/after"),
  ])

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(context.reference, "acme/omp-retitle #8")
})

test("when feedback contains only an image label, do not treat its index as a ticket", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("[Image #1, 1568x1231] observe this title before/after"),
  ])

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(context.reference, "")
})

test("when an attachment label precedes a genuine short reference on the same line, keep the reference", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("[Screenshot #1, 1568x1231] compare this with issue #8"),
  ])

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(context.reference, "#8")
})

test("when assistant or tool output identifies a pull request, include its evidence", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("Fix bank reconciliation"),
    { type: "message", message: { role: "assistant", content: "Pull request for the import fix:\nhttps://github.com/acme/bank/pull/42" } },
    { type: "message", message: { role: "toolResult", content: "Reviewed PR https://github.com/acme/bank/pull/43 for statement matching" } },
    { type: "tool_call", arguments: { text: "https://github.com/acme/bank/issues/999" } },
  ])

  // Act
  const { input } = buildSessionTitleContext({}, ctx)

  // Assert
  assert.match(input, /acme\/bank PR#42/)
  assert.match(input, /acme\/bank PR#43/)
  assert.doesNotMatch(input, /999/)
})

test("when a tool returns a formatted JSON session list, do not treat its titles as work references", () => {
  // Arrange
  const output = JSON.stringify([{ sessionTitle: "PR#871: Resume unrelated controller work", launcherManaged: true }], null, 2)
  const ctx = contextFor([
    userMessage("Prevent duplicate invoice imports"),
    { type: "message", message: { role: "toolResult", content: output } },
  ])

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(context.reference, "")
  assert.equal(context.subject, "")
  assert.doesNotMatch(context.input, /PR#871|launcherManaged/)
})

test("when tool output mixes JSON rows with prose, keep only the genuine work evidence", () => {
  // Arrange
  const unrelatedRow = JSON.stringify({ sessionTitle: "PR#871: Resume unrelated controller work" })
  const metadataRow = JSON.stringify({ state: "different service", launcherManaged: true })
  const output = [metadataRow, "PR#43: Prevent duplicate invoices", unrelatedRow].join("\n")
  const ctx = contextFor([
    userMessage("Fix the import workflow"),
    { type: "message", message: { role: "toolResult", content: output } },
  ])

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(context.reference, "PR#43")
  assert.equal(context.subject, "Prevent duplicate invoices")
  assert.doesNotMatch(context.input, /PR#871|launcherManaged|different service/)
})

test("when selected work switches tickets, exclude references from an abandoned branch", () => {
  // Arrange
  const ctx = {
    sessionManager: {
      getBranch: () => [
        userMessage("Implement the current task"),
        userMessage("Working on https://github.com/acme/bank/issues/202"),
      ],
      getEntries: () => [
        userMessage("Implement the current task"),
        userMessage("https://github.com/acme/bank/issues/101"),
      ],
    },
  }

  // Act
  const { input } = buildSessionTitleContext({}, ctx)

  // Assert
  assert.match(input, /Relevant issue or PR:\n- acme\/bank #202\b/)
  assert.doesNotMatch(input, /acme\/bank #101\b/)
})

test("when a Jira key is present, retain the key and adjacent task description", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("Build transaction reconciliation"),
    { type: "compaction", summary: "Completed initial analysis\nFIN-314 Improve import matching for bank statements" },
  ])

  // Act
  const { input } = buildSessionTitleContext({}, ctx)

  // Assert
  assert.match(input, /FIN-314/)
  assert.match(input, /Improve import matching for bank statements/)
})

test("when later tools mention incidental tickets, preserve the user's selected work", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("Context ".repeat(100) + "\nFIN-314 Reconcile bank statements"),
    ...Array.from({ length: 5 }, (_, i) => ({
      type: "message",
      message: { role: "toolResult", content: `https://github.com/acme/bank/issues/${i + 10} Related backlog` },
    })),
  ])

  // Act
  const context = buildSessionTitleContext({}, ctx)
  const title = formatSessionTitle("Reconcile bank statements", context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "FIN-314: Reconcile bank statements")
})

test("when the user returns to checkout work after an upstream review, use the newly discovered local issue", () => {
  // Arrange
  const ctx = { cwd: "/workspace/ledger", ...contextFor([
    userMessage("Review https://github.com/acme/upstream/pull/42: Prevent duplicate uploads"),
    userMessage("Add invoice exports to this plugin"),
    { type: "message", message: { role: "assistant", content: "Found https://github.com/acme/ledger/issues/48: Export invoices" } },
    { type: "message", message: { role: "toolResult", content: "Backlog: https://github.com/acme/ledger/issues/99: Fix invoice rounding" } },
    { type: "message", message: { role: "assistant", content: "See https://github.com/acme/ledger/issues/99 and #48: Export invoices" } },
    { type: "compaction", summary: "Earlier review https://github.com/acme/upstream/pull/42" },
  ]) }

  // Act
  const context = buildSessionTitleContext({}, ctx)
  const title = formatSessionTitle(context.subject, context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "#48: Export invoices — ledger")
})

test("when checkout work has only an unrelated local ticket, do not attach its reference or subject", () => {
  // Arrange
  const ctx = { cwd: "/workspace/ledger", ...contextFor([
    userMessage("Review https://github.com/acme/upstream/pull/42"),
    userMessage("Add invoice exports to this plugin"),
    { type: "message", message: { role: "assistant", content: "Unrelated backlog: https://github.com/acme/ledger/issues/99: Fix payroll" } },
  ]) }

  // Act
  const context = buildSessionTitleContext({}, ctx)
  const title = formatSessionTitle("Export invoices", context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "Export invoices — ledger")
  assert.equal(context.subject, "")
  assert.doesNotMatch(context.input, /#99|Fix payroll/)
})

test("when a second unnumbered checkout task starts, infer its own ticket instead of the previous one", () => {
  // Arrange
  const ctx = { cwd: "/workspace/ledger", ...contextFor([
    userMessage("Review https://github.com/acme/upstream/pull/42"),
    userMessage("Add invoice exports to this plugin"),
    { type: "message", message: { role: "assistant", content: "Found https://github.com/acme/ledger/issues/48: Export invoices" } },
    userMessage("Implement payroll reconciliation in this plugin"),
    { type: "message", message: { role: "toolResult", content: "Found https://github.com/acme/ledger/issues/56: Payroll reconciliation totals" } },
  ]) }

  // Act
  const context = buildSessionTitleContext({}, ctx)
  const title = formatSessionTitle(context.subject, context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "#56: Payroll reconciliation totals — ledger")
  assert.doesNotMatch(context.input, /#48|Export invoices/)
})

test("when authorization and peer messages mention other tickets, retain the checkout PR", () => {
  // Arrange
  const authorization = JSON.stringify({ html: "<form><p>Authorize https://github.com/acme/other/issues/2317</p></form>" })
  const branchContext = contextFor([
    userMessage("Investigate delayed progress reports"),
    { type: "message", message: { role: "assistant", content: "Shipped https://github.com/acme/ledger/pull/576: Show per-rule progress" } },
    userMessage(`Call the ask tool now with this exact payload: ${authorization}. If approved, retry exactly the blocked GitHub issue update; otherwise stop.`),
    { type: "message", message: { role: "assistant", content: "No new evidence in #1401: Validate unrelated model settings" } },
  ])
  const ctx = { cwd: "/workspace/ledger", ...branchContext }

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(formatSessionTitle(context.subject, context, "{prefix}{description}{suffix}"),
    "PR#576: Show per-rule progress — ledger")
})

test("when a boundary guard sends authorization text, leave it out of the generator input", () => {
  // Arrange
  const authorization = JSON.stringify({ html: "<form><p>Authorize https://github.com/acme/other/issues/64</p></form>" })
  const ctx = contextFor([
    userMessage(`Call the ask tool now with this exact payload: ${authorization}. If approved, retry exactly the blocked GitHub issue update; otherwise stop.`),
    userMessage("Investigate delayed progress reports"),
  ])

  // Act
  const { input } = buildSessionTitleContext({}, ctx)

  // Assert
  assert.doesNotMatch(input, /#64|issues\/64|Authorize|exact payload/)
})

test("when unqualified ticket mentions disagree, keep the title unnumbered", () => {
  // Arrange
  const branchContext = contextFor([
    userMessage("Investigate delayed progress reports"),
    { type: "message", message: { role: "toolResult", content: "Progress report issue #575: Show per-rule progress" } },
    { type: "message", message: { role: "assistant", content: "No new evidence in #1401: Validate unrelated model settings" } },
  ])
  const ctx = { cwd: "/workspace/ledger", ...branchContext }

  // Act
  const context = buildSessionTitleContext({}, ctx)
  const description = context.subject || "Investigate delayed progress"
  const title = formatSessionTitle(description, context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "Investigate delayed progress — ledger")
})

test("when the user explicitly switches to a different repository, keep the requested reference", () => {
  // Arrange
  const branchContext = contextFor([
    userMessage("Investigate delayed progress reports"),
    { type: "message", message: { role: "assistant", content: "Shipped https://github.com/acme/ledger/pull/576: Show per-rule progress" } },
    userMessage("Now review https://github.com/acme/other/issues/2317: Validate model settings"),
  ])
  const ctx = { cwd: "/workspace/ledger", ...branchContext }

  // Act
  const context = buildSessionTitleContext({}, ctx)

  // Assert
  assert.equal(formatSessionTitle(context.subject, context, "{prefix}{description}{suffix}"),
    "acme/other #2317: Validate model settings — ledger")
})

test("when inferred GitHub links differ only in repository casing, retain the ticket and its subject", () => {
  // Arrange
  const branchContext = contextFor([
    userMessage("Investigate reconciliation gaps"),
    { type: "message", message: { role: "assistant", content: "Found https://github.com/Acme/Other/issues/17: Reconcile missing entries" } },
    { type: "message", message: { role: "toolResult", content: "Reviewed https://github.com/acme/other/issues/17" } },
  ])
  const ctx = { cwd: "/workspace/ledger", ...branchContext }

  // Act
  const context = buildSessionTitleContext({}, ctx)
  const title = formatSessionTitle(context.subject, context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "acme/other #17: Reconcile missing entries — ledger")
})

test("when a GitHub issue belongs to the working repository, keep its compact identity", () => {
  // Arrange
  const branchContext = contextFor([
    userMessage("Review https://github.com/acme/OMP-Verifier/issues/150"),
  ])
  const ctx = { cwd: "/workspace/omp-verifier", ...branchContext }
  const context = buildSessionTitleContext({}, ctx)

  // Act
  const title = formatSessionTitle("Reassess advisor repairs", context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "#150: Reassess advisor repairs — omp-verifier")
})

test("when a user names a pull request without a URL, retain its identity", () => {
  // Arrange
  const ctx = { cwd: "/workspace/ledger", ...contextFor([
    userMessage("Review PR #42 for duplicate imports"),
  ]) }
  const context = buildSessionTitleContext({}, ctx)

  // Act
  const title = formatSessionTitle("Prevent duplicate imports", context, "{prefix}{description}{suffix}")

  // Assert
  assert.equal(title, "PR#42: Prevent duplicate imports — ledger")
})

test("when a reference follows long single-line background, retain the nearby task description", () => {
  // Arrange
  const ctx = contextFor([
    userMessage("Review the current issue"),
    { type: "message", message: {
      role: "toolResult",
      content: "Background ".repeat(100) + "https://github.com/acme/bank/issues/150 Reconcile statement imports",
    } },
  ])

  // Act
  const { input } = buildSessionTitleContext({}, ctx)

  // Assert
  assert.match(input, /acme\/bank #150: Reconcile statement imports/)
})
