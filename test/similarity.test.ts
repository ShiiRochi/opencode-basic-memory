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
// stored tokens (10): tests run bun test repository root before every commit push

test("75% of incoming tokens restate an entry; below does not", () => {
  // all 9 incoming tokens shared -> 1.0
  expect(findRestatement([stored], "Bun tests", "run test repository root before every commit")).toBe(stored)
  // 11 incoming tokens, 9 shared = 0.82 -> restate
  expect(findRestatement([stored], "Bun tests run", "test repository root before every commit alpha beta")).toBe(stored)
  // 10 incoming tokens, 5 shared = 0.5 -> not a restatement
  expect(findRestatement([stored], "Bun tests run", "test repository alpha beta gamma delta epsilon")).toBeUndefined()
  // 10 incoming tokens, 6 shared = 0.6 -> not a restatement
  expect(findRestatement([stored], "Bun tests run", "test repository root alpha beta gamma delta")).toBeUndefined()
})

test("exactly 75% restates (the comparison is >=), just below does not", () => {
  const entry = { title: "alpha bravo", body: "charlie delta" }
  // incoming zulu alpha bravo charlie: 3 of 4 shared = 0.75
  expect(findRestatement([entry], "zulu alpha", "bravo charlie")).toBe(entry)
  // incoming zulu alpha bravo yankee: 2 of 4 = 0.5
  expect(findRestatement([entry], "zulu alpha", "bravo yankee")).toBeUndefined()
  // 5 of 7 = 0.714
  const wide = { title: "alpha bravo charlie", body: "delta echo" }
  expect(findRestatement([wide], "zulu", "alpha bravo charlie delta echo yankee")).toBeUndefined()
})

test("under 4 tokens only the exact title matches", () => {
  expect(findRestatement([{ title: "Use npm", body: "npm" }], "Use bun", "bun")).toBeUndefined()
})

test("useBodies=false matches exact title only", () => {
  expect(findRestatement([stored], "Bun for tests", stored.body, false)).toBeUndefined()
  expect(findRestatement([stored], "TESTS RUN WITH BUN", "other", false)).toBe(stored)
})

test("related: >=40%, at most 3, highest overlap first", () => {
  // incoming has 10 tokens: alpha bravo charlie delta echo foxtrot golf hotel india juliet.
  // Shared with incoming (names are loose labels, not the share): e30 3 (0.3), e45 4 (0.4), e50 5, e60 6, e90 9.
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
  // 0.4 boundary is inclusive: e40 and e45 share 4 of 10 (e45 only drops out of the top 3)
  const e40 = mk("e40", "alpha bravo charlie delta")
  expect(findRelated([e30, e40], "alpha bravo charlie delta echo", "foxtrot golf hotel india juliet")).toEqual([e40])
})

test("related: exactly 0.4 counts, just under does not", () => {
  const four = { title: "alpha bravo", body: "charlie delta" }
  const three = { title: "alpha bravo", body: "charlie" }
  // incoming has 10 tokens, so 4 shared = 0.4 and 3 shared = 0.3
  expect(findRelated([three, four], "alpha bravo charlie delta echo", "foxtrot golf hotel india juliet")).toEqual([four])
  // 2 of 5 = 0.4 with 5 incoming tokens
  expect(findRelated([{ title: "alpha bravo", body: "x" }], "alpha bravo", "zulu yankee xray")).toHaveLength(1)
})

test("related: fewer than 4 tokens finds nothing", () => {
  expect(findRelated([{ title: "Use bun", body: "bun" }], "Use bun", "bun")).toEqual([])
})
