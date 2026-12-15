import { sep } from "node:path"

import * as omp from "@oh-my-pi/pi-utils"
import { Database } from "bun:sqlite"

export function readIndexedUsage(start, end, ledger) {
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
