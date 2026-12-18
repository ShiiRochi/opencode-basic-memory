import { describe, expect, test } from "bun:test"
import { parseOptions } from "../src/options.ts"

describe("tool options", () => {
  test("defaults", () => {
    const options = parseOptions({})
    expect(options.tool).toBe(true)
    expect(options.toolName).toBe("memory")
    expect(options.maxUserEntries).toBe(60)
    expect(options.maxProjectEntries).toBe(200)
    expect(options.guardBasicMemoryTools).toBe(true)
  })

  test("tool and guard are off only for false", () => {
    expect(parseOptions({ tool: false }).tool).toBe(false)
    expect(parseOptions({ tool: "no" }).tool).toBe(true)
    expect(parseOptions({ guardBasicMemoryTools: false }).guardBasicMemoryTools).toBe(false)
    expect(parseOptions({ guardBasicMemoryTools: 0 }).guardBasicMemoryTools).toBe(true)
  })

  test("toolName must match the allowed pattern", () => {
    expect(parseOptions({ toolName: "bad name" }).toolName).toBe("memory")
    expect(parseOptions({ toolName: "" }).toolName).toBe("memory")
    expect(parseOptions({ toolName: "x".repeat(65) }).toolName).toBe("memory")
    expect(parseOptions({ toolName: 5 }).toolName).toBe("memory")
    expect(parseOptions({ toolName: "my_mem-2" }).toolName).toBe("my_mem-2")
    expect(parseOptions({ toolName: "x".repeat(64) }).toolName).toBe("x".repeat(64))
  })

  test("entry caps are numbers, else defaults", () => {
    const options = parseOptions({ maxUserEntries: 5, maxProjectEntries: "9" })
    expect(options.maxUserEntries).toBe(5)
    expect(options.maxProjectEntries).toBe(200)
  })

  test("entry caps must be integers of at least 1", () => {
    for (const bad of [0, -3, 2.5, Number.NaN]) {
      const options = parseOptions({ maxUserEntries: bad, maxProjectEntries: bad })
      expect(options.maxUserEntries).toBe(60)
      expect(options.maxProjectEntries).toBe(200)
    }
    expect(parseOptions({ maxUserEntries: 1 }).maxUserEntries).toBe(1)
  })
})
