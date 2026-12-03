import { fireEvent, render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import type { PluginByNameResult } from "./managementShared";
import { PluginsPage } from "./PluginsPage";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search: _search,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    to: string;
    search?: unknown;
  }) => <a href={to} {...props} />,
}));

const onChangePluginSearch = vi.fn();
const onManagePlugin = vi.fn();
const props = {
  pluginSearch: "@example/missing-plugin",
  selectedPlugin: undefined,
  selectedPluginName: undefined,
  onChangePluginSearch,
  onManagePlugin,
  onSetPackageBatch: vi.fn(),
};

describe("PluginsPage lookup", () => {
  it("labels the package input and preserves Enter and button submission", () => {
    render(<PluginsPage {...props} />);

    const input = screen.getByRole("searchbox", { name: "Package" });
    expect(screen.getByLabelText("Package")).toBe(input);
    fireEvent.change(input, { target: { value: "@example/other-plugin" } });
    expect(onChangePluginSearch).toHaveBeenCalledWith("@example/other-plugin");

    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(onManagePlugin).toHaveBeenCalledTimes(2);
  });

  it("returns keyboard focus to Package when clearing the selected plugin", () => {
    const { rerender } = render(<PluginsPage {...props} selectedPluginName={props.pluginSearch} />);
    const clear = screen.getByRole("link", { name: "Clear selection" });
    const input = screen.getByRole("searchbox", { name: "Package" });
    clear.focus();
    fireEvent.click(clear, { detail: 0 });
    rerender(<PluginsPage {...props} pluginSearch="" />);
    expect(document.activeElement).toBe(input);
  });

  it.each([{ detail: 1 }, { detail: 0, ctrlKey: true }, { detail: 0, metaKey: true }])(
    "does not move focus for a pointer or modified clear activation (%j)",
    (activation) => {
      render(<PluginsPage {...props} selectedPluginName={props.pluginSearch} />);
      const clear = screen.getByRole("link", { name: "Clear selection" });
      clear.focus();
      fireEvent.click(clear, activation);
      expect(document.activeElement).toBe(clear);
    },
  );

  it("updates the same status region from loading to a lookup miss", () => {
    const { rerender } = render(<PluginsPage {...props} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    rerender(<PluginsPage {...props} selectedPluginName={props.pluginSearch} />);
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Loading plugin…");

    rerender(
      <PluginsPage {...props} selectedPluginName={props.pluginSearch} selectedPlugin={null} />,
    );
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe('No plugin found for "@example/missing-plugin".');

    rerender(<PluginsPage {...props} />);
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("");
  });
});

describe("PluginsPage selected plugin actions", () => {
  it.each([
    { name: "@example/runtime-check", isFeatured: false, verb: "Feature" },
    { name: "@another/runtime-check", isFeatured: true, verb: "Unfeature" },
  ])("identifies $name in View and $verb without changing visible text", (testCase) => {
    const { name, isFeatured, verb } = testCase;
    const ownerUserId = "user-id" as Id<"users">;
    const selectedPlugin = {
      package: {
        _id: "package-id" as Id<"packages">,
        _creationTime: 0,
        name,
        normalizedName: name,
        displayName: "Runtime Check",
        ownerUserId,
        family: "code-plugin",
        templateProfilePolicyVersion: undefined,
        channel: "community",
        isOfficial: false,
        tags: {},
        stats: { downloads: 0, installs: 0, stars: 0, versions: 0 },
        createdAt: 0,
        updatedAt: 0,
      },
      owner: null,
      latestRelease: null,
      highlighted: isFeatured ? { byUserId: ownerUserId, at: 0 } : null,
    } satisfies NonNullable<PluginByNameResult>;

    render(<PluginsPage {...props} selectedPluginName={name} selectedPlugin={selectedPlugin} />);

    const view = screen.getByRole("link", { name: `View ${name}` });
    const feature = screen.getByRole("button", { name: `${verb} ${name}` });
    expect(view.textContent).toBe("View");
    expect(view.getAttribute("href")).toBe(
      screen.getByRole("link", { name: "Runtime Check" }).getAttribute("href"),
    );
    expect(feature.textContent).toBe(verb);
  });
});

describe("PluginsPage result card", () => {
  const reservedPackage = {
    _id: "packages:weather" as Id<"packages">,
    _creationTime: 1,
    name: "@example/weather",
    normalizedName: "@example/weather",
    displayName: "Weather",
    ownerUserId: "users:example" as Id<"users">,
    family: "code-plugin",
    templateProfilePolicyVersion: undefined,
    channel: "private",
    isOfficial: false,
    tags: {},
    stats: { downloads: 0, installs: 0, stars: 0, versions: 0 },
    createdAt: 1,
    updatedAt: 1,
  } satisfies NonNullable<PluginByNameResult>["package"];

  it("shows whether the selected package has a latest release", () => {
    const selection = {
      package: reservedPackage,
      owner: null,
      latestRelease: null,
      highlighted: null,
    };
    const selectedProps = { ...props, selectedPluginName: reservedPackage.name };
    const { rerender } = render(<PluginsPage {...selectedProps} selectedPlugin={selection} />);
    expect(screen.getByText("No latest release", { exact: false })).toBeTruthy();

    const release = {
      _id: "packageReleases:weather" as Id<"packageReleases">,
      _creationTime: 2,
      packageId: reservedPackage._id,
      version: "1.2.0",
      changelog: "Initial release",
      distTags: ["latest"],
      files: [],
      integritySha256: "test",
      createdBy: reservedPackage.ownerUserId,
      createdAt: 2,
    };
    const publishedPackage = {
      ...reservedPackage,
      latestReleaseId: release._id,
      stats: { ...reservedPackage.stats, versions: 1 },
    };
    rerender(
      <PluginsPage
        {...selectedProps}
        selectedPlugin={{ ...selection, package: publishedPackage, latestRelease: release }}
      />,
    );
    expect(screen.getByText("v1.2.0", { exact: false })).toBeTruthy();
    expect(screen.queryByText(/No latest release/)).toBeNull();
  });

  it("wraps complete long metadata without changing the result actions", () => {
    const name = `@example/${"telemetrypipeline".repeat(7)}`;
    const summary = `Pipeline identifier: ${"telemetrypipeline".repeat(10)}`;
    const onSetPackageBatch = vi.fn();
    const plugin = {
      ...reservedPackage,
      name,
      normalizedName: name,
      displayName: "Telemetry Pipeline",
      summary,
      channel: "community",
    } satisfies NonNullable<PluginByNameResult>["package"];

    render(
      <PluginsPage
        {...props}
        pluginSearch={name}
        selectedPluginName={name}
        selectedPlugin={{ package: plugin, owner: null, latestRelease: null, highlighted: null }}
        onSetPackageBatch={onSetPackageBatch}
      />,
    );

    expect(screen.getByText(name, { exact: true }).classList.contains("wrap-anywhere")).toBe(true);
    expect(screen.getByText(summary, { exact: true }).classList.contains("wrap-anywhere")).toBe(
      true,
    );
    expect(screen.getByRole("link", { name: `View ${name}` })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Feature ${name}` }));
    expect(onSetPackageBatch).toHaveBeenCalledExactlyOnceWith(plugin._id, "highlighted");
  });
});
