import { execFile } from "node:child_process"
import { promisify, stripVTControlCharacters } from "node:util"

const PLUGIN = "omp-retitle"
const SETTING = "automaticRetitling"
const execFileAsync = promisify(execFile)

export async function readRetitleMode(cwd) {
  const response = await readConfig(cwd, "get", SETTING)
  const automaticRetitling = response?.[SETTING]

  if (automaticRetitling === undefined) throw missingSetting()
  if (typeof automaticRetitling !== "boolean") {
    throw new Error(`OMP returned an invalid ${SETTING} setting; expected a boolean.`)
  }

  return automaticRetitling ? "automatic" : "manual"
}

export async function setRetitleMode(cwd, mode) {
  if (mode !== "manual" && mode !== "automatic") {
    throw new Error("Retitle mode must be manual or automatic.")
  }

  // OMP writes a string for settings that have no schema.
  const response = await readConfig(cwd, "list")
  if (response?.schema?.[SETTING]?.type !== "boolean") throw missingSetting()

  await runConfig(cwd, "set", SETTING, mode === "automatic" ? "true" : "false")

  try {
    return await readRetitleMode(cwd)
  } catch (error) {
    throw new Error(`OMP accepted the write, but the effective mode could not be verified. ${error.message}`, { cause: error })
  }
}

async function readConfig(cwd, action, ...args) {
  const stdout = await runConfig(cwd, action, ...args, "--json")

  try {
    return JSON.parse(stdout)
  } catch (error) {
    throw new Error("OMP returned an invalid settings response.", { cause: error })
  }
}

async function runConfig(cwd, action, ...args) {
  try {
    const { stdout } = await execFileAsync("omp", ["plugin", "config", action, PLUGIN, ...args], {
      cwd,
      timeout: 5_000,
    })
    return stdout
  } catch (error) {
    const stderr = stripVTControlCharacters(error.stderr ?? "").trim()
    if (stderr === `Plugin "${PLUGIN}" not found`) {
      throw new Error("omp-retitle is not installed in this OMP profile.", { cause: error })
    }

    const operation = action === "set" ? "save" : "read"
    throw new Error(`Could not ${operation} the retitle mode through the OMP CLI.`, { cause: error })
  }
}

function missingSetting() {
  return new Error(`This omp-retitle installation does not expose ${SETTING}. Upgrade the plugin in this OMP profile.`)
}
