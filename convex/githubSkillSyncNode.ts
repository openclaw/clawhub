"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./functions";
import {
  admitSkillsShMirrorScanHandler,
  syncGitHubSkillSourcesHandler,
  verifyGitHubSkillHandler,
} from "./githubSkillSync";
import { getGitHubSyncErrorMessage as getErrorMessage } from "./lib/githubSkillSync";
import { Events, logErrorEvent } from "./lib/observabilityEvents";
import { skillsShMirrorWorkflowRunValidator } from "./lib/skillsShMirrorContract";
import {
  REVIEWED_RESCAN_ALREADY_STARTED,
  REVIEWED_RESCAN_ARTIFACT_CHANGED,
} from "./lib/skillsShMirrorReviewedRescan";

export const syncGitHubSkillSourcesInternal = internalAction({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    try {
      return await syncGitHubSkillSourcesHandler(ctx, args);
    } catch (error) {
      logErrorEvent(Events.GitHubSkillSourceSyncFailed, { error: getErrorMessage(error) });
      throw error;
    }
  },
});

export const verifyGitHubSkillInternal = internalAction({
  args: {
    skillId: v.id("skills"),
    contentHash: v.string(),
    force: v.optional(v.boolean()),
  },
  handler: verifyGitHubSkillHandler,
});

export const admitSkillsShMirrorScanInternal = internalAction({
  args: {
    externalId: v.string(),
    actorUserId: v.id("users"),
    force: v.optional(v.boolean()),
    background: v.optional(v.boolean()),
    reviewedRescan: v.optional(
      v.object({
        runId: v.id("skillsShMirrorRuns"),
        commit: v.string(),
        workflowRun: v.optional(skillsShMirrorWorkflowRunValidator),
      }),
    ),
  },
  handler: async (ctx, args) => {
    try {
      return await admitSkillsShMirrorScanHandler(ctx, args);
    } catch (error) {
      if (
        args.reviewedRescan &&
        !(error instanceof ConvexError && error.data === REVIEWED_RESCAN_ALREADY_STARTED)
      ) {
        await ctx.runMutation(internal.skillsShMirror.recordReviewedRescanFailureInternal, {
          externalId: args.externalId,
          ...args.reviewedRescan,
          artifactChanged:
            error instanceof ConvexError && error.data === REVIEWED_RESCAN_ARTIFACT_CHANGED,
        });
      }
      throw error;
    }
  },
});
