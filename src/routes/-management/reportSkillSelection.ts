import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { SKILL_AUDIT_LOG_LIMIT } from "./managementShared";

declare module "@tanstack/history" {
  interface HistoryState {
    reportedSkillId?: Id<"skills">;
  }
}

export function useManagementSkillSelection(
  canRead: boolean,
  search: { view?: string; from?: string; skill?: string; plugin?: string },
  reportedSkillId: unknown,
) {
  // A copied Reports URL has no history payload. Never reinterpret it as a slug search.
  const handoff = search.from !== undefined || reportedSkillId !== undefined;
  const id =
    search.view === "skills" &&
    search.from === "reports" &&
    !search.skill &&
    !search.plugin &&
    typeof reportedSkillId === "string" &&
    reportedSkillId.trim() !== ""
      ? reportedSkillId
      : null;
  const slug = search.skill?.trim();
  const direct = useQuery(
    api.skills.getBySlugForStaff,
    canRead && !handoff && slug ? { slug, auditLogLimit: SKILL_AUDIT_LOG_LIMIT } : "skip",
  );
  const exact = useQuery(
    api.skills.getByIdForStaff,
    canRead && id ? { skillId: id, auditLogLimit: SKILL_AUDIT_LOG_LIMIT } : "skip",
  );
  if (!handoff) return { handoff, selectedSkill: canRead ? direct : null, selectedSlug: slug };
  // No prior detail (or its actions) while the current row is unavailable or pending.
  const selectedSkill =
    canRead && id && (exact === undefined || exact?.skill._id === id) ? exact : null;
  return { handoff, selectedSkill, selectedSlug: selectedSkill?.skill.slug };
}
