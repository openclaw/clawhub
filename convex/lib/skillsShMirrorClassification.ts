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
  if (
    !digest ||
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
    return null;
  }
  return {
    externalId: digest.externalId,
    slug: digest.slug,
    displayName: digest.displayName,
    ...(digest.sourceContentHash ? { sourceContentHash: digest.sourceContentHash } : {}),
    ...(digest.githubPublication ? { githubPublication: digest.githubPublication } : {}),
    ...(digest.pendingGithubPublication
      ? { pendingGithubPublication: digest.pendingGithubPublication }
      : {}),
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
