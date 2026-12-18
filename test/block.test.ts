import { describe, expect, test } from "bun:test"
import { buildCompact, buildFull } from "../src/block.ts"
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
