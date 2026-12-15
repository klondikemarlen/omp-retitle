import { buildSessionTitleContext } from "../context/session-context.js"
import { canAutomaticallyRetitle, isSubagentSession, observeExternalAutomaticTitles } from "../omp/omp-adapter.js"
import { readRetitleMode, setRetitleMode } from "../omp/retitle-mode.js"
import { generateAndCommitTitle, invalidateAutomaticTitleRequest, invalidatePendingTitleRequest } from "./generate-title.js"
import { restoreAcceptedTitle } from "./repair-title.js"
import { getConversationLeafId, getTaskIdentity } from "./session-identity.js"
import { describeRetitleStatus } from "./title-status.js"

const sessionStates = new WeakMap()

export async function retitleSession(event, extensionContext, options = {}, reason = "command") {
  const sessionManager = extensionContext?.sessionManager
  if (!sessionManager) return { status: "skipped", message: "No active session" }
  if (!canAutomaticallyRetitle(sessionManager)) return { status: "protected", message: "Manual session title preserved" }

  const titleContext = buildSessionTitleContext(event, extensionContext)
  if (!titleContext) return { status: "skipped", message: "No task context available for a title" }

  const sessionState = getOrCreateSessionState(sessionManager)
  updateSessionContext(sessionState, sessionManager, extensionContext)
  const taskIdentity = getTaskIdentity(titleContext)
  return generateSessionTitle(titleContext, taskIdentity, extensionContext, sessionState, options, reason)
}

export async function handleAutomaticRetitle(event, extensionContext, options, trigger) {
  const sessionManager = extensionContext?.sessionManager
  if (!sessionManager || !canAutomaticallyRetitle(sessionManager) || isSubagentSession(sessionManager)) return

  const sessionState = getOrCreateSessionState(sessionManager)
  updateSessionContext(sessionState, sessionManager, extensionContext)
  if (!sessionState.retitleMode) {
    const branchRevision = sessionState.branchRevision
    await waitForRetitleMode(sessionManager, sessionState, options)
    if (sessionStates.get(sessionManager) !== sessionState
      || sessionState.sessionId !== sessionManager.getSessionId?.()
      || sessionState.branchRevision !== branchRevision
      || !canAutomaticallyRetitle(sessionManager)) return
  }

  const isAutomaticRetitling = sessionState.retitleMode?.mode === "automatic"
  if (!isAutomaticRetitling && (trigger === "session_compact" || !sessionState.acceptedTitle)) return

  const titleContext = buildSessionTitleContext(event, extensionContext)
  if (!titleContext) return

  const taskIdentity = getTaskIdentity(titleContext)
  const taskChanged = sessionState.taskIdentity !== taskIdentity
  if (trigger === "session_compact") {
    if (!taskChanged) return

    return generateSessionTitle(titleContext, taskIdentity, extensionContext, sessionState, options, trigger)
  }

  if (!taskChanged && sessionState.acceptedTitle?.taskIdentity === taskIdentity) {
    sessionState.acceptedTitle.input = titleContext.input
    sessionState.acceptedTitle.conversationLeafId = getConversationLeafId(sessionManager)
  }

  if (isAutomaticRetitling) {
    sessionState.taskIdentity = taskIdentity
    const refreshReason = getAutomaticRefreshReason(sessionState, taskChanged)
    if (refreshReason) {
      sessionState.hasGeneratedTitle = false
      return generateSessionTitle(titleContext, taskIdentity, extensionContext, sessionState, options, refreshReason)
    }
  } else if (taskChanged) {
    return
  }

  return restoreAcceptedTitle(sessionManager, sessionState, "settled-repair")
}

export function startRetitleSession(extensionContext, options) {
  const sessionManager = extensionContext?.sessionManager
  const sessionState = getOrCreateSessionState(sessionManager)
  if (!sessionState) return

  updateSessionContext(sessionState, sessionManager, extensionContext)
  if (!sessionState.retitleMode) return waitForRetitleMode(sessionManager, sessionState, options)
}

export function resetBranchRetitling(sessionManager) {
  const sessionState = getOrCreateSessionState(sessionManager)
  if (!sessionState) return

  invalidatePendingTitleRequest(sessionManager, "branch-changed")
  sessionState.hasGeneratedTitle = false
  sessionState.taskIdentity = undefined
  sessionState.acceptedTitle = undefined
  sessionState.lastRepairOutcome = "Repair cache cleared after branch change"
  sessionState.branchRevision += 1
}

export function resetSessionRetitling(sessionManager) {
  const sessionState = getOrCreateSessionState(sessionManager)
  if (!sessionState) return

  invalidatePendingTitleRequest(sessionManager, "session-changed")
  resetSessionState(sessionState, sessionManager)
}

export function stopRetitleSession(sessionManager) {
  const sessionState = sessionManager && sessionStates.get(sessionManager)
  if (!sessionState) return

  invalidatePendingTitleRequest(sessionManager, "session-shutdown")
  sessionState.unsubscribeFromTitleChanges?.()
  sessionStates.delete(sessionManager)
}

export async function getRetitleStatus(extensionContext, options) {
  await startRetitleSession(extensionContext, options)
  const sessionManager = extensionContext?.sessionManager
  const sessionState = sessionManager && sessionStates.get(sessionManager)
  return describeRetitleStatus(extensionContext, sessionState, options)
}

export function refreshRetitleMode(extensionContext, options, requestedMode) {
  const sessionManager = extensionContext?.sessionManager
  const sessionState = getOrCreateSessionState(sessionManager)
  if (!sessionState) return { error: "No active session" }

  updateSessionContext(sessionState, sessionManager, extensionContext)
  if (requestedMode === "manual") invalidateAutomaticTitleRequest(sessionManager)

  return queueRetitleModeCheck(sessionManager, sessionState, options, requestedMode)
}

async function waitForRetitleMode(sessionManager, sessionState, options) {
  if (!sessionState.retitleModeCheck) queueRetitleModeCheck(sessionManager, sessionState, options)

  while (sessionStates.get(sessionManager) === sessionState && sessionState.retitleModeCheck) {
    await sessionState.retitleModeCheck
  }
}

function queueRetitleModeCheck(sessionManager, sessionState, options, requestedMode) {
  const cwd = sessionState.extensionContext.cwd ?? sessionManager.getCwd?.() ?? process.cwd()
  const previousCheck = sessionState.retitleModeCheck

  // Explicit refreshes take precedence over the startup read. Serialize settings
  // operations and let only the latest one publish the snapshot used by events.
  const check = (async () => {
    if (previousCheck) await previousCheck

    const result = await resolveRetitleMode(cwd, options, requestedMode)
    if (sessionState.retitleModeCheck === check && sessionStates.get(sessionManager) === sessionState) {
      sessionState.retitleMode = result
      sessionState.retitleModeCheck = undefined
      if (result.mode !== "automatic") invalidateAutomaticTitleRequest(sessionManager)
    }
    return result
  })()
  sessionState.retitleMode = undefined
  sessionState.retitleModeCheck = check
  return check
}

async function resolveRetitleMode(cwd, options, requestedMode) {
  try {
    if (requestedMode) {
      const setMode = options.setRetitleMode ?? setRetitleMode
      return { mode: await setMode(cwd, requestedMode) }
    }

    const readMode = options.readRetitleMode ?? readRetitleMode
    return { mode: await readMode(cwd) }
  } catch (error) {
    return { error: error?.message || String(error) }
  }
}

async function generateSessionTitle(titleContext, taskIdentity, extensionContext, sessionState, options, reason) {
  // An in-flight request establishes an identity, but only acceptance satisfies first-task generation.
  if (sessionState.taskIdentity !== taskIdentity) {
    sessionState.taskIdentity = taskIdentity
    sessionState.hasGeneratedTitle = false
  }

  const outcome = await generateAndCommitTitle(titleContext, extensionContext, sessionState, options, reason)
  if (reason !== "command" && (outcome.status === "fallback" || outcome.status === "unavailable")) {
    extensionContext.ui?.notify?.(outcome.message, "warning")
  }
  return outcome
}

function getAutomaticRefreshReason(sessionState, taskChanged) {
  if (!taskChanged && sessionState.lastGenerationOutcome?.status === "declined") return undefined
  if (!sessionState.hasGeneratedTitle) return "first-task"
  if (taskChanged) return "task"

  return undefined
}

function getOrCreateSessionState(sessionManager) {
  if (!sessionManager) return undefined

  const existingState = sessionStates.get(sessionManager)
  if (existingState) return existingState

  const sessionState = {
    sessionId: sessionManager.getSessionId?.(),
    branchRevision: 0,
    hasGeneratedTitle: false,
    taskIdentity: undefined,
    extensionContext: undefined,
    retitleMode: undefined,
    retitleModeCheck: undefined,
    acceptedTitle: undefined,
    unsubscribeFromTitleChanges: undefined,
    lastRepairOutcome: "No repair attempt in this process",
    lastGenerationOutcome: undefined,
  }
  sessionState.unsubscribeFromTitleChanges = observeExternalAutomaticTitles(
    sessionManager,
    () => restoreAcceptedTitle(sessionManager, sessionState, "native-repair"),
    (error) => reportTitleObserverError(sessionState, error),
  )
  if (typeof sessionState.unsubscribeFromTitleChanges !== "function") {
    console.warn("[omp-retitle] Session title observer unavailable; native automatic title writes cannot be repaired.")
  }
  sessionStates.set(sessionManager, sessionState)
  return sessionState
}

function updateSessionContext(sessionState, sessionManager, extensionContext) {
  if (sessionState.sessionId !== sessionManager.getSessionId?.()) {
    resetSessionState(sessionState, sessionManager)
  }

  sessionState.extensionContext = extensionContext
}

function resetSessionState(sessionState, sessionManager) {
  sessionState.sessionId = sessionManager.getSessionId?.()
  sessionState.hasGeneratedTitle = false
  sessionState.taskIdentity = undefined
  sessionState.retitleMode = undefined
  sessionState.retitleModeCheck = undefined
  sessionState.acceptedTitle = undefined
  sessionState.lastRepairOutcome = "No repair attempt in this session"
  sessionState.lastGenerationOutcome = undefined
  sessionState.branchRevision += 1
}

function reportTitleObserverError(sessionState, error) {
  const message = error?.message ?? error
  sessionState.lastRepairOutcome = `Error: ${message}`
  sessionState.extensionContext?.ui?.notify?.(`omp-retitle title observer failed: ${message}`, "error")
}
