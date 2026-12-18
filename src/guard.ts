import path from "node:path"

const GUARDED = /(?:^|[^A-Za-z0-9])bm_(?:write|edit|move|delete)$/
const MAX_DEPTH = 3

export function isGuardedTool(tool: string): boolean {
  return GUARDED.test(tool)
}

/** Keys whose string values are note text, not an address; a body that starts with a folder name is not a write there. */
const TEXT_KEYS = new Set(["content", "text"])

/** An address in the form Basic Memory resolves: `memory://` URLs, `\`, `//`, `./` and `..` all reduce to a plain path. */
function normalize(value: string, project: string | undefined): string {
  let text = value.toLowerCase().trim()
  if (text.startsWith("memory://")) text = text.slice("memory://".length)
  text = text.replace(/\\/g, "/").replace(/\/{2,}/g, "/")
  text = path.posix.normalize(text)
  if (text.startsWith("/")) text = text.slice(1)
  if (project) {
    const prefix = `${project.toLowerCase()}/`
    if (text.startsWith(prefix)) text = text.slice(prefix.length)
  }
  return text.replace(/\/+$/, "")
}

function* strings(input: unknown, depth: number): Generator<string> {
  if (typeof input === "string") {
    yield input
    return
  }
  if (depth >= MAX_DEPTH || input === null || typeof input !== "object") return
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string") {
      if (!TEXT_KEYS.has(key)) yield value
    } else yield* strings(value, depth + 1)
  }
}

export function touchesMemory(
  input: unknown,
  folders: readonly string[],
  project: string | undefined,
): boolean {
  const lowered = folders.map((folder) => folder.toLowerCase())
  for (const value of strings(input, 0)) {
    const text = normalize(value, project)
    if (text === "" || text === ".") continue
    // The folder itself, something inside it, or a directory above it (a move or delete of that directory takes the folder along).
    if (lowered.some((folder) => text === folder || text.startsWith(`${folder}/`) || folder.startsWith(`${text}/`))) return true
  }
  return false
}

export function createGuard(deps: {
  folders: readonly string[]
  project: () => Promise<string | undefined>
  toolName: string
}): (event: { tool: string; input: unknown }) => Promise<void> {
  return async (event) => {
    if (!isGuardedTool(event.tool)) return
    const project = await deps.project()
    if (touchesMemory(event.input, deps.folders, project)) {
      throw new Error(
        `Memory notes are written with the \`${deps.toolName}\` tool, which checks limits and duplicates; use it instead`,
      )
    }
  }
}
