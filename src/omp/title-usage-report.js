export function describeUsageByWriter(retitle, indexed, formatTokenCount) {
  const lines = ["Usage by writer (attempt time; reported tokens and estimated USD):"]
  if (!indexed?.length) {
    const retitleLine = describeWriter("Retitle", retitle, formatTokenCount)
    lines.push(retitleLine,
      "OMP usage share unavailable: no readable indexed profile usage in this window. Run omp stats --summary to refresh the index.")
    return lines
  }

  const total = indexed.reduce((tokens, row) => tokens + row.tokens, retitle.tokens)
  const latest = Math.max(...indexed.map((row) => row.latest))
  const byWriter = new Map(indexed.map((row) => [row.writer, row]))
  const retitleLine = describeWriter("Retitle", retitle, formatTokenCount, total)
  lines.push(retitleLine)
  for (const [writer, label] of nativeWriters) {
    const row = byWriter.get(writer)
    if (!row) {
      lines.push(`  ${label}: no indexed attempts`)
      continue
    }

    const writerLine = describeWriter(label, row, formatTokenCount, total)
    lines.push(writerLine)
  }
  const latestTimestamp = new Date(latest).toISOString()
  lines.push(`Share denominator: ${formatTokenCount(total)} reported tokens (indexed profile sessions + Retitle).`,
    `Newest indexed attempt: ${latestTimestamp}. Unindexed activity is excluded; run omp stats --summary to refresh.`)
  return lines
}

const nativeWriters = [
  ["title", "Native titles"],
  ["title-fork", "Native forked titles"],
  ["task-label", "Native task labels"],
]
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 })
const tokenShare = new Intl.NumberFormat("en-US", { style: "percent", maximumSignificantDigits: 3 })

function describeWriter(label, row, formatTokenCount, total) {
  if (!row.attempts) return `  ${label}: no reported attempts`

  const usage = describeWriterTokens(row, formatTokenCount, total)
  let cost = "no positive cost estimate"
  if (row.cost > 0) cost = `${dollars.format(row.cost)} recorded estimate`
  if (row.uncertainCost) cost += ` (${row.uncertainCost} zero, missing or unpriced)`

  const attempts = `${row.attempts.toLocaleString("en-US")} ${row.attempts === 1 ? "attempt" : "attempts"}`
  return `  ${label}: ${attempts} · ${usage} · ${cost}`
}

function describeWriterTokens(row, formatTokenCount, total) {
  if (row.missingTokens === row.attempts) return "tokens not reported"

  let usage = `${formatTokenCount(row.tokens)} tokens`
  if (row.missingTokens) usage += ` (${row.missingTokens} without totals)`
  if (total > 0) usage += ` · ${tokenShare.format(row.tokens / total)} of indexed + Retitle tokens`
  return usage
}
