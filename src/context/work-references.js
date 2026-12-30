import { getTitleMessageText, getRecentUniqueText, normalizeContextText, withoutFileCitations } from "./context-text.js"

const MAX_USER_CONTEXT_LENGTH = 120
const MAX_WORK_EVIDENCE = 3
const MAX_WORK_EVIDENCE_LENGTH = 130
const GITHUB_WORK_REFERENCE = /https?:\/\/github\.com\/([a-z0-9_.-]+)\/([a-z0-9_.-]+)\/(issues|pull)\/(\d+)/i
const JIRA_REFERENCE = /\b[A-Z][A-Z0-9]+-\d+\b/
const SHORT_WORK_REFERENCE = /(?:\b(issue|PR|pull request)\s*)?#(\d+)\b/gi
// Review handoffs list a checkout and revision where a ticket subject would normally appear.
const CHECKOUT_REVISION = /^(?:`[^`]*\/[^`]*`|[^\s,`]*\/[^\s,`]+),\s*head\s+`?[0-9a-f]{7,64}\b/i
const CHECKOUT_ACTION = /^(?:(?:now|please|can you|could you)[, ]+)*(?:add|build|fix|implement|investigate|update|work on)\b/i
const CHECKOUT_TARGET = /\b(?:this|our) (?:checkout|codebase|plugin|project|repo(?:sitory)?)\b/i
const GENERIC_TERMS = new Set(["add", "build", "fix", "implement", "investigate", "update",
  "support", "issue", "feature", "task", "with", "from", "into", "that", "this", "should", "there"])

export function selectWorkEvidence(entries, canonicalCheckoutName) {
  const evidence = []
  let latestExplicitWork
  let latestUserEvidenceStart = 0
  let taskStart = 0
  let checkoutTaskTerms

  for (const [entryIndex, entry] of entries.entries()) {
    const lines = workEvidenceLines(entry)
    if (!lines) continue

    const isUserMessage = entry.message?.role === "user"
    if (isUserMessage && lines.some((line) => line.trim())) {
      const explicitRepositoryName = latestExplicitWork?.canonicalRepositoryName
      const isUpstreamWork = explicitRepositoryName && explicitRepositoryName !== canonicalCheckoutName
      if (canonicalCheckoutName && (isUpstreamWork || (checkoutTaskTerms && !latestExplicitWork))) {
        const checkoutRequest = getCheckoutRequest(lines)
        if (checkoutRequest) {
          const requestTerms = titleTerms(checkoutRequest.replace(CHECKOUT_ACTION, "").replace(CHECKOUT_TARGET, ""))
          if (!checkoutTaskTerms || isUpstreamWork || !sameTerms(checkoutTaskTerms, requestTerms)) {
            taskStart = entryIndex
            checkoutTaskTerms = requestTerms
            evidence.length = 0
            latestExplicitWork = undefined
          }
        }
      }
      latestUserEvidenceStart = evidence.length
    }

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim()
      const reference = findWorkReference(line)
      if (!reference) continue

      // A checkout match establishes location, not task relevance.
      if (checkoutTaskTerms && !latestExplicitWork && !isUserMessage &&
        (entry.type === "compaction" || reference.canonicalRepositoryName !== canonicalCheckoutName ||
          !matchesCheckoutTask(checkoutTaskTerms, line, reference.match))) {
        continue
      }

      const item = compactEvidence(line, adjacentDescription(lines, index), reference)
      evidence.push(item)
      if (isUserMessage) latestExplicitWork = item
    }
  }

  const selected = latestExplicitWork ?? selectInferredWork(evidence, canonicalCheckoutName)
  if (!selected) return { workEvidence: [], taskStart }

  const subjectIndex = evidence.findLastIndex((item) =>
    item.subject && item.shortReference === selected.shortReference && sharesWorkScope(item, selected))
  selected.subject = evidence[subjectIndex]?.subject ?? ""
  selected.subjectPrecedesLatestUserMessage = subjectIndex >= 0 && subjectIndex < latestUserEvidenceStart

  let relatedEvidence = evidence
  if (!latestExplicitWork) {
    relatedEvidence = evidence.filter((item) => sharesWorkScope(item, selected))
  }

  const otherTexts = relatedEvidence.filter((item) => item !== selected).map((item) => item.text)
  const recentTexts = getRecentUniqueText(otherTexts, MAX_WORK_EVIDENCE - 1)
  const workEvidence = recentTexts.map((text) => relatedEvidence.findLast((item) => item.text === text))
  workEvidence.push(selected)

  return { workEvidence, taskStart }
}

function selectInferredWork(evidence, canonicalCheckoutName) {
  if (canonicalCheckoutName) {
    const checkoutWork = evidence.findLast((item) => item.canonicalRepositoryName === canonicalCheckoutName)
    if (checkoutWork) return checkoutWork
  }

  const latest = evidence.at(-1)
  if (latest && evidence.every((item) => sharesWorkScope(item, latest))) return latest

  return undefined
}

function sharesWorkScope(item, selected) {
  if (selected.canonicalRepositorySlug) {
    return item.canonicalRepositorySlug === selected.canonicalRepositorySlug
  }

  return item.reference === selected.reference
}

function getCheckoutRequest(lines) {
  const request = lines.find((line) => line.trim())?.trim() ?? ""
  if (!CHECKOUT_ACTION.test(request) || !CHECKOUT_TARGET.test(request)) return ""
  if (lines.some((line) => findWorkReference(line))) return ""

  return request
}

function matchesCheckoutTask(taskTerms, line, match) {
  if (taskTerms.size < 2) return false

  const beforeLink = line.slice(0, match.index)
  const afterLink = line.slice(match.index + match[0].length)
  if (findWorkReference(beforeLink) || findWorkReference(afterLink)) return false

  const title = explicitWorkSubject(afterLink) || normalizeContextText(afterLink, MAX_USER_CONTEXT_LENGTH)
  const candidateTerms = titleTerms(title)
  let sharedTerms = 0
  for (const term of candidateTerms) {
    if (taskTerms.has(term)) {
      sharedTerms += 1
    }
  }

  return sharedTerms >= 2 && sharedTerms * 2 > candidateTerms.size
}

function sameTerms(left, right) {
  if (left.size !== right.size) return false
  for (const term of left) {
    if (!right.has(term)) return false
  }
  return true
}

function titleTerms(text) {
  const terms = new Set()
  for (const match of text.toLowerCase().matchAll(/\b[a-z]{4,}\b/g)) {
    const term = match[0].replace(/(?<=[a-z]{4})s$/, "")
    if (!GENERIC_TERMS.has(term)) {
      terms.add(term)
    }
  }

  return terms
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

  return getTitleMessageText(entry.message)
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
  const displayRepository = `${owner}/${repository}`
  const canonicalRepositoryName = repository.toLowerCase()
  const canonicalRepositorySlug = displayRepository.toLowerCase()
  let shortReference = `#${number}`
  if (kind === "pull") shortReference = `PR#${number}`

  return {
    match,
    canonicalRepositoryName,
    canonicalRepositorySlug,
    shortReference,
    reference: `${displayRepository} ${shortReference}`,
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

function compactEvidence(line, description, workReference) {
  const { match, reference, canonicalRepositoryName, canonicalRepositorySlug, shortReference } = workReference
  const before = line.slice(Math.max(0, match.index - 35), match.index)
  const after = line.slice(match.index + match[0].length)
  const details = `${after} ${description} ${before}`

  return {
    reference,
    canonicalRepositoryName,
    canonicalRepositorySlug,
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
