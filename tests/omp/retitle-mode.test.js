import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const executable = fileURLToPath(new URL("../../bin/omp-retitle.js", import.meta.url))

function isolatedConfigCli(t, scenario) {
  const home = mkdtempSync(join(tmpdir(), "omp-retitle-mode-"))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const project = join(home, "project")
  mkdirSync(project)
  writeFileSync(join(home, "omp"), `#!${process.execPath}
    const fs = require("node:fs")
    const path = require("node:path")
    const [, , group, surface, action, plugin, key, value] = process.argv
    if (group !== "plugin" || surface !== "config" || plugin !== "omp-retitle") process.exit(2)

    const setting = "automaticRetitling"
    const profileSetting = path.join(process.env.HOME, setting)
    const projectSetting = path.resolve(setting)
    const scenario = process.env.RETITLE_TEST_SCENARIO
    if (scenario === "uninstalled") {
      console.error('Plugin "omp-retitle" not found')
      process.exit(1)
    }

    if (action === "list" && key === "--json") {
      const schema = scenario === "legacy" ? {} : { [setting]: { type: "boolean", default: true } }
      console.log(JSON.stringify({ settings: {}, schema }))
    } else if (action === "set" && key === setting && (value === "true" || value === "false")) {
      fs.writeFileSync(profileSetting, value)
      console.log("Set automaticRetitling")
    } else if (action === "get" && key === setting && value === "--json") {
      if (scenario === "legacy") {
        console.log("{}")
      } else if (scenario === "malformed") {
        console.log("not JSON")
      } else if (scenario === "nonboolean") {
        console.log(JSON.stringify({ [setting]: "false" }))
      } else {
        const file = fs.existsSync(projectSetting) ? projectSetting : profileSetting
        const effective = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : true
        console.log(JSON.stringify({ [setting]: effective }))
      }
    } else {
      process.exit(2)
    }
  `, { mode: 0o755 })

  return {
    project,
    run(args, cwd = project, activeScenario = scenario) {
      return spawnSync(process.execPath, [executable, ...args], {
        cwd,
        encoding: "utf8",
        env: { HOME: home, PATH: home, RETITLE_TEST_SCENARIO: activeScenario ?? "" },
      })
    },
  }
}

test("when the shell saves a mode, the next invocation reads the saved preference", (t) => {
  // Arrange
  const { run } = isolatedConfigCli(t)
  const commands = [
    ["mode"],
    ["mode", "manual"],
    ["mode"],
    ["mode", "automatic"],
    ["mode"],
  ]

  // Act
  const results = commands.map((args) => run(args))

  // Assert
  for (const result of results) assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(results.map((result) => result.stdout.trim()), [
    "Retitle mode: automatic",
    "Retitle mode: manual",
    "Retitle mode: manual",
    "Retitle mode: automatic",
    "Retitle mode: automatic",
  ])
})

test("when a project overrides the mode, save the profile preference and report the effective mode", (t) => {
  // Arrange
  const { project, run } = isolatedConfigCli(t)
  const otherProject = join(project, "other")
  mkdirSync(otherProject)
  writeFileSync(join(project, "automaticRetitling"), "true")

  // Act
  const saved = run(["mode", "manual"])
  const outsideOverride = run(["mode"], otherProject)

  // Assert
  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(saved.stdout.trim(), "Retitle mode: automatic")
  assert.match(saved.stderr, /saved manual.*effective mode is automatic/i)
  assert.equal(outsideOverride.status, 0, outsideOverride.stderr)
  assert.equal(outsideOverride.stdout.trim(), "Retitle mode: manual")
})

for (const [scenario, diagnostic] of [
  ["uninstalled", /not installed in this OMP profile/],
  ["legacy", /does not expose automaticRetitling/],
  ["malformed", /invalid settings response/],
  ["nonboolean", /expected a boolean/],
]) {
  test(`when settings are ${scenario}, report unavailability instead of an automatic default`, (t) => {
    // Arrange
    const { run } = isolatedConfigCli(t, scenario)

    // Act
    const shell = run(["mode"])

    // Assert
    assert.equal(shell.status, 1)
    assert.equal(shell.stdout, "")
    assert.match(shell.stderr, diagnostic)
  })
}

test("when the installed plugin lacks the boolean setting, reject the write without changing the mode", (t) => {
  // Arrange
  const { project, run } = isolatedConfigCli(t, "legacy")

  // Act
  const saved = run(["mode", "manual"])
  const afterUpgrade = run(["mode"], project, "")

  // Assert
  assert.equal(saved.status, 1)
  assert.match(saved.stderr, /does not expose automaticRetitling/)
  assert.equal(afterUpgrade.status, 0, afterUpgrade.stderr)
  assert.equal(afterUpgrade.stdout.trim(), "Retitle mode: automatic")
})
