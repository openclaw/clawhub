import type { Infer } from "convex/values";
import type { skillsShMirrorStoredRowValidator } from "./skillsShMirrorContract";
import type { SkillsShMirrorGithubPublication } from "./skillsShMirrorCooldown";

export function getSkillsShMirrorClassificationState(
  digest:
    | (Infer<typeof skillsShMirrorStoredRowValidator> & {
        pendingGithubPublication?: SkillsShMirrorGithubPublication;
      })
    | null,
) {
  if (!digest) return null;
  const identity = {
    externalId: digest.externalId,
    slug: digest.slug,
    displayName: digest.displayName,
    ...(digest.sourceContentHash ? { sourceContentHash: digest.sourceContentHash } : {}),
    ...(digest.githubPublication ? { githubPublication: digest.githubPublication } : {}),
    ...(digest.pendingGithubPublication
      ? { pendingGithubPublication: digest.pendingGithubPublication }
      : {}),
  };
  if (
    !digest.inferredCategories ||
    !digest.inferredTopics ||
    !digest.inferredCategoryConfidence ||
    !digest.inferredTopicConfidence ||
    !digest.inferredClassifierVersion ||
    !digest.inferredTopicClassifierVersion ||
    !digest.inferredInputHash ||
    !digest.inferredTopicInputHash ||
    digest.inferredAt === undefined
  ) {
    return digest.githubPublication || digest.pendingGithubPublication ? identity : null;
  }
  return {
    ...identity,
    inferredCategories: digest.inferredCategories,
    inferredTopics: digest.inferredTopics,
    inferredCategoryConfidence: digest.inferredCategoryConfidence,
    inferredTopicConfidence: digest.inferredTopicConfidence,
    inferredClassifierVersion: digest.inferredClassifierVersion,
    inferredTopicClassifierVersion: digest.inferredTopicClassifierVersion,
    inferredInputHash: digest.inferredInputHash,
    inferredTopicInputHash: digest.inferredTopicInputHash,
    inferredAt: digest.inferredAt,
  };
}

export type SkillsShMirrorClassificationState = NonNullable<
  ReturnType<typeof getSkillsShMirrorClassificationState>
>;
