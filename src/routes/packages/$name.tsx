import { createFileRoute, redirect } from "@tanstack/react-router";
import { buildLegacyPluginRedirectHref } from "../../lib/pluginRoutes";

export const Route = createFileRoute("/packages/$name")({
  beforeLoad: ({ params, location }) => {
    throw redirect({
      href: buildLegacyPluginRedirectHref(`/plugins/${encodeURIComponent(params.name)}`, location),
    });
  },
});
