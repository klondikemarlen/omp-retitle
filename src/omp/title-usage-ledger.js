import { sep } from "node:path"

import * as omp from "@oh-my-pi/pi-utils"
import { Database } from "bun:sqlite"

const nativeWriters = [
  ["title", "Native titles"],
  ["title-fork", "Native forked titles"],
  ["task-label", "Native task labels"],
]
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 })
const tokenShare = new Intl.NumberFormat("en-US", { style: "percent", maximumSignificantDigits: 3 })

function readIndexedUsage(start, end, ledger) {
  const databasePath = ledger?.databasePath ?? omp.getStatsDbPath?.()
  const sessionsDirectory = ledger?.sessionsDirectory ?? omp.getSessionsDir?.()
  if (!databasePath || !sessionsDirectory) return null

  const prefix = sessionsDirectory.endsWith(sep) ? sessionsDirectory : sessionsDirectory + sep
  let database
  try {
    database = new Database(databasePath, { readonly: true })
    return database.query(`
      SELECT CASE WHEN purpose IN ('title', 'title-fork', 'task-label') THEN purpose ELSE 'other' END AS writer,
        count(*) AS attempts, sum(total_tokens) AS tokens, sum(cost_total) AS cost,
        sum(CASE WHEN cost_total <= 0 OR cost_unpriced <> 0 THEN 1 ELSE 0 END) AS uncertainCost,
        max(timestamp) AS latest
      FROM messages
      WHERE timestamp >= $start AND timestamp < $end
        AND substr(session_file, 1, length($prefix)) = $prefix
      GROUP BY writer
    `).all({ $start: start, $end: end, $prefix: prefix })
  } catch {
    // OMP owns the optional index and its schema. Never create, migrate or sync it here.
    return null
  } finally {
    database?.close()
  }
}

export function describeUsageByWriter(start, end, retitle, ledger) {
  const indexed = readIndexedUsage(start, end, ledger)
  const lines = ["Usage by writer (attempt time; reported tokens and estimated USD):"]
  if (!indexed?.length) {
    lines.push(describeWriter("Retitle", retitle),
      "OMP usage share unavailable: no readable indexed profile usage in this window. Run omp stats --summary to refresh the index.")
    return lines
  }

  const total = indexed.reduce((tokens, row) => tokens + row.tokens, retitle.tokens)
  const latest = Math.max(...indexed.map((row) => row.latest))
  const byWriter = new Map(indexed.map((row) => [row.writer, row]))
  lines.push(describeWriter("Retitle", retitle, total))
  for (const [writer, label] of nativeWriters) {
    const row = byWriter.get(writer)
    lines.push(row ? describeWriter(label, row, total) : `  ${label}: no indexed attempts`)
  }
  lines.push(`Share denominator: ${total.toLocaleString("en-US")} reported tokens (indexed profile sessions + Retitle).`,
    `Newest indexed attempt: ${new Date(latest).toISOString()}. Unindexed activity is excluded; run omp stats --summary to refresh.`)
  return lines
}

function describeWriter(label, row, total) {
  if (!row.attempts) return `  ${label}: no reported attempts`

  const missingTokens = row.missingTokens ? ` (${row.missingTokens} without totals)` : ""
  const share = total > 0 && row.missingTokens !== row.attempts ? ` · ${tokenShare.format(row.tokens / total)} of indexed + Retitle tokens` : ""
  const tokens = row.missingTokens === row.attempts ? "tokens not reported" : `${row.tokens.toLocaleString("en-US")} tokens${missingTokens}`
  const cost = row.cost > 0 ? `${dollars.format(row.cost)} recorded estimate` : "no positive cost estimate"
  const coverage = row.uncertainCost ? ` (${row.uncertainCost} zero, missing or unpriced)` : ""
  const attempts = `${row.attempts.toLocaleString("en-US")} ${row.attempts === 1 ? "attempt" : "attempts"}`
  return `  ${label}: ${attempts} · ${tokens}${share} · ${cost}${coverage}`
}
