/* @vitest-environment node */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";
import { describe, expect, it } from "vitest";
import { isArktypeModule, rewriteStringInChecks } from "./safariInOperator";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

function remainingStringInChecks(code: string) {
  let count = 0;
  const pending: unknown[] = [parseAst(code)];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) pending.push(...value);
    else if (typeof value === "object" && value !== null) {
      const node = value as {
        type?: string;
        operator?: string;
        left?: { type?: string; value?: unknown };
      };
      if (
        node.type === "BinaryExpression" &&
        node.operator === "in" &&
        node.left?.type === "Literal" &&
        typeof node.left.value === "string"
      ) {
        count += 1;
      }
      pending.push(...Object.values(value));
    }
  }
  return count;
}

describe("rewriteStringInChecks", () => {
  it.each([
    ['const a = "x" in b;', 'const a = Reflect.has( b, "x");'],
    ['f("x" in a.b.c)', 'f(Reflect.has( a.b.c, "x"))'],
    ['f("x" in d[k])', 'f(Reflect.has( d[k], "x"))'],
    ['f("x" in (c ? y : z))', 'f(Reflect.has( (c ? y : z), "x"))'],
    ["f(!('x' in y))", "f(!(Reflect.has( y, 'x')))"],
    ['function g(o){return"x"in o}', 'function g(o){return Reflect.has( o, "x")}'],
    ['f(("x") in y)', 'f(Reflect.has( y, "x"))'],
    ['f(a && "x" in y || "z" in w)', 'f(a && Reflect.has( y, "x") || Reflect.has( w, "z"))'],
    ['f("x" in (c ? "y" in o : z))', 'f(Reflect.has( (c ? Reflect.has( o, "y") : z), "x"))'],
  ])("rewrites %s", (input, expected) => {
    const result = rewriteStringInChecks(input);
    expect(result.code).toBe(expected);
    expect(remainingStringInChecks(result.code)).toBe(0);
  });

  it("leaves other uses of in, strings and comments alone", () => {
    const input = [
      "for (const k in o) f(k);",
      "f(k in o);",
      'f(" in ");',
      '// "x" in y',
      "f(`x` in o);",
    ].join("\n");
    expect(rewriteStringInChecks(input)).toEqual({ code: input, count: 0 });
  });

  it("keeps the result of every check, including the TypeError for non-objects", () => {
    const expressions = [
      '"a" in o',
      '!("b" in o)',
      'o && "a" in o ? 1 : 2',
      '"toString" in o',
      '"a" in (n ? o : p)',
      '"length" in s',
    ];
    const scopes = [
      { o: { a: 1 }, p: {}, n: true, s: "text" },
      { o: Object.create({ a: 1 }), p: { a: 1 }, n: false, s: [] },
      { o: new Proxy({}, { has: (_target, key) => key === "b" }), p: null, n: true, s: 5 },
    ];
    for (const expression of expressions) {
      const rewritten = rewriteStringInChecks(`(${expression})`).code;
      expect(rewritten).not.toBe(`(${expression})`);
      for (const scope of scopes) {
        const run = (source: string) => {
          try {
            return {
              value: new Function(...Object.keys(scope), `return ${source}`)(
                ...Object.values(scope),
              ) as unknown,
            };
          } catch (error) {
            return { error: (error as Error).constructor.name };
          }
        };
        expect(run(rewritten)).toEqual(run(`(${expression})`));
      }
    }
  });
});

describe("arktype modules", () => {
  it("matches arktype 3, arktype 2 and pre-bundled module ids", () => {
    expect(isArktypeModule("/repo/node_modules/arktype/out/chunk-43Q6XBMZ.js")).toBe(true);
    expect(isArktypeModule("/repo/node_modules/@ark/schema/out/parse.js?v=1")).toBe(true);
    expect(isArktypeModule("/repo/node_modules/.vite/deps/arktype.js?v=abc")).toBe(true);
    expect(
      isArktypeModule("/repo/node_modules/.bun/arktype@3.0.4/node_modules/arktype/out/index.js"),
    ).toBe(true);
    expect(isArktypeModule("/repo/node_modules/arktype/out/index.d.ts")).toBe(false);
    expect(isArktypeModule("/repo/src/lib/arktype/out/x.js")).toBe(false);
  });

  it("rewrites every string-key in check in the installed arktype", () => {
    const files: string[] = [];
    const collect = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) collect(path);
        else if (entry.name.endsWith(".js")) files.push(path);
      }
    };
    const packageDirectories = [join(repoRoot, "node_modules/arktype/out")];
    const scoped = join(repoRoot, "node_modules/@ark");
    if (existsSync(scoped)) {
      for (const name of readdirSync(scoped)) packageDirectories.push(join(scoped, name, "out"));
    }
    for (const directory of packageDirectories) if (existsSync(directory)) collect(directory);
    expect(files.length).toBeGreaterThan(0);

    let rewritten = 0;
    for (const file of files) {
      expect(isArktypeModule(file), file).toBe(true);
      const result = rewriteStringInChecks(readFileSync(file, "utf8"));
      expect(remainingStringInChecks(result.code), file).toBe(0);
      rewritten += result.count;
    }
    // If arktype stops shipping these checks, this test (and the patch) can be retired.
    expect(rewritten).toBeGreaterThan(0);
  });
});
