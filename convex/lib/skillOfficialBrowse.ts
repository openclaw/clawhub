import type { IndexKey } from "convex-helpers/server/pagination";
import { getIndexFields } from "convex-helpers/server/stream";
import { compareValues } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import schema from "../schema";
import { isSkillOfficial } from "./badges";

const MAX_OFFICIAL_PUBLISHERS_PROBE = 32;
const MAX_INDEXED_CANDIDATES = 64;

// A sparse Official shelf shouldn't walk a large community catalog. Probe the
// two candidate sources by index with a shared bound. An overflow switches to
// the ordinary cursor-backed digest index; it never truncates membership.
export async function readSmallOfficialSkillPool(ctx: QueryCtx) {
  const grants = await ctx.db
    .query("officialPublishers")
    .withIndex("by_created")
    .take(MAX_OFFICIAL_PUBLISHERS_PROBE + 1);
  if (grants.length > MAX_OFFICIAL_PUBLISHERS_PROBE) return "scan";
  const orgIds = new Set<Id<"publishers">>();
  for (const publisher of await Promise.all(grants.map((grant) => ctx.db.get(grant.publisherId)))) {
    if (
      publisher?.kind !== "org" ||
      publisher.deletedAt !== undefined ||
      publisher.deactivatedAt !== undefined
    )
      continue;
    // This counter is only a query-plan hint; a stale counter cannot omit a row.
    if ((publisher.publishedSkills ?? 0) > MAX_INDEXED_CANDIDATES) return "scan";
    orgIds.add(publisher._id);
  }
  if (orgIds.size === 0) return "curated";

  const ids = new Set<Id<"skills">>();
  for (const orgId of orgIds) {
    const owned = ctx.db
      .query("skills")
      .withIndex("by_owner_publisher_active_updated", (q) =>
        q.eq("ownerPublisherId", orgId).eq("softDeletedAt", undefined),
      );
    for await (const skill of owned) {
      ids.add(skill._id);
      if (ids.size > MAX_INDEXED_CANDIDATES) return "scan";
    }
  }
  if (!ids.size) return "curated";
  const curated = await ctx.db
    .query("curatedSkillSearchDigest")
    .withIndex("by_active_updated", (q) => q.eq("softDeletedAt", undefined))
    .take(MAX_INDEXED_CANDIDATES + 1);
  for (const item of curated) ids.add(item.skillId);
  if (ids.size > MAX_INDEXED_CANDIDATES) return "scan";
  const rows = await Promise.all(
    [...ids].map((id) =>
      ctx.db
        .query("skillSearchDigest")
        .withIndex("by_skill", (q) => q.eq("skillId", id))
        .unique(),
    ),
  );
  return rows.filter(
    (row): row is Doc<"skillSearchDigest"> =>
      !!row &&
      !row.softDeletedAt &&
      (isSkillOfficial(row) || (!!row.ownerPublisherId && orgIds.has(row.ownerPublisherId))),
  );
}

// Use exactly the same index (including the implicit creation time / ID tie
// breakers) as the large-pool path. Its cursors still work if the pool grows.
export function sortOfficialSkillPool(
  rows: Doc<"skillSearchDigest">[],
  index: Parameters<typeof getIndexFields<typeof schema, "skillSearchDigest">>[1],
  dir: "asc" | "desc",
  cursor: IndexKey | undefined,
) {
  const fields = getIndexFields(
    "skillSearchDigest",
    index,
    schema,
  ) as (keyof Doc<"skillSearchDigest">)[];
  const compare = (a: IndexKey, b: IndexKey) => {
    for (let i = 0; i < a.length; i++) {
      const diff = compareValues(a[i], b[i]);
      if (diff) return dir === "asc" ? diff : -diff;
    }
    return 0;
  };
  return rows
    .map((digest) => ({ digest, key: fields.map((field) => digest[field]) as IndexKey }))
    .filter(({ key }) => !cursor || compare(key, cursor) > 0)
    .sort((a, b) => compare(a.key, b.key));
}
