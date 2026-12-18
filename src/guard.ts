const GUARDED = /(?:^|[^A-Za-z0-9])bm_(?:write|edit|move|delete)$/
const MAX_DEPTH = 3

export function isGuardedTool(tool: string): boolean {
  return GUARDED.test(tool)
}

function normalize(value: string, project: string | undefined): string {
  let text = value.toLowerCase()
  if (text.startsWith("/")) text = text.slice(1)
  if (project) {
    const prefix = `${project.toLowerCase()}/`
    if (text.startsWith(prefix)) text = text.slice(prefix.length)
  }
  return text
}

function* strings(input: unknown, depth: number): Generator<string> {
  if (typeof input === "string") {
    yield input
    return
  }
  if (depth >= MAX_DEPTH || input === null || typeof input !== "object") return
  for (const value of Object.values(input)) {
    if (typeof value === "string") yield value
    else yield* strings(value, depth + 1)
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
    if (lowered.some((folder) => text === folder || text.startsWith(`${folder}/`))) return true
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
