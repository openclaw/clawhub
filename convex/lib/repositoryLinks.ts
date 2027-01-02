// Shared by the public Template views and the website, so only one rule decides
// which part of publisher-declared source metadata may be shown.
const GITHUB_REPOSITORY = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)$/u;

// Same segment handling as the publisher CLI (packages/clawhub/src/cli/githubSource.ts).
// Every segment has to decode, or the whole address is rejected.
function decodePathSegments(pathname: string) {
  try {
    return pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
}

/** An HTTP(S) repository URL without credentials, query or fragment, or null. */
export function normalizeRepositoryUrl(sourceRepo: string | null | undefined) {
  const raw = sourceRepo?.trim();
  if (!raw) return null;
  // Match the plugin rail and the publisher CLI: accept GitHub shorthand, git+HTTP(S)
  // repository URLs and GitHub's `git@github.com:owner/repo` clone address.
  const bare = raw.replace(/^git\+/u, "");
  const input = GITHUB_REPOSITORY.test(bare)
    ? `https://github.com/${bare}`
    : bare.replace(/^git@github\.com:/iu, "https://github.com/");
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  if ((url.hostname === "github.com" || url.hostname === "www.github.com") && !url.port) {
    const [owner, rawRepo] = decodePathSegments(url.pathname) ?? [];
    const repo = rawRepo?.replace(/\.git$/iu, "");
    if (!owner || !repo) return null;
    const label = `${owner}/${repo}`;
    if (!GITHUB_REPOSITORY.test(label) || repo === "." || repo === "..") return null;
    return `https://github.com/${label}`;
  }
  // Rebuilt from parts so query parameters and fragments are never carried over.
  return `${url.protocol}//${url.host}${url.pathname}`;
}

export function getRepositoryLinks(sourceRepo: string | null | undefined) {
  const href = normalizeRepositoryUrl(sourceRepo);
  if (!href) return null;
  const url = new URL(href);
  if (url.hostname === "github.com" && !url.port) {
    // Use the issue list, not /issues/new: publishers keep their configured issue chooser.
    return { href, label: url.pathname.slice(1), issuesHref: `${href}/issues` };
  }
  return { href, label: url.host + url.pathname.replace(/\/$/u, ""), issuesHref: null };
}
