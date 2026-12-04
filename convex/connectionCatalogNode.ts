"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { createComposioLookup } from "./lib/composioCatalog";
import type { ConnectorApp } from "./lib/connectionApp";

const lookup = createComposioLookup((url, init) => fetch(url, init));
export const findComposioApp = internalAction({
  args: { key: v.string() },
  handler: (_ctx, { key }): Promise<ConnectorApp | null> => lookup(key),
});
