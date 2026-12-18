import { expect, test } from "bun:test"
import type { MemoryEntry } from "../src/store.ts"
import { formatEntry, formatMemory, parseNames, pickEntries, tidyInstructions, toDocsInstructions } from "../src/tidy.ts"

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

test("formatEntry renders title, meta line, empty line, body", () => {
  expect(formatEntry(entry(), "user")).toBe(
    "#### T\nmemoryId: a | scope: user | type: fact | created 2026-01-02 | updated 2026-02-03\n\nB",
  )
  expect(formatEntry(entry({ flagged: true }), "user")).toContain("| updated 2026-02-03 | flagged\n")
})

test("formatMemory renders user then project, empty scope shows No entries.", () => {
  const text = formatMemory({ user: [], project: [entry()] })
  expect(
    text.startsWith(
      "### About the user (scope: user)\n\nNo entries.\n\n### About this project (scope: project)\n\n#### ",
    ),
  ).toBe(true)
})

test("tidyInstructions substitutes tool name and index size", () => {
  const text = tidyInstructions("memory", 8000, "X")
  expect(text).toContain("about 8,000 characters (roughly 150 titles)")
  expect(text).toContain("through the memory tool")
  expect(text).toContain('with memory action "save"')
  expect(text.endsWith("--- STORED MEMORY ---\nX")).toBe(true)
})

test("tidyInstructions with a custom tool name keeps no OpenChamber names", () => {
  const text = tidyInstructions("recall", 12000, "X")
  expect(text).toContain("about 12,000 characters (roughly 226 titles)")
  expect(text).not.toMatch(/openchamber_memory|memory\.(read|list|save|delete)|\(global\)/)
})

test("toDocsInstructions depends on named", () => {
  const named = toDocsInstructions("recall", "X", true)
  expect(named.startsWith("The memory entries below hold project knowledge")).toBe(true)
  const all = toDocsInstructions("recall", "X", false)
  expect(all.startsWith("The memory entries below are everything stored about this project.")).toBe(true)
  expect(all).toContain("keep them in memory. Move each of the rest:")
  for (const text of [named, all]) {
    expect(text).toContain('with recall action "delete"')
    expect(text.endsWith("--- ENTRIES TO MOVE ---\nX")).toBe(true)
    expect(text).not.toMatch(/openchamber_memory|memory\.(read|list|save|delete)/)
  }
})

test("parseNames takes the text with or without the command name", () => {
  expect(parseNames("/memory-to-docs A, B\nC ,", "memory-to-docs")).toEqual(["A", "B", "C"])
  expect(parseNames("A, B\nC ,", "memory-to-docs")).toEqual(["A", "B", "C"])
  expect(parseNames("  ", "memory-to-docs")).toEqual([])
})

test("pickEntries matches by id, then by title, in order, deduped", () => {
  const a = entry({ memoryId: "release-flow", title: "Release flow" })
  const b = entry({ memoryId: "build-flags", title: "Build flags" })
  const r = pickEntries([a, b], ["release FLOW", "build-flags", "nope"])
  expect(r.found).toEqual([a, b])
  expect(r.missing).toEqual(["nope"])
  expect(pickEntries([a, b], ["release-flow", " Release Flow "]).found).toEqual([a])
})

test("pickEntries reports a title shared by several entries as ambiguous, not found", () => {
  const a = entry({ memoryId: "a", title: "Same" })
  const b = entry({ memoryId: "b", title: "same" })
  const r = pickEntries([a, b], ["SAME", "a", "x"])
  expect(r.ambiguous).toEqual(["SAME"])
  expect(r.found).toEqual([a])
  expect(r.missing).toEqual(["x"])
})
