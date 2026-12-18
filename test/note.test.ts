import { describe, expect, test } from "bun:test"
import { editNote, fileNameFor, frontmatterTitle, memoryType, parseNote, renderNote, slugify, yamlString } from "../src/note.ts"

describe("note format", () => {
  test.each([
    'Release: v2 "beta" # notes',
    "Ветки: только rebase",
    "#hashtag first",
    "it's fine",
    "[bracketed]",
    "plain title",
    " padded ",
    "'quoted'",
    '"dq" start',
    "ends with colon:",
    "back\\slash",
    "- dash",
    "",
  ])("title %p round-trips through renderNote/parseNote and frontmatterTitle", (title) => {
    const text = renderNote({ title, type: "fact", permalink: "p/memory/user/x", body: "b" })
    expect(parseNote(text).title).toBe(title === "" ? undefined : title)
    expect(frontmatterTitle(text)).toBe(title === "" ? undefined : title)
  })

  test("renderNote layout", () => {
    expect(renderNote({ title: "T", type: "fact", permalink: "p", body: "B" })).toBe("---\ntitle: T\ntype: fact\npermalink: p\n---\n\nB\n")
  })

  test("yamlString leaves safe values plain", () => {
    expect(yamlString("plain title")).toBe("plain title")
    expect(yamlString("it's fine")).toBe("it's fine")
    expect(yamlString("a: b")).toBe("'a: b'")
    expect(yamlString("it: 's'")).toBe("'it: ''s'''")
  })

  test("editNote keeps unknown keys and only changes what it is given", () => {
    const before = "---\ntitle: Old\ntype: note\ntags:\n- a\npermalink: p/memory/user/old\nextra: 1\n---\n\nOld body\n"
    const after = editNote(before, { title: "New: one", body: "New body" })
    expect(after).toContain("type: note\ntags:\n- a\npermalink: p/memory/user/old\nextra: 1\n")
    expect(parseNote(after)).toEqual({ title: "New: one", type: "note", body: "New body" })
  })

  test("editNote adds frontmatter to a note that has none", () => {
    expect(parseNote(editNote("Just text", { title: "T", type: "preference" }))).toEqual({ title: "T", type: "preference", body: "Just text" })
  })

  test("editNote appends missing keys and replaces type", () => {
    const after = editNote("---\npermalink: p\n---\n\nB\n", { title: "T", type: "reference" })
    expect(after).toBe("---\npermalink: p\ntitle: T\ntype: reference\n---\n\nB\n")
  })

  test("editNote without body keeps the body byte-for-byte", () => {
    const before = "---\ntitle: A\n---\n\n  Body  \n\n"
    expect(editNote(before, { title: "B" })).toBe("---\ntitle: B\n---\n\n  Body  \n\n")
  })

  test("editNote preserves CRLF line endings", () => {
    const after = editNote("---\r\ntitle: A\r\n---\r\n\r\nB\r\n", { title: "C", type: "fact" })
    expect(after).toBe("---\r\ntitle: C\r\ntype: fact\r\n---\r\n\r\nB\r\n")
  })

  test("parseNote reads the raw type and trims the body", () => {
    expect(parseNote("---\ntitle: 'A'\ntype: 'note'\n---\n\n\nBody\n\n")).toEqual({ title: "A", type: "note", body: "Body" })
    expect(parseNote("  plain  \n")).toEqual({ title: undefined, type: undefined, body: "plain" })
  })

  test("memoryType maps unknown types to fact", () => {
    expect(memoryType("note")).toBe("fact")
    expect(memoryType(undefined)).toBe("fact")
    expect(memoryType("reference")).toBe("reference")
    expect(memoryType("preference")).toBe("preference")
  })

  test("fileNameFor and slugify", () => {
    expect(fileNameFor('a/b: "c"?')).toBe("a b c")
    expect(fileNameFor("///")).toBe("untitled")
    expect(slugify("Use bun for tests")).toBe("use-bun-for-tests")
    expect(slugify("Ветки: только rebase")).toBe("ветки-только-rebase")
  })
})
