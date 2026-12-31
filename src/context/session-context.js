import { normalizeContextText, getRecentUniqueText } from "./context-text.js"
import { resolveTitleTaskScope } from "./task-scope.js"
import { getTitleMessageText } from "./title-message.js"
import { selectWorkEvidence } from "./work-references.js"

const MAX_COMPACTION_HISTORY = 5
const MAX_USER_CONTEXT = 5
const MAX_ORIGINAL_TASK_LENGTH = 200
const MAX_COMPACTION_SUMMARY_LENGTH = 100
const MAX_REPOSITORY_LENGTH = 80

export function buildSessionTitleContext(event, extensionContext) {
  const sessionManager = extensionContext?.sessionManager
  const entries = sessionEntries(sessionManager)
  const repository = repositoryIdentity(extensionContext, sessionManager)
  const canonicalCheckoutName = repository.toLowerCase()
  const { taskStart, matchesCheckoutDescription } = resolveTitleTaskScope(entries, canonicalCheckoutName)
  const taskEntries = taskStart ? entries.slice(taskStart) : entries
  let evidenceEntries = taskEntries
  if (event?.compactionEntry) {
    evidenceEntries = [...taskEntries, { ...event.compactionEntry, type: "compaction" }]
  }

  const workEvidence = selectWorkEvidence(evidenceEntries, { canonicalCheckoutName, matchesCheckoutDescription })
  const originalTask = firstUserMessage(taskEntries)
  const userContext = recentUniqueUserContext(taskEntries)
  const summaries = recentUniqueCompactionSummaries(taskEntries, event?.compactionEntry)

  if (!originalTask && userContext.length === 0 && summaries.length === 0) return null

  const selectedWork = workEvidence.at(-1)
  const reference = titleReference(selectedWork, canonicalCheckoutName)
  const subject = selectedWork?.subject ?? ""
  const subjectPrecedesLatestUserMessage = selectedWork?.subjectPrecedesLatestUserMessage ?? false

  return {
    input: titlePrompt(repository, workEvidence.map((item) => item.text), originalTask, userContext, summaries),
    repository,
    reference,
    originalTask,
    subject,
    subjectPrecedesLatestUserMessage,
  }
}

export function getCompactionSummary(entry) {
  return normalizeContextText(entry?.shortSummary, MAX_COMPACTION_SUMMARY_LENGTH) ||
    normalizeContextText(entry?.summary, MAX_COMPACTION_SUMMARY_LENGTH)
}

function titleReference(evidence, canonicalCheckoutName) {
  if (!evidence) return ""
  if (evidence.canonicalRepositoryName === canonicalCheckoutName) return evidence.shortReference

  return evidence.reference
}

function titlePrompt(repository, workEvidence, originalTask, userContext, summaries) {
  return [
    repository && section("Repository", repository),
    originalTask && section("Original user request", originalTask),
    userContext.length > 0 && section("Recent user context", bulletList(userContext)),
    summaries.length > 0 && section("Compaction history", bulletList(summaries)),
    workEvidence.length > 0 && section("Relevant issue or PR", bulletList(workEvidence)),
  ].filter(Boolean).join("\n\n")
}

function recentUniqueCompactionSummaries(entries, currentCompactionEntry) {
  return getRecentUniqueText([
    ...compactionSummaries(entries),
    getCompactionSummary(currentCompactionEntry),
  ].filter(Boolean), MAX_COMPACTION_HISTORY)
}

function firstUserMessage(entries) {
  for (const entry of entries) {
    const text = userMessageText(entry)
    if (text) return text
  }

  return ""
}

function userMessageText(entry) {
  if (entry?.type !== "message" || entry?.message?.role !== "user") return ""

  return normalizeContextText(getTitleMessageText(entry.message), MAX_ORIGINAL_TASK_LENGTH)
}

function recentUniqueUserContext(entries) {
  return getRecentUniqueText(entries.map(userMessageContext).filter(Boolean).slice(1), MAX_USER_CONTEXT)
}

function userMessageContext(entry) {
  if (entry?.type !== "message" || entry?.message?.role !== "user") return ""

  return normalizeContextText(getTitleMessageText(entry.message))
}

function compactionSummaries(entries) {
  return entries
    .filter((entry) => entry?.type === "compaction")
    .map(getCompactionSummary)
    .filter(Boolean)
}

function sessionEntries(sessionManager) {
  return sessionManager?.getBranch?.() ?? sessionManager?.getEntries?.() ?? []
}

function repositoryIdentity(extensionContext, sessionManager) {
  const cwd = extensionContext?.cwd ?? sessionManager?.getCwd?.()
  if (typeof cwd !== "string") return ""

  const segments = cwd.split(/[\\/]+/).filter(Boolean)
  return normalizeContextText(segments.at(-1) ?? "", MAX_REPOSITORY_LENGTH)
}

function section(title, body) {
  return `${title}:\n${body}`
}

function bulletList(items) {
  return items.map((item) => `- ${item}`).join("\n")
}
