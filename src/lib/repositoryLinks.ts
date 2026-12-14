const GITHUB_REPOSITORY = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)$/u;

export function getRepositoryLinks(sourceRepo: string | null | undefined) {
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
  // Repository metadata is not a place to forward query parameters or fragments.
  url.search = "";
  url.hash = "";
  if (url.hostname === "github.com" && !url.port) {
    const [owner, rawRepo] = url.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/iu, "");
    if (!owner || !repo) return null;
    const label = `${owner}/${repo}`;
    if (!GITHUB_REPOSITORY.test(label) || repo === "." || repo === "..") return null;
    const href = `https://github.com/${label}`;
    // Use the issue list, not /issues/new: publishers keep their configured issue chooser.
    return { href, label, issuesHref: `${href}/issues` };
  }
  return {
    href: url.href,
    label: url.host + url.pathname.replace(/\/$/u, ""),
    issuesHref: null,
  };
}
