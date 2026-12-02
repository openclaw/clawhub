import { expect, test } from "@playwright/test";
import { api } from "../../convex/_generated/api";
import { expectHealthyPage, trackRuntimeErrors, waitForHydration } from "../helpers/runtimeErrors";
import { installLocalGitHubFixture } from "./github-org-refresh";
import { signInAsLocalPersona } from "./helpers";

test.skip(
  process.env.VITE_ENABLE_DEV_AUTH !== "1",
  "publisher GitHub profile tests require the local dev auth runner",
);

test.setTimeout(180_000);

test("org admins can link a verified GitHub organization to the public profile", async ({
  page,
}, testInfo) => {
  const errors = trackRuntimeErrors(page);

  await signInAsLocalPersona(page, "officialOrgMember");
  errors.length = 0;

  await page.goto("/settings?view=organizations", { waitUntil: "domcontentloaded" });
  await waitForHydration(page);

  const githubOrgSelect = page.getByRole("combobox", { name: "GitHub organization" });
  await expect(githubOrgSelect).toBeVisible({ timeout: 30_000 });

  if ((await githubOrgSelect.textContent())?.includes("@trycua")) {
    await githubOrgSelect.click();
    await page.getByRole("option", { name: "No GitHub organization" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Organization updated", { exact: true })).toBeVisible();
  }

  await githubOrgSelect.click();
  await page.getByRole("option", { name: "@trycua · member" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Organization updated", { exact: true })).toBeVisible();

  await page.goto("/local-official-org", { waitUntil: "domcontentloaded" });
  await waitForHydration(page);

  const githubLink = page.getByRole("link", { name: "GitHub · @trycua" });
  await expect(githubLink).toHaveAttribute("href", "https://github.com/trycua");
  await page.screenshot({
    path: testInfo.outputPath("publisher-github-profile.png"),
    fullPage: true,
  });

  await expectHealthyPage(page, errors);
});

test("Refresh keeps an ordinary GitHub user's session and selected publisher across tabs", async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await installLocalGitHubFixture(page, baseURL);
  await page.goto("/settings?view=organizations");
  await page.getByRole("main").getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(page.getByRole("region", { name: /^Organizations\b/ })).toBeVisible();
  const actor = await fixture.userClient(page);
  const before = await actor.query(api.users.me, {});
  expect(before?._id).toBeTruthy();
  const handles = ["refresh-a-", "refresh-b-"].map((prefix) => prefix + Date.now().toString(36));
  for (const handle of handles)
    await actor.mutation(api.publishers.createOrg, { handle, displayName: handle });
  const managed = page.getByRole("combobox", { name: "Manage organization" });
  await expect(managed).toBeVisible();
  // Refresh the non-default publisher; a lost ownerHandle would select the first one.
  const selected = (await managed.textContent())!.includes(handles[0]!) ? handles[1]! : handles[0]!;
  await managed.click();
  await page.getByRole("option", { name: "@" + selected + " · owner" }).click();
  const completed = await fixture.pinLateRefresh();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await completed();
  const returnTo = "/settings?view=organizations&ownerHandle=" + selected;
  await expect(page).toHaveURL(new URL(returnTo, baseURL).href);
  await expect(managed).toContainText("@" + selected);
  expect((await (await fixture.userClient(page)).query(api.users.me, {}))?._id).toBe(before!._id);
  await page.getByRole("combobox", { name: "GitHub organization" }).click();
  await page.getByRole("option", { name: "@" + fixture.org.login + " · member" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("You have unsaved changes.")).toHaveCount(0);
  const fresh = await context.newPage();
  await fresh.goto(returnTo);
  await expect(fresh.getByRole("combobox", { name: "Manage organization" })).toContainText(
    "@" + selected,
  );
  await expect(fresh.getByRole("combobox", { name: "GitHub organization" })).toContainText(
    "@" + fixture.org.login,
  );
  const persisted = await fixture.userClient(fresh);
  expect((await persisted.query(api.users.me, {}))?._id).toBe(before!._id);
  const publishers = await persisted.query(api.publishers.listMine, {
    includePublishedItems: false,
  });
  expect(publishers.find((row) => row.publisher.handle === selected)?.publisher.githubOrgId).toBe(
    fixture.org.githubOrgId,
  );
});
