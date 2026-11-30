import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { PublicSkillVersionSelection } from "./skills/publicVersions";

/** Batch checked selections without one action RPC per catalog item. */
export async function readPublicSkillVersionSelections(
  ctx: ActionCtx,
  selections: Array<{ skillId: Id<"skills">; versionId: Id<"skillVersions"> }>,
): Promise<PublicSkillVersionSelection[]> {
  const results: PublicSkillVersionSelection[] = [];
  // A selection reads two potentially large documents; keep each transaction
  // below the read-byte limit even for near-limit version file manifests.
  const batchSize = 5;
  for (let offset = 0; offset < selections.length; offset += batchSize * 4) {
    const batches: Array<Promise<PublicSkillVersionSelection[]>> = [];
    for (
      let start = offset;
      start < Math.min(selections.length, offset + batchSize * 4);
      start += batchSize
    ) {
      batches.push(
        ctx.runQuery(internal.skills.getPublicVersionSelectionsInternal, {
          selections: selections.slice(start, start + batchSize),
        }),
      );
    }
    for (const batch of await Promise.all(batches)) results.push(...batch);
  }
  return results;
}

/** Check latest and tag targets together; cached summaries omit lifecycle state. */
export async function resolvePublicSkillVersions(
  ctx: ActionCtx,
  items: Array<{
    skillId: Id<"skills">;
    tags: Record<string, Id<"skillVersions">>;
    latestVersionId?: Id<"skillVersions">;
  }>,
): Promise<Array<{ tags: Record<string, string>; latestVersion: Doc<"skillVersions"> | null }>> {
  const selections = new Map<string, { skillId: Id<"skills">; versionId: Id<"skillVersions"> }>();
  const selectionKey = (skillId: Id<"skills">, versionId: Id<"skillVersions">) =>
    `${skillId}/${versionId}`;
  for (const { skillId, tags, latestVersionId } of items) {
    const versionIds = Object.values(tags);
    if (latestVersionId) versionIds.push(latestVersionId);
    for (const versionId of versionIds)
      selections.set(selectionKey(skillId, versionId), { skillId, versionId });
  }
  const keys = [...selections.keys()].sort();
  const selected = await readPublicSkillVersionSelections(
    ctx,
    keys.map((key) => selections.get(key)!),
  );
  const selectionMap = new Map(keys.map((key, index) => [key, selected[index]]));
  return items.map(({ skillId, tags, latestVersionId }) => {
    const resolved: Record<string, string> = {};
    for (const [tag, versionId] of Object.entries(tags)) {
      const selection = selectionMap.get(selectionKey(skillId, versionId));
      // A published target can outlive a removed or repointed tag in a cached snapshot.
      if (selection?.status === "available" && selection.skill.tags[tag] === versionId)
        resolved[tag] = selection.version.version;
    }
    const latest = latestVersionId
      ? selectionMap.get(selectionKey(skillId, latestVersionId))
      : undefined;
    return {
      tags: resolved,
      latestVersion: latest?.status === "available" ? latest.version : null,
    };
  });
}
