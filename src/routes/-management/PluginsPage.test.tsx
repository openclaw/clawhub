import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { PluginsPage } from "./PluginsPage";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/management">{children}</a>,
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
