import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { connectionSearchKey, type ConnectorApp } from "./connectionApp";
import { readPackageDetailForRequest } from "./packageHttpRead";

type ConnectorIdentity = { id: string; name: string; packageName: string };
export type PluginConnector = ConnectorIdentity & {
  findApp: (ctx: ActionCtx, key: string) => Promise<ConnectorApp | null>;
};

// Only maintained adapters can name a package. Vendor catalog rows supply app data, never a package to install.
export const PLUGIN_CONNECTORS: readonly PluginConnector[] = [
  {
    id: "composio",
    name: "Composio",
    packageName: "@composio/composio",
    findApp: (ctx, key) => ctx.runAction(internal.connectionCatalogNode.findComposioApp, { key }),
  },
];

async function readConnector(
  ctx: ActionCtx,
  request: Request,
  key: string,
  { findApp, ...connector }: PluginConnector,
) {
  // Bound the complete enrichment, including cold worker startup and the registry lookup.
  // The worker separately aborts its upstream HTTP read so slow bodies do not outlive their budget.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  try {
    return await Promise.race([
      (async () => {
        const match = await findApp(ctx, key);
        if (!match || finished) return null;
        const pkg = (await readPackageDetailForRequest(ctx, request, connector.packageName))
          ?.package;
        if (
          pkg?.name !== connector.packageName ||
          (pkg.family !== "code-plugin" && pkg.family !== "bundle-plugin") ||
          !(pkg.isOfficial || pkg.inheritsOfficial)
        )
          return null;
        return { app: match.app, connector: { ...connector, appId: match.appId } };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Connector lookup timed out")), 1500);
      }),
    ]);
  } finally {
    finished = true;
    clearTimeout(timer);
  }
}

export async function searchPluginConnections(
  ctx: ActionCtx,
  request: Request,
  query: string,
  connectors: readonly PluginConnector[],
) {
  const key = connectionSearchKey(query);
  const connections: {
    app: ConnectorApp["app"];
    connectors: (ConnectorIdentity & { appId: string })[];
  }[] = [];
  let connectionsIncomplete = false;
  if (key) {
    const outcomes = await Promise.allSettled(
      connectors.map((connector) => readConnector(ctx, request, key, connector)),
    );
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        connectionsIncomplete = true;
        continue;
      }
      if (!outcome.value) continue;
      const { app, connector } = outcome.value;
      const group = connections.find((entry) => entry.app.slug === app.slug);
      if (group) group.connectors.push(connector);
      else connections.push({ app, connectors: [connector] });
    }
  }
  // If providers identify distinct apps by the same name, the query is ambiguous.
  return { connections: connections.length <= 1 ? connections : [], connectionsIncomplete };
}
