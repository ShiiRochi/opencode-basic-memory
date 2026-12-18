export type MemoryType = "fact" | "preference" | "reference"

export interface ParsedNote {
  readonly title: string | undefined
  readonly type: string | undefined
  readonly body: string
}

/** `fact`, `preference` or `reference`; any other value (such as Basic Memory's `note`) reads as `fact`. */
export function memoryType(value: unknown): MemoryType {
  return value === "preference" || value === "reference" ? value : "fact"
}

// Opening fence, the frontmatter lines (each with its line break), closing fence.
const FRONTMATTER = /^(\uFEFF?---\r?\n)((?:[\s\S]*?\r?\n)?)(---)(?:\r?\n|$)/

function scalar(raw: string): string | undefined {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'") || undefined
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw) || undefined
    } catch {
      return raw.slice(1, -1) || undefined
    }
  }
  return raw.replace(/[ \t]+#.*$/, "") || undefined
}

function frontmatterValue(lines: string, key: string): string | undefined {
  const line = new RegExp(`^${key}:[ \\t]*(.*?)[ \\t]*$`, "m").exec(lines)
  return line ? scalar(line[1]!) : undefined
}

/** Reads the `title` of a note's YAML frontmatter, without a YAML parser. */
export function frontmatterTitle(text: string): string | undefined {
  const match = FRONTMATTER.exec(text)
  return match ? frontmatterValue(match[2]!, "title") : undefined
}

export function parseNote(text: string): ParsedNote {
  const match = FRONTMATTER.exec(text)
  if (!match) return { title: undefined, type: undefined, body: text.trim() }
  return {
    title: frontmatterValue(match[2]!, "title"),
    type: frontmatterValue(match[2]!, "type"),
    body: text.slice(match[0].length).trim(),
  }
}

/** A YAML scalar for `value`: plain when safe, else single-quoted (double-quoted when it has control characters). */
export function yamlString(value: string): string {
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(value)) return JSON.stringify(value)
  const risky =
    value === "" ||
    value !== value.trim() ||
    /^[-?:,[\]{}#&*!|>'"%@`]/.test(value) ||
    value.includes(": ") ||
    value.includes(" #") ||
    value.endsWith(":") ||
    /^(?:true|false|null|yes|no|on|off|y|n|~)$/i.test(value) ||
    /^[-+]?(?:\d[\d_]*)?\.?\d+(?:e[-+]?\d+)?$/i.test(value) ||
    /^0[xo][\da-f]+$/i.test(value)
  return risky ? `'${value.replace(/'/g, "''")}'` : value
}

/** Changes the title, type or body of a note; every other line is kept as it was. */
export function editNote(text: string, change: { title?: string; type?: MemoryType; body?: string }): string {
  const match = FRONTMATTER.exec(text)
  const eol = (match ? match[1]! : text).includes("\r\n") ? "\r\n" : "\n"
  const wanted: [string, string][] = []
  if (change.title !== undefined) wanted.push(["title", yamlString(change.title)])
  if (change.type !== undefined) wanted.push(["type", change.type])

  if (!match) {
    const head = `---${eol}${wanted.map(([key, value]) => `${key}: ${value}${eol}`).join("")}---${eol}${eol}`
    return head + (change.body !== undefined ? change.body + eol : text)
  }

  let lines = match[2]!
  for (const [key, value] of wanted) {
    const line = new RegExp(`^${key}:.*$`, "m")
    lines = line.test(lines) ? lines.replace(line, () => `${key}: ${value}`) : lines + `${key}: ${value}${eol}`
  }
  const rest = text.slice(match[0].length)
  const head = match[1]! + lines + "---"
  if (change.body === undefined) return head + (match[0].endsWith("---") ? "" : match[0].endsWith("\r\n") ? "\r\n" : "\n") + rest
  return head + eol + eol + change.body + eol
}

export function renderNote(note: { title: string; type: MemoryType; permalink: string; body: string }): string {
  return `---\ntitle: ${yamlString(note.title)}\ntype: ${note.type}\npermalink: ${note.permalink}\n---\n\n${note.body}\n`
}

/** A file name (without extension) that is safe on every platform and still reads like the title. */
export function fileNameFor(title: string): string {
  const name = title
    .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // A leading dot would make a hidden file that `list`, the index and Basic Memory never see.
    .replace(/^[.\s]+/, "")
  return name || "untitled"
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
}
