import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { hasOfficialBadge } from "../../lib/badges";
import { familyLabel } from "../../lib/packageLabels";
import { buildPluginDetailHref } from "../../lib/pluginRoutes";
import { ManagedMcpTools } from "./ManagedMcpTools";
import { formatTimestamp, type PluginByNameResult } from "./managementShared";

type PluginPackageId = NonNullable<NonNullable<PluginByNameResult>["package"]>["_id"];

export function PluginsPage({
  pluginSearch,
  selectedPlugin,
  selectedPluginName,
  onChangePluginSearch,
  onManagePlugin,
  onSetPackageBatch,
  isAdmin,
}: {
  pluginSearch: string;
  selectedPlugin: PluginByNameResult | undefined;
  selectedPluginName: string | undefined;
  onChangePluginSearch: (value: string) => void;
  onManagePlugin: () => void;
  onSetPackageBatch: (packageId: PluginPackageId, batch: "highlighted" | undefined) => void;
  isAdmin?: boolean;
}) {
  const packageInput = useRef<HTMLInputElement>(null);
  let lookupStatus = "";
  if (selectedPluginName) {
    if (selectedPlugin === undefined) lookupStatus = "Loading plugin…";
    else if (!selectedPlugin?.package)
      lookupStatus = `No plugin found for "${selectedPluginName}".`;
  }

  return (
    <div className="management-view">
      <h2 className="section-title text-[1.2rem] m-0">Plugin tools</h2>
      <p className="section-subtitle m-0 mt-1">
        Look up a plugin package to open its moderation tooling.
      </p>
      {isAdmin ? <ManagedMcpTools packageName={selectedPluginName} /> : null}
      <div className="management-controls">
        <label className="management-control management-search">
          <span className="mono">Package</span>
          <input
            ref={packageInput}
            type="search"
            placeholder="@scope/plugin-name or package-name"
            value={pluginSearch}
            onChange={(event) => onChangePluginSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onManagePlugin();
              }
            }}
          />
        </label>
        <Button type="button" onClick={onManagePlugin} disabled={!pluginSearch.trim()}>
          Manage
        </Button>
      </div>
      {selectedPluginName ? (
        <div className="section-subtitle mt-2">
          Managing "{selectedPluginName}" ·{" "}
          <Link
            to="/management"
            onClick={(event) => {
              // The activated link disappears. Leave pointer and new-tab activations alone.
              if (
                event.detail === 0 &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey
              ) {
                packageInput.current?.focus();
              }
            }}
            search={{
              view: "plugins",
              skill: undefined,
              plugin: undefined,
            }}
          >
            Clear selection
          </Link>
        </div>
      ) : null}
      <div className="management-list">
        {/* Keep the status mounted so assistive technology can announce text changes. */}
        <div role="status" className={lookupStatus ? "management-empty" : "sr-only"}>
          {lookupStatus}
        </div>
        {!selectedPluginName ? (
          <div className="management-empty">Enter a plugin package name to open tooling here.</div>
        ) : selectedPlugin?.package ? (
          (() => {
            const plugin = selectedPlugin.package;
            const owner = selectedPlugin.owner;
            const latestRelease = selectedPlugin.latestRelease;
            const isFeatured = Boolean(selectedPlugin.highlighted);
            const featureAction = isFeatured ? "Unfeature" : "Feature";
            const pluginHref = buildPluginDetailHref(plugin.name, { ownerHandle: owner?.handle });

            return (
              <div key={plugin._id} className="management-item management-item-detail">
                <div className="management-item-main">
                  <Link to={pluginHref}>{plugin.displayName}</Link>
                  <div className="section-subtitle m-0">
                    {owner?.handle ? `@${owner.handle}` : "unknown owner"} ·{" "}
                    {familyLabel(plugin.family)} ·{" "}
                    {latestRelease ? `v${latestRelease.version}` : "No latest release"} · updated{" "}
                    {formatTimestamp(plugin.updatedAt)}
                    {plugin.softDeletedAt ? " · hidden" : ""}
                    {isFeatured ? " · featured" : ""}
                  </div>
                  <div className="management-tags">
                    <Badge>{plugin.channel}</Badge>
                    {hasOfficialBadge(
                      plugin.isOfficial,
                      owner?.kind === "org" && owner.official,
                    ) ? (
                      <Badge variant="official">Official</Badge>
                    ) : null}
                    {plugin.runtimeId ? <Badge>{plugin.runtimeId}</Badge> : null}
                  </div>
                  <div className="management-sublist">
                    <div className="management-report-item">
                      <span className="management-report-meta">Package name</span>
                      <span className="mono wrap-anywhere">{plugin.name}</span>
                    </div>
                    <div className="management-report-item">
                      <span className="management-report-meta">Summary</span>
                      <span className="wrap-anywhere">
                        {plugin.summary ?? "No summary provided."}
                      </span>
                    </div>
                    <div className="management-report-item">
                      <span className="management-report-meta">Featured state</span>
                      <span>
                        {isFeatured
                          ? `Featured ${formatTimestamp(selectedPlugin.highlighted?.at ?? 0)}`
                          : "Not featured"}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="management-actions management-action-grid">
                  <Button asChild className="management-action-btn">
                    <Link to={pluginHref} aria-label={`View ${plugin.name}`}>
                      View
                    </Link>
                  </Button>
                  <Button
                    className="management-action-btn"
                    type="button"
                    aria-label={`${featureAction} ${plugin.name}`}
                    onClick={() =>
                      onSetPackageBatch(plugin._id, isFeatured ? undefined : "highlighted")
                    }
                  >
                    {featureAction}
                  </Button>
                </div>
              </div>
            );
          })()
        ) : null}
      </div>
    </div>
  );
}
