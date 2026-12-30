import assert from "node:assert/strict"
import { test } from "node:test"

import {
  createAccountingSession,
  createExtensionHarness,
} from "../support/retitle-harness.js"

test("when OMP writes a native auto title, restore the accepted title without generation", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  harness.handlers.get("session_start")({}, ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  await sessionManager.setSessionName("Native title", "auto", "omp-native-auto-title")

  // Assert
  assert.equal(sessionManager.getSessionName(), "Accounting task 1 — accounting")
  assert.equal(generations, 1)
})

test("when a request returns from an upstream review to checkout work, do not restore the review title", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const harness = createExtensionHarness(async () => "Add invoice exports")
  const ctx = harness.createContext(sessionManager)
  sessionManager.appendMessage({ role: "user", content: "Review https://github.com/acme/upstream/pull/42: Prevent duplicate uploads", timestamp: 1 })
  await harness.handlers.get("agent_end")({}, ctx)
  sessionManager.appendMessage({ role: "user", content: "Continue the review and check the upload tests", timestamp: 2 })
  await harness.handlers.get("agent_end")({}, ctx)
  await sessionManager.setSessionName("Native interim title", "auto", "replan")
  assert.equal(sessionManager.getSessionName(), "acme/upstream PR#42: Prevent duplicate uploads — accounting")

  // Act
  sessionManager.appendMessage({ role: "user", content: "Can you add invoice exports to this plugin? There should be an issue for it.", timestamp: 3 })
  await harness.handlers.get("session_compact")({
    compactionEntry: { summary: "Earlier review: https://github.com/acme/upstream/pull/42: Prevent duplicate uploads" },
  }, ctx)
  assert.equal(sessionManager.getSessionName(), "Add invoice exports — accounting")

  await sessionManager.setSessionName("Add CSV export for invoices", "auto", "replan")

  // Assert
  assert.equal(sessionManager.getSessionName(), "Add CSV export for invoices")

  await harness.commands.get("retitle").handler("", ctx)
  assert.equal(sessionManager.getSessionName(), "Add invoice exports — accounting")
})

test("when a manual title replaces an accepted auto title, skip title history scans on completed turns", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Generated task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  await sessionManager.setSessionName("User title", "user")
  sessionManager.appendMessage({ role: "user", content: "Now work on ACC-42", timestamp: 1 })
  const branch = sessionManager.getBranch()
  let historyReads = 0
  const readHistory = () => {
    historyReads++
    return branch
  }
  sessionManager.getBranch = readHistory
  sessionManager.getEntries = readHistory

  // Act
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(historyReads, 0)
  assert.equal(sessionManager.getSessionName(), "User title")
  assert.equal(generations, 1)
})

test("when the branch changes, do not restore a title cached for the prior branch", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const originalLeaf = sessionManager.getLeafId()
  const harness = createExtensionHarness(async () => "Accounting task")
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  sessionManager.appendMessage({ role: "user", content: "Change to a recipe blog", timestamp: 1 })
  await harness.handlers.get("session_branch")({}, ctx)
  sessionManager.branch(originalLeaf)
  await sessionManager.setSessionName("Native title", "auto", "omp-native-auto-title")

  // Assert
  assert.equal(sessionManager.getSessionName(), "Native title")
})

test("when the session changes, do not restore a title cached for another session", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const harness = createExtensionHarness(async () => "Accounting task")
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  await sessionManager.newSession()
  await harness.handlers.get("session_switch")({}, ctx)
  await sessionManager.setSessionName("Native title", "auto", "omp-native-auto-title")

  // Assert
  assert.equal(sessionManager.getSessionName(), "Native title")
})

test("when the user changes the task, do not restore the previously accepted title", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const harness = createExtensionHarness(async () => "Accounting task")
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)

  // Act
  sessionManager.appendMessage({ role: "user", content: "Switch to a recipe blog", timestamp: 1 })
  await sessionManager.setSessionName("Native title", "auto", "omp-native-auto-title")

  // Assert
  assert.equal(sessionManager.getSessionName(), "Native title")
})

test("when a native title write occurs during newer generation, keep its interim value until commit", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const generation = Promise.withResolvers()
  let calls = 0
  const harness = createExtensionHarness(() => {
    calls += 1
    return calls === 1 ? "Original task" : generation.promise
  })
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  const retitling = harness.commands.get("retitle").handler("", ctx)

  // Act
  await sessionManager.setSessionName("Native interim title", "auto", "omp-native-auto-title")

  // Assert
  assert.equal(sessionManager.getSessionName(), "Native interim title")

  // Finish the controlled request after proving the old title was not restored.
  generation.resolve("Updated task")
  await retitling
  assert.equal(sessionManager.getSessionName(), "Updated task — accounting")
  assert.equal(calls, 2)
})

test("when conversation progress defers an auto overwrite, repair at the same-task turn boundary", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  sessionManager.appendMessage({ role: "user", content: "Continue checking UUID creation", timestamp: 1 })
  await sessionManager.setSessionName("PARK: Keep UUIDs at group creation", "auto", "replan")

  // Act
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(sessionManager.getSessionName(), "Accounting task 1 — accounting")
  assert.equal(generations, 1)
  assert.equal(sessionManager.getEntries().at(-1).trigger, "omp-retitle:settled-repair")
})

test("when OMP overwrites an on-demand title in manual mode, restore it without inference", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: async () => "manual",
  })
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("session_start")({}, ctx)
  await harness.commands.get("retitle").handler("", ctx)
  sessionManager.appendMessage({ role: "user", content: "Continue checking the import", timestamp: 1 })
  await sessionManager.setSessionName("OMP's new title", "auto", "replan")

  // Act
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(sessionManager.getSessionName(), "Accounting task 1 — accounting")
  assert.equal(sessionManager.getEntries().at(-1).trigger, "omp-retitle:settled-repair")
  assert.equal(generations, 1)
})

test("when deferred repair is followed by a ticket change, commit the new task instead", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const harness = createExtensionHarness(async () => "Accounting import")
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  sessionManager.appendMessage({ role: "user", content: "ACC-43: Fix transaction matching", timestamp: 1 })
  await sessionManager.setSessionName("Native generic title", "auto", "replan")

  // Act
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  assert.equal(sessionManager.getSessionName(), "ACC-43: Fix transaction matching — accounting")
  assert.equal(sessionManager.getEntries().at(-1).trigger, "omp-retitle:task")
})
