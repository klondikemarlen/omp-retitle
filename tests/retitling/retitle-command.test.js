import assert from "node:assert/strict"
import { test } from "node:test"

import {
  createAccountingSession,
  createExtensionHarness,
} from "../support/retitle-harness.js"

test("when status inspects a deferred overwrite, show an overview and keep repair evidence in details", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`)
  const ctx = harness.createContext(sessionManager)
  await harness.handlers.get("agent_end")({}, ctx)
  sessionManager.appendMessage({
    role: "user",
    content: "Continue checking the task",
    timestamp: 1,
  })
  await sessionManager.setSessionName("Native generic title", "auto", "native:replan")
  const entries = sessionManager.getEntries().slice()
  const command = harness.commands.get("retitle")

  // Act
  await command.handler("status", ctx)
  await command.handler("status details", ctx)

  // Assert
  const [[overview], [details]] = harness.notifications
  assert.deepEqual(sessionManager.getEntries(), entries)
  assert.equal(sessionManager.getSessionName(), "Native generic title")
  assert.equal(generations, 1)
  assert.match(overview, /Native generic title/)
  assert.match(overview, /retitle mode: automatic/i)
  assert.match(overview, /\/retitle status details\b/)
  assert.doesNotMatch(overview, /\b(?:pid|process)\s*[:#]?\s*\d/i)
  assert.doesNotMatch(overview, /file:\/\/|\/workspace\/accounting|default test prompt/i)
  assert.doesNotMatch(overview, /recent title writes|omp-retitle:first-task/i)
  assert.match(details, /conversation advanced/i)
  assert.match(details, /native:replan/)
  assert.match(details, /OMP's native generator/i)
  assert.match(details, /TINY role.*\/models/i)
  assert.match(details, /does not imply local inference/i)
  assert.match(details, /measured title usage: \/retitle analytics/i)
})

test("when status inspects a manual title, report protected ownership without generation", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  await sessionManager.setSessionName("My chosen title", "user")
  const harness = createExtensionHarness(() => assert.fail("Status must not generate a title"))
  const ctx = harness.createContext(sessionManager)
  harness.handlers.get("session_start")({}, ctx)
  const entries = sessionManager.getEntries().slice()
  const command = harness.commands.get("retitle")

  // Act
  await command.handler("status", ctx)
  await command.handler("status details", ctx)

  // Assert
  const [[overview], [details]] = harness.notifications
  assert.equal(sessionManager.getSessionName(), "My chosen title")
  assert.equal(sessionManager.titleSource, "user")
  assert.deepEqual(sessionManager.getEntries(), entries)
  assert.match(overview, /My chosen title/)
  assert.match(overview, /\bmanual\b/i)
  assert.match(details, /manual title ownership/i)
})

test("when a retitle argument is unknown, report usage without renaming", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  const harness = createExtensionHarness(() => assert.fail("Unknown actions must not generate"))
  const ctx = harness.createContext(sessionManager)
  const entries = sessionManager.getEntries().slice()
  const command = harness.commands.get("retitle")

  // Act
  await command.handler("stats", ctx)
  await command.handler("status extra", ctx)
  await command.handler("mode manual extra", ctx)

  // Assert
  const [[unknownAction], [unknownStatusArgument], [unknownModeArgument]] = harness.notifications
  assert.deepEqual(sessionManager.getEntries(), entries)
  assert.match(unknownAction, /usage: \/retitle\b/i)
  assert.match(unknownStatusArgument, /\busage: \/retitle\b.*\bdetails\b/i)
  assert.match(unknownModeArgument, /\busage: \/retitle\b.*\bmode\b/i)
})

test("when the title prompt cannot load, keep the failing path in details", async () => {
  // Arrange
  const harness = createExtensionHarness(undefined, () => {
    throw new Error("Invalid format in /private/project/.omp/TITLE_SYSTEM.md")
  })
  const ctx = harness.createContext(createAccountingSession())
  const command = harness.commands.get("retitle")

  // Act
  await command.handler("status", ctx)
  await command.handler("status details", ctx)

  // Assert
  const [[overview], [details]] = harness.notifications
  assert.match(overview, /prompt unavailable/i)
  assert.doesNotMatch(overview, /\/private\/project/)
  assert.match(details, /Invalid format in \/private\/project\/\.omp\/TITLE_SYSTEM\.md/)
})

test("when a setting changes elsewhere, /retitle mode refreshes the effective mode without retitling", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let savedMode = "automatic"
  let modeReads = 0
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: async () => {
      modeReads++
      return savedMode
    },
  })
  const ctx = harness.createContext(sessionManager)
  const command = harness.commands.get("retitle")
  const agentEnd = harness.handlers.get("agent_end")
  await harness.handlers.get("session_start")({}, ctx)
  const entries = sessionManager.getEntries().slice()

  // Act
  savedMode = "manual"
  await command.handler("status", ctx)
  await command.handler("mode", ctx)
  await agentEnd({}, ctx)
  await agentEnd({}, ctx)
  await command.handler("status", ctx)

  // Assert
  const [[initialStatus], [refreshedMode], [newStatus]] = harness.notifications
  assert.match(initialStatus, /retitle mode: automatic/i)
  assert.match(refreshedMode, /retitle mode: manual/i)
  assert.match(newStatus, /retitle mode: manual/i)
  assert.equal(modeReads, 2)
  assert.equal(generations, 0)
  assert.deepEqual(sessionManager.getEntries(), entries)
})

test("when a project override masks a mode write, report and use the effective project mode", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: async () => "manual",
    setRetitleMode: async () => "manual",
  })
  const ctx = harness.createContext(sessionManager)
  const command = harness.commands.get("retitle")

  // Act
  await command.handler("mode automatic", ctx)
  await harness.handlers.get("agent_end")({}, ctx)

  // Assert
  const [[notice, severity]] = harness.notifications
  assert.equal(severity, "warning")
  assert.match(notice, /retitle mode: manual/i)
  assert.match(notice, /saved automatic.*project override/i)
  assert.equal(generations, 0)
  assert.equal(sessionManager.getSessionName(), undefined)
})

test("when mode cannot be read, pause background generation but leave diagnostics and on-demand titles available", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    readRetitleMode: async () => {
      throw new Error("Cannot read OMP settings")
    },
  })
  const ctx = harness.createContext(sessionManager)
  const command = harness.commands.get("retitle")
  const entries = sessionManager.getEntries().slice()

  // Act
  await harness.handlers.get("agent_end")({}, ctx)
  await command.handler("status", ctx)
  await command.handler("status details", ctx)
  await command.handler("mode", ctx)
  const entriesBeforeExplicitRefresh = sessionManager.getEntries().slice()
  await command.handler("", ctx)

  // Assert
  const [[overview], [details], [warning, severity]] = harness.notifications
  assert.match(overview, /mode: unavailable.*automatic retitling paused/i)
  assert.match(details, /Cannot read OMP settings/)
  assert.match(warning, /could not read retitle mode/i)
  assert.equal(severity, "warning")
  assert.deepEqual(entriesBeforeExplicitRefresh, entries)
  assert.equal(generations, 1)
  assert.equal(sessionManager.getSessionName(), "Accounting task 1 — accounting")
})

test("when mode write readback fails, do not reuse a cached automatic setting", async () => {
  // Arrange
  const sessionManager = createAccountingSession()
  let generations = 0
  const harness = createExtensionHarness(async () => `Accounting task ${++generations}`, undefined, {
    setRetitleMode: async () => {
      throw new Error("Cannot read effective setting after write")
    },
  })
  const ctx = harness.createContext(sessionManager)
  const command = harness.commands.get("retitle")
  await harness.handlers.get("session_start")({}, ctx)

  // Act
  await command.handler("mode manual", ctx)
  await harness.handlers.get("agent_end")({}, ctx)
  await command.handler("status", ctx)

  // Assert
  const [[warning, severity], [status]] = harness.notifications
  assert.match(warning, /could not set retitle mode/i)
  assert.equal(severity, "warning")
  assert.match(status, /mode: unavailable.*automatic retitling paused/i)
  assert.equal(generations, 0)
  assert.equal(sessionManager.getSessionName(), undefined)
})

test("when completing retitle arguments, offer real options and nested details", () => {
  // Arrange
  const harness = createExtensionHarness()
  const complete = harness.commands.get("retitle").getArgumentCompletions

  // Act
  const empty = complete("")
  const whitespace = complete(" ")
  const partialStatus = complete("sta")
  const afterStatus = complete("status ")
  const partialDetail = complete("status det")
  const analyticsDetail = complete("analytics det")
  const unsupported = complete("status extra")

  // Assert
  assert.deepEqual(empty.map(({ value }) => value), ["status", "analytics", "mode"])
  assert.deepEqual(whitespace.map(({ value }) => value), ["status", "analytics", "mode"])
  assert.deepEqual(partialStatus.map(({ value }) => value), ["status"])
  assert.deepEqual(afterStatus.map(({ value }) => value), ["status details"])
  assert.deepEqual(partialDetail.map(({ value }) => value), ["status details"])
  assert.deepEqual(analyticsDetail.map(({ value }) => value), ["analytics details"])
  assert.equal(unsupported, null)
})

test("when completing mode arguments, offer manual and automatic only in the mode value position", () => {
  // Arrange
  const harness = createExtensionHarness()
  const complete = harness.commands.get("retitle").getArgumentCompletions

  // Act
  const mode = complete("mo")
  const choices = complete("mode ")
  const manual = complete("mode m")
  const unsupported = complete("mode manual ")

  // Assert
  assert.deepEqual(mode.map(({ value }) => value), ["mode"])
  assert.deepEqual(choices.map(({ value }) => value), ["mode manual", "mode automatic"])
  assert.deepEqual(manual.map(({ value }) => value), ["mode manual"])
  assert.equal(unsupported, null)
})
