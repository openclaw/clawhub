import { createFileRoute, redirect } from "@tanstack/react-router";
import { buildLegacyPluginRedirectHref, buildPluginDetailHref } from "../../../../lib/pluginRoutes";

export const Route = createFileRoute("/plugins/$name/security/$scanner")({
  beforeLoad: ({ params, location }) => {
    throw redirect({
      href: buildLegacyPluginRedirectHref(buildPluginDetailHref(params.name), location),
      statusCode: 308,
    });
  },
});
