import {
  isPluginCategorySlug,
  PLUGIN_CATEGORY_DEFINITIONS,
  resolvePluginCategories,
  type PluginCategorySlug,
} from "./catalogMetadata.js";

export {
  isPluginCategorySlug,
  PLUGIN_CATEGORY_DEFINITIONS,
  PLUGIN_CATEGORY_SLUGS,
  type PluginCategorySlug,
} from "./catalogMetadata.js";

type JsonRecord = Record<string, unknown>;

export function isCurrentPluginCategoryAssignment(categories: readonly string[] | undefined) {
  return (
    categories?.length === 1 &&
    PLUGIN_CATEGORY_DEFINITIONS.some(({ slug }) => slug === categories[0])
  );
}

/** Discovery follows the primary install purpose, not secondary capabilities or publisher. */
export function getPluginDiscoveryExclusion(
  categories: readonly string[] | undefined,
  selection: "automatic" | "explicit-featured" = "automatic",
) {
  // Historical capability lists have no primary purpose until the reviewed refresh.
  const primary = categories?.length === 1 ? categories[0] : undefined;
  return primary === "agent-runtimes" ||
    (selection === "automatic" && (primary === "channels" || primary === "models"))
    ? primary
    : null;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasValues(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function hasProperties(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length > 0;
}

export function getDeclaredPluginCategoriesFromManifest(
  manifest: unknown,
): PluginCategorySlug[] | undefined {
  if (!isRecord(manifest) || !Object.hasOwn(manifest, "categories")) return undefined;
  const value = manifest.categories;
  if (!Array.isArray(value)) {
    throw new Error("Plugin manifest categories must be an array");
  }
  if (value.length === 0) {
    throw new Error("Plugin manifest categories must contain at least one category");
  }
  if (value.length > 3) {
    throw new Error("Plugin manifest categories are limited to 3");
  }

  const categories: PluginCategorySlug[] = [];
  for (const category of value) {
    if (typeof category !== "string" || !isPluginCategorySlug(category)) {
      throw new Error(`Unknown plugin category slug "${String(category)}"`);
    }
    if (categories.includes(category)) {
      throw new Error(`Duplicate plugin category slug "${category}"`);
    }
    categories.push(category);
  }
  return categories;
}

/** A theme declaration establishes purpose without a model, but never hides other capabilities. */
export function isThemeOnlyPluginManifest(manifest: unknown, companionManifest?: unknown): boolean {
  const manifests = [manifest, companionManifest].filter(isRecord);
  return (
    manifests.some((entry) => hasValues(entry.themes)) &&
    !manifests.some(
      (entry) =>
        [
          "channels",
          "providers",
          "cliBackends",
          "skills",
          "bundledSkills",
          "mcpServers",
          "commandAliases",
          "kind",
        ].some(
          (key) =>
            hasValues(entry[key]) ||
            (key === "kind" && typeof entry.kind === "string" && entry.kind.trim().length > 0),
        ) ||
        hasProperties(entry.contracts) ||
        hasProperties(entry.secretProviderIntegrations),
    )
  );
}

export function inferPluginCategoriesFromManifest(manifest: unknown): PluginCategorySlug[] {
  if (!isRecord(manifest)) return [];
  if (isThemeOnlyPluginManifest(manifest)) return ["themes"];

  const categories: PluginCategorySlug[] = [];
  const add = (category: PluginCategorySlug) => {
    if (!categories.includes(category)) categories.push(category);
  };
  const kinds = Array.isArray(manifest.kind) ? manifest.kind : [manifest.kind];
  const contracts = isRecord(manifest.contracts) ? manifest.contracts : {};

  if (hasValues(manifest.channels)) add("channels");
  if (hasValues(manifest.providers) || hasValues(manifest.cliBackends)) add("models");
  if (kinds.includes("memory") || hasValues(contracts.embeddingProviders)) add("memory");
  if (kinds.includes("context-engine") || hasValues(contracts.memoryEmbeddingProviders)) {
    add("context");
  }
  if (
    hasValues(contracts.speechProviders) ||
    hasValues(contracts.realtimeTranscriptionProviders) ||
    hasValues(contracts.realtimeVoiceProviders) ||
    hasValues(contracts.transcriptSourceProviders)
  ) {
    add("voice");
  }
  if (
    hasValues(contracts.mediaUnderstandingProviders) ||
    hasValues(contracts.imageGenerationProviders) ||
    hasValues(contracts.musicGenerationProviders) ||
    hasValues(contracts.videoGenerationProviders)
  ) {
    add("media");
  }
  if (hasValues(contracts.webFetchProviders) || hasValues(contracts.webSearchProviders)) {
    add("web");
  }
  if (hasValues(contracts.tools) || hasValues(manifest.commandAliases)) add("tools");
  if (
    hasValues(contracts.embeddedExtensionFactories) ||
    hasValues(contracts.agentToolResultMiddleware)
  ) {
    add("runtime");
  }
  if (hasValues(contracts.gatewayMethodDispatch)) add("gateway");
  if (
    hasValues(contracts.externalAuthProviders) ||
    hasProperties(manifest.secretProviderIntegrations)
  ) {
    add("security");
  }

  return categories.slice(0, 3);
}

export function derivePluginCategoryTags(input: {
  family?: string;
  categories?: readonly string[] | null;
  inferredCategories?: readonly string[] | null;
  pluginManifest?: unknown;
  name?: string;
  displayName?: string;
  runtimeId?: string;
  summary?: string;
  latestReleaseId?: string | null;
  inferredFromReleaseId?: string | null;
}): PluginCategorySlug[] {
  if (input.family === "skill") return [];
  const manifestCategories = getDeclaredPluginCategoriesFromManifest(input.pluginManifest);
  if (manifestCategories) return manifestCategories;
  return resolvePluginCategories({
    declared: input.categories,
    inferred: input.inferredCategories ?? inferPluginCategoriesFromManifest(input.pluginManifest),
  });
}

export function resolveStoredPluginCategories(
  input: Parameters<typeof derivePluginCategoryTags>[0],
): PluginCategorySlug[] {
  if (input.family === "skill") return [];
  try {
    const declared = input.categories;
    if (
      declared &&
      declared.length > 0 &&
      declared.length <= 3 &&
      new Set(declared).size === declared.length &&
      declared.every(isPluginCategorySlug)
    ) {
      // Published declarations preserve order, including Other alongside specific categories.
      return [...declared];
    }
    const inferenceCurrent =
      Boolean(input.latestReleaseId) && input.latestReleaseId === input.inferredFromReleaseId;
    return resolvePluginCategories({
      declared: input.categories,
      inferred: inferenceCurrent ? input.inferredCategories : undefined,
    });
  } catch {
    return resolvePluginCategories({});
  }
}
