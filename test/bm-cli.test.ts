/**
 * Runs the real Basic Memory CLI. Slow (a few seconds per call), so it runs only with BMC_E2E=1:
 *   BMC_E2E=1 bun test test/bm-cli.test.ts
 * It creates a throwaway Basic Memory project in a temporary config folder and leaves your own config alone.
 */
import { afterAll, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { MemoryReader } from "../src/memory.ts"
import { parseOptions } from "../src/options.ts"
import { projectId } from "../src/scope.ts"
import { CliScopeStore, FileScopeStore } from "../src/store.ts"

const enabled = process.env.BMC_E2E === "1"
const temp: string[] = []
afterAll(async () => {
  await Promise.all(temp.map((dir) => rm(dir, { recursive: true, force: true })))
})

test.skipIf(!enabled)(
  "reads titles written by bm, through the CLI and from the files",
  async () => {
    const configDir = await mkdtemp(path.join(os.tmpdir(), "bmc-config-"))
    const notes = await mkdtemp(path.join(os.tmpdir(), "bmc-e2e-notes-"))
    const code = await mkdtemp(path.join(os.tmpdir(), "bmc-e2e-code-"))
    temp.push(configDir, notes, code)
    const env = { ...process.env, BASIC_MEMORY_CONFIG_DIR: configDir }
    const bm = (...args: string[]) => execFileSync("bm", args, { env, stdio: "pipe" }).toString()
    bm("project", "add", "e2e", notes)
    bm("tool", "write", "--project", "e2e", "--title", "PR lists: one or two sentences per PR", "--directory", "memory/user", "--content", "Short.")
    const id = projectId(code)
    bm("tool", "write", "--project", "e2e", "--title", "Release branch naming", "--directory", `memory/projects/${id}`, "--content", "release/x.y")

    const previous = process.env.BASIC_MEMORY_CONFIG_DIR
    process.env.BASIC_MEMORY_CONFIG_DIR = configDir
    try {
      for (const source of ["cli", "files"] as const) {
        const read = await new MemoryReader(parseOptions({ project: "e2e", source, configDir })).read(code)
        expect(read.errors).toEqual([])
        expect(read.index.global!.map((t) => t.title)).toEqual(["PR lists: one or two sentences per PR"])
        expect(read.index.project!.map((t) => t.title)).toEqual(["Release branch naming"])
      }
    } finally {
      if (previous === undefined) delete process.env.BASIC_MEMORY_CONFIG_DIR
      else process.env.BASIC_MEMORY_CONFIG_DIR = previous
    }
  },
  120_000,
)

test.skipIf(!enabled)(
  "memory tool stores: a file-written note is readable by bm, and a CLI store round-trips",
  async () => {
    const configDir = await mkdtemp(path.join(os.tmpdir(), "bmc-config-"))
    const notes = await mkdtemp(path.join(os.tmpdir(), "bmc-e2e-notes-"))
    temp.push(configDir, notes)
    const env = { ...process.env, BASIC_MEMORY_CONFIG_DIR: configDir }
    const bm = (...args: string[]) => execFileSync("bm", args, { env, stdio: "pipe" }).toString()
    bm("project", "add", "e2e", notes)

    const files = new FileScopeStore(notes, "memory/user", "e2e")
    const made = await files.create({ title: "Ветки: только rebase", body: "Без merge-коммитов.", type: "preference" })
    bm("reindex", "--search", "--project", "e2e")
    const read = JSON.parse(bm("tool", "read", `memory/user/${made.memoryId}.md`, "--project", "e2e", "--json"))
    expect(read.title).toBe("Ветки: только rebase")

    const run = async (command: string, args: readonly string[]) => execFileSync(command, [...args], { env, stdio: "pipe" }).toString()
    const cli = new CliScopeStore({ bm: ["bm"], timeoutMs: 120_000 }, "e2e", "memory/projects/demo", run)
    const created = await cli.create({ title: "Release branch naming", body: "release/x.y", type: "fact" })
    expect((await cli.read(created.memoryId))?.title).toBe("Release branch naming")
    const rewritten = await cli.rewrite(created.memoryId, { title: "Release branches", body: "release/x.y, never main" })
    expect(rewritten?.memoryId).toBe(created.memoryId)
    const after = await cli.read(created.memoryId)
    expect(after?.title).toBe("Release branches")
    expect(after?.body).toContain("never main")
    expect(await cli.remove(created.memoryId)).toBe(true)
    expect(await cli.read(created.memoryId)).toBeUndefined()
  },
  300_000,
)
