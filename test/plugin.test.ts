import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import plugin, { INDEX_KEY, RULES_KEY } from "../src/index.ts"
import { projectId } from "../src/scope.ts"

const temp: string[] = []
afterAll(async () => {
  await Promise.all(temp.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** A Basic Memory project on disk and a code folder outside git. */
async function fixture() {
  const notes = await mkdtemp(path.join(os.tmpdir(), "bmc-notes-"))
  const code = await mkdtemp(path.join(os.tmpdir(), "bmc-code-"))
  temp.push(notes, code)
  await mkdir(path.join(notes, "memory/user"), { recursive: true })
  await mkdir(path.join(notes, "memory/projects", projectId(code)), { recursive: true })
  await writeFile(path.join(notes, "memory/user/a.md"), "---\ntitle: 'PR lists: one or two sentences per PR'\n---\n")
  await writeFile(path.join(notes, "memory/projects", projectId(code), "b.md"), "---\ntitle: Release branch naming\n---\n")
  return { notes, code }
}

type Session = { id: string; agent?: string; parentID?: string; location: { directory: string } }

/** The part of the plugin context the plugin uses, recording instruction entry writes. */
function fakeContext(options: Record<string, unknown>, sessions: Record<string, Session>) {
  const hooks = new Map<string, (event: { sessionID: string }) => Promise<void> | void>()
  const writes: Array<{ op: "put" | "remove"; sessionID: string; key: string; value?: unknown }> = []
  const entries = new Map<string, unknown>()
  const listeners: Array<(event: unknown) => void> = []
  let getFails = false
  const ctx = {
    options,
    session: {
      get: async ({ sessionID }: { sessionID: string }) => {
        if (getFails) throw new Error("session store unavailable")
        return sessions[sessionID]!
      },
      hook: async (name: string, callback: (event: { sessionID: string }) => Promise<void>) => {
        hooks.set(name, callback)
        return { dispose: async () => {} }
      },
      instructions: {
        entry: {
          put: async ({ sessionID, key, value }: { sessionID: string; key: string; value: unknown }) => {
            writes.push({ op: "put", sessionID, key, value })
            entries.set(`${sessionID}/${key}`, value)
          },
          remove: async ({ sessionID, key }: { sessionID: string; key: string }) => {
            writes.push({ op: "remove", sessionID, key })
            entries.delete(`${sessionID}/${key}`)
          },
        },
      },
    },
    agent: { list: async () => ({ data: [{ id: "build" }, { id: "plan" }] }) },
    event: {
      subscribe: () => ({
        [Symbol.asyncIterator]() {
          const queue: unknown[] = []
          let wake: (() => void) | undefined
          listeners.push((event) => {
            queue.push(event)
            wake?.()
          })
          return {
            async next() {
              while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve))
              return { done: false, value: queue.shift() }
            },
            async return() {
              return { done: true, value: undefined }
            },
          }
        },
      }),
    },
  }
  return {
    ctx: ctx as never,
    prompt: (sessionID: string) => hooks.get("prompt")!({ sessionID }),
    emit: (event: unknown) => listeners.forEach((listener) => listener(event)),
    writes,
    entries,
    failGet: () => (getFails = true),
  }
}

describe("plugin", () => {
  test("a prompt writes the basic-memory entry with both scopes", async () => {
    const { notes, code } = await fixture()
    const fake = fakeContext({ projectPath: notes, project: "main" }, { s1: { id: "s1", location: { directory: code } } })
    await plugin.setup(fake.ctx)
    await fake.prompt("s1")
    const value = fake.entries.get(`s1/${INDEX_KEY}`) as string
    expect(value).toContain('Basic Memory project "main"')
    expect(value).toContain(`memory/projects/${projectId(code)}`)
    expect(value).toContain("### About the user\n\n- PR lists: one or two sentences per PR")
    expect(value).toContain("### About this project\n\n- Release branch naming")
    expect(fake.entries.has(`s1/${RULES_KEY}`)).toBe(false)
  })

  test("an unchanged index is not written again, a new note is", async () => {
    const { notes, code } = await fixture()
    const fake = fakeContext({ projectPath: notes }, { s1: { id: "s1", location: { directory: code } } })
    await plugin.setup(fake.ctx)
    await fake.prompt("s1")
    const first = fake.writes.length
    await fake.prompt("s1")
    expect(fake.writes.length).toBe(first)
    await writeFile(path.join(notes, "memory/user/new.md"), "---\ntitle: Newest note\n---\n")
    await fake.prompt("s1")
    expect(fake.writes.length).toBe(first + 1)
    expect(fake.entries.get(`s1/${INDEX_KEY}`) as string).toContain("### About the user\n\n- Newest note\n")
  })

  test("compact style writes the rules and the index as two entries", async () => {
    const { notes, code } = await fixture()
    const fake = fakeContext({ projectPath: notes, style: "compact" }, { s1: { id: "s1", location: { directory: code } } })
    await plugin.setup(fake.ctx)
    await fake.prompt("s1")
    expect(fake.entries.get(`s1/${RULES_KEY}`) as string).toContain("Memory titles only, newest first.")
    expect(fake.entries.get(`s1/${INDEX_KEY}`) as string).toStartWith("### About the user")
  })

  test("child sessions get nothing unless childSessions is on", async () => {
    const { notes, code } = await fixture()
    const sessions = { child: { id: "child", parentID: "s1", location: { directory: code } } }
    const off = fakeContext({ projectPath: notes }, sessions)
    await plugin.setup(off.ctx)
    await off.prompt("child")
    expect(off.entries.size).toBe(0)
    const on = fakeContext({ projectPath: notes, childSessions: true }, sessions)
    await plugin.setup(on.ctx)
    await on.prompt("child")
    expect(on.entries.has(`child/${INDEX_KEY}`)).toBe(true)
  })

  test("switching to an excluded agent removes the entry", async () => {
    const { notes, code } = await fixture()
    const session: Session = { id: "s1", location: { directory: code } }
    const fake = fakeContext({ projectPath: notes, excludeAgents: ["plan"] }, { s1: session })
    const cleanup = await plugin.setup(fake.ctx)
    await fake.prompt("s1")
    expect(fake.entries.has(`s1/${INDEX_KEY}`)).toBe(true)
    session.agent = "plan"
    fake.emit({ type: "session.agent.selected", data: { sessionID: "s1", agent: "plan" } })
    await Bun.sleep(20)
    expect(fake.entries.has(`s1/${INDEX_KEY}`)).toBe(false)
    expect(fake.writes.at(-1)).toEqual({ op: "remove", sessionID: "s1", key: INDEX_KEY })
    await cleanup?.()
  })

  test("the default agent counts when the session has none", async () => {
    const { notes, code } = await fixture()
    const fake = fakeContext({ projectPath: notes, excludeAgents: ["build"] }, { s1: { id: "s1", location: { directory: code } } })
    await plugin.setup(fake.ctx)
    await fake.prompt("s1")
    expect(fake.entries.size).toBe(0)
  })

  test("a failure never stops the prompt and leaves the entry as it was", async () => {
    const { notes, code } = await fixture()
    const fake = fakeContext({ projectPath: notes }, { s1: { id: "s1", location: { directory: code } } })
    await plugin.setup(fake.ctx)
    await fake.prompt("s1")
    const before = fake.entries.get(`s1/${INDEX_KEY}`)
    fake.failGet()
    const warn = console.warn
    console.warn = () => {}
    try {
      await expect(fake.prompt("s1")).resolves.toBeUndefined()
    } finally {
      console.warn = warn
    }
    expect(fake.entries.get(`s1/${INDEX_KEY}`)).toBe(before)
  })

  test("when no scope can be read the session keeps what it has", async () => {
    const code = await mkdtemp(path.join(os.tmpdir(), "bmc-code-"))
    temp.push(code)
    const fake = fakeContext({ configDir: "/nowhere" }, { s1: { id: "s1", location: { directory: code } } })
    await plugin.setup(fake.ctx)
    const warn = console.warn
    console.warn = () => {}
    try {
      await fake.prompt("s1")
    } finally {
      console.warn = warn
    }
    expect(fake.writes).toEqual([])
  })
})
