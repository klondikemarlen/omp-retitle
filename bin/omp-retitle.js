#!/usr/bin/env bun

const usage = `Usage: omp-retitle <command>

Commands:
  analytics [details]       Show local title usage; add details for exact token counts.
  mode [manual|automatic]   Show the effective mode or save a mode for this OMP profile.

Options:
  -h, --help                Show this help.`

const [, , command, argument] = process.argv
const hasOneArgument = process.argv.length === 3
const hasModeArgument = process.argv.length === 4 && (argument === "manual" || argument === "automatic")
const hasDetailsArgument = process.argv.length === 4 && argument === "details"

if (command === "analytics" && (hasOneArgument || hasDetailsArgument)) {
  const { describeTitleAnalytics } = await import("../src/omp/title-analytics.js")
  console.log(describeTitleAnalytics({ exactTokens: hasDetailsArgument }))
} else if (command === "mode" && (hasOneArgument || hasModeArgument)) {
  const { readRetitleMode, setRetitleMode } = await import("../src/omp/retitle-mode.js")
  const cwd = process.cwd()

  try {
    const effectiveMode = hasModeArgument
      ? await setRetitleMode(cwd, argument)
      : await readRetitleMode(cwd)
    console.log(`Retitle mode: ${effectiveMode}`)

    if (hasModeArgument && effectiveMode !== argument) {
      console.warn(`Saved ${argument} for this OMP profile, but this directory's effective mode is ${effectiveMode}.`)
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
