// Stored shape for terminal publication outcome telemetry. The class list is a
// fixed allowlist; see specs/publication-outcome-alerts.md before extending it.
import { type Infer, v } from "convex/values";

export const publicationOutcomeValidator = v.union(
  v.literal("finalized"),
  v.literal("blocked"),
  v.literal("failed"),
);
export type PublicationOutcome = Infer<typeof publicationOutcomeValidator>;

// Fixed allowlist. Add a class here (and a matcher below) before relying on it;
// anything unrecognized is recorded as `unknown`, which is itself alertable.
export const publicationOutcomeClassValidator = v.union(
  // finalized
  v.literal("published"),
  // blocked by a real verdict
  v.literal("secret_detected"),
  v.literal("policy_blocked"),
  // terminal operational failures
  v.literal("skillspector_provenance"),
  v.literal("skillspector_failed"),
  v.literal("aig_failed"),
  v.literal("aig_evidence_missing"),
  v.literal("compiled_python"),
  v.literal("clawscan_timeout"),
  v.literal("scan_incomplete"),
  v.literal("judge_result_invalid"),
  v.literal("trufflehog_failed"),
  v.literal("cleanup_unconfirmed"),
  v.literal("artifact_rejected"),
  v.literal("artifact_unavailable"),
  v.literal("target_unavailable"),
  v.literal("finalization_failed"),
  v.literal("unknown"),
);
export type PublicationOutcomeClass = Infer<typeof publicationOutcomeClassValidator>;

export const publicationOutcomeAlertRuleValidator = v.union(
  v.literal("burst"),
  v.literal("new_class"),
);
export type PublicationOutcomeAlertRule = Infer<typeof publicationOutcomeAlertRuleValidator>;
