import { createHash, randomUUID } from "node:crypto"
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { getAgentDir } from "@oh-my-pi/pi-utils"

import { isNativeTitleReason } from "./native-title-reason.js"
import { readIndexedUsage } from "./title-usage-ledger.js"
import { describeUsageByWriter } from "./title-usage-report.js"

const processLogName = `requests-${process.pid}-${randomUUID()}.jsonl`
const tokenFields = ["input", "output", "cacheRead", "cacheWrite", "totalTokens", "reasoningTokens"]
const costFields = ["input", "output", "cacheRead", "cacheWrite", "total"]
const reasons = new Set(["first-task", "task", "replan", "session_compact", "command"])
const outcomes = new Set(["updated", "unchanged", "declined", "fallback", "unavailable", "stale", "error"])
const staleReasons = new Set([
  "newer-request",
  "branch-changed",
  "session-changed",
  "session-shutdown",
  "conversation-advanced",
  "manual-title",
  "retitle-mode",
])
const stopReasons = new Set(["stop", "length", "toolUse", "error", "aborted"])
const visibleTextShapes = new Set(["present", "absent", "unknown"])
const nonTextBlockTypes = new Set(["thinking", "redactedThinking", "fallback", "toolCall"])
const failureKinds = new Set(["host-no-title", "generator-error", "timeout", "citation-only"])
const maxDiagnosticAttempts = 10
const dayMs = 86_400_000
const compactTokens = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 })
const exactTokenCount = new Intl.NumberFormat("en-US")

function defaultDirectory() {
  return join(getAgentDir(), "auto-retitle", "analytics")
}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

function numericFields(source, fields) {
  const result = {}
  for (const field of fields) {
    if (isNumber(source?.[field])) result[field] = source[field]
  }
  return result
}

function modelLabel(value) {
  if (typeof value !== "string" || !value.length || value.length > 256) return "unknown"
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code < 32 || code === 127) return "unknown"
  }
  return value
}

function classifyVisibleText(content) {
  if (!Array.isArray(content)) {
    return "unknown"
  }

  let shape = "absent"
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string") {
      if (/\S/.test(block.text)) {
        return "present"
      }
    } else if (!nonTextBlockTypes.has(block?.type)) {
      shape = "unknown"
    }
  }
  return shape
}

export function createTitleAnalytics({ sessionId, reason, version }, options = {}) {
  const requestId = randomUUID()
  let nativeReason
  let finished = false
  let warned = false

  function append(record) {
    try {
      const directory = options.directory ?? defaultDirectory()
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      appendFileSync(join(directory, processLogName), `${JSON.stringify({
        schema: 1, requestId, timestamp: new Date().toISOString(), ...record,
      })}\n`, { mode: 0o600 })
    } catch {
      if (!warned) {
        warned = true
        console.warn("omp-retitle analytics could not be saved; local usage reporting may be incomplete.")
      }
    }
  }

  const start = { type: "start", reason: reasons.has(reason) ? reason : "unknown" }
  if (typeof sessionId === "string" && sessionId) {
    start.sessionHash = createHash("sha256").update(sessionId).digest("hex")
  }
  if (typeof version === "string" && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) start.version = version
  append(start)

  return {
    requestId,
    onUsage(message) {
      if (message?.role !== "assistant") return
      const usage = numericFields(message.usage, tokenFields)
      const estimatedCost = numericFields(message.usage?.cost, costFields)
      append({
        type: "usage",
        provider: modelLabel(message.provider),
        model: modelLabel(message.model),
        stopReason: stopReasons.has(message.stopReason) ? message.stopReason : "unknown",
        visibleText: classifyVisibleText(message.content),
        usage,
        ...(Object.keys(estimatedCost).length ? { estimatedCost } : {}),
      })
    },
    onNativeReason(reason) {
      if (!finished && isNativeTitleReason(reason)) {
        nativeReason = reason
      }
    },
    finish({ status, modelRequested, elapsedMs, failureKind, staleReason }) {
      if (finished) return
      finished = true
      const record = {
        type: "finish",
        status: outcomes.has(status) ? status : "unknown",
        modelRequested: modelRequested === true,
        ...(failureKinds.has(failureKind) ? { failureKind } : {}),
        ...(failureKind === "host-no-title" && nativeReason ? { nativeReason } : {}),
        ...(isNumber(elapsedMs) ? { elapsedMs } : {}),
      }
      if (status === "stale" && staleReasons.has(staleReason)) {
        record.staleReason = staleReason
      }
      append(record)
    },
  }
}

// Treat disk records as untrusted: never echo arbitrary fields or parse failures.
function validRecord(record) {
  if (!record || record.schema !== 1 || typeof record.requestId !== "string" ||
      !/^[\da-f-]{36}$/.test(record.requestId) || typeof record.timestamp !== "string" ||
      !Number.isFinite(Date.parse(record.timestamp))) return false
  if (record.type === "start") return reasons.has(record.reason) || record.reason === "unknown"
  if (record.type === "finish") {
    return (outcomes.has(record.status) || record.status === "unknown") && typeof record.modelRequested === "boolean"
  }
  return record.type === "usage" && record.usage && typeof record.usage === "object"
}

function readRequests(directory, windowStart, windowEnd) {
  const requests = new Map()
  const issues = { malformed: 0, unreadable: 0, orphaned: 0 }
  const windowUsage = { attempts: 0, tokens: 0, missingTokens: 0, cost: 0, uncertainCost: 0 }
  let files
  try {
    files = readdirSync(directory).filter((file) => file.endsWith(".jsonl")).sort()
  } catch (error) {
    if (error.code !== "ENOENT") issues.unreadable++
    return { requests: [], issues, windowUsage }
  }

  for (const file of files) {
    let text
    try {
      text = readFileSync(join(directory, file), "utf8")
    } catch {
      issues.unreadable++
      continue
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue
      let record
      try {
        record = JSON.parse(line)
      } catch {
        issues.malformed++
        continue
      }
      if (!validRecord(record)) {
        issues.malformed++
        continue
      }
      // The indexed OMP denominator counts attempts by timestamp, not their request's start.
      if (record.type === "usage") {
        const timestamp = Date.parse(record.timestamp)
        if (timestamp >= windowStart && timestamp < windowEnd) {
          windowUsage.attempts++
          if (isNumber(record.usage.totalTokens)) windowUsage.tokens += record.usage.totalTokens
          else windowUsage.missingTokens++
          const cost = record.estimatedCost?.total
          if (isNumber(cost) && cost > 0) windowUsage.cost += cost
          else windowUsage.uncertainCost++
        }
      }

      let request = requests.get(record.requestId)
      // A null entry remembers an excluded start, including for retries in later files.
      if (request === null) continue
      if (record.type === "start" && !request?.start) {
        const timestamp = Date.parse(record.timestamp)
        if (timestamp < windowStart || timestamp >= windowEnd) {
          requests.set(record.requestId, null)
          continue
        }
      }

      if (!request) {
        request = { usage: [] }
        requests.set(record.requestId, request)
      }
      if (record.type === "start") request.start ??= record
      if (record.type === "finish") request.finish ??= record
      if (record.type === "usage") {
        request.usage.push({
          provider: modelLabel(record.provider),
          model: modelLabel(record.model),
          stopReason: stopReasons.has(record.stopReason) ? record.stopReason : "unknown",
          visibleText: visibleTextShapes.has(record.visibleText) ? record.visibleText : "unknown",
          usage: numericFields(record.usage, tokenFields),
        })
      }
    }
  }
  const inWindow = []
  for (const request of requests.values()) {
    if (request === null) continue
    if (request.start) inWindow.push(request)
    else issues.orphaned++
  }
  return { requests: inWindow, issues, windowUsage }
}

function countLabel(count, singular, plural = `${singular}s`) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? singular : plural}`
}

function describeTokens(attempts, field, formatTokenCount) {
  const values = attempts.map((attempt) => attempt.usage[field]).filter(isNumber)
  if (!values.length) return "not reported"
  const total = formatTokenCount(values.reduce((sum, value) => sum + value, 0))
  return values.length === attempts.length ? total : `${total} reported (${values.length}/${attempts.length} calls)`
}

function describeOutcomes(requests) {
  const labels = {
    updated: "updated", unchanged: "unchanged", declined: "declined", fallback: "fallback",
    unavailable: "unavailable", stale: "superseded", error: "failed",
    incomplete: "unfinished", unknown: "unknown",
  }
  const counts = new Map()
  for (const request of requests) {
    const label = labels[request.finish?.status ?? "incomplete"] ?? "unknown"
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts].map(([label, count]) => `${count} ${label}`).join(" · ")
}

function describeSupersededGuards(requests) {
  const counts = new Map()
  for (const { finish } of requests) {
    if (finish?.status !== "stale") continue

    const { staleReason } = finish
    const guard = staleReasons.has(staleReason) ? staleReason : "not recorded"
    counts.set(guard, (counts.get(guard) ?? 0) + 1)
  }
  if (!counts.size) {
    return []
  }

  const summary = [...counts].map(([guard, count]) => `${count} ${guard}`).join(" · ")
  return [`Superseded guards: ${summary}`]
}

function describeModels(attempts, formatTokenCount) {
  const models = new Map()
  for (const attempt of attempts) {
    const label = `${attempt.provider} / ${attempt.model}`
    if (!models.has(label)) models.set(label, [])
    models.get(label).push(attempt)
  }
  if (!models.size) return ["Model: not reported"]
  if (models.size === 1) return [`Model: ${models.keys().next().value}`]
  return ["Models:", ...[...models].sort(([a], [b]) => a.localeCompare(b)).map(([label, usage]) =>
    `  ${label}: ${countLabel(usage.length, "call")} · tokens: ${describeTokens(usage, "totalTokens", formatTokenCount)}`,
  )]
}

function describeWarnings(requests, issues) {
  const lines = []
  const missing = requests.filter((request) => request.finish?.modelRequested && !request.usage.length).length
  const unfinished = requests.filter((request) => !request.finish).length
  if (missing) lines.push(`Usage unavailable for ${countLabel(missing, "completed model request")}; token totals may be incomplete.`)
  if (unfinished) lines.push(`${countLabel(unfinished, "request")} unfinished; usage may be incomplete.`)
  const warnings = []
  if (issues.malformed) warnings.push(`${countLabel(issues.malformed, "invalid record")} skipped`)
  if (issues.unreadable) warnings.push(`${countLabel(issues.unreadable, "unreadable file or directory", "unreadable files or directories")}`)
  if (issues.orphaned) warnings.push(`${countLabel(issues.orphaned, "request")} without a start record`)
  if (warnings.length) lines.push(`Storage warning: ${warnings.join("; ")}. Totals may be incomplete.`)
  return lines
}

function describeHostNoTitle(requests) {
  let latest
  let latestTimestamp = -Infinity
  for (const request of requests) {
    if (request.finish?.failureKind !== "host-no-title") continue

    const timestamp = Date.parse(request.start.timestamp)
    if (timestamp >= latestTimestamp) {
      latest = request
      latestTimestamp = timestamp
    }
  }
  if (!latest) {
    return ["Host no-title diagnostics: no matching request recorded in this period."]
  }

  const timestamp = new Date(latestTimestamp).toISOString()
  const lines = [`Latest host no-title request: ${timestamp} · ${latest.start.requestId}`]
  if (!latest.usage.length) {
    lines.push("  Attempts: none reported.")
  }

  const shown = Math.min(latest.usage.length, maxDiagnosticAttempts)
  for (let index = 0; index < shown; index++) {
    const attempt = latest.usage[index]
    lines.push(
      `  Attempt ${index + 1}: ${attempt.provider} / ${attempt.model} · stop reason: ${attempt.stopReason} · visible text: ${attempt.visibleText}`,
    )
  }
  const omitted = latest.usage.length - shown
  if (omitted) {
    lines.push(`  ${countLabel(omitted, "additional attempt")} not shown.`)
  }

  const nativeReason = latest.finish.nativeReason
  if (isNativeTitleReason(nativeReason)) {
    lines.push(`  Native rejection reason: ${nativeReason}.`)
  } else {
    lines.push("  Native rejection reason: not reported.")
  }
  return lines
}

export function describeTitleAnalytics({ days = 7, directory, ledger, exactTokens = false } = {}) {
  if (!Number.isInteger(days) || days < 1) {
    return "omp-retitle analytics: days must be a positive integer."
  }
  const today = new Date().toISOString().slice(0, 10)
  const end = Date.parse(today) + dayMs
  const start = end - days * dayMs
  if (!Number.isFinite(new Date(start).getTime())) {
    return "omp-retitle analytics: requested UTC date range is out of bounds."
  }
  let data
  try {
    data = readRequests(directory ?? defaultDirectory(), start, end)
  } catch {
    return "omp-retitle analytics unavailable: local storage could not be read."
  }
  const { requests } = data
  const formatTokenCount = exactTokens ? exactTokenCount.format : compactTokens.format
  const indexedUsage = readIndexedUsage(start, end, ledger)
  const writerLines = describeUsageByWriter(data.windowUsage, indexedUsage, formatTokenCount)
  const lines = [`Title analytics — last ${countLabel(days, "day")} (UTC)`]
  if (!requests.length) {
    lines.push(
      "No Retitle requests started in this period.",
      ...writerLines,
      ...describeHostNoTitle(requests),
      "Estimates are not bills or subscription quota.",
      ...describeWarnings(requests, data.issues),
    )
    return lines.join("\n")
  }
  const attempts = requests.flatMap((request) => request.usage)
  const sessions = new Set(requests.map((request) => request.start.sessionHash).filter((hash) => typeof hash === "string" && /^[\da-f]{64}$/.test(hash)))
  const latencies = requests.map((request) => request.finish?.elapsedMs).filter(isNumber)
  lines.push(
    `${countLabel(requests.length, "request")} across ${countLabel(sessions.size, "session")}`,
    `Titles: ${describeOutcomes(requests)}`,
    ...describeSupersededGuards(requests),
    `Model calls: ${attempts.length} reported (including retries)`,
    `Tokens: ${describeTokens(attempts, "totalTokens", formatTokenCount)} total · ${describeTokens(attempts, "input", formatTokenCount)} input · ${describeTokens(attempts, "output", formatTokenCount)} output`,
  )
  if (latencies.length) {
    const mean = latencies.reduce((sum, value) => sum + value, 0) / latencies.length
    const max = latencies.reduce((longest, value) => Math.max(longest, value), 0)
    const coverage = latencies.length === requests.length ? "" : ` (${latencies.length}/${requests.length} requests)`
    lines.push(`Time: ${(mean / 1000).toFixed(2)} s average · ${(max / 1000).toFixed(2)} s slowest${coverage}`)
  }
  lines.push(
    ...describeModels(attempts, formatTokenCount),
    ...writerLines,
    ...describeWarnings(requests, data.issues),
    ...describeHostNoTitle(requests),
  )
  lines.push("Recorded locally. Estimates are not bills and token shares do not measure subscription quota.")
  return lines.join("\n")
}
