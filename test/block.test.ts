import { describe, expect, test } from "bun:test"
import { build, buildCompact, buildFull } from "../src/block.ts"
import { COMPACT, FULL } from "../src/texts.ts"

const storage = { project: "main", userFolder: "memory/user", projectFolder: "memory/projects/app" }

describe("full style", () => {
  test("empty memory that was read completely says nothing is stored", () => {
    const entries = buildFull({ global: [], project: [] }, storage)
    expect(entries.index).toBe(`${FULL.guidance(storage)}\n\n${FULL.empty}`)
    expect(entries.rules).toBeUndefined()
  })

  test("empty memory with a scope that failed has only the rules", () => {
    expect(buildFull({ global: [], project: null }, storage).index).toBe(FULL.guidance(storage))
  })

  test("titles go newest first under the two headings, as in OpenChamber", () => {
    const entries = buildFull(
      {
        global: [
          { title: "Old preference", updatedAt: 1 },
          { title: "PR lists: one or two sentences per PR", updatedAt: 5 },
        ],
        project: [{ title: "Release branch naming", updatedAt: 3 }],
      },
      storage,
    )
    expect(entries.index).toBe(
      [
        FULL.guidance(storage),
        FULL.titlesIntro,
        "### About the user\n\n- PR lists: one or two sentences per PR\n- Old preference",
        "### About this project\n\n- Release branch naming",
      ].join("\n\n"),
    )
  })

  test("a scope with no titles has no heading", () => {
    const index = buildFull({ global: [], project: [{ title: "Only project", updatedAt: 1 }] }, storage).index!
    expect(index).not.toContain("### About the user")
    expect(index).toContain("### About this project\n\n- Only project")
  })

  test("titles past the limit are counted, and older ones drop with the first that does not fit", () => {
    const global = Array.from({ length: 400 }, (_, i) => ({ title: `User note number ${i}`, updatedAt: 1000 - i }))
    const project = [{ title: "Project note", updatedAt: 5000 }]
    const index = buildFull({ global, project }, storage).index!
    expect(index.length).toBeLessThanOrEqual(8000)
    expect(index).toContain("- User note number 0")
    const kept = index.match(/- User note number \d+/g)!.length
    expect(kept).toBeLessThan(400)
    // The project section comes after the user section, so it is cut too once the budget is spent.
    expect(index).toContain(FULL.omitted(400 - kept + 1, storage))
    expect(index).not.toContain("Project note")
  })

  test("titles are kept on one line", () => {
    const index = buildFull({ global: [{ title: "Two\nlines  here", updatedAt: 1 }], project: [] }, storage).index!
    expect(index).toContain("- Two lines here")
  })
})

describe("compact style", () => {
  test("rules and index are two entries", () => {
    const entries = buildCompact({ global: [{ title: "A", updatedAt: 1 }], project: [] }, storage)
    expect(entries.rules).toBe(`${COMPACT.guidance(storage)}\n\n${COMPACT.titlesIntro}`)
    expect(entries.index).toBe("### About the user\n\n- A")
  })

  test("empty memory: index says nothing is stored only when both scopes were read", () => {
    expect(buildCompact({ global: [], project: [] }, storage).index).toBe(COMPACT.empty)
    expect(buildCompact({ global: null, project: [] }, storage).index).toBeUndefined()
  })
})

test("texts name the project and folders the agent should write to", () => {
  for (const texts of [FULL, COMPACT]) {
    const guidance = texts.guidance(storage)
    expect(guidance).toContain('"main"')
    expect(guidance).toContain("memory/user")
    expect(guidance).toContain("memory/projects/app")
  }
})

describe("tool texts", () => {
  const index = {
    global: [
      { title: "Bad flagged", updatedAt: 9, flagged: true },
      { title: "Good one", updatedAt: 1 },
    ],
    project: [{ title: "Project flagged", updatedAt: 2, flagged: true }],
  }

  test("full style points at the tool, not bm_*", () => {
    const text = build("full", index, storage, undefined, "memory").index!
    expect(text).toContain("memory")
    expect(text).toContain("save")
    expect(text).not.toContain("bm_")
    expect(text).toContain(storage.project)
    expect(text).toContain(storage.userFolder)
  })

  test("compact style points at the tool, not bm_*", () => {
    const entries = build("compact", index, storage, undefined, "memory")
    expect(entries.rules).toContain("memory")
    expect(entries.rules).not.toContain("bm_")
  })

  test("custom tool name is used", () => {
    expect(build("compact", index, storage, undefined, "notes").rules).toContain("notes")
  })

  test("omitted line names the list action", () => {
    const many = { global: Array.from({ length: 400 }, (_, i) => ({ title: `Title number ${i}`, updatedAt: i })), project: [] }
    for (const style of ["full", "compact"] as const) {
      const entries = build(style, many, storage, 3000, "memory")
      const text = entries.index!
      expect(text).toContain("older titles did not fit")
      expect(text).toContain("list")
      expect(text).not.toContain("bm_find")
    }
  })

  test("flagged titles are dropped in both styles, with and without the tool", () => {
    for (const tool of [undefined, "memory"]) {
      for (const style of ["full", "compact"] as const) {
        const text = build(style, index, storage, undefined, tool).index!
        expect(text).toContain("Good one")
        expect(text).not.toContain("Bad flagged")
        expect(text).not.toContain("Project flagged")
      }
    }
  })

  test("an index of only flagged titles shows no title, only the held-back line", () => {
    const all = { global: [{ title: "x", updatedAt: 1, flagged: true }], project: [] }
    const line = "1 memory note is held back because it reads as instructions; see the server log."
    expect(build("full", all, storage).index).toBe(`${FULL.guidance(storage)}\n\n${FULL.empty}\n\n${line}`)
    expect(build("compact", all, storage).index).toBe(`${COMPACT.empty}\n\n${line}`)
  })

  test("held-back line after the titles, naming the tool's list action", () => {
    for (const style of ["full", "compact"] as const) {
      const text = build(style, index, storage, undefined, "notes").index!
      expect(text.endsWith("2 memory notes are held back because they read as instructions; `notes` list marks them flagged.")).toBe(true)
      expect(text.indexOf("Good one")).toBeLessThan(text.indexOf("held back"))
    }
  })

  test("held-back line without the tool points at the server log; singular wording", () => {
    for (const style of ["full", "compact"] as const) {
      const text = build(style, index, storage).index!
      expect(text.endsWith("2 memory notes are held back because they read as instructions; see the server log.")).toBe(true)
      const one = build(style, { global: [{ title: "Good", updatedAt: 1 }], project: [{ title: "Bad", updatedAt: 1, flagged: true }] }, storage, undefined, "memory").index!
      expect(one.endsWith("1 memory note is held back because it reads as instructions; `memory` list marks it flagged.")).toBe(true)
    }
  })

  test("no held-back line when nothing is flagged; the line fits inside the limit", () => {
    for (const style of ["full", "compact"] as const) {
      const clean = { global: [{ title: "Good", updatedAt: 1 }], project: [] }
      expect(build(style, clean, storage, undefined, "memory").index).not.toContain("held back")
      const many = {
        global: Array.from({ length: 400 }, (_, i) => ({ title: `User note number ${i}`, updatedAt: 1000 - i })),
        project: [{ title: "Bad", updatedAt: 1, flagged: true }],
      }
      const text = build(style, many, storage, 3000, "memory").index!
      expect(text.length).toBeLessThanOrEqual(3000)
      expect(text).toContain("1 memory note is held back")
    }
  })
})
