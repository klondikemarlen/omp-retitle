import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const executable = fileURLToPath(new URL("../../bin/omp-retitle.js", import.meta.url))
const getModeArgv = ["plugin", "config", "get", "omp-retitle", "automaticRetitling", "--json"]
const listSettingsArgv = ["plugin", "config", "list", "omp-retitle", "--json"]

function isolatedConfigCli(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "omp-retitle-mode-")))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const project = join(home, "project")
  const repliesFile = join(home, "replies.json")
  mkdirSync(project)
  writeFileSync(join(home, "omp"), `#!${process.execPath}
    const fs = require("node:fs")
    const argv = JSON.stringify(process.argv.slice(2))
    const cwd = process.cwd()
    const replies = JSON.parse(fs.readFileSync(process.env.OMP_TEST_REPLIES, "utf8"))
    const reply = replies.find((reply) => JSON.stringify(reply.argv) === argv && (!reply.cwd || reply.cwd === cwd))
    if (!reply) {
      console.error("Unexpected argv:", argv)
      process.exit(2)
    }

    if (reply.writeFile) fs.writeFileSync(reply.writeFile.path, reply.writeFile.content)
    if (reply.stdoutFile) process.stdout.write(fs.readFileSync(reply.stdoutFile))
    if (reply.stdout) process.stdout.write(reply.stdout)
    if (reply.stderr) process.stderr.write(reply.stderr)
    process.exitCode = reply.status ?? 0
  `, { mode: 0o755 })

  return {
    home,
    project,
    replyWith(replies) {
      writeFileSync(repliesFile, JSON.stringify(replies))
    },
    run(args, cwd = project) {
      return spawnSync(process.execPath, [executable, ...args], {
        cwd,
        encoding: "utf8",
        env: { HOME: home, PATH: home, OMP_TEST_REPLIES: repliesFile },
      })
    },
  }
}

test("when the shell saves a mode, the next invocation reads the saved preference", (t) => {
  // Arrange
  const { home, replyWith, run } = isolatedConfigCli(t)
  const profileSetting = join(home, "retitle-setting.json")
  writeFileSync(profileSetting, '{"automaticRetitling":true}\n')
  replyWith([
    { argv: getModeArgv, stdoutFile: profileSetting },
    { argv: listSettingsArgv, stdout: '{"settings":{},"schema":{"automaticRetitling":{"type":"boolean","default":true}}}\n' },
    {
      argv: ["plugin", "config", "set", "omp-retitle", "automaticRetitling", "false"],
      stdout: "Set automaticRetitling\n",
      writeFile: { path: profileSetting, content: '{"automaticRetitling":false}\n' },
    },
    {
      argv: ["plugin", "config", "set", "omp-retitle", "automaticRetitling", "true"],
      stdout: "Set automaticRetitling\n",
      writeFile: { path: profileSetting, content: '{"automaticRetitling":true}\n' },
    },
  ])

  // Act
  const results = [run(["mode"]), run(["mode", "manual"]), run(["mode"]), run(["mode", "automatic"]), run(["mode"])]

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
  const { home, project, replyWith, run } = isolatedConfigCli(t)
  const otherProject = join(home, "other-project")
  const profileSetting = join(home, "retitle-setting.json")
  mkdirSync(otherProject)
  writeFileSync(profileSetting, '{"automaticRetitling":true}\n')
  replyWith([
    { argv: getModeArgv, cwd: project, stdout: '{"automaticRetitling":true}\n' },
    { argv: getModeArgv, cwd: otherProject, stdoutFile: profileSetting },
    { argv: listSettingsArgv, stdout: '{"settings":{"automaticRetitling":true},"schema":{"automaticRetitling":{"type":"boolean","default":true}}}\n' },
    {
      argv: ["plugin", "config", "set", "omp-retitle", "automaticRetitling", "false"],
      stdout: "Set automaticRetitling\n",
      writeFile: { path: profileSetting, content: '{"automaticRetitling":false}\n' },
    },
  ])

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

test("when the plugin is not installed, report unavailability instead of an automatic default", (t) => {
  // Arrange
  const { replyWith, run } = isolatedConfigCli(t)
  replyWith([{ argv: getModeArgv, stderr: 'Plugin "omp-retitle" not found\n', status: 1 }])

  // Act
  const shell = run(["mode"])

  // Assert
  assert.equal(shell.status, 1)
  assert.equal(shell.stdout, "")
  assert.match(shell.stderr, /not installed in this OMP profile/)
})

test("when the installed plugin does not expose the setting, report unavailability instead of an automatic default", (t) => {
  // Arrange
  const { replyWith, run } = isolatedConfigCli(t)
  replyWith([{ argv: getModeArgv, stdout: "{}\n", status: 0 }])

  // Act
  const shell = run(["mode"])

  // Assert
  assert.equal(shell.status, 1)
  assert.equal(shell.stdout, "")
  assert.match(shell.stderr, /does not expose automaticRetitling/)
})

test("when OMP returns malformed JSON, report unavailability instead of an automatic default", (t) => {
  // Arrange
  const { replyWith, run } = isolatedConfigCli(t)
  replyWith([{ argv: getModeArgv, stdout: "not JSON\n", status: 0 }])

  // Act
  const shell = run(["mode"])

  // Assert
  assert.equal(shell.status, 1)
  assert.equal(shell.stdout, "")
  assert.match(shell.stderr, /invalid settings response/)
})

test("when OMP returns a string instead of a boolean, report unavailability instead of an automatic default", (t) => {
  // Arrange
  const { replyWith, run } = isolatedConfigCli(t)
  replyWith([{ argv: getModeArgv, stdout: '{"automaticRetitling":"false"}\n', status: 0 }])

  // Act
  const shell = run(["mode"])

  // Assert
  assert.equal(shell.status, 1)
  assert.equal(shell.stdout, "")
  assert.match(shell.stderr, /expected a boolean/)
})

test("when the installed plugin lacks the boolean setting, reject the write without changing the mode", (t) => {
  // Arrange
  const { home, replyWith, run } = isolatedConfigCli(t)
  const profileSetting = join(home, "retitle-setting.json")
  writeFileSync(profileSetting, "{}\n")
  replyWith([
    { argv: listSettingsArgv, stdout: '{"settings":{},"schema":{}}\n', status: 0 },
    {
      argv: ["plugin", "config", "set", "omp-retitle", "automaticRetitling", "false"],
      stdout: "Set automaticRetitling\n",
      writeFile: { path: profileSetting, content: '{"automaticRetitling":"false"}\n' },
    },
  ])

  // Act
  const saved = run(["mode", "manual"])

  // Assert
  assert.equal(saved.status, 1)
  assert.match(saved.stderr, /does not expose automaticRetitling/)
  assert.equal(readFileSync(profileSetting, "utf8"), "{}\n")
})
