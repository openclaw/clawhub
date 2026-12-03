import { createFileRoute } from "@tanstack/react-router";
import { resolveLegacyPluginShortcut } from "../../lib/legacyPluginShortcut";

export const Route = createFileRoute("/packages/$name")({
  beforeLoad: resolveLegacyPluginShortcut,
});
