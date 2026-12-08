import { Link } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type RefObject,
} from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "../../components/ui/button";
import { resolveOwnerParam, type DuplicateCandidateEntry } from "./managementShared";

type DuplicateSkillId = DuplicateCandidateEntry["skill"]["_id"];
type DuplicateFeedback = {
  state: "pending" | "failed" | "success";
  candidateAddress: string;
  originalId: DuplicateSkillId;
  originalAddress: string;
};
type Notices = {
  recent: readonly { id: DuplicateSkillId; result: DuplicateFeedback }[];
  olderFailed: number;
  olderSucceeded: number;
};
type Snapshot = {
  actions: ReadonlyMap<DuplicateSkillId, DuplicateFeedback>;
  notices: Notices;
};
const emptyNotices: Notices = { recent: [], olderFailed: 0, olderSucceeded: 0 };
const emptySnapshot: Snapshot = { actions: new Map(), notices: emptyNotices };
const MAX_RECENT_NOTICES = 5;

function addNotice(notices: Notices, id: DuplicateSkillId, result: DuplicateFeedback): Notices {
  const recent = notices.recent.filter((notice) => notice.id !== id);
  recent.push({ id, result });
  const oldest = recent.length > MAX_RECENT_NOTICES ? recent.shift() : undefined;
  return {
    recent,
    olderFailed: notices.olderFailed + Number(oldest?.result.state === "failed"),
    olderSucceeded: notices.olderSucceeded + Number(oldest?.result.state === "success"),
  };
}

function createDuplicateActions() {
  let snapshot = emptySnapshot;
  const shownInline = new Set<DuplicateSkillId>();
  const listeners = new Set<() => void>();
  function publish(next: Snapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reconcileQueue(ids: ReadonlySet<DuplicateSkillId>, rendered: Snapshot["actions"]) {
      let actions: Map<DuplicateSkillId, DuplicateFeedback> | undefined;
      let notices = snapshot.notices;
      for (const [id, result] of snapshot.actions) {
        if (result.state === "pending") continue;
        if (ids.has(id)) {
          // A render of the older pending state does not acknowledge the final result.
          if (rendered.get(id) === result) shownInline.add(id);
          continue;
        }
        actions ??= new Map(snapshot.actions);
        actions.delete(id);
        if (!shownInline.delete(id)) notices = addNotice(notices, id, result);
      }
      if (actions) publish({ actions, notices });
    },
    dismiss() {
      publish({ actions: snapshot.actions, notices: emptyNotices });
    },
    async mark(
      id: DuplicateSkillId,
      target: Omit<DuplicateFeedback, "state">,
      mutate: () => Promise<unknown>,
    ) {
      // Register before calling Convex; route teardown cannot unlock another instance.
      if (snapshot.actions.get(id)?.state === "pending") return;
      shownInline.delete(id);
      publish({
        actions: new Map(snapshot.actions).set(id, { ...target, state: "pending" }),
        notices: {
          ...snapshot.notices,
          recent: snapshot.notices.recent.filter((notice) => notice.id !== id),
        },
      });
      let state: "success" | "failed";
      try {
        await mutate();
        state = "success";
      } catch {
        state = "failed";
      }
      // Placement waits for a real list render so a batched row removal cannot lose the result.
      publish({ ...snapshot, actions: new Map(snapshot.actions).set(id, { ...target, state }) });
    },
  };
}

// The browser Convex client survives app navigation. Different staff accounts never share results.
const actionsByClient = new WeakMap<
  object,
  Map<Id<"users">, ReturnType<typeof createDuplicateActions>>
>();
function getDuplicateActions(client: object, staffId: Id<"users">) {
  let staff = actionsByClient.get(client);
  if (!staff) {
    staff = new Map();
    actionsByClient.set(client, staff);
  }
  let actions = staff.get(staffId);
  if (!actions) {
    actions = createDuplicateActions();
    staff.set(staffId, actions);
  }
  return actions;
}

function getSkillReference({ skill, owner }: Pick<DuplicateCandidateEntry, "skill" | "owner">) {
  const ownerParam = resolveOwnerParam(owner?.handle, owner?._id ?? skill.ownerUserId);
  const address = `@${ownerParam}/${skill.slug}`;
  return {
    address,
    displayName: skill.displayName,
    label: `${skill.displayName} (${address})`,
    ownerParam,
    slug: skill.slug,
  };
}

function DuplicateSkillLink({ skill }: { skill: ReturnType<typeof getSkillReference> }) {
  return (
    <Link
      to="/$owner/skills/$slug"
      params={{ owner: skill.ownerParam, slug: skill.slug }}
      className="justify-self-start font-semibold underline! underline-offset-2"
      aria-label={skill.label}
    >
      {skill.displayName}
    </Link>
  );
}

function DuplicateActionButton({
  headingRef,
  ...props
}: ComponentPropsWithoutRef<typeof Button> & { headingRef: RefObject<HTMLHeadingElement | null> }) {
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const attach = useCallback(
    (node: HTMLButtonElement | null) => {
      const previous = actionRef.current;
      actionRef.current = node;
      if (node || !previous || previous.ownerDocument.activeElement !== previous) return;

      // Reactive queue updates can remove the focused match. Don't move focus
      // on a tab change, or if the user already focused something else.
      queueMicrotask(() => {
        const heading = headingRef.current;
        const document = previous.ownerDocument;
        if (
          heading?.isConnected &&
          !previous.isConnected &&
          document.activeElement === document.body
        ) {
          heading.focus();
        }
      });
    },
    [headingRef],
  );
  return <Button {...props} ref={attach} />;
}

function duplicateMessage({ state, candidateAddress, originalAddress }: DuplicateFeedback) {
  if (state === "pending")
    return `Marking ${candidateAddress} as a duplicate of ${originalAddress}…`;
  if (state === "success")
    return `Marked ${candidateAddress} as a duplicate of ${originalAddress}.`;
  return `Could not mark ${candidateAddress} as a duplicate of ${originalAddress}.`;
}

function DuplicateQueueStatus({
  count,
  hasActionFeedback,
}: {
  count: number | undefined;
  hasActionFeedback: boolean;
}) {
  const [initialStatus, setInitialStatus] = useState<"loading" | number | "quiet">(
    count === undefined ? "loading" : "quiet",
  );
  if (initialStatus !== "quiet") {
    // Announce only the first query result. Later queue changes must not compete with action feedback.
    const nextStatus =
      hasActionFeedback || (initialStatus !== "loading" && initialStatus !== count)
        ? "quiet"
        : (count ?? "loading");
    if (nextStatus !== initialStatus) setInitialStatus(nextStatus);
  }

  const placeholder =
    count === undefined
      ? "Loading duplicate candidates…"
      : count === 0
        ? "No duplicate candidates to display for this recent skill window."
        : null;
  const announce = initialStatus !== "quiet";
  return (
    <>
      <div role="status" className={announce && placeholder ? "management-empty" : "sr-only"}>
        {announce
          ? (placeholder ??
            `${count} duplicate ${count === 1 ? "candidate" : "candidates"} loaded.`)
          : null}
      </div>
      {!announce && placeholder ? <div className="management-empty">{placeholder}</div> : null}
    </>
  );
}

export function DuplicatesPage({
  staffId,
  duplicateCandidates,
  onSetDuplicate,
}: {
  staffId: Id<"users">;
  duplicateCandidates: DuplicateCandidateEntry[] | undefined;
  onSetDuplicate: (
    skillId: DuplicateSkillId,
    canonicalSkillId: DuplicateSkillId,
  ) => Promise<unknown>;
}) {
  const feedbackPrefix = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const actions = getDuplicateActions(useConvex(), staffId);
  const { actions: feedback, notices } = useSyncExternalStore(
    actions.subscribe,
    actions.getSnapshot,
    () => emptySnapshot,
  );
  useLayoutEffect(() => {
    if (duplicateCandidates) {
      actions.reconcileQueue(new Set(duplicateCandidates.map(({ skill }) => skill._id)), feedback);
    }
  }, [actions, duplicateCandidates, feedback]);
  const hasNotices =
    notices.recent.length > 0 || notices.olderFailed > 0 || notices.olderSucceeded > 0;

  return (
    <div className="management-view">
      <h2 ref={headingRef} tabIndex={-1} className="section-title text-[1.2rem] m-0">
        Duplicate candidates
      </h2>
      <p className="section-subtitle m-0 mt-1">
        Checks up to 20 non-deleted skills from the 100 newest skills for matching code
        fingerprints. Older candidates may not appear. For each candidate, choose which match to
        treat as the original.
      </p>
      <div role="status">
        {notices.recent
          .filter(({ result }) => result.state === "success")
          .map(({ id, result }) => (
            <p key={id} className="m-0 mt-2 text-sm [overflow-wrap:anywhere]">
              {duplicateMessage(result)}
            </p>
          ))}
        {notices.olderSucceeded > 0 ? (
          <p className="m-0 mt-2 text-sm">
            Earlier successful duplicate actions: {notices.olderSucceeded}.
          </p>
        ) : null}
      </div>
      <div role="alert">
        {notices.recent
          .filter(({ result }) => result.state === "failed")
          .map(({ id, result }) => (
            <p key={id} className="m-0 mt-2 text-sm text-status-error-fg [overflow-wrap:anywhere]">
              {duplicateMessage(result)}
            </p>
          ))}
        {notices.olderFailed > 0 ? (
          <p className="m-0 mt-2 text-sm text-status-error-fg">
            Earlier failed duplicate actions: {notices.olderFailed}.
          </p>
        ) : null}
      </div>
      {hasNotices ? (
        <Button
          type="button"
          size="xs"
          onClick={() => {
            headingRef.current?.focus();
            actions.dismiss();
          }}
        >
          Dismiss duplicate results
        </Button>
      ) : null}
      <div className="management-list">
        <DuplicateQueueStatus
          count={duplicateCandidates?.length}
          hasActionFeedback={feedback.size > 0 || hasNotices}
        />
        {duplicateCandidates
          ? duplicateCandidates.map((entry) => {
              const matches = entry.matches.filter(
                (match, index, all) =>
                  all.findIndex(({ skill }) => skill._id === match.skill._id) === index,
              );
              const candidate = getSkillReference(entry);
              // Publishing an ordinary fork also sets canonicalSkillId; it is not a duplicate decision.
              const { canonicalSkillId, forkOf } = entry.skill;
              const savedOriginalId =
                forkOf?.kind === "fork" ? undefined : (canonicalSkillId ?? forkOf?.skillId);
              const attempt = feedback.get(entry.skill._id);
              // The live queue may confirm a different moderator saved the target of a failed attempt.
              const result =
                attempt?.state === "failed" && attempt.originalId === savedOriginalId
                  ? undefined
                  : attempt;
              const pending = result?.state === "pending";
              const statusId = `${feedbackPrefix}-${entry.skill._id}-status`;
              const errorId = `${feedbackPrefix}-${entry.skill._id}-error`;
              const statusText =
                result && result.state !== "failed" ? duplicateMessage(result) : "";
              return (
                <div key={entry.skill._id} className="management-item management-dupe">
                  <div className="management-dupe-head">
                    <div className="management-item-main [overflow-wrap:anywhere]">
                      <div className="management-dupe-label">Candidate</div>
                      <DuplicateSkillLink skill={candidate} />
                      <div className="section-subtitle m-0">
                        <span>{candidate.address}</span> · v{entry.latestVersion?.version ?? "—"} ·{" "}
                        <span className="management-fingerprint">
                          {entry.fingerprint ? entry.fingerprint.slice(0, 8) : "—"}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="management-dupe-matches">
                    <div className="management-dupe-label">
                      {matches.length === 1 ? "Possible original" : "Possible originals"}
                    </div>
                    {matches.map((match) => {
                      const original = getSkillReference(match);
                      const isCurrentOriginal = match.skill._id === savedOriginalId;
                      const selected = result?.originalId === match.skill._id;
                      return (
                        <div key={match.skill._id} className="management-dupe-match">
                          <div className="management-item-main [overflow-wrap:anywhere]">
                            <DuplicateSkillLink skill={original} />
                            <div className="section-subtitle m-0">{original.address}</div>
                          </div>
                          <div className="management-actions shrink-0">
                            <DuplicateActionButton
                              headingRef={headingRef}
                              type="button"
                              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                              aria-label={
                                isCurrentOriginal
                                  ? `Current original: ${original.label} for ${candidate.label}`
                                  : `Mark duplicate: ${candidate.label} as a duplicate of ${original.label}`
                              }
                              aria-disabled={pending || isCurrentOriginal || undefined}
                              aria-describedby={
                                pending
                                  ? statusId
                                  : selected
                                    ? result.state === "failed"
                                      ? errorId
                                      : statusId
                                    : undefined
                              }
                              onClick={() => {
                                if (isCurrentOriginal) return;
                                void actions.mark(
                                  entry.skill._id,
                                  {
                                    candidateAddress: candidate.address,
                                    originalId: match.skill._id,
                                    originalAddress: original.address,
                                  },
                                  () => onSetDuplicate(entry.skill._id, match.skill._id),
                                );
                              }}
                            >
                              {isCurrentOriginal ? "Current original" : "Mark duplicate"}
                            </DuplicateActionButton>
                          </div>
                        </div>
                      );
                    })}
                    <p
                      id={statusId}
                      className={statusText ? "m-0 text-sm [overflow-wrap:anywhere]" : "sr-only"}
                      role="status"
                    >
                      {statusText}
                    </p>
                    {result?.state === "failed" ? (
                      <p
                        id={errorId}
                        className="m-0 text-sm text-status-error-fg [overflow-wrap:anywhere]"
                        role="alert"
                      >
                        {duplicateMessage(result)}{" "}
                        {entry.matches.some(({ skill }) => skill._id === result.originalId)
                          ? "Try again."
                          : "That original is no longer listed."}
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            })
          : null}
      </div>
    </div>
  );
}
