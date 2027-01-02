import { describe, expect, it } from "vitest";
import { getRepositoryLinks, normalizeRepositoryUrl } from "./repositoryLinks";

describe("getRepositoryLinks", () => {
  it.each([
    "maker/templates",
    " maker/templates ",
    "https://github.com/maker/templates",
    "http://github.com/maker/templates/",
    "git+https://github.com/maker/templates.git",
    "https://github.com/maker/templates/tree/main",
    "https://github.com/maker/templates.git?token=not-a-secret#readme",
  ])("normalizes a GitHub repository without bypassing issue forms: %s", (sourceRepo) => {
    expect(getRepositoryLinks(sourceRepo)).toEqual({
      href: "https://github.com/maker/templates",
      label: "maker/templates",
      issuesHref: "https://github.com/maker/templates/issues",
    });
  });

  it.each([
    undefined,
    null,
    "",
    " ",
    "not a repository",
    "javascript:alert(1)",
    "data:text/html,bad",
    "file:///etc/passwd",
    "ssh://github.com/maker/templates",
    "https://user:password@github.com/maker/templates",
    "https://user@example.com/maker/templates",
    "https://github.com/maker",
    "maker/.",
    "maker/..",
    "https://github.com/maker/%2e%2e",
  ])("omits missing or unsafe repository links: %s", (sourceRepo) => {
    expect(getRepositoryLinks(sourceRepo)).toBeNull();
  });

  it.each(["gitlab.com", "github.com.example.com", "example.com"])(
    "does not invent GitHub Issues for another host: %s",
    (host) => {
      expect(
        getRepositoryLinks(`https://${host}/maker/templates?token=not-a-secret#readme`),
      ).toEqual({
        href: `https://${host}/maker/templates`,
        label: `${host}/maker/templates`,
        issuesHref: null,
      });
    },
  );

  it("does not infer GitHub Issues for a nonstandard port", () => {
    expect(getRepositoryLinks("https://github.com:8443/maker/templates")?.issuesHref).toBeNull();
  });
});

describe("normalizeRepositoryUrl", () => {
  it.each([
    ["maker/templates", "https://github.com/maker/templates"],
    [
      "git+https://github.com/maker/templates.git?token=x#readme",
      "https://github.com/maker/templates",
    ],
    ["https://git.example.com:8443/a/b?token=x#readme", "https://git.example.com:8443/a/b"],
    ["https://user:password@github.com/maker/templates", null],
    ["git@github.com:maker/templates.git", "https://github.com/maker/templates"],
    ["git+git@github.com:maker/templates", "https://github.com/maker/templates"],
    ["git+maker/templates", "https://github.com/maker/templates"],
    ["git@gitlab.example.com:maker/templates", null],
    ["ssh://git@github.com/maker/templates", null],
    ["https://www.github.com/maker/templates", "https://github.com/maker/templates"],
    ["http://WWW.GitHub.com/maker/templates.git/", "https://github.com/maker/templates"],
    ["https://github.com/maker/%74emplates", "https://github.com/maker/templates"],
    ["https://github.com/%6Daker/templates%2Egit", "https://github.com/maker/templates"],
    ["https://www.github.com/maker/templates/tree/main", "https://github.com/maker/templates"],
    ["https://github.com/maker%2Ftemplates", null],
    ["https://github.com/maker/templates%2Fissues", null],
    ["https://github.com/maker%2Fother/templates", null],
    ["https://github.com/maker/%zz", null],
    ["https://github.com/maker/%E0%A4%A", null],
    ["https://github.com/maker/templates/tree/%zz", null],
    ["https://github.com/maker/%2e%2e", null],
    ["https://github.com/maker/templates%3Ftoken", null],
    ["https://user:password@www.github.com/maker/templates", null],
    ["https://user@www.github.com/maker/%74emplates", null],
    ["https://%75ser:%70assword@github.com/maker/%74emplates", null],
  ])("returns only the public part of %s", (input, expected) => {
    expect(normalizeRepositoryUrl(input)).toBe(expected);
  });
});
