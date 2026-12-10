import { parseAst, type Plugin } from "vite";

// Older Safari/WebKit fails to parse some minified `"key" in value` expressions in
// arktype's code ("Unexpected keyword 'in'", #1554), which blocked the whole site. Every
// such expression in arktype's own modules is rewritten to the equivalent
// `Reflect.has(value, "key")`: both look the key up with [[HasProperty]] and both throw a
// TypeError when value is not an object, so behavior is unchanged.

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };

function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AstNode).type === "string" &&
    typeof (value as AstNode).start === "number"
  );
}

function stringLiteralInChecks(root: AstNode): AstNode[] {
  const found: AstNode[] = [];
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    if (!isNode(value)) continue;
    const left = value.left;
    if (
      value.type === "BinaryExpression" &&
      value.operator === "in" &&
      isNode(left) &&
      left.type === "Literal" &&
      typeof left.value === "string"
    ) {
      found.push(value);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== "start" && key !== "end" && typeof child === "object") pending.push(child);
    }
  }
  return found;
}

/** Rewrites every `"key" in value` in `code`; returns the new code and the rewrite count. */
export function rewriteStringInChecks(code: string): { code: string; count: number } {
  if (!/["'][\s)]*in\b/.test(code)) return { code, count: 0 };
  const checks = stringLiteralInChecks(parseAst(code) as unknown as AstNode);
  if (checks.length === 0) return { code, count: 0 };
  // Each check becomes two edits that never overlap a nested check's own edits: the
  // `"key" in` prefix is replaced and `, "key")` is appended after the whole check, so
  // any parentheses around the right operand stay balanced inside the call.
  const edits: { start: number; end: number; text: string }[] = [];
  for (const check of checks) {
    const left = check.left as AstNode;
    const right = check.right as AstNode;
    const between = code.slice(left.end, right.start);
    const keyword = /^([\s)]*)in(?=[\s(]*$)/.exec(between);
    if (!keyword) {
      throw new Error(`Unexpected tokens around "in" at offset ${check.start}: ${between}`);
    }
    const keywordEnd = left.end + keyword[0].length;
    // Minified code can put the check right after a keyword, as in `return"key"in value`.
    const separator = /[\w$]/.test(code[check.start - 1] ?? "") ? " " : "";
    edits.push({ start: check.start, end: keywordEnd, text: `${separator}Reflect.has(` });
    edits.push({ start: check.end, end: check.end, text: `, ${String(left.raw)})` });
  }
  // Apply from the end so earlier offsets stay valid; at a shared offset, an inner
  // check's closing insertion is applied first so it lands inside the outer one.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let next = code;
  for (const edit of edits) next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
  return { code: next, count: checks.length };
}

const ARKTYPE_MODULE_PATTERNS = [
  // arktype 3 ships everything in the arktype package.
  /\/node_modules\/arktype\/out\/.+\.js$/,
  // arktype 2 split its runtime across @ark/* packages.
  /\/node_modules\/@ark\/[^/]+\/out\/.+\.js$/,
  // Dev servers serve arktype pre-bundled.
  /\/node_modules\/\.vite\/deps\/arktype(?:_[^/]*)?\.js$/,
];

export function isArktypeModule(id: string) {
  const normalized = id.split("?")[0].replace(/\\/g, "/");
  return ARKTYPE_MODULE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function patchArkSafariInOperator(): Plugin {
  return {
    name: "patch-ark-safari-in-operator",
    enforce: "pre",
    transform(code, id) {
      if (!isArktypeModule(id)) return null;
      const result = rewriteStringInChecks(code);
      return result.count > 0 ? { code: result.code, map: null } : null;
    },
  };
}
