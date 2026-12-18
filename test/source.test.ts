import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { parseOptions } from "../src/options.ts"
import { cliNotes, cliTitles, FileTitles, frontmatterTitle, resolveProject, StaleCache } from "../src/source.ts"

const temp: string[] = []
const tmp = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "bmc-"))
  temp.push(dir)
  return dir
}
afterAll(async () => {
  await Promise.all(temp.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("frontmatterTitle", () => {
  test("reads plain, single-quoted and double-quoted titles", () => {
    expect(frontmatterTitle("---\ntitle: Plain title\ntype: note\n---\nbody")).toBe("Plain title")
    expect(frontmatterTitle("---\ntitle: 'PR lists: it''s short'\n---\n")).toBe("PR lists: it's short")
    expect(frontmatterTitle('---\ntitle: "Quoted \\"one\\""\n---\n')).toBe('Quoted "one"')
    expect(frontmatterTitle("---\r\ntitle: Windows\r\n---\r\n")).toBe("Windows")
  })

  test("ignores files without frontmatter or title", () => {
    expect(frontmatterTitle("# Just markdown\ntitle: no")).toBeUndefined()
    expect(frontmatterTitle("---\ntype: note\n---\n")).toBeUndefined()
  })
})

describe("FileTitles", () => {
  test("lists notes recursively, skips hidden entries and non-Markdown files", async () => {
    const root = await tmp()
    await mkdir(path.join(root, "memory/user/nested"), { recursive: true })
    await mkdir(path.join(root, "memory/user/.hidden"), { recursive: true })
    await writeFile(path.join(root, "memory/user/a.md"), "---\ntitle: First\n---\n")
    await writeFile(path.join(root, "memory/user/nested/No frontmatter.md"), "text")
    await writeFile(path.join(root, "memory/user/.hidden/x.md"), "---\ntitle: Hidden\n---\n")
    await writeFile(path.join(root, "memory/user/image.png"), "")
    await utimes(path.join(root, "memory/user/a.md"), 1000, 1000)
    const titles = await new FileTitles().list(root, "memory/user")
    expect(titles.map((t) => t.title).sort()).toEqual(["First", "No frontmatter"])
    expect(titles.find((t) => t.title === "First")!.updatedAt).toBe(1_000_000)
  })

  test("a missing folder is an empty scope", async () => {
    expect(await new FileTitles().list(await tmp(), "memory/projects/none")).toEqual([])
  })

  test("re-reads a note only when it changed", async () => {
    const root = await tmp()
    await mkdir(path.join(root, "m"))
    const file = path.join(root, "m/n.md")
    await writeFile(file, "---\ntitle: Before\n---\n")
    await utimes(file, 10, 10)
    const titles = new FileTitles()
    expect((await titles.list(root, "m"))[0]!.title).toBe("Before")
    await writeFile(file, "---\ntitle: After\n---\n")
    await utimes(file, 10, 10)
    expect((await titles.list(root, "m"))[0]!.title).toBe("Before")
    await utimes(file, 20, 20)
    expect((await titles.list(root, "m"))[0]!.title).toBe("After")
  })
})

describe("resolveProject", () => {
  const withConfig = async (config: unknown) => {
    const dir = await tmp()
    await writeFile(path.join(dir, "config.json"), JSON.stringify(config))
    return dir
  }

  test("takes the default project and its local folder from Basic Memory 1.x config", async () => {
    const configDir = await withConfig({
      default_project: "main",
      projects: { main: { path: "/notes/main", mode: "local" } },
    })
    expect(await resolveProject(parseOptions({ configDir }))).toEqual({ name: "main", path: "/notes/main" })
  })

  test("reads the older config where a project is just a path", async () => {
    const configDir = await withConfig({ default_project: "main", projects: { main: "/old/main" } })
    expect(await resolveProject(parseOptions({ configDir }))).toEqual({ name: "main", path: "/old/main" })
  })

  test("a cloud project has no local folder unless it is synced", async () => {
    const configDir = await withConfig({
      default_project: "main",
      projects: { main: { path: "main", mode: "cloud" }, synced: { mode: "cloud", local_sync_path: "/sync" } },
    })
    expect(await resolveProject(parseOptions({ configDir }))).toEqual({ name: "main", path: undefined })
    expect(await resolveProject(parseOptions({ configDir, project: "synced" }))).toEqual({ name: "synced", path: "/sync" })
  })

  test("the project option wins, and projectPath skips the config", async () => {
    const configDir = await withConfig({ default_project: "main", projects: { other: { path: "/o" } } })
    expect(await resolveProject(parseOptions({ configDir, project: "other" }))).toEqual({ name: "other", path: "/o" })
    expect(await resolveProject(parseOptions({ projectPath: "/x/notes", configDir: "/nowhere" }))).toEqual({
      name: "notes",
      path: "/x/notes",
    })
  })

  test("fails without any project", async () => {
    await expect(resolveProject(parseOptions({ configDir: await withConfig({}) }))).rejects.toThrow("no Basic Memory project")
    await expect(resolveProject(parseOptions({ configDir: "/nowhere" }))).rejects.toThrow("cannot read Basic Memory config")
  })
})

describe("cliTitles", () => {
  test("pages through bm tool find and keeps titles and dates", async () => {
    const calls: string[][] = []
    const pages = [
      { nodes: [{ type: "file", title: "One", updated_at: "2026-12-18T06:12:29Z" }], has_more: true },
      { nodes: [{ type: "file", name: "Two.md" }, { type: "directory", name: "sub" }], has_more: false },
    ]
    const titles = await cliTitles(parseOptions({ bm: ["uvx", "basic-memory"] }), "main", "memory/user", async (cmd, args) => {
      calls.push([cmd, ...args])
      return "log line\n" + JSON.stringify(pages[calls.length - 1])
    })
    expect(titles).toEqual([
      { title: "One", updatedAt: Date.parse("2026-12-18T06:12:29Z") },
      { title: "Two", updatedAt: 0 },
    ])
    expect(calls[0]).toEqual([
      "uvx", "basic-memory", "tool", "find", "memory/user", "--name", "*.md", "--json",
      "--page-size", "100", "--page", "1", "--project", "main",
    ])
    expect(calls[1]![11]).toBe("2")
  })
})

describe("cliNotes", () => {
  test("maps file_path and note_type", async () => {
    const notes = await cliNotes(parseOptions({ bm: ["bm"] }), "t", "memory/user", async () =>
      JSON.stringify({ nodes: [{ type: "file", name: "Use bun for tests.md", file_path: "memory/user/Use bun for tests.md", title: "Use bun for tests", note_type: "note", updated_at: "2026-12-18T08:32:37Z" }], has_more: false }),
    )
    expect(notes).toEqual([
      { title: "Use bun for tests", filePath: "memory/user/Use bun for tests.md", noteType: "note", updatedAt: Date.parse("2026-12-18T08:32:37Z") },
    ])
  })
})

describe("StaleCache", () => {
  test("serves the cached value and refreshes it in the background after the TTL", async () => {
    let now = 0
    let loads = 0
    const cache = new StaleCache<number>(100, () => now)
    const load = async () => ++loads
    expect(await cache.get("k", load)).toBe(1)
    now = 50
    expect(await cache.get("k", load)).toBe(1)
    now = 150
    expect(await cache.get("k", load)).toBe(1)
    await Bun.sleep(0)
    expect(await cache.get("k", load)).toBe(2)
    expect(loads).toBe(2)
  })

  test("concurrent first reads share one load", async () => {
    let loads = 0
    const cache = new StaleCache<number>(100)
    const load = async () => {
      loads++
      await Bun.sleep(5)
      return 7
    }
    expect(await Promise.all([cache.get("k", load), cache.get("k", load)])).toEqual([7, 7])
    expect(loads).toBe(1)
  })
})
