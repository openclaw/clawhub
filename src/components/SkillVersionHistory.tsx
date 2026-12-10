import { useConvex, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { History } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { api } from "../../convex/_generated/api";
import { skillTabFromHash } from "../lib/skillDetailTabs";
import { SkillVersionsPanel } from "./SkillVersionsPanel";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";

type HistoryProps = Omit<
  ComponentProps<typeof SkillVersionsPanel>,
  "versions" | "historyFooter"
> & {
  displayName: string;
};

type VersionPage = FunctionReturnType<typeof api.skills.listVersionsPage>;

export function SkillVersionHistory({ displayName, ...props }: HistoryProps) {
  const [open, setOpen] = useState(false);
  const previousHash = useRef("");
  const convex = useConvex();
  const [older, setOlder] = useState<VersionPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef({ generation: 0, pending: false });
  useEffect(() => {
    setOlder(null);
    setLoading(false);
    setFailed(false);
    request.current = { generation: request.current.generation + 1, pending: false };
    return () => {
      request.current.generation += 1;
    };
  }, [open, props.skillId]);
  useEffect(() => {
    const sync = () => {
      previousHash.current = "";
      setOpen(window.location.hash.toLowerCase() === "#versions");
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const versions = useQuery(
    api.skills.listVersions,
    open ? { skillId: props.skillId, limit: 50 } : "skip",
  );
  // Keep staff-visible releases while paging the complete public history.
  const page = useQuery(
    api.skills.listVersionsPage,
    open ? { skillId: props.skillId, limit: 50 } : "skip",
  );
  const nextCursor = older ? older.nextCursor : page?.nextCursor;
  const loadOlder = async () => {
    if (!nextCursor || request.current.pending) return;
    const generation = request.current.generation;
    request.current.pending = true;
    setLoading(true);
    setFailed(false);
    try {
      const next = await convex.query(api.skills.listVersionsPage, {
        skillId: props.skillId,
        cursor: nextCursor,
        limit: 50,
      });
      if (request.current.generation !== generation) return;
      setOlder((current) => ({
        items: [...(current?.items ?? []), ...next.items],
        nextCursor: next.nextCursor,
      }));
    } catch {
      if (request.current.generation === generation) setFailed(true);
    } finally {
      if (request.current.generation === generation) {
        request.current.pending = false;
        setLoading(false);
      }
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next)
          previousHash.current = skillTabFromHash(window.location.hash) ? window.location.hash : "";
        const hash = next ? "#versions" : previousHash.current;
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname + window.location.search + hash,
        );
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className="skill-sidebar-action-link">
          <History size={14} aria-hidden="true" />
          Version history
        </button>
      </DialogTrigger>
      <DialogContent className="skill-version-history-dialog">
        <DialogTitle>Version history</DialogTitle>
        <DialogDescription>{displayName}</DialogDescription>
        <SkillVersionsPanel
          {...props}
          versions={[...(page?.items ?? []), ...(older?.items ?? []), ...(versions ?? [])]}
          historyFooter={
            nextCursor ? (
              <div className="mt-3 flex flex-col items-center gap-2">
                {failed ? (
                  <p role="alert">Could not load older versions. Please try again.</p>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={loading}
                  onClick={loadOlder}
                >
                  {failed ? "Retry older versions" : "Load older versions"}
                </Button>
              </div>
            ) : null
          }
        />
      </DialogContent>
    </Dialog>
  );
}
