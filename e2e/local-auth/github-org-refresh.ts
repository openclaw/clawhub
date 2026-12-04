import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import convexBrowser from "convex/browser";
import convexServer from "convex/server";

const { ConvexHttpClient } = convexBrowser;
const { makeFunctionReference } = convexServer;

function loopback(url: string | undefined) {
  if (!url) throw new Error("Missing disposable local-auth runner URL");
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(parsed.hostname)) {
    throw new Error("GitHub fixture only runs against the loopback local-auth runner");
  }
  return parsed.origin;
}

// Replace the provider trip only. The browser starts real GitHub sign-in and
// stores its verifier. Convex Auth's actual callback mutations bind the same
// synthetic GitHub account and issue its single-use code; the application
// must redeem it and pass the normal publisher & membership checks to save.
export async function installLocalGitHubFixture(page: Page, baseURL: string | undefined) {
  const app = loopback(baseURL);
  const site = loopback(process.env.VITE_CONVEX_SITE_URL);
  const cloud = loopback(process.env.VITE_CONVEX_URL);
  const config = JSON.parse(readFileSync(".convex/local/default/config.json", "utf8")) as {
    ports: { cloud: number; site: number };
    adminKey: string;
  };
  if (
    Number(new URL(cloud).port) !== config.ports.cloud ||
    Number(new URL(site).port) !== config.ports.site
  )
    throw new Error("Local-auth fixture deployment does not match the runner");
  const admin = new ConvexHttpClient(cloud) as InstanceType<typeof ConvexHttpClient> & {
    setAdminAuth(key: string): void;
  };
  admin.setAdminAuth(config.adminKey);
  const store = makeFunctionReference<"mutation">("auth:store");
  const providerAccountId = String(Date.now());
  const org = { githubOrgId: "70002345", login: "fixture-refreshed-org", role: "member" };
  let visits = 0;
  await page.route(site + "/api/auth/signin/github?*", async (route) => {
    const url = new URL(route.request().url());
    const destination = new URL(url.searchParams.get("redirectTo") ?? "/", app);
    if (destination.origin !== app || destination.pathname !== "/settings")
      throw new Error("Unexpected settings callback destination");
    const signature = randomUUID();
    await admin.mutation(store, {
      args: { type: "verifierSignature", verifier: url.searchParams.get("code"), signature },
    });
    const now = Date.now();
    const code: string = await admin.mutation(store, {
      args: {
        type: "userOAuth",
        provider: "github",
        providerAccountId,
        signature,
        profile: {
          name: "refresh-fixture-" + providerAccountId,
          // The fixture is already profile-synced. Do not queue a GitHub API call.
          githubProfileSyncedAt: now,
          githubOrgMembershipSync: {
            syncedAt: now,
            truncated: false,
            memberships: ++visits === 1 ? [] : [org],
          },
        },
      },
    });
    destination.searchParams.set("code", code);
    await route.fulfill({
      status: 302,
      headers: { Location: destination.href, "Cache-Control": "no-store" },
    });
  });
  const storageKey = (name: string) =>
    "__convexAuth" + name + "_" + cloud.replace(/[^a-zA-Z0-9]/g, "");
  return {
    org,
    userClient: async (tab: Page) => {
      const token = await tab.evaluate((key) => localStorage.getItem(key), storageKey("JWT"));
      if (!token) throw new Error("Expected a persisted local user session");
      const client = new ConvexHttpClient(cloud);
      client.setAuth(token);
      return client;
    },
    pinLateRefresh: async () => {
      const oldRefresh = await page.evaluate(
        (key) => localStorage.getItem(key),
        storageKey("RefreshToken"),
      );
      if (!oldRefresh) throw new Error("Expected an original local session");
      let acknowledged!: () => void;
      const redeemed = new Promise<void>((resolve) => {
        acknowledged = resolve;
      });
      await page.exposeFunction("fixtureCodeRedeemed", acknowledged);
      await page.addInitScript(() =>
        window.addEventListener(
          "clawhub:login-acknowledged",
          () => Reflect.get(window, "fixtureCodeRedeemed")(),
          { once: true },
        ),
      );
      let staleRequest: Promise<void> | undefined;
      await page.route(cloud + "/api/action", async (route) => {
        if (route.request().postDataJSON()?.args?.[0]?.refreshToken !== oldRefresh)
          return route.continue();
        // Delay delivery, not the response data. After redemption the server
        // really has invalidated the original refresh token and returns null.
        staleRequest = redeemed.then(async () => {
          await route.fulfill({ response: await route.fetch({ maxRedirects: 0 }) });
        });
        await staleRequest;
      });
      return async () => {
        await redeemed;
        await staleRequest;
      };
    },
  };
}
