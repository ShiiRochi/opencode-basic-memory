import { expect, test } from "bun:test"
import type { MemoryStores } from "../src/actions.ts"
import { createMemoryCommands, loadEntries, type CommandDeps } from "../src/commands.ts"
import type { MemoryEntry, ScopeStore } from "../src/store.ts"
import { TIDY_VISIBLE, TO_DOCS_VISIBLE, formatEntry, formatMemory, tidyInstructions, toDocsInstructions } from "../src/tidy.ts"

const entry = (over: Partial<MemoryEntry> = {}): MemoryEntry => ({
  memoryId: "a",
  title: "T",
  body: "B",
  type: "fact",
  createdAt: Date.UTC(2026, 0, 2),
  updatedAt: Date.UTC(2026, 1, 3),
  flagged: false,
  ...over,
})

interface Fake {
  store: ScopeStore
  peak: () => number
  reads: () => string[]
}

function fake(entries: MemoryEntry[], hasBodies = true, missingIds: string[] = []): Fake {
  let inFlight = 0
  let peak = 0
  const readIds: string[] = []
  const store = {
    key: "k",
    hasBodies,
    folder: "f",
    list: async () => (hasBodies ? entries : entries.map((e) => ({ ...e, body: "" }))),
    read: async (id: string) => {
      readIds.push(id)
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return missingIds.includes(id) ? undefined : entries.find((e) => e.memoryId === id)
    },
  } as unknown as ScopeStore
  return { store, peak: () => peak, reads: () => readIds }
}

function setup(user: Fake, project: Fake, over: Partial<CommandDeps> = {}) {
  const sent: Parameters<CommandDeps["send"]>[0][] = []
  let storesCalls = 0
  const deps: CommandDeps = {
    toolName: "memory",
    maxLength: 8000,
    session: async () => ({ location: { directory: "/p" } }),
    memoryOff: async () => false,
    stores: async (): Promise<MemoryStores> => {
      storesCalls++
      return { user: user.store, project: project.store }
    },
    send: async (input) => {
      sent.push(input)
    },
    ...over,
  }
  const [tidy, toDocs] = createMemoryCommands(deps)
  if (!tidy || !toDocs) throw new Error("commands missing")
  return { tidy, toDocs, sent, storesCalls: () => storesCalls }
}

const run = (c: { execute: (i: never) => Promise<void> }, text = "", delivery: "steer" | "queue" = "queue") =>
  c.execute({ sessionID: "s", prompt: { text }, delivery } as never)

test("command names and descriptions", () => {
  const { tidy, toDocs } = setup(fake([]), fake([]))
  expect(tidy.name).toBe("memory-tidy")
  expect(tidy.description).toBe("Tidy up memory: drop what is outdated, merge duplicates, fix what has changed")
  expect(toDocs.name).toBe("memory-to-docs")
  expect(toDocs.description).toBe(
    "Move project memory into the project's agent docs; name entries by title or memoryId, comma-separated, or none for all",
  )
})

test("tidy sends one synthetic message with full bodies from both scopes", async () => {
  const u = [entry({ memoryId: "u1", title: "U", body: "ubody" })]
  const p = [entry({ memoryId: "p1", title: "P", body: "pbody", flagged: true })]
  const { tidy, sent } = setup(fake(u), fake(p))
  await run(tidy, "", "steer")
  expect(sent).toHaveLength(1)
  expect(sent[0]).toEqual({
    sessionID: "s",
    description: TIDY_VISIBLE,
    delivery: "steer",
    text: `${TIDY_VISIBLE}\n\n${tidyInstructions("memory", 8000, formatMemory({ user: u, project: p }))}`,
  })
})

test("tidy refuses when both scopes are empty", async () => {
  const { tidy, sent } = setup(fake([]), fake([]))
  await expect(run(tidy)).rejects.toThrow("Memory is empty, nothing to tidy")
  expect(sent).toHaveLength(0)
})

test("memory off refuses both commands without reading stores or sending", async () => {
  const { tidy, toDocs, sent, storesCalls } = setup(fake([entry()]), fake([entry()]), { memoryOff: async () => true })
  await expect(run(tidy)).rejects.toThrow("Memory is off for this agent or session")
  await expect(run(toDocs)).rejects.toThrow("Memory is off for this agent or session")
  expect(storesCalls()).toBe(0)
  expect(sent).toHaveLength(0)
})

test("CLI mode reads bodies with at most 4 reads in flight", async () => {
  const entries = Array.from({ length: 10 }, (_, i) => entry({ memoryId: `e${i}`, title: `T${i}`, body: `body${i}` }))
  const f = fake(entries, false)
  const loaded = await loadEntries(f.store)
  expect(loaded.map((e) => e.body)).toEqual(entries.map((e) => e.body))
  expect(f.peak()).toBeGreaterThan(1)
  expect(f.peak()).toBeLessThanOrEqual(4)
})

test("CLI mode: one unreadable note refuses the whole command", async () => {
  const entries = Array.from({ length: 6 }, (_, i) => entry({ memoryId: `e${i}`, title: `T${i}` }))
  const { tidy, toDocs, sent } = setup(fake([]), fake(entries, false, ["e3"]))
  await expect(run(tidy)).rejects.toThrow("Stored memory could not be read; try again")
  await expect(run(toDocs)).rejects.toThrow("Stored memory could not be read; try again")
  expect(sent).toHaveLength(0)
})

test("a stores() rejection refuses as unreadable", async () => {
  const { tidy, sent } = setup(fake([]), fake([]), {
    stores: async () => {
      throw new Error("boom")
    },
  })
  await expect(run(tidy)).rejects.toThrow("Stored memory could not be read; try again")
  expect(sent).toHaveLength(0)
})

test("to-docs without names sends unflagged project entries only", async () => {
  const p1 = entry({ memoryId: "p1", title: "One" })
  const p2 = entry({ memoryId: "p2", title: "Flag", flagged: true })
  const u = entry({ memoryId: "u1", title: "UserOnly", body: "secret-user" })
  const { toDocs, sent } = setup(fake([u]), fake([p1, p2]))
  await run(toDocs, "/memory-to-docs")
  expect(sent).toHaveLength(1)
  const text = `${TO_DOCS_VISIBLE}\n\n${toDocsInstructions("memory", formatEntry(p1, "project"), false)}`
  expect(sent[0]).toEqual({ sessionID: "s", description: TO_DOCS_VISIBLE, delivery: "queue", text })
  expect(sent[0]?.text).not.toContain("UserOnly")
})

test("to-docs with names sends only those entries", async () => {
  const p1 = entry({ memoryId: "p1", title: "Release flow" })
  const p2 = entry({ memoryId: "p2", title: "Other" })
  const { toDocs, sent } = setup(fake([]), fake([p1, p2]))
  await run(toDocs, "/memory-to-docs Release flow")
  expect(sent[0]?.text).toBe(
    `${TO_DOCS_VISIBLE}\n\n${toDocsInstructions("memory", formatEntry(p1, "project"), true)}`,
  )
})

test("to-docs with a name that matches nothing refuses", async () => {
  const { toDocs, sent } = setup(fake([]), fake([entry()]))
  await expect(run(toDocs, "/memory-to-docs nope")).rejects.toThrow("No project memory matches: nope")
  expect(sent).toHaveLength(0)
})

test("to-docs with a flagged entry named refuses with the held-back list", async () => {
  const p = [entry({ memoryId: "p1", title: "Bad", flagged: true }), entry({ memoryId: "p2", title: "Ok" })]
  const { toDocs, sent } = setup(fake([]), fake(p))
  await expect(run(toDocs, "Bad, Ok, nope")).rejects.toThrow(
    "Held back by the injection filter, check these first: Bad",
  )
  expect(sent).toHaveLength(0)
})

test("to-docs with no names and every project entry flagged refuses with the held-back list", async () => {
  const p = [entry({ memoryId: "p1", title: "Bad", flagged: true }), entry({ memoryId: "p2", title: "Worse", flagged: true })]
  const { toDocs, sent } = setup(fake([entry()]), fake(p))
  await expect(run(toDocs)).rejects.toThrow("Held back by the injection filter, check these first: Bad, Worse")
  expect(sent).toHaveLength(0)
})

test("to-docs with an empty project scope refuses with nothing to move", async () => {
  const { toDocs, sent } = setup(fake([entry()]), fake([]))
  await expect(run(toDocs)).rejects.toThrow("No project memory to move")
  expect(sent).toHaveLength(0)
})

test("to-docs names that share a title refuse; a memoryId is never ambiguous", async () => {
  const p = [entry({ memoryId: "p1", title: "Same" }), entry({ memoryId: "p2", title: "same" }), entry({ memoryId: "p3", title: "Other" })]
  const { toDocs, sent } = setup(fake([]), fake(p))
  await expect(run(toDocs, "Same, Other")).rejects.toThrow(
    "Several project entries share the title: Same; name them by memoryId",
  )
  expect(sent).toHaveLength(0)
  await run(toDocs, "p2")
  expect(sent[0]?.text).toContain("same")
})

test("refusal precedence: held-back, then missing, then ambiguous", async () => {
  const p = [
    entry({ memoryId: "p1", title: "Bad", flagged: true }),
    entry({ memoryId: "p2", title: "Dup" }),
    entry({ memoryId: "p3", title: "dup" }),
  ]
  const { toDocs } = setup(fake([]), fake(p))
  await expect(run(toDocs, "Bad, Dup, nope")).rejects.toThrow("Held back by the injection filter")
  await expect(run(toDocs, "Dup, nope")).rejects.toThrow("No project memory matches: nope")
  await expect(run(toDocs, "Dup")).rejects.toThrow("Several project entries share the title: Dup")
})

test("tidy over two CLI scopes keeps at most 4 reads in flight in total", async () => {
  const mk = (p: string) => Array.from({ length: 10 }, (_, i) => entry({ memoryId: `${p}${i}`, title: `${p}${i}` }))
  const user = fake(mk("u"), false)
  const project = fake(mk("p"), false)
  let inFlight = 0
  let peak = 0
  for (const f of [user, project]) {
    const read = f.store.read.bind(f.store)
    f.store.read = async (id: string) => {
      inFlight++
      peak = Math.max(peak, inFlight)
      try {
        return await read(id)
      } finally {
        inFlight--
      }
    }
  }
  const { tidy, sent } = setup(user, project)
  await run(tidy)
  expect(sent).toHaveLength(1)
  expect(peak).toBeGreaterThan(1)
  expect(peak).toBeLessThanOrEqual(4)
})

test("CLI mode: a failed read stops new reads", async () => {
  const entries = Array.from({ length: 40 }, (_, i) => entry({ memoryId: `e${i}`, title: `T${i}` }))
  const f = fake(entries, false, ["e0"])
  const { tidy } = setup(fake([]), f)
  await expect(run(tidy)).rejects.toThrow("Stored memory could not be read; try again")
  await new Promise((r) => setTimeout(r, 50))
  expect(f.reads().length).toBeLessThanOrEqual(4)
})

test("CLI mode: to-docs naming one entry reads only that entry", async () => {
  const entries = Array.from({ length: 40 }, (_, i) => entry({ memoryId: `e${i}`, title: `T${i}` }))
  const f = fake(entries, false)
  const { toDocs, sent } = setup(fake([]), f)
  await run(toDocs, "/memory-to-docs T7")
  expect(f.reads()).toEqual(["e7"])
  expect(sent).toHaveLength(1)
})

test("CLI mode: to-docs without names reads unflagged entries only", async () => {
  const entries = [entry({ memoryId: "a", title: "A" }), entry({ memoryId: "b", title: "B", flagged: true })]
  const f = fake(entries, false)
  const { toDocs } = setup(fake([]), f)
  await run(toDocs)
  expect(f.reads()).toEqual(["a"])
})

test("an unreadable note is logged with its id; the refusal text stays", async () => {
  const logged: string[] = []
  const entries = [entry({ memoryId: "bad-id", title: "T" })]
  const { tidy } = setup(fake([]), fake(entries, false, ["bad-id"]), { log: (m) => void logged.push(m) })
  await expect(run(tidy)).rejects.toThrow("Stored memory could not be read; try again")
  expect(logged).toHaveLength(1)
  expect(logged[0]).toContain("bad-id")
})
