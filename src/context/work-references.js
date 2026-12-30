import { getMessageText, getRecentUniqueText, normalizeContextText, withoutFileCitations } from "./context-text.js"

const MAX_USER_CONTEXT_LENGTH = 120
const MAX_WORK_EVIDENCE = 3
const MAX_WORK_EVIDENCE_LENGTH = 130
const GITHUB_WORK_REFERENCE = /https?:\/\/github\.com\/([a-z0-9_.-]+)\/([a-z0-9_.-]+)\/(issues|pull)\/(\d+)/i
const JIRA_REFERENCE = /\b[A-Z][A-Z0-9]+-\d+\b/
const SHORT_WORK_REFERENCE = /(?:\b(issue|PR|pull request)\s*)?#(\d+)\b/gi
// Review handoffs list a checkout and revision where a ticket subject would normally appear.
const CHECKOUT_REVISION = /^(?:`[^`]*\/[^`]*`|[^\s,`]*\/[^\s,`]+),\s*head\s+`?[0-9a-f]{7,64}\b/i

export function selectWorkEvidence(entries, repository) {
  const evidence = []
  let latestExplicitWork
  let latestUserEvidenceStart = 0
  let taskStart = 0

  for (const [entryIndex, entry] of entries.entries()) {
    const lines = workEvidenceLines(entry)
    if (!lines) continue

    const isUserMessage = entry.message?.role === "user"
    if (isUserMessage && lines.some((line) => line.trim())) {
      if (repository && latestExplicitWork?.repository && latestExplicitWork.repository !== repository &&
        requestsCheckoutWork(lines)) {
        taskStart = entryIndex
        evidence.length = 0
        latestExplicitWork = undefined
      }
      latestUserEvidenceStart = evidence.length
    }

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim()
      const reference = findWorkReference(line)
      if (!reference) continue

      // After a checkout switch, inferred work must have fresh, repository-scoped evidence.
      if (taskStart && !latestExplicitWork && !isUserMessage &&
        (entry.type === "compaction" || reference.repository !== repository)) continue

      const item = compactEvidence(line, adjacentDescription(lines, index), reference)
      evidence.push(item)
      if (isUserMessage) latestExplicitWork = item
    }
  }

  // Keep the latest explicit user reference even when later tool output is noisy.
  const selected = latestExplicitWork ?? evidence.at(-1)
  if (selected) {
    const subjectIndex = evidence.findLastIndex((item) => item.reference === selected.reference && item.subject)
    selected.subject = evidence[subjectIndex]?.subject ?? ""
    selected.subjectPrecedesLatestUserMessage = subjectIndex >= 0 && subjectIndex < latestUserEvidenceStart
  }

  const otherTexts = evidence.filter((item) => item !== selected).map((item) => item.text)
  const recentTexts = getRecentUniqueText(otherTexts, MAX_WORK_EVIDENCE - 1)
  const workEvidence = [...recentTexts.map((text) => evidence.findLast((item) => item.text === text)), selected].filter(Boolean)
  return { workEvidence, taskStart }
}

function requestsCheckoutWork(lines) {
  if (lines.some((line) => findWorkReference(line))) return false

  const request = lines.find((line) => line.trim())?.trim() ?? ""
  return /^(?:(?:now|please|can you|could you)[, ]+)*(?:add|build|fix|implement|investigate|update|work on)\b/i.test(request) &&
    /\b(?:this|our) (?:checkout|codebase|plugin|project|repo(?:sitory)?)\b/i.test(request)
}

function workEvidenceLines(entry) {
  const text = workEvidenceText(entry)
  if (!text) return undefined

  const isToolOutput = entry.message?.role === "toolResult"
  if (isToolOutput && isJsonContainer(text)) return undefined

  const lines = withoutFileCitations(text).split(/\r?\n/)
  if (isToolOutput && lines.length > 1) {
    // Keep the line boundary: a skipped row is not a nearby description.
    for (let index = 0; index < lines.length; index += 1) {
      if (isJsonContainer(lines[index])) lines[index] = ""
    }
  }
  return lines
}

function isJsonContainer(text) {
  const value = text.trim()
  const isObject = value.startsWith("{") && value.endsWith("}")
  const isArray = value.startsWith("[") && value.endsWith("]")
  if (!isObject && !isArray) return false

  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

function workEvidenceText(entry) {
  if (entry?.type === "compaction") {
    return [entry.shortSummary, entry.summary].filter((value) => typeof value === "string").join("\n")
  }

  if (entry?.type !== "message") return ""

  const role = entry?.message?.role
  if (!["user", "assistant", "toolResult"].includes(role)) return ""

  return getMessageText(entry.message)
}

function findWorkReference(line) {
  const githubMatch = line.match(GITHUB_WORK_REFERENCE)
  if (githubMatch) return describeGithubReference(githubMatch)

  const jiraMatch = line.match(JIRA_REFERENCE)
  if (jiraMatch) {
    return {
      match: jiraMatch,
      reference: jiraMatch[0],
      shortReference: jiraMatch[0],
    }
  }

  const shortMatch = findShortWorkReference(line)
  if (shortMatch) return describeShortReference(shortMatch)

  return null
}

function describeGithubReference(match) {
  const [, owner, repository, kind, number] = match
  let shortReference = `#${number}`
  if (kind === "pull") shortReference = `PR#${number}`

  return {
    match,
    repository,
    shortReference,
    reference: `${owner}/${repository} ${shortReference}`,
  }
}

function describeShortReference(match) {
  const [, label, number] = match
  let shortReference = `#${number}`
  if (/^(PR|pull request)$/i.test(label ?? "")) shortReference = `PR#${number}`

  return {
    match,
    shortReference,
    reference: shortReference,
  }
}

function findShortWorkReference(line) {
  for (const match of line.matchAll(SHORT_WORK_REFERENCE)) {
    const before = line.slice(0, match.index)
    if (/(?:^|[\s[(])(?:image|screenshot|attachment)\s*$/i.test(before)) continue

    return match
  }

  return null
}

function adjacentDescription(lines, index) {
  const candidates = [lines[index - 1], lines[index + 1]]
  return candidates.find((line) => {
    const value = line?.trim()
    return value && value.length <= 180 && !findWorkReference(value)
  })?.trim() ?? ""
}

function compactEvidence(line, description, { match, reference, repository, shortReference }) {
  const before = line.slice(Math.max(0, match.index - 35), match.index)
  const after = line.slice(match.index + match[0].length)
  const details = `${after} ${description} ${before}`

  return {
    reference,
    repository,
    shortReference,
    subject: explicitWorkSubject(after),
    text: normalizeContextText(`${reference}: ${details}`, MAX_WORK_EVIDENCE_LENGTH),
  }
}

function explicitWorkSubject(text) {
  const candidate = text.match(/^\s*:\s*(.+?)(?:[.!?](?:\s|$)|$)/)?.[1]
  if (candidate && CHECKOUT_REVISION.test(candidate)) {
    return ""
  }

  const subject = normalizeContextText(candidate, MAX_USER_CONTEXT_LENGTH)
  if (/^(?:\{|\[\s*(?:\{|["']))/.test(subject)) return ""

  return subject
}
