import { Link } from "@tanstack/react-router";
import type { PackageSkillSpectorAnalysis as SkillSpectorAnalysis } from "clawhub-schema";
import { useQuery } from "convex/react";
import { ChevronRight, EyeOff, Hammer, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import {
  pluginApiRetirement,
  type PluginApiRetirement,
} from "../../../convex/lib/pluginApiRetirements";
import { buildSkillDetailHref } from "../../lib/ownerRoute";
import { formatValidationFindingMessage } from "../../lib/pluginValidationFormat";
import { timeAgo } from "../../lib/timeAgo";
import { InstallCopyButton } from "../InstallCopyButton";
import { PluginApiRetirementNotice } from "../PluginApiRetirementNotice";
import { SkillSpectorAuditPanel } from "../SecurityAuditPage";
import type { DashboardAttentionItem } from "./types";

const ATTENTION_STRIP_LIMIT = 5;

type DashboardNeedsAttentionProps = {
  items: DashboardAttentionItem[];
  ownerHandle?: string;
};

type DashboardAttentionGroup = {
  key: string;
  title: string;
  items: DashboardAttentionItem[];
  primary: DashboardAttentionItem;
};

type SkillAuditResult = {
  skill?: {
    displayName?: string;
  } | null;
  owner?: {
    _id?: string;
    handle?: string | null;
  } | null;
  latestVersion?: {
    version?: string;
    skillSpectorAnalysis?: SkillSpectorAnalysis | null;
  } | null;
};

type PluginInspectorFinding = Partial<PluginApiRetirement> & {
  _id?: string;
  code?: string;
  packageName?: string;
  version?: string;
  findingKind?: string;
  issueClass?: string;
  deprecated?: boolean;
  level?: string;
  severity?: string;
  message?: string;
  evidence?: string[];
  authorRemediation?: {
    summary?: string;
    docsUrl?: string;
  };
  targetOpenClawVersion?: string;
};

const PLUGIN_VALIDATE_CLI = "clawhub package validate <path-to-plugin>";

function pluginValidateCommand(openClawVersion?: string) {
  return openClawVersion
    ? `${PLUGIN_VALIDATE_CLI} --openclaw-version ${openClawVersion}`
    : PLUGIN_VALIDATE_CLI;
}

export function DashboardNeedsAttention({ items, ownerHandle }: DashboardNeedsAttentionProps) {
  const [selectedGroup, setSelectedGroup] = useState<DashboardAttentionGroup | null>(null);
  const reviewScrollRef = useRef<HTMLDivElement>(null);
  const [reviewScrollEdges, setReviewScrollEdges] = useState({ top: false, bottom: false });

  const updateReviewScrollEdges = useCallback(() => {
    const element = reviewScrollRef.current;
    if (!element) return;
    const top = element.scrollTop > 4;
    const bottom = element.scrollTop + element.clientHeight < element.scrollHeight - 4;
    setReviewScrollEdges((current) =>
      current.top === top && current.bottom === bottom ? current : { top, bottom },
    );
  }, []);

  useEffect(() => {
    if (!selectedGroup) return undefined;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedGroup(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [selectedGroup]);

  useEffect(() => {
    const element = reviewScrollRef.current;
    if (!selectedGroup || !element) return undefined;

    const frame = window.requestAnimationFrame(updateReviewScrollEdges);
    const resizeObserver = new ResizeObserver(updateReviewScrollEdges);
    const mutationObserver = new MutationObserver(updateReviewScrollEdges);
    resizeObserver.observe(element);
    mutationObserver.observe(element, { childList: true, subtree: true, characterData: true });

    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [selectedGroup, updateReviewScrollEdges]);

  if (items.length === 0) return null;

  const groups = groupAttentionItems(items);
  const visibleGroups = groups.slice(0, ATTENTION_STRIP_LIMIT);

  return (
    <>
      <section className="dashboard-attention-strip" aria-label="Needs attention">
        <header className="dashboard-section-head dashboard-attention-strip-header">
          <div className="dashboard-section-head-main">
            <h2 className="dashboard-section-title">Needs attention</h2>
          </div>
          {groups.length > ATTENTION_STRIP_LIMIT ? (
            <Link
              to="/dashboard"
              search={{ ownerHandle, kind: "attention" }}
              className="dashboard-attention-view-all"
            >
              View all ({groups.length})
            </Link>
          ) : null}
        </header>
        <div className="results-list">
          {visibleGroups.map((group) => {
            const { primary } = group;
            const context = attentionContextLine(group);
            const secondary = [primary.version ? `v${primary.version}` : null, context]
              .filter(Boolean)
              .join(" · ");
            return (
              <button
                key={group.key}
                type="button"
                className={`skill-list-item skill-list-item-no-icon dashboard-attention-row is-${primary.severity}`}
                aria-label={attentionRowLabel(group)}
                onClick={() => setSelectedGroup(group)}
              >
                <div className="skill-list-item-body">
                  <div className="skill-list-item-main">
                    <span className="dashboard-attention-kind">{attentionKindLabel(primary)}</span>
                    <span className="skill-list-item-name">{group.title}</span>
                  </div>
                  {groupVisibilityLabel(group) ? (
                    <span className="dashboard-attention-visibility">
                      <EyeOff size={12} aria-hidden="true" />
                      {groupVisibilityLabel(group)}
                    </span>
                  ) : null}
                  {secondary ? (
                    <p className="skill-list-item-summary dashboard-attention-context">
                      {secondary}
                    </p>
                  ) : null}
                </div>
                <div className="dashboard-attention-summary">
                  <span className={`dashboard-attention-state is-${primary.severity}`}>
                    {severityLabel(primary.severity)}
                  </span>
                </div>
                <div className="skill-list-item-meta">
                  <span className="dashboard-attention-cta">{primary.actionLabel}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
      {selectedGroup ? (
        <div
          className="dashboard-review-layer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedGroup(null);
          }}
        >
          <aside
            className={`dashboard-review-sheet ${
              selectedGroup.primary.kind === "plugin" ? "is-plugin-validation" : ""
            }`}
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedGroup.title} review`}
          >
            <div
              ref={reviewScrollRef}
              className="dashboard-review-sheet-scroll"
              onScroll={updateReviewScrollEdges}
            >
              <DashboardReviewSheetContent
                group={selectedGroup}
                onClose={() => setSelectedGroup(null)}
              />
            </div>
            <span
              className={`dashboard-review-scroll-fade is-top${
                reviewScrollEdges.top ? " is-visible" : ""
              }`}
              aria-hidden="true"
            />
            <span
              className={`dashboard-review-scroll-fade is-bottom${
                reviewScrollEdges.bottom ? " is-visible" : ""
              }`}
              aria-hidden="true"
            />
          </aside>
        </div>
      ) : null}
    </>
  );
}

function DashboardReviewSheetContent({
  group,
  onClose,
}: {
  group: DashboardAttentionGroup;
  onClose: () => void;
}) {
  const isSkill = group.primary.kind === "skill";
  const hasPluginSecurity = !isSkill && group.items.some((item) => item.issueType === "security");
  const hasPluginValidation =
    !isSkill && group.items.some((item) => item.issueType === "validation");
  const skillAudit = useQuery(
    api.skills.getSecurityReviewForManager,
    isSkill && group.primary.slug
      ? { slug: group.primary.slug, ownerHandle: group.primary.ownerHandle }
      : "skip",
  ) as SkillAuditResult | undefined;
  const pluginFindings = useQuery(
    api.packages.listPackageInspectorWarningsForManager,
    hasPluginValidation && group.primary.packageName
      ? { name: group.primary.packageName, version: group.primary.version, limit: 100 }
      : "skip",
  ) as PluginInspectorFinding[] | undefined;

  return (
    <div className="security-report-panel security-report-panel-compact dashboard-review-report">
      <div className="dashboard-review-sheet-head security-report-panel-header">
        <div>
          <h2>{group.title}</h2>
          <div className="dashboard-review-sheet-support">
            <div className="dashboard-review-sheet-meta">
              {reviewHeaderMeta(group).map((item) => (
                <span key={item.key} className={`is-${item.key}`}>
                  {item.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="dashboard-review-sheet-close"
          aria-label="Close review"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {isSkill ? (
        <SkillSpectorSheetReview group={group} audit={skillAudit} />
      ) : (
        <>
          {hasPluginSecurity ? <PluginSecuritySheetReview group={group} /> : null}
          {hasPluginValidation ? (
            <PluginValidationSheetReview group={group} findings={pluginFindings} />
          ) : null}
          <PluginApiRetirementNotice
            retirements={group.items.flatMap((item) => item.apiRetirements ?? [])}
          />
        </>
      )}
    </div>
  );
}

function SkillSpectorSheetReview({
  group,
  audit,
}: {
  group: DashboardAttentionGroup;
  audit?: SkillAuditResult;
}) {
  const analysis = audit?.latestVersion?.skillSpectorAnalysis;
  const ownerSegment =
    audit?.owner?.handle ?? group.primary.ownerHandle ?? audit?.owner?._id ?? "local";
  const slug = group.primary.slug ?? group.key;

  return (
    <div className="dashboard-review-skillspector">
      <SkillSpectorAuditPanel
        entity={{
          kind: "skill",
          title: audit?.skill?.displayName ?? group.title,
          name: slug,
          version: audit?.latestVersion?.version ?? group.primary.version ?? null,
          owner: audit?.owner ?? null,
          detailPath: buildSkillDetailHref(ownerSegment, slug),
        }}
        analysis={analysis ?? null}
      />
    </div>
  );
}

function PluginSecuritySheetReview({ group }: { group: DashboardAttentionGroup }) {
  const securityItem =
    group.items
      .filter((item) => item.issueType === "security")
      .sort((left, right) => attentionPriority(right) - attentionPriority(left))[0] ??
    group.primary;

  return (
    <section className="dashboard-review-security-summary" aria-label="Security review">
      <h3 className="plugin-validation-panel-title">Security review</h3>
      <span className={`dashboard-attention-state is-${securityItem.severity}`}>
        {severityLabel(securityItem.severity)}
      </span>
      <a href={securityItem.href} className="dashboard-review-security-audit-link">
        Security audit
        <ChevronRight size={13} aria-hidden="true" />
      </a>
    </section>
  );
}

function PluginValidationSheetReview({
  group,
  findings,
}: {
  group: DashboardAttentionGroup;
  findings?: PluginInspectorFinding[];
}) {
  const visibleFindings =
    findings?.filter((finding) => finding.message && !pluginApiRetirement(finding)) ?? [];
  const fallbackFindings: PluginInspectorFinding[] = group.items
    .filter((item) => item.issueType === "validation")
    .map((item) => ({
      _id: item.id,
      findingKind: item.severity === "destructive" ? "error" : "warning",
      message: attentionIssueSummary(item),
      issueClass: issueTypeLabel(item.issueType),
    }));
  const baseFindings = visibleFindings.length ? visibleFindings : fallbackFindings;
  const displayedFindings = baseFindings.sort(compareFindings);
  const errors = displayedFindings.filter((finding) => finding.findingKind === "error");
  const warnings = displayedFindings.filter((finding) => finding.findingKind !== "error");
  const version = displayedFindings.find((finding) => finding.version)?.version ?? null;
  const targetOpenClawVersions = Array.from(
    new Set(
      displayedFindings
        .map((finding) => finding.targetOpenClawVersion?.trim())
        .filter((target): target is string => Boolean(target)),
    ),
  );
  const validateCommands = targetOpenClawVersions.length
    ? targetOpenClawVersions.map(pluginValidateCommand)
    : [pluginValidateCommand()];
  const validateCommand = validateCommands.join("\n");
  const instructions = buildValidationInstructions(
    group.title,
    version,
    displayedFindings,
    validateCommands,
  );

  return (
    <>
      <header className="plugin-validation-overview">
        <div className="plugin-validation-panel-title-row">
          <h3 className="plugin-validation-panel-title">Validation</h3>
          <span className="plugin-validation-panel-stats" aria-label="Validation summary">
            <span className="plugin-validation-panel-stat">
              {errors.length} {errors.length === 1 ? "error" : "errors"}
            </span>
            <span className="plugin-validation-panel-stats-sep" aria-hidden="true">
              ·
            </span>
            <span className="plugin-validation-panel-stat">
              {warnings.length} {warnings.length === 1 ? "warning" : "warnings"}
            </span>
          </span>
        </div>
        <p className="plugin-validation-summary-hint">
          We found <strong>{displayedFindings.length} issues</strong>
          {version ? ` with version ${version}` : ""} of <strong>{group.title}</strong>. Review the
          findings, apply the fixes, and upload a new version.
        </p>
        <div className="plugin-validation-actions" role="toolbar" aria-label="Validation actions">
          <div className="plugin-validation-actions-row">
            <div className="plugin-validation-command-block">
              <span className="plugin-validation-toolbar-label">
                Validate locally before publishing
              </span>
              <div
                className={`plugin-validation-toolbar${
                  validateCommands.length > 1 ? " is-multi-target" : ""
                }`}
              >
                <div className="plugin-validation-toolbar-cli">
                  <code className="plugin-validation-command">{validateCommand}</code>
                  <InstallCopyButton
                    text={validateCommand}
                    ariaLabel={
                      validateCommands.length === 1
                        ? "Copy validate command"
                        : "Copy validate commands"
                    }
                    showLabel={false}
                    className="plugin-validation-toolbar-copy"
                  />
                </div>
              </div>
            </div>
            <div className="plugin-validation-toolbar-agent">
              <InstallCopyButton
                text={instructions}
                label="Copy instructions"
                tooltip="Paste into your coding agent to fix these findings."
                ariaLabel="Copy fix instructions"
                className="plugin-validation-panel-agent"
              />
            </div>
          </div>
        </div>
      </header>
      <section className="plugin-validation-panel dashboard-review-complete-validation">
        <section className="plugin-validation-panel-findings" aria-label="Issues to review">
          <ValidationFindingGroup label="Errors" kind="error" findings={errors} />
          <ValidationFindingGroup label="Warnings" kind="warning" findings={warnings} />
        </section>
      </section>
    </>
  );
}

function ValidationFindingGroup({
  label,
  kind,
  findings,
}: {
  label: string;
  kind: "error" | "warning";
  findings: PluginInspectorFinding[];
}) {
  if (findings.length === 0) return null;
  return (
    <div className={`plugin-validation-findings-group is-${kind}`}>
      <h4 className={`plugin-validation-group-label is-${kind}`}>
        {label} ({findings.length})
      </h4>
      <div className="plugin-warning-list">
        {findings.map((finding, index) => (
          <ValidationFindingCard
            key={finding._id ?? finding.code ?? `${finding.message}:${index}`}
            finding={finding}
          />
        ))}
      </div>
    </div>
  );
}

function ValidationFindingCard({ finding }: { finding: PluginInspectorFinding }) {
  const kind = finding.findingKind === "error" ? "error" : "warning";
  const category = formatIssueClass(finding.issueClass);
  return (
    <details className={`plugin-warning-item plugin-warning-item-details is-${kind}`}>
      <summary className="plugin-warning-item-summary">
        <div className="plugin-warning-item-lead">
          <span className={`plugin-warning-severity-dot is-${kind}`} aria-hidden="true" />
          <div className="plugin-warning-item-copy">
            <div className="plugin-warning-item-title-row">
              <p className="plugin-warning-item-message">
                {formatValidationFindingMessage(finding.message ?? "Needs validation review")}
              </p>
              {finding.severity && /^P[01]$/i.test(finding.severity) ? (
                <span className={`plugin-warning-priority-badge is-${kind}`}>
                  {finding.severity}
                </span>
              ) : null}
              <ChevronRight
                className="plugin-warning-item-expand-chevron"
                size={14}
                aria-hidden="true"
              />
            </div>
            <p className="plugin-warning-item-meta">
              <span className="plugin-warning-item-meta-text">
                {category ? <span>{category}</span> : null}
                {category && finding.code ? <span aria-hidden="true"> · </span> : null}
                {finding.code ? (
                  <code className="plugin-warning-item-code">{finding.code}</code>
                ) : null}
              </span>
            </p>
          </div>
        </div>
      </summary>
      <div className="plugin-warning-item-body">
        {finding.authorRemediation?.summary ? (
          <div className="plugin-warning-fix-guide">
            <div className="plugin-warning-fix-guide-copy">
              <p className="plugin-warning-fix-guide-label">
                <Hammer size={14} aria-hidden="true" /> How to fix
              </p>
              <p className="plugin-warning-fix-copy">{finding.authorRemediation.summary}</p>
            </div>
            {finding.authorRemediation.docsUrl ? (
              <a
                href={finding.authorRemediation.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="plugin-warning-fix-link"
              >
                View fix guide ↗
              </a>
            ) : null}
          </div>
        ) : null}
        {finding.evidence?.length ? (
          <div className="plugin-warning-evidence-block">
            <p className="plugin-warning-evidence-label">Technical evidence</p>
            {finding.evidence.slice(0, 4).map((entry) => (
              <div className="plugin-warning-evidence-line" key={entry}>
                {entry}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function formatIssueClass(issueClass?: string) {
  const known: Record<string, string> = {
    "upstream-metadata": "Metadata",
    "deprecation-warning": "Deprecated API",
    "compatibility-error": "Compatibility",
    "compatibility-warning": "Compatibility",
  };
  if (!issueClass || issueClass === "inspector-gap") return null;
  return (
    known[issueClass] ??
    issueClass
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

function compareFindings(a: PluginInspectorFinding, b: PluginInspectorFinding) {
  const priority = (value?: string) => Number.parseInt(value?.replace(/^P/i, "") ?? "99", 10);
  return priority(a.severity) - priority(b.severity);
}

function buildValidationInstructions(
  packageName: string,
  version: string | null,
  findings: PluginInspectorFinding[],
  validateCommands: string[],
) {
  const lines = [
    `Fix the following OpenClaw plugin validation findings for package "${packageName}".`,
    ...(version ? [`Validated release: v${version}.`] : []),
    "",
    "Make the minimum code and manifest changes needed to resolve every issue below.",
    validateCommands.length === 1
      ? "After editing, run locally:"
      : "After editing, run locally against every recorded OpenClaw target:",
    ...validateCommands,
    "",
  ];
  for (const finding of findings) {
    const kind = finding.findingKind === "error" ? "Error" : "Warning";
    lines.push(`## ${finding.code ?? kind}`);
    lines.push(`**${kind}:** ${formatValidationFindingMessage(finding.message ?? "Needs review")}`);
    if (finding.authorRemediation?.summary) {
      lines.push(`**How to fix:** ${finding.authorRemediation.summary}`);
    }
    if (finding.authorRemediation?.docsUrl) {
      lines.push(`**Docs:** ${finding.authorRemediation.docsUrl}`);
    }
    if (finding.evidence?.length) {
      lines.push("**Evidence:**", ...finding.evidence.map((entry) => `- ${entry}`));
    }
    lines.push("");
  }
  lines.push("Confirm all findings are resolved before publishing a new release.");
  return lines.join("\n").trim();
}

function groupAttentionItems(items: DashboardAttentionItem[]) {
  const groups = new Map<string, DashboardAttentionGroup>();

  for (const item of items) {
    const key = attentionGroupKey(item);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        key,
        title: item.title,
        items: [item],
        primary: item,
      });
      continue;
    }

    existing.items.push(item);
    if (attentionPriority(item) > attentionPriority(existing.primary)) {
      existing.primary = item;
    }
  }

  return Array.from(groups.values()).sort(
    (a, b) => attentionPriority(b.primary) - attentionPriority(a.primary),
  );
}

function attentionGroupKey(item: DashboardAttentionItem) {
  return item.id.replace(
    /:(blocked|pending-scan|review|quality|visibility|validation|retirement)$/,
    "",
  );
}

function attentionPriority(item: DashboardAttentionItem) {
  const severity = { destructive: 30, warning: 20, pending: 10, info: 0 }[item.severity];
  const issue = { security: 4, validation: 3, quality: 2, visibility: 1, retirement: 0 }[
    item.issueType
  ];
  return severity + issue;
}

function severityLabel(severity: DashboardAttentionItem["severity"]) {
  if (severity === "info") return "API update";
  if (severity === "destructive") return "Blocked";
  if (severity === "pending") return "Scan pending";
  return "Needs review";
}

function issueTypeLabel(issueType: DashboardAttentionItem["issueType"]) {
  if (issueType === "retirement") return "API update";
  if (issueType === "validation") return "Validation";
  if (issueType === "quality") return "Quality";
  if (issueType === "visibility") return "Visibility";
  return "Security";
}

function reviewHeaderMeta(group: DashboardAttentionGroup) {
  const { primary } = group;
  return [
    { key: "kind", label: attentionKindLabel(primary) },
    primary.ownerHandle ? { key: "owner", label: `@${primary.ownerHandle}` } : null,
    primary.version ? { key: "version", label: `v${primary.version}` } : null,
    primary.updatedAt ? { key: "updated", label: `Updated ${timeAgo(primary.updatedAt)}` } : null,
  ].filter((item): item is { key: string; label: string } => item !== null);
}

function attentionKindLabel(item: DashboardAttentionItem) {
  return item.packageFamily === "template"
    ? "Template"
    : item.kind === "plugin"
      ? "Plugin"
      : "Skill";
}

function groupVisibilityLabel(group: DashboardAttentionGroup) {
  const visibility = group.items.find((item) => item.issueType === "visibility");
  if (!visibility) return null;
  return visibility.reason === "Removed" ? "Removed" : "Hidden";
}

function isReasonRedundantWithStatus(item: DashboardAttentionItem) {
  if (item.issueType !== "security") return false;

  const { reason, severity } = item;
  const normalized = reason.trim().toLowerCase();
  if (severity === "destructive") {
    return normalized === "blocked by security checks" || normalized === "blocked";
  }
  if (severity === "pending") {
    return normalized === "waiting for security checks";
  }
  return normalized === "needs security review";
}

function attentionContextLine(group: DashboardAttentionGroup) {
  return group.items
    .flatMap((item) => {
      if (item.issueType === "visibility") return [];
      const preview = item.preview?.trim();
      if (preview) return [preview];
      if (isReasonRedundantWithStatus(item)) return [];
      return [item.reason];
    })
    .join(" · ");
}

function attentionIssueSummary(item: DashboardAttentionItem) {
  const label = issueTypeLabel(item.issueType);
  const preview = item.preview?.trim();
  if (preview) return `${label}: ${preview}`;
  if (isReasonRedundantWithStatus(item)) return `${label}: ${severityLabel(item.severity)}`;
  return `${label}: ${item.reason}`;
}

function attentionRowLabel(group: DashboardAttentionGroup) {
  const { primary } = group;
  const issueCount = group.items.filter((item) => item.issueType !== "retirement").length;
  const parts = [
    group.title,
    ...(issueCount ? [`${issueCount} issue${issueCount === 1 ? "" : "s"}`] : []),
    ...group.items.map((item) => attentionIssueSummary(item)),
    severityLabel(primary.severity),
  ];
  parts.push(primary.actionLabel.replace(" →", ""));
  return parts.join(". ");
}
