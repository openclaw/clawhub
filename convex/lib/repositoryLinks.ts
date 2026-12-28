// Shared by the public Template views and the website, so only one rule decides
// which part of publisher-declared source metadata may be shown.
const GITHUB_REPOSITORY = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)$/u;

/** An HTTP(S) repository URL without credentials, query or fragment, or null. */
export function normalizeRepositoryUrl(sourceRepo: string | null | undefined) {
  const raw = sourceRepo?.trim();
  if (!raw) return null;
  // Match the plugin rail: accept GitHub shorthand and git+HTTP(S) repository URLs.
  const input = GITHUB_REPOSITORY.test(raw)
    ? `https://github.com/${raw}`
    : raw.replace(/^git\+/u, "");
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  if (url.hostname === "github.com" && !url.port) {
    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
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
