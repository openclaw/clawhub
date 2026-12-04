export type ConnectorApp = { app: { slug: string; name: string; iconUrl?: string }; appId: string };

export function normalizeAppName(name: string) {
  return name.toLowerCase().replace(/[\s_-]+/g, "");
}

const fillers = new Set(
  "install plugin plugins integration integrations connection connections connect app for the my".split(
    " ",
  ),
);
const aliases = new Map([
  ["gcal", "googlecalendar"],
  ["gdrive", "googledrive"],
  ["x", "twitter"],
]);
const generic = new Set(["google", "calendar", "email"]);
export function connectionSearchKey(query: string) {
  const key = query
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter((word) => !fillers.has(word))
    .join("");
  return generic.has(key) ? "" : (aliases.get(key) ?? key);
}
