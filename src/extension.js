import { describeTitleAnalytics } from "./omp/title-analytics.js"

import {
  getRetitleStatus,
  handleCompletedAgentRun,
  handleSessionCompaction,
  resetBranchRetitling,
  resetSessionRetitling,
  retitleSession,
  startRetitleSession,
  stopRetitleSession,
} from "./retitling/session-retitler.js"

export default function registerRetitleExtension(pi, options = {}) {
  const retitleOptions = { ...options, pi }
  pi.setLabel("omp-retitle")
  registerSessionEvents(pi, retitleOptions)
  registerRetitleCommand(pi, retitleOptions)
}

function registerSessionEvents(pi, options) {
  pi.on("agent_end", (event, extensionContext) => {
    return handleCompletedAgentRun(event, extensionContext, options)
  })
  pi.on("session_compact", (event, extensionContext) => {
    return handleSessionCompaction(event, extensionContext, options)
  })
  pi.on("session_branch", (_event, extensionContext) => {
    resetBranchRetitling(extensionContext?.sessionManager)
  })
  pi.on("session_tree", (_event, extensionContext) => {
    resetBranchRetitling(extensionContext?.sessionManager)
  })
  pi.on("session_switch", (_event, extensionContext) => {
    resetSessionRetitling(extensionContext?.sessionManager)
  })
  pi.on("session_start", (_event, extensionContext) => {
    startRetitleSession(extensionContext)
  })
  pi.on("session_shutdown", (_event, extensionContext) => {
    stopRetitleSession(extensionContext?.sessionManager)
  })
}

function registerRetitleCommand(pi, options) {
  pi.registerCommand("retitle", {
    description: "Regenerate the auto title, inspect status, or report local title analytics.",
    getArgumentCompletions: completeRetitleArgument,
    handler: (args, extensionContext) => handleRetitleCommand(args, extensionContext, options),
  })
}

function completeRetitleArgument(prefix) {
  const argumentPrefix = prefix.trimStart()

  // OMP replaces the entire argument prefix, including the first word.
  if (argumentPrefix.startsWith("status ") && "status details".startsWith(argumentPrefix)) {
    return [
      {
        value: "status details",
        label: "status details — full title diagnostics",
      },
    ]
  }

  const actions = [
    {
      value: "",
      label: "<nothing> — regenerate the title",
    },
    {
      value: "status",
      label: "status — title overview (add details for diagnostics)",
    },
    {
      value: "analytics",
      label: "analytics — local title usage over the last 7 UTC days",
    },
  ].filter(({ value }) => value.startsWith(argumentPrefix))
  return actions.length ? actions : null
}

async function handleRetitleCommand(args, extensionContext, options) {
  const action = args.trim()
  if (action === "status") {
    extensionContext.ui?.notify?.(getRetitleStatus(extensionContext, options), "info")
    return
  }
  if (action === "status details") {
    extensionContext.ui?.notify?.(getRetitleStatus(extensionContext, {
      ...options,
      statusDetails: true,
    }), "info")
    return
  }
  if (action === "analytics") {
    const describeAnalytics = options.describeAnalytics ?? describeTitleAnalytics
    extensionContext.ui?.notify?.(describeAnalytics(), "info")
    return
  }
  if (action) {
    extensionContext.ui?.notify?.("Usage: /retitle [status [details] | analytics]", "info")
    return
  }

  const outcome = await retitleSession({}, extensionContext, options, "command")
  const severity = outcome.status === "fallback" || outcome.status === "unavailable" ? "warning" : "info"
  extensionContext.ui?.notify?.(outcome.message, severity)
}
