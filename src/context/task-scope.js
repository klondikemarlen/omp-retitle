import { withoutFileCitations } from "./context-text.js"
import { getTitleMessageText } from "./title-message.js"
import { findWorkReference } from "./work-references.js"

const CHECKOUT_ACTION = /^(?:(?:now|please|can you|could you)[, ]+)*(?:add|build|fix|implement|investigate|update|work on)\b/i
const CHECKOUT_TARGET = /\b(?:this|our) (?:checkout|codebase|plugin|project|repo(?:sitory)?)\b/i
const GENERIC_TERMS = new Set(["add", "build", "fix", "implement", "investigate", "update",
  "support", "issue", "feature", "task", "with", "from", "into", "that", "this", "should", "there"])

export function resolveTitleTaskScope(entries, canonicalCheckoutName) {
  let taskStart = 0
  let checkoutTaskTerms
  let latestExplicitWork

  if (!canonicalCheckoutName) return { taskStart }

  for (const [entryIndex, entry] of entries.entries()) {
    if (entry?.type !== "message" || entry.message?.role !== "user") continue

    const message = getTitleMessageText(entry.message)
    if (!message) continue

    const lines = withoutFileCitations(message).split(/\r?\n/)
    const explicitWork = latestWorkReference(lines)
    if (explicitWork) {
      latestExplicitWork = explicitWork
      continue
    }

    const explicitRepositoryName = latestExplicitWork?.canonicalRepositoryName
    const isUpstreamWork = explicitRepositoryName && explicitRepositoryName !== canonicalCheckoutName
    const isInferredCheckoutWork = checkoutTaskTerms && !latestExplicitWork
    if (!isUpstreamWork && !isInferredCheckoutWork) continue

    const request = lines.find((line) => line.trim())?.trim() ?? ""
    if (!CHECKOUT_ACTION.test(request) || !CHECKOUT_TARGET.test(request)) continue

    const requestTerms = titleTerms(request.replace(CHECKOUT_ACTION, "").replace(CHECKOUT_TARGET, ""))
    if (isInferredCheckoutWork && sameTerms(checkoutTaskTerms, requestTerms)) continue

    taskStart = entryIndex
    checkoutTaskTerms = requestTerms
    latestExplicitWork = undefined
  }

  if (!checkoutTaskTerms) return { taskStart }

  const matchesCheckoutDescription = (description) => matchesTaskTerms(checkoutTaskTerms, description)
  return { taskStart, matchesCheckoutDescription }
}

function latestWorkReference(lines) {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const reference = findWorkReference(lines[index].trim())
    if (reference) return reference
  }

  return undefined
}

function matchesTaskTerms(taskTerms, description) {
  if (taskTerms.size < 2) return false

  const candidateTerms = titleTerms(description)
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
