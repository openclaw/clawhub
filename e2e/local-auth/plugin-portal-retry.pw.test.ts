import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { signInAsLocalPersona } from "./helpers";

test.skip(process.env.VITE_ENABLE_DEV_AUTH !== "1", "Requires the disposable local-auth runner");

test("a bundle retries its upload, then its accepted release without transferring the archive again", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const cloud = new URL(process.env.VITE_CONVEX_URL!);
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  expect(cloud.hostname).toBe("127.0.0.1");
  const name = "portal-proof-" + crypto.randomUUID().slice(0, 8);
  const folder = await mkdtemp(join(tmpdir(), "clawhub-portal-"));
  const primary = JSON.stringify({
    name,
    version: "1.2.3",
    description: "Local book collection skill bundle",
  });
  const secondary = JSON.stringify({ name: "other-host-metadata", version: "0.0.1" });
  const skills = Object.fromEntries(
    ["index", "catalog"].map((s) => [
      "skills/" + s + "/SKILL.md",
      "---\nname: " +
        s +
        "\ndescription: Print a sorted local book listing.\n---\n\n# Book listing\nList the books alphabetically.\n",
    ]),
  );
  const fixture = {
    ".codex-plugin/plugin.json": primary,
    ".claude-plugin/plugin.json": secondary,
    "README.md": "# Local book collection\nA tiny local proof bundle.\n",
    ...skills,
  };
  const receipts: string[] = [];
  let posts = 0;
  try {
    for (const [path, text] of Object.entries(fixture)) {
      await mkdir(join(folder, ...path.split("/").slice(0, -1)), { recursive: true });
      await writeFile(join(folder, path), text);
    }
    // Only deliberately drop responses. Never invent a successful storage or publish reply.
    await context.routeWebSocket(
      (url) => url.host === cloud.host,
      (socket) => {
        const server = socket.connectToServer();
        const publishes = new Set<number>();
        socket.onMessage((raw) => {
          const m = JSON.parse(String(raw));
          if (m.type === "Action" && m.udfPath === "pluginPortalUploads:publish")
            publishes.add(m.requestId);
          server.send(raw);
        });
        server.onMessage((raw) => {
          const m = JSON.parse(String(raw));
          if (m.type === "ActionResponse" && publishes.delete(m.requestId) && m.success) {
            receipts.push(m.result.attemptId);
            if (receipts.length === 1) {
              socket.send(
                JSON.stringify({
                  type: "ActionResponse",
                  requestId: m.requestId,
                  success: false,
                  result: "Simulated lost submission response",
                  logLines: [],
                }),
              );
              return;
            }
          }
          socket.send(raw);
        });
      },
    );
    await page.route(
      (url) => url.origin === cloud.origin && url.pathname.startsWith("/api/storage"),
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        posts++;
        if (posts === 1) return route.abort("connectionreset");
        const bytes = route.request().postDataBuffer();
        expect(bytes).not.toBeNull();
        const archive = unzipSync(new Uint8Array(bytes!));
        expect(Object.keys(archive).sort()).toEqual(Object.keys(fixture).sort());
        for (const [path, text] of Object.entries(fixture))
          expect(new TextDecoder().decode(archive[path])).toBe(text);
        await route.continue();
      },
    );
    await signInAsLocalPersona(page, "owner");
    await page.goto("/plugins/publish");
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
    await expect(page.locator("#pluginFamily")).toHaveText("Bundle plugin");
    await expect(page.locator("#pluginName")).toHaveValue(name);
    await expect(page.locator("#pluginVersion")).toHaveValue("1.2.3");
    await page.getByRole("button", { name: "Publish plugin", exact: true }).click();
    const alert = page.locator(".plugin-publish-error-text");
    await expect(alert).toContainText("without selecting it again");
    const reference = await alert.locator("code").textContent();
    expect(reference).toMatch(/^[0-9a-f-]{36}$/);
    expect(posts).toBe(1);
    await page.getByRole("button", { name: "Retry upload", exact: true }).click();
    await expect(alert).toContainText("without uploading it again", { timeout: 45_000 });
    await expect(alert.locator("code")).toHaveText(reference!);
    expect(posts).toBe(2);
    expect(receipts).toHaveLength(1);
    await page.getByRole("button", { name: "Retry release", exact: true }).click();
    await expect.poll(() => receipts.length).toBe(2);
    expect(receipts[0]).toBeTruthy();
    expect(receipts[1]).toBe(receipts[0]);
    expect(posts).toBe(2);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
