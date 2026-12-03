export const CATALOG_CATEGORY_LIMIT = 3;
export const CATALOG_TOPIC_LIMIT = 5;
export const CATALOG_TOPIC_MAX_LENGTH = 48;
export const INTERNAL_UNCATEGORIZED_CATEGORY = "other";
export const RESERVED_CATALOG_TOPIC_SLUGS = [
  "approved",
  "audited",
  "certified",
  "clawhub",
  "community",
  "curated",
  "endorsed",
  "featured",
  "official",
  "officials",
  "openclaw",
  "recommended",
  "staff-pick",
  "trusted",
  "trusted-publisher",
  "verified",
] as const;
const CATALOG_TOPIC_FORMAT_CONTROL_RE = /\p{Cf}/u;

// Display order. Each Template has exactly one of these, or the internal "other" bucket.
// The descriptions are the Template classifier's whole prompt for telling the ten apart.
export const TEMPLATE_CATEGORY_DEFINITIONS = [
  {
    slug: "engineering",
    label: "Engineering",
    icon: "code-xml",
    description: "Building software: code, reviews, repositories, releases, and debugging.",
  },
  {
    slug: "operations",
    label: "Operations",
    icon: "settings-2",
    description:
      "Keeping systems, services, and business processes running: monitoring, upkeep, and handoffs.",
  },
  {
    slug: "household",
    label: "Household",
    icon: "house",
    description: "Home, family, pets, meals, and household logistics.",
  },
  {
    slug: "entertainment",
    label: "Entertainment",
    icon: "popcorn",
    description:
      "Games, music, hobbies, and learning for fun, including tutoring and language practice.",
  },
  {
    slug: "travel",
    label: "Travel",
    icon: "plane",
    description: "Trips, itineraries, destinations, and travel logistics.",
  },
  {
    slug: "productivity",
    label: "Productivity",
    icon: "list-todo",
    description: "One person's tasks, notes, focus, and planning, including a personal job search.",
  },
  {
    slug: "research",
    label: "Research",
    icon: "search",
    description: "Investigating sources and synthesizing evidence or analysis.",
  },
  {
    slug: "health",
    label: "Health",
    icon: "heart-pulse",
    description: "Wellness, fitness, nutrition tracking, care, and health-related planning.",
  },
  {
    slug: "sales",
    label: "Sales",
    icon: "handshake",
    description: "Customer relationships, outreach, marketing, and commercial workflows.",
  },
  {
    slug: "product",
    label: "Product",
    icon: "lightbulb",
    description: "Product discovery, strategy, roadmap planning, and delivery.",
  },
] as const;

// The browse UI uses the same icon for shared slugs across catalogs.
const browseIcons = new Map<string, string>(
  TEMPLATE_CATEGORY_DEFINITIONS.map(({ slug, icon }) => [slug, icon]),
);

export function catalogBrowseIcon(slug: string, fallback: string) {
  return browseIcons.get(slug) ?? fallback;
}

export type TemplateCategorySlug = (typeof TEMPLATE_CATEGORY_DEFINITIONS)[number]["slug"];
const TEMPLATE_CATEGORY_SLUGS = new Set<string>(
  TEMPLATE_CATEGORY_DEFINITIONS.map(({ slug }) => slug),
);

/** A category a Template may declare or be classified into. Excludes "other" and removed slugs. */
export function isTemplateCategorySlug(value: string): value is TemplateCategorySlug {
  return TEMPLATE_CATEGORY_SLUGS.has(value);
}

// Removed from the taxonomy on 2026-11-18. Listings that were not rewritten then, including
// every first-party Template, still store these, and released OpenClaw clients still request
// them. Readers therefore keep accepting them as filters. They are not valid declarations,
// classifier choices, overview sections, or chips.
export const LEGACY_TEMPLATE_CATEGORY_DEFINITIONS = [
  { slug: "personal", label: "Personal" },
  { slug: "governance", label: "Governance" },
  { slug: "finance", label: "Finance" },
  { slug: "people", label: "People" },
] as const;
const TEMPLATE_CATEGORY_FILTER_SLUGS = new Set<string>([
  ...TEMPLATE_CATEGORY_SLUGS,
  INTERNAL_UNCATEGORIZED_CATEGORY,
  ...LEGACY_TEMPLATE_CATEGORY_DEFINITIONS.map(({ slug }) => slug),
]);
const TEMPLATE_CATEGORY_LABELS = new Map<string, string>(
  [...TEMPLATE_CATEGORY_DEFINITIONS, ...LEGACY_TEMPLATE_CATEGORY_DEFINITIONS].map(
    ({ slug, label }) => [slug, label],
  ),
);

/** A value the Template list and search endpoints accept as `category`. */
export function isTemplateCategoryFilterSlug(value: string): boolean {
  return TEMPLATE_CATEGORY_FILTER_SLUGS.has(value);
}

/** Display name for a stored Template category, including one stored before its removal. */
export function getTemplateCategoryLabel(slug: string): string {
  return TEMPLATE_CATEGORY_LABELS.get(slug) ?? slug;
}

/**
 * The one category a `CLAW.md` assigns: its first declared slug, when that is in the current
 * taxonomy. Later entries are ignored and never stand in for an unusable first one, so the
 * caller classifies the Template instead.
 */
export function resolveDeclaredTemplateCategory(
  declared: readonly string[] | null | undefined,
): TemplateCategorySlug | undefined {
  const first = declared?.[0];
  return first !== undefined && isTemplateCategorySlug(first) ? first : undefined;
}

export const PLUGIN_CATEGORY_DEFINITIONS = [
  {
    slug: "channels",
    label: "Channels",
    icon: "message-circle",
    description:
      "Providing the main conversational transport between people and the agent through a messaging service, even if it also exposes workspace tools. Reply notifications, approval interfaces, inbox triage, and communication enhancements belong in Inbox & collaboration. A secondary channel capability does not override a different main purpose.",
  },
  {
    slug: "models",
    label: "Models",
    icon: "brain",
    description:
      "Providing inference backends, or selecting and routing which model/provider handles inference as the main service. The selected backend may execute the request. Incidental budget guards, usage reports, or optional fallback advice belong to their own workflow. Selecting and formatting tools for an existing model belongs in Context; specialized speech or media generators belong in Voice or Media.",
  },
  {
    slug: "agent-runtimes",
    label: "Agent runtimes",
    icon: "bot",
    description:
      "Agent execution engines and backends that provide the agent model/tool loop and native session lifecycle, including Codex, ACP, and Copilot runtimes. A tool that invokes a separately running coding agent for a development task belongs in Developer tools; coordinating agents belongs in Agent orchestration.",
  },
  {
    slug: "memory",
    label: "Memory",
    icon: "database",
    description:
      "Durable agent memory, embeddings, and retrieval across conversations. Building or compacting the active conversation context belongs in Context.",
  },
  {
    slug: "context",
    label: "Context",
    icon: "book-open",
    description:
      "Building, selecting, compacting, or managing the active conversation context, including selecting and formatting the tools presented to the model. Durable memory belongs in Memory; an engine that runs the agent and owns its native sessions belongs in Agent runtimes.",
  },
  {
    slug: "voice",
    label: "Voice",
    icon: "mic",
    description:
      "Speech synthesis, transcription, voice calls, and spoken interaction. Music and general media creation or analysis belong in Media.",
  },
  {
    slug: "web",
    label: "Web",
    icon: "globe",
    description:
      "General web search, fetching, crawling, and extracting web content. Interactive browser control belongs in Computer use. A tool whose main purpose is a specific research or business workflow belongs in that workflow's category.",
  },
  {
    slug: "themes",
    label: "Themes",
    icon: "paintbrush",
    description:
      "OpenClaw appearance themes and theme packs: palettes, fonts, and background artwork. Plugins that also provide tools or other capabilities follow their main installation purpose rather than their optional theme.",
  },
  {
    slug: "computer-use",
    label: "Computer use",
    icon: "monitor",
    description:
      "Controlling desktop and browser interfaces through navigation, clicks, typing, and screenshots. Web search and content extraction belong in Web; hosting execution environments belongs in Infrastructure; participating in meetings belongs in Voice.",
  },
  {
    slug: "media",
    label: "Media",
    icon: "palette",
    description:
      "Creating, transforming, or understanding images, video, music, and other media. Spoken interaction and transcription belong in Voice.",
  },
  {
    slug: "security",
    label: "Security",
    icon: "shield",
    description:
      "Protecting access and enforcing trust through authentication, authorization, credential controls, security auditing, or policy. Authentication incidental to another purpose does not belong here.",
  },
  {
    slug: "integrations",
    label: "Integrations",
    icon: "plug",
    description:
      "General-purpose platforms or reusable clients that let users choose which services, APIs, or MCP servers to connect. A fixed-service adapter belongs with its service's known workflow, or Other if that purpose is not established. Configuring credentials or an executable path does not make a fixed-service adapter general-purpose.",
  },
  {
    slug: "developer-tools",
    label: "Developer tools",
    icon: "code-xml",
    description:
      "Writing, reviewing, testing, and debugging software, development environments, and coding workflows. Plugins whose main purpose is providing the agent execution engine belong in Agent runtimes.",
  },
  {
    slug: "infrastructure",
    label: "Infrastructure",
    icon: "server",
    description:
      "Deploying, hosting, monitoring, and operating systems, networks, services, and execution environments. Engines that run the agent loop belong in Agent runtimes; coordinating agents belongs in Agent orchestration.",
  },
  {
    slug: "documents-files",
    label: "Documents & files",
    icon: "files",
    description:
      "Reading, creating, extracting, transferring, and managing documents and files. Software code review belongs in Developer tools; task and project management belongs in Productivity.",
  },
  {
    slug: "inbox-collaboration",
    label: "Inbox & collaboration",
    icon: "inbox",
    description:
      "Managing email, inboxes, team communication, and collaborative workspaces, including reply notifications, message triage, and communication personas over existing channels. Providing the messaging transport itself belongs in Channels.",
  },
  {
    slug: "productivity",
    label: "Productivity",
    icon: "list-todo",
    description:
      "Managing tasks, notes, projects, plans, and personal or team work, including reviewing work activity and history. Appointments and availability belong in Scheduling; document processing belongs in Documents & files.",
  },
  {
    slug: "scheduling",
    label: "Scheduling",
    icon: "calendar-days",
    description:
      "Calendars, appointments, availability, and booking. Technical job scheduling belongs with the workflow it supports, or Infrastructure for general system scheduling.",
  },
  {
    slug: "finance-payments",
    label: "Finance & payments",
    icon: "wallet-cards",
    description:
      "Payments, billing, accounting, banking, trading, and financial workflows. General business reporting belongs in Data & analytics.",
  },
  {
    slug: "sales-marketing",
    label: "Sales & marketing",
    icon: "megaphone",
    description:
      "Customer relationships, sales, customer support, outreach, campaigns, and marketing operations. General email or chat management belongs in Inbox & collaboration.",
  },
  {
    slug: "data-analytics",
    label: "Data & analytics",
    icon: "chart-no-axes-combined",
    description:
      "Querying databases, processing datasets, analysis, reporting, and business intelligence. Agent memory storage belongs in Memory; operational telemetry belongs in Infrastructure.",
  },
  {
    slug: "agent-orchestration",
    label: "Agent orchestration",
    icon: "workflow",
    description:
      "Coordinating agents, delegating work, and running multi-step agent workflows. Engines and backends that execute the agent loop and manage its native sessions belong in Agent runtimes.",
  },
  {
    slug: "research",
    label: "Research",
    icon: "search",
    description:
      "Investigating topics, evaluating sources, working with scientific literature, and synthesizing evidence. General web search, browsing, and page fetching belong in Web.",
  },
  {
    slug: "other",
    label: "Other",
    icon: "package",
    description:
      "Use only when the evidence does not establish a main purpose or that purpose does not reasonably fit any broader category. Category descriptions give examples, not exhaustive specialty lists; a missing exact specialty label or several capabilities is not a reason to use Other.",
  },
] as const;

// Published metadata and old category URLs must remain readable during reclassification.
// These values are accepted by readers, but are not offered for new browse discovery.
export const LEGACY_PLUGIN_CATEGORY_DEFINITIONS = [
  { slug: "tools", label: "Tools", icon: "wrench" },
  { slug: "runtime", label: "Runtime", icon: "git-branch" },
  { slug: "gateway", label: "Gateway", icon: "activity" },
] as const;

export const SKILL_CATEGORY_DEFINITIONS = [
  {
    slug: "integrations",
    label: "Integrations",
    icon: "plug",
    description: "Connect services, fetch data, reconcile records, and operate APIs.",
    keywords: ["api", "data", "database", "integration", "fetch", "http", "graphql"],
  },
  {
    slug: "automation",
    label: "Automation",
    icon: "zap",
    description: "Build repeatable processes, scheduled jobs, pipelines, and orchestration.",
    keywords: [
      "automation",
      "automate",
      "workflow",
      "workflows",
      "cron",
      "schedule",
      "pipeline",
      "orchestrate",
    ],
  },
  {
    slug: "research",
    label: "Research",
    icon: "globe",
    description: "Search, browse, scrape, summarize, monitor, and extract web information.",
    keywords: ["web", "browser", "search", "scrape", "research", "crawl", "rss"],
  },
  {
    slug: "development",
    label: "Development",
    icon: "wrench",
    description: "Inspect, edit, test, build, debug, and operate codebases.",
    keywords: ["developer", "debug", "lint", "test", "build", "code", "git", "repo"],
  },
  {
    slug: "productivity",
    label: "Productivity",
    icon: "list-checks",
    description: "Manage tasks, calendars, email, meetings, projects, and business work.",
    keywords: ["task", "todo", "calendar", "email", "meeting", "project", "productivity"],
  },
  {
    slug: "communication",
    label: "Communication",
    icon: "message-circle",
    description: "Message, publish, and operate social or communication services.",
    keywords: ["message", "social", "discord", "slack", "telegram", "whatsapp", "chat"],
  },
  {
    slug: "creative",
    label: "Creative",
    icon: "palette",
    description: "Create and edit images, video, audio, music, design, and writing.",
    keywords: ["image", "video", "audio", "music", "design", "creative", "writing"],
  },
  {
    slug: "knowledge",
    label: "Knowledge",
    icon: "book-open",
    description: "Work with documents, notes, knowledge bases, teaching, and learning.",
    keywords: ["document", "docs", "pdf", "notes", "knowledge", "study", "learning"],
  },
  {
    slug: "agents",
    label: "Agents",
    icon: "brain",
    description: "Change how an agent plans, reflects, learns, remembers, or collaborates.",
    keywords: ["agent", "memory", "planning", "reflect", "reasoning", "context"],
  },
  {
    slug: "operations",
    label: "Operations",
    icon: "activity",
    description: "Inspect, monitor, deploy, and operate local systems or infrastructure.",
    keywords: [
      "deploy",
      "observability",
      "monitor",
      "infrastructure",
      "filesystem",
      "shell",
      "terminal",
    ],
  },
  {
    slug: "security",
    label: "Security",
    icon: "shield",
    description: "Audit, scan, authenticate, and protect systems or data.",
    keywords: ["security", "audit", "scan", "auth", "encrypt", "policy", "secret"],
  },
  {
    slug: "finance",
    label: "Finance",
    icon: "wallet-cards",
    description: "Work with payments, budgets, banking, shopping, markets, and commerce.",
    keywords: ["finance", "payment", "budget", "bank", "shopping", "market", "commerce"],
  },
  {
    slug: "lifestyle",
    label: "Lifestyle",
    icon: "shapes",
    description: "Travel, health, fitness, cooking, sports, home, and daily-life utilities.",
    keywords: ["travel", "health", "fitness", "cooking", "sports", "weather", "home"],
  },
  {
    slug: "other",
    label: "Other",
    icon: "package",
    description: "Skills that do not yet fit another browse category.",
    keywords: [],
  },
] as const;

export type PluginCategorySlug =
  | (typeof PLUGIN_CATEGORY_DEFINITIONS)[number]["slug"]
  | (typeof LEGACY_PLUGIN_CATEGORY_DEFINITIONS)[number]["slug"];
export type SkillCategorySlug = (typeof SKILL_CATEGORY_DEFINITIONS)[number]["slug"];

export const PLUGIN_CATEGORY_SLUGS = PLUGIN_CATEGORY_DEFINITIONS.map((category) => category.slug);
export const SKILL_CATEGORY_SLUGS = SKILL_CATEGORY_DEFINITIONS.map((category) => category.slug);

const PLUGIN_CATEGORY_SLUG_SET = new Set<string>([
  ...PLUGIN_CATEGORY_SLUGS,
  ...LEGACY_PLUGIN_CATEGORY_DEFINITIONS.map((category) => category.slug),
]);
const SKILL_CATEGORY_SLUG_SET = new Set<string>(SKILL_CATEGORY_SLUGS);

export function isPluginCategorySlug(
  value: string | null | undefined,
): value is PluginCategorySlug {
  return Boolean(value && PLUGIN_CATEGORY_SLUG_SET.has(value));
}

export function isSkillCategorySlug(value: string | null | undefined): value is SkillCategorySlug {
  return Boolean(value && SKILL_CATEGORY_SLUG_SET.has(value));
}

function normalizeCategories<T extends string>(
  values: readonly string[] | null | undefined,
  kind: "plugin" | "skill",
  isCategorySlug: (value: string) => value is T,
): T[] {
  const normalized: T[] = [];
  const seen = new Set<T>();

  for (const rawValue of values ?? []) {
    const value = rawValue.trim();
    if (!isCategorySlug(value)) {
      throw new Error(`Unknown ${kind} category slug "${value}"`);
    }
    if (seen.has(value)) continue;
    seen.add(value);
    normalized.push(value);
  }

  const specificCategories = normalized.filter(
    (category) => category !== INTERNAL_UNCATEGORIZED_CATEGORY,
  );
  const exclusiveCategories = specificCategories.length ? specificCategories : normalized;
  if (exclusiveCategories.length > CATALOG_CATEGORY_LIMIT) {
    throw new Error(`Categories are limited to ${CATALOG_CATEGORY_LIMIT}`);
  }
  return exclusiveCategories;
}

export function normalizePluginCategories(
  values: readonly string[] | null | undefined,
): PluginCategorySlug[] {
  return normalizeCategories(values, "plugin", isPluginCategorySlug);
}

export function normalizeSkillCategories(
  values: readonly string[] | null | undefined,
): SkillCategorySlug[] {
  return normalizeCategories(values, "skill", isSkillCategorySlug);
}

function resolveCategories<T extends string>({
  declared,
  inferred,
  normalize,
}: {
  declared?: readonly string[] | null;
  inferred?: readonly string[] | null;
  normalize: (values: readonly string[] | null | undefined) => T[];
}): T[] {
  if (declared !== undefined) {
    const declaredCategories = normalize(declared);
    return declaredCategories.length > 0 ? declaredCategories : normalize(["other"]);
  }
  const inferredCategories = normalize(inferred);
  return inferredCategories.length > 0 ? inferredCategories : normalize(["other"]);
}

export function resolvePluginCategories(input: {
  declared?: readonly string[] | null;
  inferred?: readonly string[] | null;
}): PluginCategorySlug[] {
  return resolveCategories({ ...input, normalize: normalizePluginCategories });
}

export function resolveSkillCategories(input: {
  declared?: readonly string[] | null;
  inferred?: readonly string[] | null;
}): SkillCategorySlug[] {
  return resolveCategories({ ...input, normalize: normalizeSkillCategories });
}

function tokenizeCategoryText(value: string): string[] {
  return value.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function tokenMatchesCategoryKeyword(token: string, keyword: string) {
  return token === keyword || token === `${keyword}s` || keyword === `${token}s`;
}

export function inferSkillCategories(input: {
  slug?: string | null;
  displayName?: string | null;
  summary?: string | null;
}): SkillCategorySlug[] {
  const tokens = tokenizeCategoryText([input.displayName, input.summary, input.slug].join(" "));
  return SKILL_CATEGORY_DEFINITIONS.filter((category) => category.slug !== "other")
    .map((category) => ({
      slug: category.slug,
      score: (category.keywords as readonly string[]).reduce(
        (score, keyword) =>
          score + (tokens.some((token) => tokenMatchesCategoryKeyword(token, keyword)) ? 1 : 0),
        0,
      ),
    }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
    .slice(0, CATALOG_CATEGORY_LIMIT)
    .map((candidate) => candidate.slug);
}

export function normalizeCatalogTopic(value: string): string | undefined {
  const normalized = value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || undefined;
}

export function normalizeCatalogTopics(values: readonly string[] | null | undefined): string[] {
  const normalized: string[] = [];
  const seenSlugs = new Set<string>();
  const reservedSlugs = new Set<string>(RESERVED_CATALOG_TOPIC_SLUGS);

  for (const rawValue of values ?? []) {
    if (CATALOG_TOPIC_FORMAT_CONTROL_RE.test(rawValue)) {
      throw new Error("Topics cannot include invisible format controls");
    }
    const label = rawValue.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!label) continue;
    if (label.length > CATALOG_TOPIC_MAX_LENGTH) {
      throw new Error(`Topics must be ${CATALOG_TOPIC_MAX_LENGTH} characters or fewer`);
    }
    const slug = normalizeCatalogTopic(label);
    if (!slug) throw new Error(`Invalid topic "${label}"`);
    if (reservedSlugs.has(slug)) {
      throw new Error(`Topic "${label}" is reserved by ClawHub`);
    }
    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    normalized.push(label);
    if (normalized.length > CATALOG_TOPIC_LIMIT) {
      throw new Error(`Topics are limited to ${CATALOG_TOPIC_LIMIT}`);
    }
  }

  return normalized;
}

export function normalizeInferredCatalogTopics(
  values: readonly string[] | null | undefined,
): string[] {
  try {
    return normalizeCatalogTopics(values).slice(0, CATALOG_TOPIC_LIMIT);
  } catch {
    return [];
  }
}

export function resolveCatalogTopics(input: {
  declared?: readonly string[] | null;
  inferred?: readonly string[] | null;
  inferenceCurrent?: boolean;
}): string[] {
  if (input.declared !== undefined) return input.declared ? [...input.declared] : [];
  if (!input.inferenceCurrent) return [];
  return normalizeInferredCatalogTopics(input.inferred);
}

export function getCatalogTopicSlugs(values: readonly string[] | null | undefined): string[] {
  const slugs: string[] = [];
  const seenSlugs = new Set<string>();
  for (const value of values ?? []) {
    let normalized: string[];
    try {
      normalized = normalizeCatalogTopics([value]);
    } catch {
      continue;
    }
    const slug = normalizeCatalogTopic(normalized[0] ?? "");
    if (!slug || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    slugs.push(slug);
    if (slugs.length >= CATALOG_TOPIC_LIMIT) break;
  }
  return slugs;
}

type SkillCategoryCandidate = {
  categories?: readonly string[] | null;
  inferredCategories?: readonly string[] | null;
  latestVersionId?: string | null;
  inferredFromVersionId?: string | null;
  slug: string;
  displayName: string;
  summary?: string | null;
};

export function resolveStoredSkillCategories(skill: SkillCategoryCandidate): SkillCategorySlug[] {
  let declared: SkillCategorySlug[] | undefined;
  try {
    declared =
      skill.categories === undefined ? undefined : normalizeSkillCategories(skill.categories);
  } catch {
    declared = undefined;
  }
  const inferenceCurrent =
    Boolean(skill.latestVersionId) && skill.latestVersionId === skill.inferredFromVersionId;
  return resolveSkillCategories({
    declared,
    inferred: inferenceCurrent ? skill.inferredCategories : undefined,
  });
}
