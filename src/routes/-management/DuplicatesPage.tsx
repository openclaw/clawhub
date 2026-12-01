import { Link } from "@tanstack/react-router";
import { Button } from "../../components/ui/button";
import { resolveOwnerParam, type DuplicateCandidateEntry } from "./managementShared";

type DuplicateSkillId = DuplicateCandidateEntry["skill"]["_id"];

function DuplicateSkillLink({ skill, owner }: Pick<DuplicateCandidateEntry, "skill" | "owner">) {
  const ownerParam = resolveOwnerParam(owner?.handle, owner?._id ?? skill.ownerUserId);
  return (
    <Link
      to="/$owner/skills/$slug"
      params={{ owner: ownerParam, slug: skill.slug }}
      className="justify-self-start font-semibold underline! underline-offset-2"
      aria-label={`${skill.displayName} (@${ownerParam}/${skill.slug})`}
    >
      {skill.displayName}
    </Link>
  );
}

export function DuplicatesPage({
  duplicateCandidates,
  onSetDuplicate,
}: {
  duplicateCandidates: DuplicateCandidateEntry[] | undefined;
  onSetDuplicate: (skillId: DuplicateSkillId, canonicalSkillId: DuplicateSkillId) => void;
}) {
  return (
    <div className="management-view">
      <h2 className="section-title text-[1.2rem] m-0">Duplicate candidates</h2>
      <p className="section-subtitle m-0 mt-1">
        Skills whose code fingerprint matches another publisher's — possible copies. Pick the
        canonical original.
      </p>
      <div className="management-list">
        {!duplicateCandidates ? (
          <div className="management-empty">Loading duplicate candidates…</div>
        ) : duplicateCandidates.length === 0 ? (
          <div className="management-empty">No duplicate candidates.</div>
        ) : (
          duplicateCandidates.map((entry) => (
            <div key={entry.skill._id} className="management-item management-dupe">
              <div className="management-dupe-head">
                <div className="management-item-main">
                  <DuplicateSkillLink skill={entry.skill} owner={entry.owner} />
                  <div className="section-subtitle m-0">
                    @{entry.owner?.handle ?? entry.owner?.name ?? "user"} · v
                    {entry.latestVersion?.version ?? "—"} ·{" "}
                    <span className="management-fingerprint">
                      {entry.fingerprint ? entry.fingerprint.slice(0, 8) : "—"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="management-dupe-matches">
                <div className="management-dupe-label">
                  {entry.matches.length === 1 ? "Possible duplicate of" : "Possible duplicates of"}
                </div>
                {entry.matches.map((match) => (
                  <div key={match.skill._id} className="management-dupe-match">
                    <div className="management-item-main">
                      <DuplicateSkillLink skill={match.skill} owner={match.owner} />
                      <div className="section-subtitle m-0">
                        @{match.owner?.handle ?? match.owner?.name ?? "user"} · {match.skill.slug}
                      </div>
                    </div>
                    <div className="management-actions">
                      <Button
                        type="button"
                        onClick={() => onSetDuplicate(entry.skill._id, match.skill._id)}
                      >
                        Mark duplicate
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
