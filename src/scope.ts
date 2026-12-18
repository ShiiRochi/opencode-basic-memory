import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import path from "node:path"

export type Run = (command: string, args: readonly string[], options: { cwd?: string; timeout: number }) => Promise<string>

export const run: Run = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { cwd: options.cwd, timeout: options.timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || "").trim()
          reject(new Error(detail ? `${error.message}: ${detail}` : error.message))
          return
        }
        resolve(String(stdout))
      },
    )
  })

/**
 * The folder that names a code project: the main worktree of its git repository, so every worktree of one
 * repository shares one memory, as in OpenChamber. A folder outside git names itself.
 */
export async function projectRoot(directory: string, exec: Run = run): Promise<string> {
  try {
    const output = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: directory,
      timeout: 5000,
    })
    const common = output.trim()
    if (!common) return directory
    if (path.basename(common) === ".git") return path.dirname(common)
    // A bare repository: its folder, without a trailing ".git".
    return common.replace(/\.git$/, "")
  } catch {
    return directory
  }
}

/** A folder name safe for Basic Memory: lowercase letters, digits, dots, dashes and underscores. */
export function projectId(root: string, overrides: Readonly<Record<string, string>> = {}): string {
  const override = overrides[path.resolve(root)]
  if (override) return override
  const slug = path
    .basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
  return slug || `project-${createHash("sha1").update(path.resolve(root)).digest("hex").slice(0, 8)}`
}
