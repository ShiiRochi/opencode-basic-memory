import { expect, test } from "bun:test"
import { findRelated, findRestatement, overlap, tokenize } from "../src/similarity.ts"

test("tokenize lowercases, splits on non-letters, drops short and stop words", () => {
  expect([...tokenize("Use the Bun runner for ALL tests, ok?")]).toEqual(["use", "bun", "runner", "all", "tests"])
  expect([...tokenize("Ветки только через rebase")]).toEqual(["ветки", "только", "через", "rebase"])
})

test("overlap is shared over incoming size, 0 for empty incoming", () => {
  expect(overlap(new Set(["a1", "b2", "c3", "d4"]), new Set(["a1", "b2", "z9"]))).toBe(0.5)
  expect(overlap(new Set(), new Set(["a1"]))).toBe(0)
})

test("exact title wins regardless of case", () => {
  const e = [{ title: "Release Branch Naming", body: "x" }]
  expect(findRestatement(e, "release branch naming", "anything else")).toBe(e[0])
})

const stored = { title: "Tests run with bun", body: "Run bun test in the repository root before every commit push" }
// stored tokens: tests run bun test repository root before every commit push

test("75% of incoming tokens restate an entry; below does not", () => {
  // all 6 incoming tokens shared -> 1.0
  expect(findRestatement([stored], "Bun tests", "run test repository root before every commit")).toBe(stored)
  // incoming: bun tests run test repository root before every + 2 foreign = 10 tokens, 8 shared = 0.8 -> restate
  expect(findRestatement([stored], "Bun tests run", "test repository root before every commit alpha beta")).toBe(stored)
  // 6 of 10 shared = 0.6 -> not a restatement
  expect(findRestatement([stored], "Bun tests run", "test repository alpha beta gamma delta epsilon")).toBeUndefined()
  // 7 of 10 = 0.7 -> not a restatement
  expect(findRestatement([stored], "Bun tests run", "test repository root alpha beta gamma delta")).toBeUndefined()
})

test("under 4 tokens only the exact title matches", () => {
  expect(findRestatement([{ title: "Use npm", body: "npm" }], "Use bun", "bun")).toBeUndefined()
})

test("useBodies=false matches exact title only", () => {
  expect(findRestatement([stored], "Bun for tests", stored.body, false)).toBeUndefined()
  expect(findRestatement([stored], "TESTS RUN WITH BUN", "other", false)).toBe(stored)
})

test("related: >=40%, at most 3, highest overlap first", () => {
  // incoming has 10 tokens: alpha bravo charlie delta echo foxtrot golf hotel india juliet
  const mk = (title: string, body: string) => ({ title, body })
  const e30 = mk("e30", "alpha bravo charlie zulu yankee")
  const e45 = mk("e45", "alpha bravo charlie delta zulu yankee")
  const e50 = mk("e50", "alpha bravo charlie delta echo zulu")
  const e60 = mk("e60", "alpha bravo charlie delta echo foxtrot")
  const e90 = mk("e90", "alpha bravo charlie delta echo foxtrot golf hotel india zulu")
  const entries = [e30, e45, e50, e60, e90]
  const related = findRelated(entries, "alpha bravo charlie delta echo", "foxtrot golf hotel india juliet")
  expect(related).toEqual([e90, e60, e50])
  expect(related).not.toContain(e30)
  // 0.4 boundary is inclusive: 4 of 10 shared
  const e40 = mk("e40", "alpha bravo charlie delta")
  expect(findRelated([e30, e40], "alpha bravo charlie delta echo", "foxtrot golf hotel india juliet")).toEqual([e40])
})

test("related: fewer than 4 tokens finds nothing", () => {
  expect(findRelated([{ title: "Use bun", body: "bun" }], "Use bun", "bun")).toEqual([])
})
