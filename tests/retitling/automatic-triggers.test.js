import assert from "node:assert/strict"
import { test } from "node:test"

import {
  createAccountingSession,
  createExtensionHarness,
} from "../support/retitle-harness.js"

test("when the first agent run completes, title once and skip unchanged followups", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`)
  const ctx = harness.createContext(sessionManager)

  // Act
  await harness.handlers.get("agent_end")({}, ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(generations, 1)
  assert.equal(sessionManager.getSessionName(), "Accounting task 1 — accounting")
})

test("when an OMP worker completes or compacts, only an explicit command can retitle it", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  sessionManager.appendSessionInit({ systemPrompt: "", task: "Build accounting import", tools: [] })
  let titleModelCalls = 0
  const harness = createExtensionHarness(async () => {
    titleModelCalls++
    return "Import account balances"
  })
  const context = harness.createContext(sessionManager)
  const firstKeptEntryId = sessionManager.getLeafId()
  const compactionId = sessionManager.appendCompaction("Continue importing balances", undefined, firstKeptEntryId, 400)

  // Act
  await harness.handlers.get("agent_end")({}, context)
  await harness.handlers.get("session_compact")({ compactionEntry: sessionManager.getEntry(compactionId) }, context)
  const automaticCalls = titleModelCalls
  const automaticTitle = sessionManager.getSessionName()
  await harness.commands.get("retitle").handler("", context)

  // Assert
  assert.equal(automaticCalls, 0)
  assert.equal(automaticTitle, undefined)
  assert.equal(titleModelCalls, 1)
  assert.equal(sessionManager.getSessionName(), "Import account balances — accounting")
})

test("when manual mode pauses background retitling, on-demand titles work and automatic mode resumes at compaction", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let savedMode = "manual"
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: async () => savedMode,
    setRetitleMode: async (_cwd, mode) => {
      savedMode = mode
      return savedMode
    },
  })
  const ctx = harness.createContext(sessionManager)
  const agentEnd = harness.handlers.get("agent_end")
  const compact = harness.handlers.get("session_compact")
  const command = harness.commands.get("retitle")
  await harness.handlers.get("session_start")({}, ctx)

  // Act
  await agentEnd({}, ctx)
  sessionManager.appendMessage({ role: "user", content: "Now work on #42", timestamp: 1 })
  const manualCompactionId = sessionManager.appendCompaction("Investigate issue #42", undefined, sessionManager.getLeafId(), 400)
  await compact({ compactionEntry: sessionManager.getEntry(manualCompactionId) }, ctx)
  await agentEnd({}, ctx)
  const titleBeforeRequest = sessionManager.getSessionName()

  await command.handler("", ctx)
  sessionManager.appendMessage({ role: "user", content: "Now work on #43", timestamp: 2 })
  const reenableCompactionId = sessionManager.appendCompaction("Investigate issue #43", undefined, sessionManager.getLeafId(), 400)
  const reenableCompaction = { compactionEntry: sessionManager.getEntry(reenableCompactionId) }
  await agentEnd({}, ctx)
  await compact(reenableCompaction, ctx)
  const titleWhileManual = sessionManager.getSessionName()

  await command.handler("mode automatic", ctx)
  await compact(reenableCompaction, ctx)
  await agentEnd({}, ctx)

  // Assert
  assert.equal(titleBeforeRequest, undefined)
  assert.equal(titleWhileManual, "#42: Accounting task 1 — accounting")
  assert.equal(sessionManager.getSessionName(), "#43: Accounting task 2 — accounting")
  assert.equal(generations, 2)
  const titleChanges = sessionManager.getEntries().filter((entry) => entry.type === "title_change")
  assert.deepEqual(titleChanges.map((entry) => entry.trigger), [
    "omp-retitle:command",
    "omp-retitle:session_compact",
  ])
})

test("when automatic inference finishes before a manual mode write returns, discard the outstanding title", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  await sessionManager.setSessionName("Native title", "auto", "omp-native-auto-title")
  const started = Promise.withResolvers()
  const generation = Promise.withResolvers()
  const effectiveMode = Promise.withResolvers()
  const harness = createExtensionHarness((_input, _ctx, _pi, _policy, signal) => {
    started.resolve(signal)
    return generation.promise
  }, undefined, {
    setRetitleMode: () => effectiveMode.promise,
  })
  const ctx = harness.createContext(sessionManager)
  const pending = harness.handlers.get("agent_end")({}, ctx)
  const signal = await started.promise
  const entries = sessionManager.getEntries().slice()

  // Act
  const switchMode = harness.commands.get("retitle").handler("mode manual", ctx)
  const wasAborted = signal.aborted
  generation.resolve("Late replacement")
  await pending
  const titleDuringReadback = sessionManager.getSessionName()
  effectiveMode.resolve("manual")
  await switchMode

  // Assert
  assert.equal(wasAborted, true)
  assert.equal(titleDuringReadback, "Native title")
  assert.deepEqual(sessionManager.getEntries(), entries)
})

test("when switching to manual mode during an on-demand refresh, let the requested title finish", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const started = Promise.withResolvers()
  const generation = Promise.withResolvers()
  const harness = createExtensionHarness(() => {
    started.resolve()
    return generation.promise
  }, undefined, {
    setRetitleMode: async () => "manual",
  })
  const ctx = harness.createContext(sessionManager)
  const command = harness.commands.get("retitle")
  const pending = command.handler("", ctx)
  await started.promise

  // Act
  await command.handler("mode manual", ctx)
  generation.resolve("Requested accounting title")
  await pending

  // Assert
  assert.equal(sessionManager.getSessionName(), "Requested accounting title — accounting")
})

test("when the session shuts down during its mode read, release the completed turn without starting inference", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const mode = Promise.withResolvers()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: () => mode.promise,
  })
  const ctx = harness.createContext(sessionManager)
  const entries = sessionManager.getEntries().slice()
  const completed = harness.handlers.get("agent_end")({}, ctx)

  // Act
  harness.handlers.get("session_shutdown")({}, ctx)
  mode.resolve("automatic")
  await completed

  // Assert
  assert.equal(generations, 0)
  assert.deepEqual(sessionManager.getEntries(), entries)
})

test("when mode changes while startup is reading, the completed turn uses the newer setting", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const initialMode = Promise.withResolvers()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: () => initialMode.promise,
    setRetitleMode: async () => "manual",
  })
  const ctx = harness.createContext(sessionManager)
  const startup = harness.handlers.get("session_start")({}, ctx)
  const completed = harness.handlers.get("agent_end")({}, ctx)
  const entries = sessionManager.getEntries().slice()

  // Act
  const switchMode = harness.commands.get("retitle").handler("mode manual", ctx)
  initialMode.resolve("automatic")
  await Promise.all([startup, completed, switchMode])

  // Assert
  assert.equal(generations, 0)
  assert.deepEqual(sessionManager.getEntries(), entries)
  assert.match(harness.notifications.at(-1)[0], /retitle mode: manual/i)
})

test("when the active ticket changes, retitle on the next completed agent run", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Ticket task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  sessionManager.appendMessage({ role: "user", content: "Now work on #42", timestamp: 1 })
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(generations, 2)
  assert.match(sessionManager.getSessionName(), /#42/)
})

test("when todo init replans the same task, keep the accepted title without another model call", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Plan task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  harness.handlers.get("tool_result")?.({
    toolName: "todo",
    isError: false,
    details: { op: "init" },
  }, ctx)
  await harness.handlers.get("agent_end")({}, ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(generations, 1)
  assert.equal(sessionManager.getSessionName(), "Plan task 1 — accounting")
})

test("when compaction keeps the known task, skip generation and keep explicit refreshes", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  const compactionId = sessionManager.appendCompaction("Continue the accounting import", undefined, sessionManager.getLeafId(), 400)
  const compactionEntry = sessionManager.getEntry(compactionId)
  const entriesBeforeCompaction = sessionManager.getEntries().slice()

  // Act
  await harness.handlers.get("session_compact")({
    compactionEntry,
  }, ctx)
  const entriesAfterCompaction = sessionManager.getEntries().slice()
  const generationsAfterCompaction = generations
  await harness.handlers.get("agent_end")({}, ctx)
  await harness.commands.get("retitle").handler("", ctx)

  // Assert
  assert.equal(generationsAfterCompaction, 1)
  assert.deepEqual(entriesAfterCompaction, entriesBeforeCompaction)
  assert.equal(generations, 2)
  const titleChanges = sessionManager.getEntries().filter((entry) => entry.type === "title_change")
  assert.deepEqual(titleChanges.map((entry) => entry.trigger), [
    "omp-retitle:first-task",
    "omp-retitle:command",
  ])
})

test("when compaction reveals a changed task before agent end, title it once", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  sessionManager.appendMessage({
    role: "user",
    content: "Now work on #42",
    timestamp: 1,
  })
  const compactionId = sessionManager.appendCompaction("Investigate issue #42", undefined, sessionManager.getLeafId(), 400)
  const compactionEntry = sessionManager.getEntry(compactionId)

  // Act
  await harness.handlers.get("session_compact")({
    compactionEntry,
  }, ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(generations, 2)
  assert.equal(sessionManager.getSessionName(), "#42: Accounting task 2 — accounting")
  const titleChanges = sessionManager.getEntries().filter((entry) => entry.type === "title_change")
  assert.equal(titleChanges.at(-1).trigger, "omp-retitle:session_compact")
})

test("when compaction is the first trigger, a repeated event leaves its pending title eligible to commit", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  await sessionManager.setSessionName("Saved auto title", "auto", "omp-native-auto-title")
  const compactionId = sessionManager.appendCompaction("Continue the accounting import", undefined, sessionManager.getLeafId(), 400)
  const compactionEntry = sessionManager.getEntry(compactionId)
  const generation = Promise.withResolvers()
  let generations = 0
  const harness = createExtensionHarness(() => {
    generations += 1
    return generation.promise
  })
  const ctx = harness.createContext(sessionManager)
  const compact = harness.handlers.get("session_compact")
  const event = {
    compactionEntry,
  }

  // Act
  const pending = compact(event, ctx)
  const repeated = compact(event, ctx)
  generation.resolve("Accounting import")
  await Promise.all([pending, repeated])
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(generations, 1)
  assert.equal(sessionManager.getSessionName(), "Accounting import — accounting")
  const titleChanges = sessionManager.getEntries().filter((entry) => entry.type === "title_change")
  assert.equal(titleChanges.at(-1).trigger, "omp-retitle:session_compact")
})

test("when a changed-task compact request fails, do not restore the old task and retry at agent end", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const descriptions = ["Accounting import", null, "Reconcile bank statements"]
  let generations = 0
  const harness = createExtensionHarness(async () => descriptions[generations++])
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  sessionManager.appendMessage({
    role: "user",
    content: "Now work on #42",
    timestamp: 1,
  })
  const compactionId = sessionManager.appendCompaction("Investigate issue #42", undefined, sessionManager.getLeafId(), 400)
  const compactionEntry = sessionManager.getEntry(compactionId)

  // Act
  await harness.handlers.get("session_compact")({
    compactionEntry,
  }, ctx)
  await sessionManager.setSessionName("Native ticket title", "auto", "omp-native-auto-title")
  const titleBeforeRetry = sessionManager.getSessionName()
  await harness.handlers.get("session_compact")({
    compactionEntry,
  }, ctx)
  await harness.handlers.get("agent_end")({}, ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(titleBeforeRetry, "Native ticket title")
  assert.equal(generations, 3)
  assert.equal(sessionManager.getSessionName(), "#42: Reconcile bank statements — accounting")
  const titleChanges = sessionManager.getEntries().filter((entry) => entry.type === "title_change")
  assert.deepEqual(titleChanges.map((entry) => entry.trigger), [
    "omp-retitle:first-task",
    "omp-native-auto-title",
    "omp-retitle:first-task",
  ])
})

test("when a ticket supplies a subject, retain it across followups without a model call", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  sessionManager.appendMessage({ role: "user", content: "ACC-43: Fix transaction matching. Acknowledge with ready.", timestamp: 1 })
  let generations = 0
  const harness = createExtensionHarness(async () => {
    generations += 1
    return "Generated replacement"
  })
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  sessionManager.appendMessage({ role: "user", content: "For ACC-43, initialize the investigation plan", timestamp: 2 })
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(sessionManager.getSessionName(), "ACC-43: Fix transaction matching — accounting")
  assert.equal(generations, 0)
})

test("when the active ticket changes, do not reuse another ticket's explicit subject", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  sessionManager.appendMessage({ role: "user", content: "ACC-42: Fix bank imports", timestamp: 1 })
  const harness = createExtensionHarness(async () => "Explain transaction isolation")
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  sessionManager.appendMessage({ role: "user", content: "Now work on ACC-43", timestamp: 2 })
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(sessionManager.getSessionName(), "ACC-43: Explain transaction isolation — accounting")
})

test("when a ticket generation fails, retry at the next completed turn and then stop", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  sessionManager.appendMessage({ role: "user", content: "Work on ACC-42", timestamp: 1 })
  let attempts = 0
  const harness = createExtensionHarness(async () => ++attempts === 1 ? null : "Reconcile bank statements")
  const ctx = harness.createContext(sessionManager)

  // Act
  await harness.handlers.get("agent_end")({}, ctx)
  await harness.handlers.get("agent_end")({}, ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(sessionManager.getSessionName(), "ACC-42: Reconcile bank statements — accounting")
  assert.equal(attempts, 2)
})

test("when shutdown interrupts generation, release the wait and preserve title history", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const started = Promise.withResolvers()
  const generation = Promise.withResolvers()
  const harness = createExtensionHarness(() => {
    started.resolve()
    return generation.promise
  })
  const ctx = harness.createContext(sessionManager)
  const pending = harness.handlers.get("agent_end")({}, ctx)
  await started.promise
  const entries = sessionManager.getEntries().slice()

  // Act
  harness.handlers.get("session_shutdown")({}, ctx)
  await pending
  generation.resolve("Obsolete task")
  await generation.promise

  // Assert
  assert.deepEqual(sessionManager.getEntries(), entries)
})
