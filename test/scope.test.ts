import { afterAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { projectId, projectRoot } from "../src/scope.ts"

const temp: string[] = []
afterAll(async () => {
  await Promise.all(temp.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("projectRoot", () => {
  test("every worktree of a repository maps to its main worktree", async () => {
    const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "bmc-git-")))
    temp.push(base)
    const main = path.join(base, "My App")
    const git = (...args: string[]) => execFileSync("git", args, { cwd: main, stdio: "pipe" })
    execFileSync("git", ["init", "-q", main])
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init")
    git("worktree", "add", "-q", path.join(base, "feature"))
    expect(await projectRoot(main)).toBe(main)
    expect(await projectRoot(path.join(base, "feature"))).toBe(main)
  })

  test("a folder outside git is its own root", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "bmc-plain-")))
    temp.push(dir)
    expect(await projectRoot(dir)).toBe(dir)
  })
})

describe("projectId", () => {
  test("makes a folder-safe name from the root", () => {
    expect(projectId("/work/My App")).toBe("my-app")
    expect(projectId("/work/web.client_v2")).toBe("web.client_v2")
  })

  test("an override by path wins", () => {
    expect(projectId("/work/app", { "/work/app": "custom" })).toBe("custom")
  })

  test("a name with no latin letters gets a stable hashed name", () => {
    const id = projectId("/work/проект")
    expect(id).toMatch(/^project-[0-9a-f]{8}$/)
    expect(projectId("/work/проект")).toBe(id)
  })
})
