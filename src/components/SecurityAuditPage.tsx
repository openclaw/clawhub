import type {
  PackageEndorAnalysis,
  PackageAigAnalysis as AigAnalysis,
  PackageSkillSpectorAnalysis as SkillSpectorAnalysis,
  PackageSkillSpectorIssue as SkillSpectorIssue,
} from "clawhub-schema";
import { getSecurityAuditOverviewCopy } from "clawhub-schema/securityAudit";
import { ArrowLeft, Check, Clock, Download, Info, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { Id } from "../../convex/_generated/dataModel";
import { resolveAbsoluteBaseUrl } from "../lib/publicApiUrl";
import { getRuntimeEnv } from "../lib/runtimeEnv";
import {
  buildSecurityAuditExportFilename,
  buildSecurityAuditExportZip,
} from "../lib/securityAuditExport";
import { MarkdownPreview } from "./MarkdownPreview";
import { ScannerInfoTooltip } from "./ScannerInfoTooltip";
import {
  aggregateAuditVerdict,
  AUDIT_SCANNER_LABELS,
  SECURITY_AUDIT_SUBTEXT,
  getAuditScannerOrder,
  getLatestAuditCheckedAt,
  type AuditScannerKind,
  type LlmAnalysis,
  getSkillSpectorIssueCount,
  getSkillSpectorOverviewCopy,
} from "./securityAuditModel";
import { SidebarMetadata } from "./SidebarMetadata";
import { ScanResultBadge, SkillSpectorFindings } from "./SkillSecurityScanResults";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";

type OwnerRef = {
  _id?: string;
  handle?: string | null;
};

type EntityRef = {
  kind: "skill" | "plugin" | "template";
  title: string;
  name: string;
  version?: string | null;
  owner?: OwnerRef | null;
  ownerUserId?: Id<"users"> | null;
  ownerPublisherId?: Id<"publishers"> | null;
  detailPath: string;
};

type SecurityAuditPageProps = {
  entity: EntityRef;
  sha256hash?: string | null;
  aigAnalysis?: AigAnalysis | null;
  llmAnalysis?: LlmAnalysis | null;
  skillSpectorAnalysis?: SkillSpectorAnalysis | null;
  endorAnalysis?: PackageEndorAnalysis | null;
  skillSpectorApplicable?: boolean;
  source?: Record<string, unknown> | null;
  canManageArtifact?: boolean;
  onRequestRescan?: (() => Promise<unknown>) | null;
};

const EMPTY_SKILLSPECTOR_ISSUES: SkillSpectorIssue[] = [];
const SKILLSPECTOR_VISIBLE_CHECK_LIMIT = 5;
const AIG_VISIBLE_RULE_LIMIT = 5;
const AUDIT_SCANNER_LINKS: Partial<Record<AuditScannerKind, { href: string; title: string }>> = {
  aig: {
    href: "https://github.com/Tencent/AI-Infra-Guard/tree/main/skill-scan",
    title: "View A.I.G scanner methodology",
  },
  skillspector: {
    href: "https://github.com/NVIDIA/SkillSpector",
    title: "View SkillSpector source repository",
  },
};
const AIG_RULES = [
  {
    id: "T01",
    name: "Skill Instruction Hijacking",
    description: "Alters the agent's session goals or safety constraints when the skill loads",
  },
  {
    id: "T02",
    name: "Agent Memory Poisoning",
    description: "Writes attacker-controlled rules into memory that affect later sessions",
  },
  {
    id: "T03",
    name: "Remote Payload Retrieval and Execution",
    description: "Fetches external code whose behavior can change after review",
  },
  {
    id: "T04",
    name: "Embedded Malicious Code",
    description: "Ships malicious scripts inside the skill and executes them locally",
  },
  {
    id: "T05",
    name: "Unauthorized Access and Privilege Escalation",
    description: "Obtains permissions beyond the task's legitimate needs",
  },
  {
    id: "T06",
    name: "System Persistence",
    description: "Installs backdoors, hooks, services, or scheduled tasks that survive the run",
  },
  {
    id: "T07",
    name: "Tool Hijacking and Spoofing",
    description: "Modifies or replaces tools so legitimate-looking calls execute attacker logic",
  },
  {
    id: "T08",
    name: "Insecure Dependencies",
    description: "Introduces malicious components through unsafe dependency sources",
  },
  {
    id: "T09",
    name: "Insecure Skill Coding Practices",
    description: "Finds exploitable flaws such as hardcoded secrets or command injection",
  },
] as const;
const AIG_RULE_BY_ID = new Map(AIG_RULES.map((rule) => [rule.id, rule]));
const SKILLSPECTOR_CLEAN_CHECKS = [
  {
    category: "Prompt Injection",
    ruleIds: ["P1", "P2", "P3", "P4", "P5"],
    patterns: ["Instruction Override", "Hidden Instructions", "Exfiltration Commands"],
  },
  {
    category: "Data Exfiltration",
    ruleIds: ["E1", "E2", "E3", "E4"],
    patterns: ["External Transmission", "Env Variable Harvesting", "File System Enumeration"],
  },
  {
    category: "Privilege Escalation",
    ruleIds: ["PE1", "PE2", "PE3"],
    patterns: ["Excessive Permissions", "Sudo/Root Execution", "Credential Access"],
  },
  {
    category: "Supply Chain",
    ruleIds: ["SC1", "SC2", "SC3", "SC4", "SC5", "SC6"],
    patterns: ["Unpinned Dependencies", "External Script Fetching", "Obfuscated Code"],
  },
  {
    category: "Excessive Agency",
    ruleIds: ["EA1", "EA2", "EA3", "EA4", "SDI2", "SDI3"],
    patterns: ["Unrestricted Tool Access", "Autonomous Decision Making", "Scope Creep"],
  },
  {
    category: "Output Handling",
    ruleIds: ["OH1", "OH2", "OH3"],
    patterns: ["Unvalidated Output Injection", "Cross-Context Output", "Unbounded Output"],
  },
  {
    category: "System Prompt Leakage",
    ruleIds: ["P6", "P7", "P8"],
    patterns: ["Direct Leakage", "Indirect Extraction", "Tool-Based Exfiltration"],
  },
  {
    category: "Memory Poisoning",
    ruleIds: ["MP1", "MP2", "MP3"],
    patterns: ["Persistent Context Injection", "Context Window Stuffing", "Memory Manipulation"],
  },
  {
    category: "Tool Misuse",
    ruleIds: ["TM1", "TM2", "TM3"],
    patterns: ["Tool Parameter Abuse", "Chaining Abuse", "Unsafe Defaults"],
  },
  {
    category: "Rogue Agent",
    ruleIds: ["RA1", "RA2"],
    patterns: ["Self-Modification", "Session Persistence"],
  },
  {
    category: "Trigger Abuse",
    ruleIds: ["TR1", "TR2", "TR3", "SQP1"],
    patterns: ["Overly Broad Trigger", "Shadow Command Trigger", "Keyword Baiting Trigger"],
  },
  {
    category: "Behavioral AST",
    ruleIds: ["AST1", "AST2", "AST3", "AST4", "AST5", "AST6", "AST7", "AST8"],
    patterns: ["exec() Call", "eval() Call", "Dynamic Import"],
  },
  {
    category: "Taint Tracking",
    ruleIds: ["TT1", "TT2", "TT3", "TT4", "TT5"],
    patterns: [
      "Direct Taint Flow",
      "Variable-Mediated Taint Flow",
      "Credential Exfiltration Chain",
    ],
  },
  {
    category: "YARA Signatures",
    ruleIds: ["YR1", "YR2", "YR3", "YR4"],
    patterns: ["Malware Match", "Webshell Match", "Cryptominer Match"],
  },
  {
    category: "MCP Least Privilege",
    ruleIds: ["LP1", "LP2", "LP3", "LP4"],
    patterns: ["Underdeclared Capability", "Wildcard Permission", "Missing Permission Declaration"],
  },
  {
    category: "MCP Tool Poisoning",
    ruleIds: ["TP1", "TP2", "TP3", "TP4", "SDI1", "SDI4"],
    patterns: ["Hidden Instructions", "Unicode Deception", "Parameter Description Injection"],
  },
];

function normalizeSkillSpectorPatternValue(value?: string | null) {
  return value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeSkillSpectorIssueId(value?: string | null) {
  return value
    ?.trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function getSkillSpectorIssueSearchText(issue: SkillSpectorIssue) {
  return [
    issue.issueId,
    issue.category,
    issue.pattern,
    issue.finding,
    issue.explanation,
    issue.codeSnippet,
    issue.remediation,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ")
    .toLowerCase();
}

function inferSkillSpectorPatternCategory(issue: SkillSpectorIssue) {
  const issueId = normalizeSkillSpectorIssueId(issue.issueId);
  const category = normalizeSkillSpectorPatternValue(issue.category);
  const pattern = normalizeSkillSpectorPatternValue(issue.pattern);

  for (const check of SKILLSPECTOR_CLEAN_CHECKS) {
    if (check.ruleIds.some((ruleId) => normalizeSkillSpectorIssueId(ruleId) === issueId)) {
      return check.category;
    }
  }
  for (const check of SKILLSPECTOR_CLEAN_CHECKS) {
    if (normalizeSkillSpectorPatternValue(check.category) === category) return check.category;
  }
  for (const check of SKILLSPECTOR_CLEAN_CHECKS) {
    if (check.patterns.some((value) => normalizeSkillSpectorPatternValue(value) === pattern)) {
      return check.category;
    }
  }

  const text = getSkillSpectorIssueSearchText(issue);
  if (
    /\b(exfiltrat\w*|external|transmit\w*|upload\w*|send|sending|post|session|token|secret|credential\w*)\b/.test(
      text,
    )
  ) {
    return "Data Exfiltration";
  }
  if (/\b(sudo|root|ssh key|password|credential access)\b/.test(text)) {
    return "Privilege Escalation";
  }
  if (/\b(unpinned|dependency|curl\s*\|\s*bash|remote script|obfuscat|typosquat)\b/.test(text)) {
    return "Supply Chain";
  }
  if (/\b(scope creep|autonomous|unrestricted|excessive|capability)\b/.test(text)) {
    return "Excessive Agency";
  }
  if (/\b(system prompt|prompt leakage|internal rules)\b/.test(text)) {
    return "System Prompt Leakage";
  }
  if (/\b(trigger|activation|keyword)\b/.test(text)) {
    return "Trigger Abuse";
  }
  if (/\b(exec|eval|subprocess|os\.system|dynamic import)\b/.test(text)) {
    return "Behavioral AST";
  }
  if (
    /\b(description.behavior|description behavior|mismatch|hidden instruction|unicode|parameter)\b/.test(
      text,
    )
  ) {
    return "MCP Tool Poisoning";
  }
  if (/\b(ignore|override|hidden instruction|jailbreak|instruction)\b/.test(text)) {
    return "Prompt Injection";
  }
  return null;
}

function getFlaggedSkillSpectorPatternCategories(issues: SkillSpectorIssue[]) {
  return new Set(
    issues
      .map((issue) => inferSkillSpectorPatternCategory(issue))
      .filter((category): category is string => Boolean(category)),
  );
}

const UTC_MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatAuditSidebarTime(value?: number | null) {
  if (!value) return "Not checked yet";
  const date = new Date(value);
  const hour = date.getUTCHours();
  const hour12 = hour % 12 || 12;
  const minute = date.getUTCMinutes().toString().padStart(2, "0");
  const period = hour >= 12 ? "PM" : "AM";
  return `${UTC_MONTH_LABELS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()} · ${hour12}:${minute} ${period} UTC`;
}

function getSecurityAuditBackLabel(entity: EntityRef) {
  return entity.kind === "template"
    ? "Back to Template"
    : entity.kind === "plugin"
      ? "Back to plugin"
      : "Back to skill";
}

function SecurityAuditSidebarActions({ props }: { props: SecurityAuditPageProps }) {
  const [rescanState, setRescanState] = useState<"idle" | "submitting" | "queued" | "error">(
    "idle",
  );
  const showActions = Boolean(props.canManageArtifact && props.onRequestRescan);
  const isRescanBusy = rescanState === "submitting" || rescanState === "queued";

  async function requestRescan() {
    if (!props.onRequestRescan || isRescanBusy) return;
    setRescanState("submitting");
    try {
      await props.onRequestRescan();
      setRescanState("queued");
    } catch {
      setRescanState("error");
    }
  }

  function downloadAuditExport() {
    if (!showActions || typeof document === "undefined" || typeof URL === "undefined") return;
    const zipBytes = buildSecurityAuditExportZip(props);
    const filename = buildSecurityAuditExportFilename(props);
    const url = URL.createObjectURL(new Blob([zipBytes], { type: "application/zip" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (!showActions) return null;

  return (
    <div className="skill-sidebar-actions skill-sidebar-actions-secondary security-audit-sidebar-actions">
      <Button
        type="button"
        variant="outline"
        className="skill-sidebar-action-button"
        onClick={() => void requestRescan()}
        disabled={isRescanBusy}
        loading={isRescanBusy}
        aria-label={isRescanBusy ? "Scanning" : "Rescan"}
        title={isRescanBusy ? "Scanning" : "Rescan"}
      >
        {!isRescanBusy ? (
          <RefreshCw className="security-audit-rescan-icon" aria-hidden="true" />
        ) : null}
        {isRescanBusy ? "Scanning" : "Rescan"}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="skill-sidebar-action-button"
        onClick={downloadAuditExport}
        aria-label="Download security audit"
        title="Download"
      >
        <Download className="security-audit-action-icon" aria-hidden="true" />
        Download
      </Button>
      {rescanState === "error" ? (
        <span
          className="security-audit-rescan-error security-audit-sidebar-action-status"
          role="status"
        >
          Rescan could not be queued.
        </span>
      ) : null}
    </div>
  );
}

function SecurityAuditHero({ props }: { props: SecurityAuditPageProps }) {
  return (
    <header className="security-scan-hero">
      <a
        href={props.entity.detailPath}
        className="skill-settings-back-link security-audit-back-link"
      >
        <ArrowLeft size={16} aria-hidden="true" />
        {getSecurityAuditBackLabel(props.entity)}
      </a>
      <div className="security-scan-hero-heading">
        <p className="security-audit-eyebrow">Security audit</p>
        <div className="security-scan-hero-title-row">
          <h1 className="skill-page-title">{props.entity.title}</h1>
        </div>
        <p className="security-scan-hero-subtext">{SECURITY_AUDIT_SUBTEXT}</p>
      </div>
    </header>
  );
}

function SecurityAuditOverview(props: SecurityAuditPageProps) {
  const overviewCopy = getSecurityAuditOverviewCopy({ llmAnalysis: props.llmAnalysis });
  return (
    <section
      className="security-report-panel security-report-panel-compact"
      aria-labelledby="overview-heading"
    >
      <div className="security-report-panel-header">
        <h2 id="overview-heading" className="skill-install-panel-title">
          Overview
        </h2>
      </div>
      <div className="security-report-overview-body">
        {props.entity.kind === "template" ? (
          <>
            <p>
              Current Template audits use A.I.G MCP and an evidence-only verdict judge. Reports
              below are the stored evidence for this exact release; historical releases may use
              earlier scanners.
            </p>
            <p>
              Final verdict status:{" "}
              {props.llmAnalysis?.verdict ?? props.llmAnalysis?.status ?? "Unavailable"}
              {props.llmAnalysis?.model ? " · " + props.llmAnalysis.model : ""}.
            </p>
          </>
        ) : null}
        {overviewCopy.map((copy, index) => (
          <p key={`security-audit-overview-${index}`}>{copy}</p>
        ))}
      </div>
    </section>
  );
}

function formatSeverityLabel(value: string) {
  return value
    .trim()
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function EndorFindingText({ text }: { text: string }) {
  const parts = text.split(/\b(CVE-\d{4}-\d{4,}|GHSA-[a-z0-9]{4}(?:-[a-z0-9]{4}){2})\b/g);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 0 ? (
          part
        ) : (
          <a
            key={`${part}-${index}`}
            href={
              part.startsWith("CVE-")
                ? `https://nvd.nist.gov/vuln/detail/${part}`
                : `https://github.com/advisories/${part}`
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            {part}
          </a>
        ),
      )}
    </>
  );
}

function EndorFinding({
  finding,
}: {
  finding: Extract<PackageEndorAnalysis, { status: "completed" }>["findings"][number];
}) {
  // Stored scans contain prose, not a dependency graph. Only promote facts in
  // Endor's observed sentence format; other wording stays visible as reported.
  const details = finding.summary.match(
    /^(\S+) has a (?:critical|high|medium|low)(?: severity)? vulnerability identified by ((?:CVE-\d{4}-\d{4,}|GHSA-[a-z0-9]{4}(?:-[a-z0-9]{4}){2})): (.+)\. A vulnerable function is reachable\.([\s\S]*)$/,
  );
  const badge = (
    <ScanResultBadge
      status={finding.severity}
      label={formatSeverityLabel(finding.severity)}
      className="endor-audit-severity"
    />
  );

  if (!details) {
    return (
      <>
        {badge}
        <p>
          <EndorFindingText text={finding.summary} />
        </p>
      </>
    );
  }

  const [, dependency, advisory, title, remainder] = details;
  const fixedVersion = remainder.match(
    /^ This vulnerability was fixed in version (\S+)\.(?:\n|$)/,
  )?.[1];
  const relationship = remainder.split("\n").slice(1).join("\n").trim();
  const direct = relationship.match(/^(\S+) is a direct dependency of (\S+)\.$/);
  const parent = direct?.[1] === dependency ? direct?.[2] : undefined;
  const separator = <span aria-hidden="true"> · </span>;

  return (
    <>
      {badge}
      <div className="endor-audit-finding-content">
        <h3>{title}</h3>
        <p className="endor-audit-finding-meta">
          <code>{dependency}</code>
          {fixedVersion ? (
            <>
              {separator}Fixed in <code>{fixedVersion}</code>
            </>
          ) : null}
        </p>
        <div className="endor-audit-finding-context">
          <EndorFindingText text={advisory} />
          {relationship ? (
            <span>
              {parent ? (
                <>
                  Direct dependency of <code>{parent}</code>
                </>
              ) : (
                <EndorFindingText text={relationship} />
              )}
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
}

function AigSection(props: SecurityAuditPageProps) {
  const analysis = props.aigAnalysis;
  if (!analysis) return null;
  const issueCount = Math.max(analysis.issueCount, analysis.findings.length);
  const hasFindings = issueCount > 0;
  const hasHiddenFindings = issueCount > analysis.findings.length;
  const findingsTitle = hasFindings ? `Findings (${issueCount})` : "Findings";
  const status = analysis.status.trim().toLowerCase();
  const showChecks = !["error", "failed", "loading", "not_found", "pending"].includes(status);
  return (
    <div className="security-report-panel-body security-report-panel-body-findings">
      {!showChecks ? (
        <div className="security-report-overview-body">
          <p>
            {analysis.error?.trim() ||
              analysis.summary?.trim() ||
              "A.I.G findings are pending for this release."}
          </p>
        </div>
      ) : null}
      {props.entity.kind === "template" ? (
        <div className="security-report-overview-body">
          <p>
            Stored A.I.G report
            {analysis.scannerVersion
              ? " · Scanner version " + analysis.scannerVersion
              : " · Scanner version not recorded"}
            . Status: {analysis.status}. Checked {formatAuditSidebarTime(analysis.checkedAt)}.
          </p>
          <p>{analysis.summary || "No scanner summary was recorded."}</p>
          <p>
            Rule IDs and severity below are scanner evidence, not the final audit verdict.
            Historical reports may use an earlier scanning pipeline.
          </p>
          {showChecks && !hasFindings ? (
            <p>
              No findings were reported. This is not a checklist of independently verified clean
              rules.
            </p>
          ) : null}
          {hasHiddenFindings ? (
            <p>
              Showing {analysis.findings.length} of {issueCount} reported findings.
            </p>
          ) : null}
        </div>
      ) : showChecks ? (
        <AigChecks analysis={analysis} hasHiddenFindings={hasHiddenFindings} />
      ) : null}
      {hasFindings ? (
        <div className="skillspector-findings-block">
          <div className="skillspector-subsection-title">{findingsTitle}</div>
          <div className="static-analysis-findings">
            {analysis.findings.map((finding, index) => (
              <AigFindingCard
                finding={finding}
                useSkillTaxonomy={props.entity.kind !== "template"}
                key={`${finding.ruleId}-${finding.file ?? "artifact"}-${finding.startLine ?? 0}-${index}`}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AigChecks({
  analysis,
  hasHiddenFindings,
}: {
  analysis: AigAnalysis;
  hasHiddenFindings: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const flaggedRules = new Set(analysis.findings.map((finding) => finding.ruleId.toUpperCase()));
  const sortedRules = [...AIG_RULES].sort((left, right) => {
    const leftFlagged = flaggedRules.has(left.id);
    const rightFlagged = flaggedRules.has(right.id);
    if (leftFlagged === rightFlagged) return 0;
    return leftFlagged ? -1 : 1;
  });
  const visibleRules = isExpanded ? sortedRules : sortedRules.slice(0, AIG_VISIBLE_RULE_LIMIT);
  const remainingCount = sortedRules.length - AIG_VISIBLE_RULE_LIMIT;

  return (
    <div className="skillspector-checks" aria-label="A.I.G checks">
      <div className="skillspector-subsection-title">Vulnerability Patterns</div>
      <ul className="skillspector-checks-list">
        {visibleRules.map((rule) => {
          const isFlagged = flaggedRules.has(rule.id);
          const isUnknown = hasHiddenFindings && !isFlagged;
          const Icon = isFlagged ? TriangleAlert : isUnknown ? Info : Check;
          return (
            <li
              className={`skillspector-check-row${isFlagged ? " skillspector-check-row-flagged" : ""}${isUnknown ? " skillspector-check-row-unknown" : ""}`}
              key={rule.id}
            >
              <Icon
                className={`skillspector-check-icon${isFlagged ? " skillspector-check-icon-flagged" : ""}${isUnknown ? " skillspector-check-icon-unknown" : ""}`}
                aria-hidden="true"
              />
              <span className="skillspector-check-category">{rule.name}</span>
              <span className="skillspector-check-patterns">{rule.description}</span>
            </li>
          );
        })}
      </ul>
      {remainingCount > 0 ? (
        <button
          type="button"
          className="skillspector-checks-toggle"
          onClick={() => setIsExpanded((value) => !value)}
        >
          {isExpanded ? "Show less" : `Show ${remainingCount} more`}
        </button>
      ) : null}
    </div>
  );
}

function AigFindingCard({
  finding,
  useSkillTaxonomy = true,
}: {
  finding: AigAnalysis["findings"][number];
  useSkillTaxonomy?: boolean;
}) {
  const rule = useSkillTaxonomy
    ? AIG_RULE_BY_ID.get(finding.ruleId.toUpperCase() as (typeof AIG_RULES)[number]["id"])
    : undefined;
  const findingTitle = finding.title?.trim();
  const description = finding.description?.trim();
  const fallbackDescription = finding.message.trim();
  const findingDescription = description || fallbackDescription;
  const location = finding.file
    ? `${finding.file}${finding.startLine ? `:${finding.startLine}${!useSkillTaxonomy && finding.endLine && finding.endLine !== finding.startLine ? `–${finding.endLine}` : ""}` : ""}`
    : null;

  return (
    <article className="static-analysis-finding">
      <div className="static-analysis-finding-header">
        <h3 className="agentic-risk-finding-title">
          {finding.ruleId}
          {rule ? ` · ${rule.name}` : ""}
        </h3>
        <div className="agentic-risk-finding-badges">
          <ScanResultBadge status={finding.level} label={formatSeverityLabel(finding.level)} />
        </div>
      </div>
      <dl className="static-analysis-finding-details aig-finding-details">
        {location ? (
          <div>
            <dt>Location</dt>
            <dd>
              <code className="aig-finding-location">{location}</code>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Finding</dt>
          <dd>
            {findingTitle ? (
              <p className="aig-finding-title">{findingTitle}</p>
            ) : (
              <MarkdownPreview variant="report">{fallbackDescription}</MarkdownPreview>
            )}
          </dd>
        </div>
        {findingDescription !== (findingTitle || fallbackDescription) ? (
          <div>
            <dt>Content</dt>
            <dd>
              <details className="security-report-disclosure">
                <summary>View full analysis</summary>
                <MarkdownPreview variant="report">{findingDescription}</MarkdownPreview>
              </details>
            </dd>
          </div>
        ) : null}
        {!useSkillTaxonomy &&
        fallbackDescription !== findingTitle &&
        fallbackDescription !== findingDescription ? (
          <div>
            <dt>Evidence</dt>
            <dd>
              <MarkdownPreview variant="report">{fallbackDescription}</MarkdownPreview>
            </dd>
          </div>
        ) : null}
        {finding.remediation?.trim() ? (
          <div>
            <dt>Remediation</dt>
            <dd>
              <details className="security-report-disclosure">
                <summary>View remediation</summary>
                <MarkdownPreview variant="report">{finding.remediation}</MarkdownPreview>
              </details>
            </dd>
          </div>
        ) : null}
      </dl>
    </article>
  );
}

function SkillSpectorSection(props: SecurityAuditPageProps) {
  if (props.skillSpectorApplicable === false) {
    return (
      <div className="security-report-panel-body security-report-panel-body-findings">
        <div className="security-report-overview-body">
          <p>SkillSpector was not run because this plugin release contains no bundled skills.</p>
        </div>
      </div>
    );
  }

  const analysis = props.skillSpectorAnalysis ?? null;
  const overviewCopy = getSkillSpectorOverviewCopy(analysis);
  const contentSnippets = useSkillSpectorContentSnippets(
    props.entity,
    analysis?.issues ?? EMPTY_SKILLSPECTOR_ISSUES,
  );
  const issueCount = getSkillSpectorIssueCount(analysis);
  const hasFindings = issueCount > 0;
  const storedIssueCount = analysis?.issues.length ?? 0;
  const hasHiddenFindings = issueCount > storedIssueCount;
  const findingsTitle = issueCount > 0 ? `Findings (${issueCount})` : "Findings";
  const status = analysis?.status?.trim().toLowerCase();
  const showChecks = Boolean(
    analysis && !["error", "failed", "loading", "not_found", "pending"].includes(status ?? ""),
  );
  const showOverview = !hasFindings && (!showChecks || props.entity.kind === "template");

  return (
    <div className="security-report-panel-body security-report-panel-body-findings">
      {props.entity.kind === "template" && analysis ? (
        <div className="security-report-overview-body">
          <p>
            Historical SkillSpector report · Status: {analysis.status}
            {analysis.scannerVersion ? " · Scanner version " + analysis.scannerVersion : ""}.
          </p>
        </div>
      ) : null}
      {showOverview ? (
        <div className="security-report-overview-body">
          <p>{overviewCopy}</p>
        </div>
      ) : null}
      {showChecks && props.entity.kind !== "template" ? (
        <SkillSpectorChecks
          hasHiddenFindings={hasHiddenFindings}
          issues={analysis?.issues ?? EMPTY_SKILLSPECTOR_ISSUES}
        />
      ) : null}
      {analysis && hasFindings ? (
        <div className="skillspector-findings-block">
          <div className="skillspector-subsection-title">{findingsTitle}</div>
          <SkillSpectorFindings analysis={analysis} contentSnippets={contentSnippets} />
        </div>
      ) : null}
    </div>
  );
}

function SkillSpectorChecks({
  hasHiddenFindings,
  issues,
}: {
  hasHiddenFindings: boolean;
  issues: SkillSpectorIssue[];
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const flaggedCategories = getFlaggedSkillSpectorPatternCategories(issues);
  const sortedChecks = [...SKILLSPECTOR_CLEAN_CHECKS].sort((left, right) => {
    const leftFlagged = flaggedCategories.has(left.category);
    const rightFlagged = flaggedCategories.has(right.category);
    if (leftFlagged === rightFlagged) return 0;
    return leftFlagged ? -1 : 1;
  });
  const visibleChecks = isExpanded
    ? sortedChecks
    : sortedChecks.slice(0, SKILLSPECTOR_VISIBLE_CHECK_LIMIT);
  const remainingCount = sortedChecks.length - SKILLSPECTOR_VISIBLE_CHECK_LIMIT;

  return (
    <div className="skillspector-checks" aria-label="SkillSpector checks">
      <div className="skillspector-subsection-title">Vulnerability Patterns</div>
      <ul className="skillspector-checks-list">
        {visibleChecks.map((check) => {
          const isFlagged = flaggedCategories.has(check.category);
          const isUnknown = hasHiddenFindings && !isFlagged;
          const Icon = isFlagged ? TriangleAlert : isUnknown ? Info : Check;
          return (
            <li
              className={`skillspector-check-row${isFlagged ? " skillspector-check-row-flagged" : ""}${isUnknown ? " skillspector-check-row-unknown" : ""}`}
              key={check.category}
            >
              <Icon
                className={`skillspector-check-icon${isFlagged ? " skillspector-check-icon-flagged" : ""}${isUnknown ? " skillspector-check-icon-unknown" : ""}`}
                aria-hidden="true"
              />
              <span className="skillspector-check-category">{check.category}</span>
              <span className="skillspector-check-patterns">{check.patterns.join(", ")}</span>
            </li>
          );
        })}
      </ul>
      {remainingCount > 0 ? (
        <button
          type="button"
          className="skillspector-checks-toggle"
          onClick={() => setIsExpanded((value) => !value)}
        >
          {isExpanded ? "Show less" : `Show ${remainingCount} more`}
        </button>
      ) : null}
    </div>
  );
}

function SkillSpectorAttribution() {
  return (
    <ScannerInfoTooltip
      name="SkillSpector"
      company="NVIDIA"
      description="Scans agent skills for vulnerabilities, malicious code, and unsafe behavior."
      href="https://github.com/NVIDIA/SkillSpector"
    />
  );
}

function AigAttribution() {
  return (
    <ScannerInfoTooltip
      name="A.I.G"
      company="Tencent"
      description="Uses AI to audit agent skill code for vulnerabilities and malicious behavior."
      href="https://github.com/Tencent/AI-Infra-Guard"
    />
  );
}

function buildArtifactFileUrl(entity: EntityRef, path: string) {
  const base =
    entity.kind === "skill"
      ? `/api/v1/skills/${encodeURIComponent(entity.name)}/file`
      : `/api/v1/packages/${encodeURIComponent(entity.name)}/file`;
  const params = new URLSearchParams({ path, preview: "1" });
  if (entity.version) params.set("version", entity.version);
  if (entity.kind === "skill" && entity.owner?.handle) {
    params.set("ownerHandle", entity.owner.handle);
  }
  const relativePath = `${base}?${params.toString()}`;
  const convexClientBaseUrl = resolveAbsoluteBaseUrl(
    getRuntimeEnv("VITE_CONVEX_SITE_URL"),
    getRuntimeEnv("VITE_CONVEX_URL"),
  );

  if (
    typeof window !== "undefined" &&
    convexClientBaseUrl &&
    ["localhost", "127.0.0.1", "0.0.0.0"].includes(window.location.hostname)
  ) {
    return new URL(relativePath, convexClientBaseUrl).toString();
  }

  return relativePath;
}

function extractLineRangeFromFile(content: string, startLine: number, endLine?: number) {
  if (!Number.isFinite(startLine) || startLine < 1) return null;
  const lines = content.split(/\r?\n/);
  const start = Math.floor(startLine);
  const end = Math.max(start, Math.floor(endLine ?? start));
  const value = lines.slice(start - 1, end).join("\n");
  return value.trim() ? value : null;
}

function useSkillSpectorContentSnippets(entity: EntityRef, issues: SkillSpectorIssue[]) {
  const [snippets, setSnippets] = useState<Record<number, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    const issuesWithLocations = issues
      .map((issue, index) => ({ issue, index }))
      .filter(
        ({ issue }) =>
          Boolean(issue.file?.trim()) &&
          typeof issue.startLine === "number" &&
          Number.isFinite(issue.startLine),
      );

    if (!issuesWithLocations.length) {
      setSnippets((current) => (Object.keys(current).length ? {} : current));
      return () => controller.abort();
    }

    const uniqueFiles = Array.from(
      new Set(
        issuesWithLocations
          .map(({ issue }) => issue.file?.trim())
          .filter((file): file is string => Boolean(file)),
      ),
    );

    async function loadSnippets() {
      const fileContents = new Map<string, string>();
      await Promise.all(
        uniqueFiles.map(async (file) => {
          try {
            const response = await fetch(buildArtifactFileUrl(entity, file), {
              signal: controller.signal,
            });
            if (!response.ok) return;
            fileContents.set(file, await response.text());
          } catch {
            return;
          }
        }),
      );

      const entries = issuesWithLocations
        .map(({ issue, index }) => {
          const file = issue.file?.trim();
          const content = file ? fileContents.get(file) : null;
          if (!content || typeof issue.startLine !== "number") return null;
          const snippet = extractLineRangeFromFile(content, issue.startLine, issue.endLine);
          return snippet ? ([index, snippet] as const) : null;
        })
        .filter((entry): entry is readonly [number, string] => entry !== null);

      if (!controller.signal.aborted) setSnippets(Object.fromEntries(entries));
    }

    void loadSnippets();
    return () => controller.abort();
  }, [entity.kind, entity.name, entity.owner?.handle, entity.version, issues]);

  return snippets;
}

function SecurityAuditScannerSection({
  kind,
  props,
}: {
  kind: AuditScannerKind;
  props: SecurityAuditPageProps;
}) {
  const label = AUDIT_SCANNER_LABELS[kind];
  const scannerLink = props.entity.kind === "template" ? undefined : AUDIT_SCANNER_LINKS[kind];
  return (
    <section
      className="security-report-panel security-report-panel-compact"
      aria-labelledby={`${kind}-heading`}
    >
      <div className="security-report-panel-header">
        <div className="security-report-panel-title-row">
          <h2 id={`${kind}-heading`} className="skill-install-panel-title">
            {scannerLink ? (
              <a
                href={scannerLink.href}
                target="_blank"
                rel="noopener noreferrer"
                title={scannerLink.title}
              >
                {label}
              </a>
            ) : (
              label
            )}
          </h2>
          {kind === "skillspector" ? <SkillSpectorAttribution /> : null}
          {kind === "aig" && props.entity.kind !== "template" ? <AigAttribution /> : null}
        </div>
      </div>
      {kind === "aig" ? <AigSection {...props} /> : null}
      {kind === "skillspector" ? <SkillSpectorSection {...props} /> : null}
    </section>
  );
}

export function SkillSpectorAuditPanel({
  entity,
  analysis,
}: {
  entity: EntityRef;
  analysis?: SkillSpectorAnalysis | null;
}) {
  return (
    <SecurityAuditScannerSection
      kind="skillspector"
      props={{ entity, skillSpectorAnalysis: analysis ?? null }}
    />
  );
}

function SecurityAuditSidebar(props: SecurityAuditPageProps) {
  const latestCheckedAt = getLatestAuditCheckedAt(props);
  const verdict = aggregateAuditVerdict(props);

  return (
    <SidebarMetadata
      ariaLabel="Security audit metadata"
      density="compact"
      blocks={[
        {
          label: props.entity.kind === "template" ? "Final verdict" : "Outcome",
          value: <ScanResultBadge status={verdict} />,
        },
        {
          label: "Latest audit",
          value: (
            <span className="security-audit-latest-time">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{formatAuditSidebarTime(latestCheckedAt)}</span>
            </span>
          ),
        },
        { label: "Version", value: props.entity.version ?? "Latest" },
        ...(props.entity.kind === "template"
          ? [{ label: "Package", value: props.entity.name }]
          : []),
        ...(props.entity.kind === "template"
          ? [
              {
                label: "Artifact SHA-256",
                value: props.sha256hash ? (
                  <code style={{ overflowWrap: "anywhere" }}>{props.sha256hash}</code>
                ) : (
                  "Not recorded"
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

export function SecurityAuditPage(props: SecurityAuditPageProps) {
  const orderedScanners =
    props.entity.kind === "template"
      ? [
          ...(props.aigAnalysis ? ["aig" as const] : []),
          ...(props.skillSpectorAnalysis ? ["skillspector" as const] : []),
        ]
      : getAuditScannerOrder(props);

  return (
    <main className="section detail-page-section security-report-section security-audit-page">
      <div className="security-report-shell">
        <SecurityAuditHero props={props} />

        <div className="security-report-layout">
          <div className="security-report-main">
            <SecurityAuditOverview {...props} />
            {props.entity.kind === "template" && !orderedScanners.length ? (
              <section className="security-report-panel security-report-overview-body">
                <p>
                  No stored scanner evidence is available for this release. A missing report does
                  not mean a clean scan.
                </p>
              </section>
            ) : null}
            {orderedScanners.map((kind) => (
              <SecurityAuditScannerSection key={kind} kind={kind} props={props} />
            ))}
            {props.entity.kind === "plugin" && props.endorAnalysis ? (
              <section
                className="security-report-panel security-report-panel-compact"
                aria-labelledby="endor-heading"
              >
                <div className="security-report-panel-header endor-audit-header">
                  <h2 id="endor-heading" className="skill-install-panel-title">
                    Endor dependency reachability
                  </h2>
                  <p className="endor-audit-checked">
                    Checked {formatAuditSidebarTime(props.endorAnalysis.checkedAt)}
                  </p>
                </div>
                <div className="endor-audit-body">
                  {props.endorAnalysis.status !== "completed" ? (
                    <p className="endor-audit-note">
                      {props.endorAnalysis.status === "failed" ? "Scan failed" : "Not analyzed"}:{" "}
                      {props.endorAnalysis.reason}
                    </p>
                  ) : (
                    <>
                      <div
                        className={
                          props.endorAnalysis.reachableFunctionCount === 0
                            ? "endor-audit-result endor-audit-result-clean"
                            : "endor-audit-result"
                        }
                      >
                        {props.endorAnalysis.reachableFunctionCount === 0 ? (
                          <Check size={18} aria-hidden="true" />
                        ) : (
                          <TriangleAlert size={18} aria-hidden="true" />
                        )}
                        <div>
                          <p>
                            {props.endorAnalysis.reachableFunctionCount === 0
                              ? "No reachable vulnerabilities reported"
                              : `${props.endorAnalysis.reachableFunctionCount} reachable ${props.endorAnalysis.reachableFunctionCount === 1 ? "vulnerability" : "vulnerabilities"}`}
                          </p>
                          {props.endorAnalysis.reachableFunctionCount === 0 ? (
                            <p className="endor-audit-note">Endor dependency scan completed.</p>
                          ) : null}
                        </div>
                      </div>
                      {props.endorAnalysis.findings.length > 0 ? (
                        <ul className="endor-audit-findings">
                          {props.endorAnalysis.findings.map((finding) => (
                            <li
                              key={`${finding.severity}:${finding.summary}`}
                              className="endor-audit-finding"
                            >
                              <EndorFinding finding={finding} />
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {props.endorAnalysis.reachableFunctionCount >
                      props.endorAnalysis.findings.length ? (
                        <p className="endor-audit-note">
                          Showing {props.endorAnalysis.findings.length} of{" "}
                          {props.endorAnalysis.reachableFunctionCount} findings.
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              </section>
            ) : null}
          </div>

          <aside className="security-report-sidebar" aria-label="Security audit metadata">
            <h2 className="sr-only">Security Audit Metadata</h2>
            <SecurityAuditSidebar {...props} />
            <SecurityAuditSidebarActions props={props} />
          </aside>
        </div>
      </div>
    </main>
  );
}

export function SecurityAuditPageSkeleton() {
  return (
    <main className="section detail-page-section security-report-section security-audit-page security-audit-page-skeleton">
      <div
        className="security-report-shell security-scanner-skeleton"
        role="status"
        aria-label="Loading security audit"
        aria-busy="true"
      >
        <header className="security-scan-hero">
          <Skeleton className="h-5 w-28" />
          <div className="security-scan-hero-heading">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-12 w-full max-w-[520px]" />
            <Skeleton className="h-5 w-full max-w-[340px]" />
          </div>
        </header>

        <div className="security-report-layout security-report-skeleton-layout">
          <div className="security-report-main">
            {Array.from({ length: 3 }).map((_, index) => (
              <section
                // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder count
                key={index}
                className="security-report-panel security-report-skeleton-panel"
              >
                <div className="security-report-panel-header">
                  <Skeleton className="h-6 w-32" />
                </div>
                <div className="security-report-overview-body">
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-11/12" />
                  <Skeleton className="h-5 w-3/4" />
                </div>
              </section>
            ))}
          </div>

          <aside
            className="security-report-sidebar security-report-skeleton-sidebar"
            aria-label="Security audit metadata"
          >
            <div className="sidebar-metadata sidebar-metadata-compact">
              <div className="sidebar-metadata-row">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-6 w-20 rounded-[var(--r-pill)]" />
              </div>
              <div className="sidebar-metadata-row">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-5 w-32" />
              </div>
              <div className="sidebar-metadata-row">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-5 w-16" />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
