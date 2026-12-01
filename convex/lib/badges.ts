import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { hasOfficialPublisherRow } from "./officialPublishers";

type BadgeKind = Doc<"skillBadges">["kind"];

export type SkillBadgeMap = Partial<Record<BadgeKind, { byUserId: Id<"users">; at: number }>>;

export type SkillBadgeSource = { badges?: SkillBadgeMap | null };

type BadgeCtx = Pick<QueryCtx, "db">;

export function isSkillHighlighted(skill: SkillBadgeSource) {
  return Boolean(skill.badges?.highlighted);
}

export function isSkillOfficial(skill: SkillBadgeSource) {
  return Boolean(skill.badges?.official);
}

/** Catalog identity only. Personal publisher badges do not endorse their artifacts. */
export function isEffectivelyOfficialSkill(
  skill: SkillBadgeSource,
  owner?: { kind?: "user" | "org"; official?: boolean } | null,
) {
  return isSkillOfficial(skill) || (owner?.kind === "org" && owner.official === true);
}

// Cache only within this read snapshot. A stale digest or a grant left on a
// deactivated publisher cannot establish an artifact's Official eligibility.
const officialSkillOwners = new WeakMap<
  BadgeCtx,
  Map<Id<"publishers">, Promise<Doc<"publishers"> | null>>
>();

export function getOfficialSkillOwner(ctx: BadgeCtx, id?: Id<"publishers">) {
  if (!id) return Promise.resolve(null);
  let owners = officialSkillOwners.get(ctx);
  if (!owners) officialSkillOwners.set(ctx, (owners = new Map()));
  let result = owners.get(id);
  if (!result) {
    result = hasOfficialPublisherRow(ctx, id).then(async (official) => {
      if (!official) return null;
      const owner = await ctx.db.get(id);
      return owner && owner.deletedAt === undefined && owner.deactivatedAt === undefined
        ? owner
        : null;
    });
    owners.set(id, result);
  }
  return result;
}

export function isSkillDeprecated(skill: SkillBadgeSource) {
  return Boolean(skill.badges?.deprecated);
}

export function buildBadgeMap(records: Doc<"skillBadges">[]): SkillBadgeMap {
  return records.reduce<SkillBadgeMap>((acc, record) => {
    acc[record.kind] = { byUserId: record.byUserId, at: record.at };
    return acc;
  }, {});
}

export async function getSkillBadgeMap(
  ctx: BadgeCtx,
  skillId: Id<"skills">,
): Promise<SkillBadgeMap> {
  const records = await ctx.db
    .query("skillBadges")
    .withIndex("by_skill", (q) => q.eq("skillId", skillId))
    .take(10);
  return buildBadgeMap(records);
}

export async function getSkillBadgeMaps(
  ctx: BadgeCtx,
  skillIds: Array<Id<"skills">>,
): Promise<Map<Id<"skills">, SkillBadgeMap>> {
  const entries = await Promise.all(
    skillIds.map(async (skillId) => [skillId, await getSkillBadgeMap(ctx, skillId)] as const),
  );
  return new Map(entries);
}
