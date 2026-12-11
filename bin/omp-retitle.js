#!/usr/bin/env bun

const usage = `Usage: omp-retitle <command>

Commands:
  analytics                 Show local title usage for the last 7 UTC days.
  mode [manual|automatic]   Show the effective mode or save a mode for this OMP profile.

Options:
  -h, --help                Show this help.`

const [, , command, requestedMode] = process.argv
const hasOneArgument = process.argv.length === 3
const hasModeArgument = process.argv.length === 4 && (requestedMode === "manual" || requestedMode === "automatic")

if (hasOneArgument && command === "analytics") {
  const { describeTitleAnalytics } = await import("../src/omp/title-analytics.js")
  console.log(describeTitleAnalytics())
} else if (command === "mode" && (hasOneArgument || hasModeArgument)) {
  const { readRetitleMode, setRetitleMode } = await import("../src/omp/retitle-mode.js")
  const cwd = process.cwd()

  try {
    const effectiveMode = hasModeArgument
      ? await setRetitleMode(cwd, requestedMode)
      : await readRetitleMode(cwd)
    console.log(`Retitle mode: ${effectiveMode}`)

    if (hasModeArgument && effectiveMode !== requestedMode) {
      console.warn(`Saved ${requestedMode} for this OMP profile, but this directory's effective mode is ${effectiveMode}.`)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
} else if (hasOneArgument && (command === "--help" || command === "-h")) {
  console.log(usage)
} else {
  console.error(`Invalid invocation.\n\n${usage}`)
  process.exitCode = 1
}
