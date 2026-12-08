import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  GitBranch,
  Megaphone,
  PackageSearch,
  Plug,
  UserRound,
  Wrench,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { SignInPrompt } from "../components/SignInPrompt";
import { ManagementSkeleton } from "../components/skeletons/ProtectedPageSkeletons";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { isAdmin, isModerator } from "../lib/roles";
import { useAuthStatus } from "../lib/useAuthStatus";
import {
  AbusePage,
  canBanPublisherAbuseOwner,
  comparePublisherAbuseItems,
  filterPublisherAbuseItems,
  filterPublisherAbuseSignals,
  getPublisherAbuseItemsForTab,
  getPublisherAbuseVisiblePendingItems,
} from "./-management/AbusePage";
import { DownloadsPage } from "./-management/DownloadsPage";
import { DuplicatesPage } from "./-management/DuplicatesPage";
import {
  ManagementConfirmDialog,
  type ManagementConfirmRequest,
} from "./-management/ManagementConfirmDialog";
import {
  formatManagementUserLabel,
  formatMutationError,
  formatWholeNumber,
  MANAGEMENT_VIEW_LABELS,
  type DuplicateCandidateEntry,
  type ManagementOwnerOption,
  type ManagementUserListResult,
  type ManagementView,
  type PluginByNameResult,
  type PublisherAbuseSignalEntry,
  type PublisherAbuseReviewItem,
  type PublisherAbuseTab,
  type PromotionInput,
  type PromotionStatus,
  type RecentVersionEntry,
  type ReportedSkillEntry,
  USER_BAN_REASON_MAX_LENGTH,
} from "./-management/managementShared";
import { PluginsPage } from "./-management/PluginsPage";
import { PromotionsPanel } from "./-management/PromotionsPanel";
import { RecentPushesPage } from "./-management/RecentPushesPage";
import { useManagementSkillSelection } from "./-management/reportSkillSelection";
import { ReportsPage } from "./-management/ReportsPage";
import { SearchInsightsPage } from "./-management/SearchInsightsPage";
import { SkillsPage, useSkillActionDrafts } from "./-management/SkillsPage";
import { UsersPage } from "./-management/UsersPage";

const MANAGEMENT_VIEWS = new Set<string>(Object.keys(MANAGEMENT_VIEW_LABELS));

function isManagementView(value: unknown): value is ManagementView {
  return typeof value === "string" && MANAGEMENT_VIEWS.has(value);
}

const PUBLISHER_ABUSE_TABS = new Set<string>([
  "potential_ban_candidate",
  "review",
  "all_pending",
  "resolved",
  "signals",
]);

function isPublisherAbuseTab(value: unknown): value is PublisherAbuseTab {
  return typeof value === "string" && PUBLISHER_ABUSE_TABS.has(value);
}

// Convex `useQuery` returns undefined while a new query (e.g. a changed search arg)
// is in flight. Keep the previous result visible during that window so search-driven
// lists do not blank out to a loading state on every keystroke.
function useStableQuery<T>(value: T | undefined): T | undefined {
  const ref = useRef<T | undefined>(value);
  if (value !== undefined) ref.current = value;
  return ref.current;
}

export const Route = createFileRoute("/management")({
  validateSearch: (search) => {
    const validated: {
      skill?: string;
      from?: "reports" | "invalid";
      plugin?: string;
      view?: ManagementView;
      endDay?: number;
      tab?: PublisherAbuseTab;
    } = {};
    if (search.from !== undefined) {
      validated.from =
        search.from === "reports" &&
        search.view === "skills" &&
        search.skill === undefined &&
        search.plugin === undefined
          ? "reports"
          : "invalid";
    }
    if (typeof search.skill === "string" && search.skill.trim()) {
      validated.skill = search.skill;
    }
    if (typeof search.plugin === "string" && search.plugin.trim()) {
      validated.plugin = search.plugin;
    }
    if (
      typeof search.endDay === "number" &&
      Number.isSafeInteger(search.endDay) &&
      search.endDay >= 0 &&
      search.endDay % 86_400_000 === 0
    ) {
      validated.endDay = search.endDay;
    }
    if (isManagementView(search.view)) {
      validated.view = search.view;
    }
    if (isPublisherAbuseTab(search.tab)) {
      validated.tab = search.tab;
    }
    return validated;
  },
  component: Management,
});

export function Management() {
  const { isAuthenticated, isLoading: isAuthLoading, me } = useAuthStatus();
  const search = Route.useSearch();
  const lookupHistoryEntry = useLocation({
    select: ({ searchStr, state }) => `${state.__TSR_index}:${searchStr}`,
  });
  const navigate = useNavigate();
  const staff = isModerator(me);
  const admin = isAdmin(me);

  const reportedSkillId = useLocation({ select: ({ state }) => state.reportedSkillId });
  const { selectedSkill, selectedSlug, handoff } = useManagementSkillSelection(
    staff && !isAuthLoading,
    search,
    reportedSkillId,
  );
  const selectedPluginName = search.plugin?.trim();
  const activeView = handoff
    ? "skills"
    : resolveManagementView(search.view, selectedSlug, selectedPluginName);
  const abuseViewActive = activeView === "abuse";
  const selectedPlugin = useQuery(
    api.packages.getByNameForStaff,
    staff && selectedPluginName ? { name: selectedPluginName } : "skip",
  ) as PluginByNameResult | undefined;
  const selectedSkillId = selectedSkill?.skill?._id ?? null;
  const recentVersions = useQuery(api.skills.listRecentVersions, staff ? { limit: 20 } : "skip") as
    | RecentVersionEntry[]
    | undefined;
  const reportedSkills = useQuery(api.skills.listReportedSkills, staff ? { limit: 25 } : "skip") as
    | ReportedSkillEntry[]
    | undefined;
  const duplicateCandidates = useQuery(
    api.skills.listDuplicateCandidates,
    staff ? { limit: 20 } : "skip",
  ) as DuplicateCandidateEntry[] | undefined;
  const publisherAbuseDashboard = useQuery(
    api.publisherAbuse.listReviewDashboard,
    staff && abuseViewActive ? { limit: 25 } : "skip",
  );
  const publisherAbuseAutobanSetting = useQuery(
    api.publisherAbuse.getPublisherAbuseAutobanSetting,
    staff && abuseViewActive ? {} : "skip",
  );

  const createPromotion = useMutation(api.promotions.create);
  const updatePromotion = useMutation(api.promotions.update);
  const setPromotionStatus = useMutation(api.promotions.setStatus);
  const setRole = useMutation(api.users.setRole);
  const banUser = useMutation(api.users.banUser);
  const unbanUser = useMutation(api.users.unbanUser);
  const setBatch = useMutation(api.skills.setBatch);
  const setPackageBatch = useMutation(api.packages.setBatch);
  const setSoftDeleted = useMutation(api.skills.setSoftDeleted);
  const hardDelete = useMutation(api.skills.hardDelete);
  const changeOwner = useMutation(api.skills.changeOwner);
  const setDuplicate = useMutation(api.skills.setDuplicate);
  const setOfficialBadge = useMutation(api.skills.setOfficialBadge);
  const setDeprecatedBadge = useMutation(api.skills.setDeprecatedBadge);
  const banPublisherAbuseOwnerMutation = useMutation(api.publisherAbuse.banPublisherAbuseOwner);
  const markPublisherAbuseNominationReviewed = useMutation(
    api.publisherAbuse.markPublisherAbuseNominationReviewed,
  );
  const setPublisherAbuseAutobanEnabled = useMutation(
    api.publisherAbuse.setPublisherAbuseAutobanEnabled,
  );
  const startPublisherAbuseScoreRun = useAction(api.publisherAbuse.startPublisherAbuseScoreRun);
  const startPublisherAbuseSignalScan = useAction(
    api.publisherAbuseTemporalScan.startPublisherAbuseSignalScan,
  );
  const cancelPublisherAbuseSignalScan = useMutation(
    api.publisherAbuseTemporalScan.cancelPublisherAbuseSignalScan,
  );

  const [reportSearch, setReportSearch] = useState("");
  const [reportSearchDebounced, setReportSearchDebounced] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [userSearchDebounced, setUserSearchDebounced] = useState("");
  const [ownerSearch, setOwnerSearch] = useState("");
  const [ownerSearchDebounced, setOwnerSearchDebounced] = useState("");
  const [pluginSearch, setPluginSearch] = useState(selectedPluginName ?? "");
  const [skillSearch, setSkillSearch] = useState(selectedSlug ?? "");
  const selectedOwnerUserId = selectedSkill?.skill?.ownerUserId ?? null;
  // Skill tools can target the owner as well as the skill. Invalidate the open
  // confirmation on transfer even if the selected skill and history entry stay put.
  const skillDialogScope =
    activeView === "skills"
      ? JSON.stringify([
          lookupHistoryEntry,
          me?._id,
          me?.role,
          selectedSkillId,
          selectedOwnerUserId,
        ])
      : null;
  const [confirmRequest, setConfirmRequest] = useState<
    | (ManagementConfirmRequest & { opener: HTMLButtonElement; skillDialogScope: string | null })
    | null
  >(null);
  useEffect(() => {
    setConfirmRequest(null);
  }, [skillDialogScope]);
  const [publisherAbuseTab, setPublisherAbuseTab] = useState<PublisherAbuseTab>(
    abuseViewActive ? (search.tab ?? "potential_ban_candidate") : "potential_ban_candidate",
  );
  const [publisherAbuseSearch, setPublisherAbuseSearch] = useState("");
  const [publisherAbuseNotes, setPublisherAbuseNotes] = useState("");
  const [signalScanCancelPending, setSignalScanCancelPending] = useState(false);
  const [selectedPublisherAbuseNominationId, setSelectedPublisherAbuseNominationId] =
    useState<Id<"publisherAbuseReviewNominations"> | null>(null);
  const {
    results: publisherAbusePageResults,
    status: publisherAbusePageStatus,
    loadMore: loadMorePublisherAbuseItems,
  } = usePaginatedQuery(
    api.publisherAbuse.listReviewItemsPage,
    staff && abuseViewActive && publisherAbuseTab !== "signals"
      ? { tab: publisherAbuseTab }
      : "skip",
    { initialNumItems: 25 },
  );
  const {
    results: publisherAbuseSignalPageResults,
    status: publisherAbuseSignalPageStatus,
    loadMore: loadMorePublisherAbuseSignals,
  } = usePaginatedQuery(
    api.publisherAbuse.listSignalsPage,
    staff && abuseViewActive && publisherAbuseTab === "signals" ? {} : "skip",
    { initialNumItems: 25 },
  );

  const userQuery = userSearchDebounced.trim();
  const userQueryResult = useQuery(
    api.users.list,
    admin && activeView === "users" ? { limit: 200, search: userQuery || undefined } : "skip",
  ) as ManagementUserListResult | undefined;
  const userResult = useStableQuery(userQueryResult);
  const ownerQuery = ownerSearchDebounced.trim();
  const ownerResult = useStableQuery(
    useQuery(
      api.users.list,
      admin && activeView === "skills" ? { limit: 200, search: ownerQuery || undefined } : "skip",
    ) as ManagementUserListResult | undefined,
  );
  const selectedPublisherAbuseDetail = useQuery(
    api.publisherAbuse.getReviewNominationDetail,
    staff && abuseViewActive && selectedPublisherAbuseNominationId
      ? { nominationId: selectedPublisherAbuseNominationId }
      : "skip",
  );

  const selectedCanonicalSlug = selectedSkill?.canonical?.skill?.slug ?? "";
  const { selectedDuplicate, setSelectedDuplicate, selectedOwner, setSelectedOwner } =
    useSkillActionDrafts(selectedSkillId, selectedCanonicalSlug, selectedOwnerUserId);
  const publisherAbuseDashboardFallbackItems = useMemo(
    () =>
      publisherAbuseDashboard
        ? getPublisherAbuseItemsForTab(publisherAbuseDashboard, publisherAbuseTab)
        : [],
    [publisherAbuseDashboard, publisherAbuseTab],
  );
  const publisherAbusePageItems = (publisherAbusePageResults ?? []) as PublisherAbuseReviewItem[];
  const publisherAbuseSignalItems = (publisherAbuseSignalPageResults ??
    []) as PublisherAbuseSignalEntry[];
  const publisherAbuseItemsForTab =
    publisherAbusePageItems.length > 0 || publisherAbuseDashboardFallbackItems.length === 0
      ? publisherAbusePageItems
      : publisherAbuseDashboardFallbackItems;
  const filteredPublisherAbuseItems = useMemo(() => {
    const filtered = filterPublisherAbuseItems(publisherAbuseItemsForTab, publisherAbuseSearch);
    if (publisherAbuseTab === "resolved") return filtered;
    return filtered.sort(comparePublisherAbuseItems);
  }, [publisherAbuseItemsForTab, publisherAbuseSearch, publisherAbuseTab]);
  const fallbackSelectedPublisherAbuseItem =
    publisherAbuseItemsForTab.find(
      (item) => item.nomination._id === selectedPublisherAbuseNominationId,
    ) ?? null;
  const selectedPublisherAbuseItem =
    selectedPublisherAbuseDetail?.item ?? fallbackSelectedPublisherAbuseItem;
  const filteredPublisherAbuseSignals = useMemo(
    () => filterPublisherAbuseSignals(publisherAbuseSignalItems, publisherAbuseSearch),
    [publisherAbuseSignalItems, publisherAbuseSearch],
  );

  // Back/Forward can restore a different entry with the same selected identifier.
  useEffect(() => {
    setPluginSearch(selectedPluginName ?? "");
  }, [lookupHistoryEntry, selectedPluginName]);

  useEffect(() => {
    setSkillSearch(selectedSlug ?? "");
  }, [lookupHistoryEntry, selectedSlug]);

  useEffect(() => {
    if (!abuseViewActive) return;
    const nextTab = search.tab ?? "potential_ban_candidate";
    setPublisherAbuseTab(nextTab);
    if (nextTab === "signals") {
      setPublisherAbuseNotes("");
      setSelectedPublisherAbuseNominationId(null);
    }
  }, [abuseViewActive, search.tab]);

  useEffect(() => {
    const handle = setTimeout(() => setReportSearchDebounced(reportSearch), 250);
    return () => clearTimeout(handle);
  }, [reportSearch]);

  useEffect(() => {
    const handle = setTimeout(() => setUserSearchDebounced(userSearch), 250);
    return () => clearTimeout(handle);
  }, [userSearch]);

  useEffect(() => {
    const handle = setTimeout(() => setOwnerSearchDebounced(ownerSearch), 250);
    return () => clearTimeout(handle);
  }, [ownerSearch]);

  // Detail opens in a drawer on row click. If the selected nomination leaves the
  // current tab/filter, close the drawer rather than auto-opening another one.
  useEffect(() => {
    if (!selectedPublisherAbuseNominationId) return;
    const stillVisible = filteredPublisherAbuseItems.some(
      (item) => item.nomination._id === selectedPublisherAbuseNominationId,
    );
    if (!stillVisible) {
      setPublisherAbuseNotes("");
      setSelectedPublisherAbuseNominationId(null);
    }
  }, [filteredPublisherAbuseItems, selectedPublisherAbuseNominationId]);

  useEffect(() => {
    setPublisherAbuseNotes("");
  }, [selectedPublisherAbuseNominationId]);

  if (isAuthLoading) {
    return <ManagementSkeleton />;
  }

  if (!staff) {
    return isAuthenticated ? (
      <SignInPrompt
        title="Management is for ClawHub staff"
        description="Your account doesn't have access to this page."
        action={
          <Button asChild variant="outline" className="w-full sm:w-auto">
            <Link to="/">Back to ClawHub</Link>
          </Button>
        }
      />
    ) : (
      <SignInPrompt
        title="Sign in to access management"
        description="Use your GitHub account with ClawHub staff access."
      />
    );
  }

  const reportQuery = reportSearchDebounced.trim().toLowerCase();
  const filteredReportedSkills = reportedSkills?.filter((entry) => {
    if (!reportQuery) return true;
    const reportReasons = (entry.reports ?? []).map((report) => report.reason).join(" ");
    const reporterHandles = (entry.reports ?? [])
      .map((report) => report.reporterHandle)
      .filter(Boolean)
      .join(" ");
    const haystack = [
      entry.skill.displayName,
      entry.skill.slug,
      entry.owner?.handle,
      entry.owner?.name,
      reportReasons,
      reporterHandles,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(reportQuery);
  });
  const reportCountLabel =
    filteredReportedSkills?.length === 0 && (reportedSkills?.length ?? 0) > 0
      ? "No matching reports."
      : "No reports yet.";
  const reportSummary = reportedSkills
    ? `Showing ${filteredReportedSkills?.length ?? 0} of ${reportedSkills.length}`
    : "Loading reports…";

  const filteredUsers = userResult?.items ?? [];
  const userTotal = userResult?.total ?? 0;
  // Keep previous rows available while typing, but only announce the current query's results.
  const userResultsPending = userSearch.trim() !== userQuery || userQueryResult === undefined;
  const userSummary = userResultsPending
    ? userResult
      ? "Updating users…"
      : "Loading users…"
    : userQuery
      ? userTotal === 0
        ? "No matches found"
        : filteredUsers.length < userTotal
          ? `Showing ${filteredUsers.length} of ${userTotal} matches`
          : `${userTotal} ${userTotal === 1 ? "match" : "matches"} found`
      : `Showing ${filteredUsers.length} recent ${filteredUsers.length === 1 ? "user" : "users"}`;
  const ownerUsers = ownerResult?.items ?? [];
  const selectedOwnerOption: ManagementOwnerOption | null = selectedSkill?.owner?.linkedUserId
    ? {
        userId: selectedSkill.owner.linkedUserId,
        label: `@${selectedSkill.owner.handle ?? selectedSkill.owner.displayName ?? "user"}`,
      }
    : null;
  const ownerUserOptions: ManagementOwnerOption[] = ownerUsers.map((user) => ({
    userId: user._id,
    label: formatManagementUserLabel(user, user._id),
  }));
  const ownerOptions =
    selectedOwnerOption &&
    !ownerUserOptions.some((option) => option.userId === selectedOwnerOption.userId)
      ? [selectedOwnerOption, ...ownerUserOptions]
      : ownerUserOptions;
  const ownerSummary = ownerResult
    ? `Showing ${ownerOptions.length} of ${Math.max(ownerResult.total, ownerOptions.length)}`
    : "Loading owners…";
  const userEmptyLabel = userResultsPending
    ? null
    : userQuery
      ? "Try an exact handle to find an older account."
      : "No users yet.";

  const managePlugin = () => {
    const name = pluginSearch.trim();
    if (!name) return;
    void navigate({
      to: "/management",
      search: { view: "plugins", skill: undefined, plugin: name },
    });
  };
  const manageSkill = () => {
    const slug = skillSearch.trim();
    if (!slug) return;
    void navigate({
      to: "/management",
      search: { view: "skills", skill: slug, plugin: undefined },
    });
  };
  const openConfirm = (opener: HTMLButtonElement, request: ManagementConfirmRequest) => {
    // Button activation does not always focus the button; keep the actual launcher.
    setConfirmRequest({ ...request, opener, skillDialogScope });
  };

  const requestBanUser = (userId: Id<"users">, label: string, opener: HTMLButtonElement) => {
    openConfirm(opener, {
      title: `Ban ${label}?`,
      body: "Hides their skills and personal package/plugin resources, and revokes package publish tokens.",
      confirmLabel: "Ban user",
      destructive: true,
      reason: {
        label: "Reason (optional)",
        placeholder: "Why are you banning this user?",
        maxLength: USER_BAN_REASON_MAX_LENGTH,
      },
      onConfirm: (reason) => {
        void banUser({ userId, reason })
          .then(() => toast.success(`Banned ${label}.`))
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  const requestUnbanUser = (userId: Id<"users">, label: string, opener: HTMLButtonElement) => {
    openConfirm(opener, {
      title: `Unban ${label}?`,
      body: "Restores eligible skills and ban-hidden personal package/plugin resources.",
      confirmLabel: "Unban user",
      reason: {
        label: "Reason (optional)",
        placeholder: "Why are you unbanning this user?",
        maxLength: USER_BAN_REASON_MAX_LENGTH,
      },
      onConfirm: (reason) => {
        void unbanUser({ userId, reason })
          .then(() => toast.success(`Unbanned ${label}.`))
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  const requestToggleSkillHidden = (skill: Doc<"skills">, opener: HTMLButtonElement) => {
    const hide = !skill.softDeletedAt;
    openConfirm(opener, {
      title: hide ? `Hide ${skill.displayName}?` : `Restore ${skill.displayName}?`,
      confirmLabel: hide ? "Hide skill" : "Restore skill",
      destructive: hide,
      reason: {
        label: "Reason",
        placeholder: hide ? "Why hide this skill?" : "Why restore this skill?",
        required: true,
      },
      onConfirm: (reason) => {
        void setSoftDeleted({
          skillId: skill._id,
          deleted: hide,
          reason: reason ?? "",
        })
          .then(() => toast.success(hide ? "Skill hidden." : "Skill restored."))
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  const requestHardDeleteSkill = (skill: Doc<"skills">, opener: HTMLButtonElement) => {
    openConfirm(opener, {
      title: `Hard delete ${skill.displayName}?`,
      body: "This permanently removes the skill and its history. It cannot be undone.",
      confirmLabel: "Hard delete",
      destructive: true,
      onConfirm: () => {
        void hardDelete({ skillId: skill._id })
          .then(() => toast.success("Skill hard-deleted."))
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  const banPublisherAbuseOwner = (item: PublisherAbuseReviewItem, opener: HTMLButtonElement) => {
    const ownerUser = item.ownerUser;
    if (!ownerUser || !canBanPublisherAbuseOwner(item, me?._id ?? null)) return;
    const label = `@${ownerUser.handle ?? ownerUser.name ?? item.nomination.handleSnapshot}`;
    // The review notes box above the Ban button is the ban reason — no separate prompt.
    const reason = publisherAbuseNotes.trim() || undefined;
    openConfirm(opener, {
      title: `Ban ${label}?`,
      body: "Hides their skills and personal package/plugin resources, and revokes package publish tokens.",
      confirmLabel: "Ban user",
      destructive: true,
      onConfirm: () => {
        void banPublisherAbuseOwnerMutation({
          nominationId: item.nomination._id,
          expectedLatestScoreId: item.nomination.latestScoreId,
          expectedUpdatedAt: item.nomination.updatedAt,
          reason,
        })
          .then(() => {
            toast.success(`Banned ${label}.`);
            setPublisherAbuseNotes("");
            setSelectedPublisherAbuseNominationId(null);
          })
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  const requestCancelPublisherAbuseSignalScan = (
    runId: Id<"publisherAbuseScoreRuns">,
    opener: HTMLButtonElement,
  ) => {
    if (signalScanCancelPending) return;
    openConfirm(opener, {
      title: "Cancel the running signal scan?",
      body: "Stops the in-progress scan and keeps every signal already recorded. You can start a new scan whenever you're ready.",
      confirmLabel: "Cancel scan now",
      destructive: true,
      onConfirm: () => {
        setSignalScanCancelPending(true);
        void cancelPublisherAbuseSignalScan({ runId })
          .then((result) =>
            toast.success(
              result.canceled ? "Signal scan canceled." : "No running signal scan to cancel.",
            ),
          )
          .catch((error) => toast.error(formatMutationError(error)))
          .finally(() => setSignalScanCancelPending(false));
      },
    });
  };

  const requestMarkPublisherAbuseNominationReviewed = (
    item: PublisherAbuseReviewItem,
    opener: HTMLButtonElement,
  ) => {
    const label = item.nomination.handleSnapshot;
    const note = publisherAbuseNotes.trim() || undefined;
    openConfirm(opener, {
      title: `Mark ${label} reviewed?`,
      body: "Removes this nomination from the active abuse queue without banning the user. The score and review note stay in the resolved history.",
      confirmLabel: "Mark reviewed",
      onConfirm: () => {
        void markPublisherAbuseNominationReviewed({
          nominationId: item.nomination._id,
          expectedLatestScoreId: item.nomination.latestScoreId,
          expectedUpdatedAt: item.nomination.updatedAt,
          note,
        })
          .then(() => {
            toast.success("Nomination marked reviewed.");
            setPublisherAbuseNotes("");
            setSelectedPublisherAbuseNominationId(null);
          })
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  const handleCreatePromotion = async (input: PromotionInput) => {
    await createPromotion(input);
    toast.success("Promotion created as draft.");
  };

  const handleUpdatePromotion = async (targetSlug: string, input: PromotionInput) => {
    await updatePromotion({ targetSlug, ...input });
    toast.success("Promotion updated.");
  };

  const handleSetPromotionStatus = (
    slug: string,
    ...[status, opener]:
      | [status: "active", opener: HTMLButtonElement]
      | [status: Exclude<PromotionStatus, "active">]
  ) => {
    const apply = () => {
      void setPromotionStatus({ slug, status })
        .then(() => toast.success(`Promotion "${slug}" is now ${status}.`))
        .catch((error) => toast.error(formatMutationError(error)));
    };
    if (status === "active") {
      openConfirm(opener, {
        title: `Activate "${slug}"?`,
        body: "Active promotions inside their window are served publicly to every OpenClaw CLI.",
        confirmLabel: "Activate promotion",
        onConfirm: apply,
      });
      return;
    }
    apply();
  };

  const requestTogglePublisherAbuseAutoban = (opener: HTMLButtonElement) => {
    if (!publisherAbuseAutobanSetting) return;
    const nextEnabled = !publisherAbuseAutobanSetting.enabled;
    openConfirm(opener, {
      title: nextEnabled ? "Turn on auto-ban?" : "Turn off auto-ban?",
      body: nextEnabled
        ? "Scheduled publisher abuse sweeps will resume warning and banning potential-ban candidates."
        : "Scheduled publisher abuse sweeps will stop warning or banning candidates. Manual bans stay available.",
      confirmLabel: nextEnabled ? "Turn on auto-ban now" : "Turn off auto-ban now",
      destructive: !nextEnabled,
      onConfirm: () => {
        void setPublisherAbuseAutobanEnabled({ enabled: nextEnabled })
          .then(() => {
            toast.success(nextEnabled ? "Auto-ban turned on." : "Auto-ban turned off.");
          })
          .catch((error) => toast.error(formatMutationError(error)));
      },
    });
  };

  return (
    <main className="management-shell">
      <ManagementSidebar
        activeView={activeView}
        admin={admin}
        abuseCount={
          publisherAbuseDashboard
            ? getPublisherAbuseVisiblePendingItems(publisherAbuseDashboard).length
            : undefined
        }
        duplicateCount={duplicateCandidates?.length}
        recentCount={recentVersions?.length}
        reportCount={reportedSkills?.length}
        userCount={userResult ? userTotal : undefined}
      />
      <section className="management-main">
        <div className="management-breadcrumb">
          <span>Management</span>
          <ChevronRight size={13} aria-hidden="true" />
          <strong>{MANAGEMENT_VIEW_LABELS[activeView]}</strong>
        </div>

        {activeView === "downloads" ? (
          admin ? (
            <DownloadsPage />
          ) : (
            <p>Admin access is required to view download analytics.</p>
          )
        ) : null}
        {activeView === "search-insights" ? <SearchInsightsPage endDay={search.endDay} /> : null}
        {activeView === "abuse" ? (
          <AbusePage
            admin={admin}
            autobanSetting={publisherAbuseAutobanSetting}
            currentUserId={me?._id ?? null}
            dashboard={publisherAbuseDashboard}
            detail={selectedPublisherAbuseDetail}
            items={filteredPublisherAbuseItems}
            pageStatus={publisherAbusePageStatus}
            notes={publisherAbuseNotes}
            resolvedLoadedCount={
              publisherAbuseTab === "resolved" ? publisherAbuseItemsForTab.length : 0
            }
            search={publisherAbuseSearch}
            selectedItem={selectedPublisherAbuseItem}
            selectedNominationId={selectedPublisherAbuseNominationId}
            signalItems={filteredPublisherAbuseSignals}
            signalLoadedCount={publisherAbuseSignalItems.length}
            signalPageStatus={publisherAbuseSignalPageStatus}
            signalScanCancelPending={signalScanCancelPending}
            tab={publisherAbuseTab}
            onBanOwner={banPublisherAbuseOwner}
            onCancelSignalScan={requestCancelPublisherAbuseSignalScan}
            onChangeNotes={setPublisherAbuseNotes}
            onChangeSearch={setPublisherAbuseSearch}
            onChangeTab={(nextTab) => {
              setPublisherAbuseTab(nextTab);
              if (nextTab === "signals") {
                setPublisherAbuseNotes("");
                setSelectedPublisherAbuseNominationId(null);
              }
              void navigate({
                to: "/management",
                search: {
                  view: "abuse",
                  tab: nextTab,
                  skill: undefined,
                  plugin: undefined,
                },
              });
            }}
            onToggleAutoban={requestTogglePublisherAbuseAutoban}
            onMarkReviewed={requestMarkPublisherAbuseNominationReviewed}
            onLoadMore={() => {
              if (publisherAbuseTab === "signals") {
                loadMorePublisherAbuseSignals(25);
              } else {
                loadMorePublisherAbuseItems(25);
              }
            }}
            onRefresh={(opener) => {
              if (publisherAbuseTab === "signals") {
                openConfirm(opener, {
                  title: "Rescan publisher abuse signals?",
                  body: "Re-checks every active skill for all download/install signal types and refreshes the Signals tab. This can take a while.",
                  confirmLabel: "Run signal scan",
                  onConfirm: () => {
                    void startPublisherAbuseSignalScan({})
                      .then((result) =>
                        toast.success(
                          "alreadyRunning" in result && result.alreadyRunning
                            ? "Signal scan is already running."
                            : "Signal scan started.",
                        ),
                      )
                      .catch((error) => toast.error(formatMutationError(error)));
                  },
                });
                return;
              }
              openConfirm(opener, {
                title: "Run a new abuse scan?",
                body: "Re-scores every publisher in the catalog against the latest model. This normally runs automatically every few days; a manual run can take a while.",
                confirmLabel: "Run scan",
                onConfirm: () => {
                  void startPublisherAbuseScoreRun({})
                    .then(() => toast.success("Scan started."))
                    .catch((error) => toast.error(formatMutationError(error)));
                },
              });
            }}
            onClose={() => {
              setPublisherAbuseNotes("");
              setSelectedPublisherAbuseNominationId(null);
            }}
            onSelect={(nominationId) => {
              setPublisherAbuseNotes("");
              setSelectedPublisherAbuseNominationId(nominationId);
            }}
          />
        ) : null}

        {activeView === "reports" ? (
          <ReportsPage
            admin={admin}
            items={filteredReportedSkills}
            reportCountLabel={reportCountLabel}
            search={reportSearch}
            summary={reportSummary}
            onChangeSearch={setReportSearch}
            onHardDeleteSkill={requestHardDeleteSkill}
            onToggleSkillHidden={requestToggleSkillHidden}
          />
        ) : null}

        {activeView === "skills" && handoff && !selectedSkill ? (
          <div className="management-view">
            <h2 className="section-title text-[1.2rem] m-0">Skill tools</h2>
            <p role="status">
              {selectedSkill === undefined
                ? "Opening reported skill…"
                : "This reported skill could not be opened. No skill is selected."}
            </p>
            <Link to="/management" search={{ view: "reports" }}>
              Back to Reports
            </Link>
          </div>
        ) : activeView === "skills" ? (
          <SkillsPage
            admin={admin}
            currentUserId={me?._id ?? null}
            ownerOptions={ownerOptions}
            ownerSearch={ownerSearch}
            ownerSummary={ownerSummary}
            ownerUsers={ownerUsers}
            selectedDuplicate={selectedDuplicate}
            selectedOwner={selectedOwner}
            selectedSkill={selectedSkill}
            selectedSlug={selectedSlug}
            skillSearch={skillSearch}
            staff={staff}
            onBanUser={requestBanUser}
            onChangeOwner={(skillId, ownerUserId) => changeOwner({ skillId, ownerUserId })}
            onChangeOwnerSearch={setOwnerSearch}
            onChangeSelectedDuplicate={setSelectedDuplicate}
            onChangeSelectedOwner={setSelectedOwner}
            onChangeSkillSearch={setSkillSearch}
            onHardDeleteSkill={requestHardDeleteSkill}
            onManageSkill={manageSkill}
            onSetBatch={(skillId, batch) => setBatch({ skillId, batch })}
            onSetDeprecatedBadge={(skillId, deprecated) =>
              setDeprecatedBadge({ skillId, deprecated })
            }
            onSetDuplicate={(skillId, canonicalSlug) => setDuplicate({ skillId, canonicalSlug })}
            onSetOfficialBadge={(skillId, official) => setOfficialBadge({ skillId, official })}
            onToggleSkillHidden={requestToggleSkillHidden}
          />
        ) : null}

        {activeView === "plugins" ? (
          <PluginsPage
            isAdmin={admin}
            pluginSearch={pluginSearch}
            selectedPlugin={selectedPlugin}
            selectedPluginName={selectedPluginName}
            onChangePluginSearch={setPluginSearch}
            onManagePlugin={managePlugin}
            onSetPackageBatch={(packageId, batch) => {
              void setPackageBatch({ packageId, batch }).catch((error) =>
                toast.error(formatMutationError(error)),
              );
            }}
          />
        ) : null}

        {activeView === "duplicates" && me ? (
          <DuplicatesPage
            key={me._id}
            staffId={me._id}
            duplicateCandidates={duplicateCandidates}
            onSetDuplicate={(skillId, canonicalSkillId) =>
              setDuplicate({ skillId, canonicalSkillId })
            }
          />
        ) : null}

        {activeView === "recent" ? <RecentPushesPage recentVersions={recentVersions} /> : null}

        {admin && activeView === "users" ? (
          <UsersPage
            currentUserId={me?._id ?? null}
            filteredUsers={filteredUsers}
            resultsPending={userResultsPending}
            search={userSearch}
            summary={userSummary}
            userEmptyLabel={userEmptyLabel}
            onBanUser={requestBanUser}
            onChangeSearch={setUserSearch}
            onSetRole={(userId, role) => setRole({ userId, role })}
            onUnbanUser={requestUnbanUser}
          />
        ) : null}
        {!admin && activeView === "users" ? (
          <ManagementPlaceholder
            title="Users"
            description="User administration is available to admins."
          />
        ) : null}
        {admin && activeView === "promotions" ? (
          <PromotionsPanel
            key={me?._id}
            onCreate={handleCreatePromotion}
            onUpdate={handleUpdatePromotion}
            onSetStatus={handleSetPromotionStatus}
          />
        ) : null}
        {!admin && activeView === "promotions" ? (
          <ManagementPlaceholder
            title="Promotions"
            description="Promotion administration is available to admins."
          />
        ) : null}
        {activeView === "overview" ? (
          <ManagementPlaceholder
            title="Overview"
            description="Use the sidebar to jump into focused management queues."
          />
        ) : null}
        {activeView === "publishers" ? (
          <ManagementPlaceholder
            title="Publishers"
            description="Publisher-specific tooling will live here as it graduates out of one-off moderation flows."
          />
        ) : null}
        {activeView === "audit" ? (
          <ManagementPlaceholder
            title="Audit log"
            description="Audit log exploration is still handled inside individual tools for now."
          />
        ) : null}
        {activeView === "system" ? (
          <ManagementPlaceholder
            title="System"
            description="System maintenance shortcuts can be added here without crowding moderation queues."
          />
        ) : null}
        {activeView === "settings" ? (
          <ManagementPlaceholder
            title="Settings"
            description="Staff settings can be split into this view when we have more than inline controls."
          />
        ) : null}
      </section>
      <ManagementConfirmDialog
        request={confirmRequest?.skillDialogScope === skillDialogScope ? confirmRequest : null}
        onClose={() => setConfirmRequest(null)}
      />
    </main>
  );
}

function ManagementPlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <Card className="management-placeholder">
      <h2 className="section-title text-[1.2rem] m-0">{title}</h2>
      <p className="section-subtitle m-0">{description}</p>
    </Card>
  );
}

function ManagementSidebar({
  abuseCount,
  activeView,
  admin,
  duplicateCount,
  recentCount,
  reportCount,
  userCount,
}: {
  abuseCount?: number;
  activeView: ManagementView;
  admin: boolean;
  duplicateCount?: number;
  recentCount?: number;
  reportCount?: number;
  userCount?: number;
}) {
  const [open, setOpen] = useState(false);
  const linksId = useId();
  const pickerRef = useRef<HTMLButtonElement>(null);

  function closePicker() {
    setOpen(false);
    pickerRef.current?.focus();
  }

  function sectionLink(view: ManagementView, icon: ReactNode, badge?: string) {
    const active = activeView === view;
    return (
      <Link
        className={active ? "management-sidebar-link is-active" : "management-sidebar-link"}
        to="/management"
        search={{ view, skill: undefined, plugin: undefined }}
        activeOptions={{ exact: true }}
        aria-current={active ? "page" : undefined}
        onClick={(event) => {
          // Keep modified clicks native, including opening a section in a new tab.
          if (
            open &&
            !event.defaultPrevented &&
            event.button === 0 &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey
          ) {
            closePicker();
          }
        }}
      >
        {icon}
        <span>{MANAGEMENT_VIEW_LABELS[view]}</span>
        {badge ? <small>{badge}</small> : null}
      </Link>
    );
  }

  return (
    <aside className="management-sidebar">
      <nav
        aria-label="Management sections"
        onBlur={(event) => {
          // Keep keyboard navigation in the sidebar when its responsive layout hides focus.
          if (event.relatedTarget || event.target.getClientRects().length) return;
          if (event.target === pickerRef.current) {
            const link =
              event.currentTarget.querySelector<HTMLAnchorElement>('[aria-current="page"]') ??
              event.currentTarget.querySelector<HTMLAnchorElement>(".management-sidebar-link");
            link?.focus();
          } else {
            pickerRef.current?.focus();
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !open) return;
          event.preventDefault();
          event.stopPropagation();
          closePicker();
        }}
      >
        <button
          ref={pickerRef}
          type="button"
          className="management-sidebar-picker"
          aria-controls={linksId}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="management-sidebar-picker-section">Management section</span>{" "}
          <strong>{MANAGEMENT_VIEW_LABELS[activeView]}</strong>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <div className="management-sidebar-links" id={linksId}>
          <div className="management-sidebar-heading">Management</div>
          <div className="management-sidebar-section-title">Review</div>
          <div className="management-sidebar-group">
            {sectionLink("abuse", <AlertTriangle size={15} />, queueBadge(abuseCount))}
            {sectionLink("reports", <ClipboardList size={15} />, queueBadge(reportCount))}
          </div>

          <div className="management-sidebar-section-title">Queues</div>
          <div className="management-sidebar-group">
            {sectionLink("duplicates", <PackageSearch size={15} />, queueBadge(duplicateCount))}
            {sectionLink("recent", <GitBranch size={15} />, queueBadge(recentCount))}
          </div>

          <div className="management-sidebar-section-title">Staff tools</div>
          {admin ? sectionLink("downloads", <Download size={15} />) : null}
          {sectionLink("search-insights", <PackageSearch size={15} />)}
          <div className="management-sidebar-group">
            {admin
              ? sectionLink(
                  "users",
                  <UserRound size={15} />,
                  userCount === undefined ? undefined : formatWholeNumber(userCount),
                )
              : null}
            {sectionLink("skills", <Wrench size={15} />)}
            {sectionLink("plugins", <Plug size={15} />)}
            {admin ? sectionLink("promotions", <Megaphone size={15} />) : null}
          </div>
        </div>
      </nav>
    </aside>
  );
}

function resolveManagementView(
  view: unknown,
  selectedSlug?: string,
  selectedPluginName?: string,
): ManagementView {
  if (selectedSlug) return "skills";
  if (selectedPluginName) return "plugins";
  return isManagementView(view) ? view : "abuse";
}

/** Queue badges only carry signal when there is a backlog; hide 0 and loading. */
function queueBadge(count: number | undefined) {
  return count ? formatWholeNumber(count) : undefined;
}
