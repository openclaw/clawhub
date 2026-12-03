import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { buildLegacyPluginRedirectHref } from "../../../lib/pluginRoutes";

function scopedPluginPath(scope: string, name: string) {
  if (!scope.startsWith("@") || !name) {
    throw notFound();
  }
  return `/plugins/${encodeURIComponent(`${scope}/${name}`)}`;
}

export const Route = createFileRoute("/packages/$scope/$name")({
  beforeLoad: ({ params, location }) => {
    throw redirect({
      href: buildLegacyPluginRedirectHref(scopedPluginPath(params.scope, params.name), location, 3),
      statusCode: 308,
    });
  },
});
