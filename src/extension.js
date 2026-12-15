import { describeTitleAnalytics } from "./omp/title-analytics.js"

import {
  getRetitleStatus,
  handleAutomaticRetitle,
  refreshRetitleMode,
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
    return handleAutomaticRetitle(event, extensionContext, options, "agent_end")
  })
  pi.on("session_compact", (event, extensionContext) => {
    return handleAutomaticRetitle(event, extensionContext, options, "session_compact")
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
    return startRetitleSession(extensionContext, options)
  })
  pi.on("session_shutdown", (_event, extensionContext) => {
    stopRetitleSession(extensionContext?.sessionManager)
  })
}

function registerRetitleCommand(pi, options) {
  pi.registerCommand("retitle", {
    description: "Regenerate the title, set retitling mode, or inspect status and analytics.",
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

  if (argumentPrefix.startsWith("analytics ") && "analytics details".startsWith(argumentPrefix)) {
    return [
      {
        value: "analytics details",
        label: "analytics details — exact token counts",
      },
    ]
  }

  if (argumentPrefix.startsWith("mode ")) {
    const modes = [
      {
        value: "mode manual",
        label: "mode manual — only generate on demand",
      },
      {
        value: "mode automatic",
        label: "mode automatic — resume background retitling",
      },
    ].filter(({ value }) => value.startsWith(argumentPrefix))
    return modes.length ? modes : null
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
      label: "analytics — local title usage (add details for exact tokens)",
    },
    {
      value: "mode",
      label: "mode — show effective mode (add manual or automatic to set it)",
    },
  ].filter(({ value }) => value.startsWith(argumentPrefix))
  return actions.length ? actions : null
}

async function handleRetitleCommand(args, extensionContext, options) {
  const action = args.trim()
  if (action === "status" || action === "status details") {
    const status = await getRetitleStatus(extensionContext, {
      ...options,
      statusDetails: action === "status details",
    })
    extensionContext.ui?.notify?.(status, "info")
    return
  }
  if (action === "analytics" || action === "analytics details") {
    if (!extensionContext.ui?.notify) return

    const describeAnalytics = options.describeAnalytics ?? describeTitleAnalytics
    const report = describeAnalytics({ exactTokens: action === "analytics details" })
    extensionContext.ui.notify(report, "info")
    return
  }
  const requestedMode = action.startsWith("mode ") ? action.slice("mode ".length) : undefined
  if (action === "mode" || requestedMode === "manual" || requestedMode === "automatic") {
    await handleRetitleModeCommand(extensionContext, options, requestedMode)
    return
  }
  if (action) {
    extensionContext.ui?.notify?.("Usage: /retitle [status [details] | analytics [details] | mode [manual|automatic]]", "info")
    return
  }

  const outcome = await retitleSession({}, extensionContext, options, "command")
  const severity = outcome.status === "fallback" || outcome.status === "unavailable" ? "warning" : "info"
  extensionContext.ui?.notify?.(outcome.message, severity)
}

async function handleRetitleModeCommand(extensionContext, options, requestedMode) {
  const result = await refreshRetitleMode(extensionContext, options, requestedMode)
  if (result.error) {
    const operation = requestedMode ? "set" : "read"
    extensionContext.ui?.notify?.(
      `Could not ${operation} retitle mode: ${result.error}\nAutomatic retitling paused. /retitle still works on demand.`,
      "warning",
    )
    return
  }

  const message = `Retitle mode: ${result.mode}`
  if (requestedMode && result.mode !== requestedMode) {
    extensionContext.ui?.notify?.(
      `${message}\nSaved ${requestedMode} for this OMP profile, but this directory has a project override.`,
      "warning",
    )
    return
  }

  extensionContext.ui?.notify?.(message, "info")
}
