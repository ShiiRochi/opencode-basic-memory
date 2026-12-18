import { describe, expect, test } from "bun:test"
import { createGuard, isGuardedTool, touchesMemory } from "../src/guard.ts"

const folders = ["memory/user", "memory/projects"]

function guard(project: string | undefined = "main") {
  let calls = 0
  const run = createGuard({
    folders,
    project: async () => {
      calls++
      return project
    },
    toolName: "memory",
  })
  return { run, calls: () => calls }
}

describe("isGuardedTool", () => {
  test("matches prefixed and bare write tools", () => {
    for (const op of ["write", "edit", "move", "delete"]) {
      expect(isGuardedTool(`basic-memory_bm_${op}`)).toBe(true)
      expect(isGuardedTool(`bm_${op}`)).toBe(true)
    }
  })
  test("ignores reads and lookalikes", () => {
    expect(isGuardedTool("basic-memory_bm_read")).toBe(false)
    expect(isGuardedTool("my_bm_writer")).toBe(false)
    expect(isGuardedTool("xbm_write")).toBe(false)
    expect(isGuardedTool("bm_write_more")).toBe(false)
  })
})

describe("touchesMemory", () => {
  test("paths, permalinks, case, leading slash", () => {
    expect(touchesMemory({ directory: "memory/user" }, folders, "main")).toBe(true)
    expect(touchesMemory({ identifier: "main/memory/projects/app/x.md" }, folders, "main")).toBe(true)
    expect(touchesMemory({ identifier: "/Memory/User/x.md" }, folders, undefined)).toBe(true)
    expect(touchesMemory({ identifier: "main/memory/user/x" }, folders, undefined)).toBe(false)
  })
  test("prefix must be a path segment", () => {
    expect(touchesMemory({ directory: "memory/users" }, folders, "main")).toBe(false)
    expect(touchesMemory({ directory: "notes" }, folders, "main")).toBe(false)
  })
  test("depth limit is 3", () => {
    expect(touchesMemory({ a: { b: "memory/user/x" } }, folders, "main")).toBe(true)
    expect(touchesMemory({ a: { b: ["memory/user/x"] } }, folders, "main")).toBe(true)
    expect(touchesMemory({ a: { b: { c: "memory/user/x" } } }, folders, "main")).toBe(true)
    expect(touchesMemory({ a: { b: { c: { d: "memory/user/x" } } } }, folders, "main")).toBe(false)
  })
  test("non-objects are safe", () => {
    expect(touchesMemory(undefined, folders, "main")).toBe(false)
    expect(touchesMemory(null, folders, "main")).toBe(false)
    expect(touchesMemory("memory/user/x", folders, "main")).toBe(true)
  })
})

describe("createGuard", () => {
  test("rejects writes into memory folders", async () => {
    const { run } = guard()
    await expect(
      run({ tool: "basic-memory_bm_write", input: { directory: "memory/user" } }),
    ).rejects.toThrow(
      "Memory notes are written with the `memory` tool, which checks limits and duplicates; use it instead",
    )
    await expect(
      run({ tool: "basic-memory_bm_edit", input: { identifier: "main/memory/projects/app/x.md" } }),
    ).rejects.toThrow()
    await expect(
      run({
        tool: "basic-memory_bm_move",
        input: { identifier: "notes/a.md", destination: "memory/user/a.md" },
      }),
    ).rejects.toThrow()
  })
  test("passes other paths and other tools without resolving the project", async () => {
    const g = guard()
    await g.run({ tool: "basic-memory_bm_write", input: { directory: "notes" } })
    expect(g.calls()).toBe(1)
    await g.run({ tool: "basic-memory_bm_read", input: { identifier: "memory/user/x.md" } })
    await g.run({ tool: "my_bm_writer", input: { directory: "memory/user" } })
    expect(g.calls()).toBe(1)
  })
  test("unresolved project still guards plain paths", async () => {
    const { run } = guard(undefined)
    await expect(
      run({ tool: "bm_delete", input: { identifier: "memory/user/x.md" } }),
    ).rejects.toThrow()
  })
})
