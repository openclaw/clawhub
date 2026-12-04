import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ManagedMcpDefinition } from "clawhub-schema";
import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { ManagedMcpTools } from "./ManagedMcpTools";

const { getDefinition, publish } = vi.hoisted(() => ({
  getDefinition: vi.fn(),
  publish: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useAction: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference);
    if (name === "managedMcp:getDefinition") return getDefinition;
    if (name === "managedMcp:publish") return publish;
    if (name === "managedMcp:unpublish") return vi.fn();
    throw new Error(`Unexpected action: ${name}`);
  },
}));

const definition: ManagedMcpDefinition = {
  id: "docs-lookup",
  name: "Docs Lookup",
  company: "Example Tools",
  description: "Look up public documentation.",
  category: "developer-tools",
  version: "1.2.3",
  connection: {
    url: "https://docs.example.org/mcp",
    transport: "streamable-http",
    auth: { kind: "none" },
  },
  icon: { pngBase64: "aWNvbg==", license: "MIT", attribution: "Example Tools" },
};

const packageName = "@openclaw/docs-lookup";

async function openEditor(mode: "Add" | "Edit") {
  const launcher = await screen.findByRole("button", { name: `${mode} MCP integration` });
  launcher.focus();
  fireEvent.click(launcher);
  const dialog = await screen.findByRole("dialog", {
    name: mode === "Add" ? "Add MCP integration" : "Publish an updated MCP integration",
  });
  return { launcher, dialog };
}

describe.each(["Add", "Edit"] as const)("%s managed MCP editor", (mode) => {
  it.each(["Escape", "Close"] as const)(
    "returns focus to its launcher after %s",
    async (dismiss) => {
      getDefinition.mockResolvedValue(definition);
      render(<ManagedMcpTools packageName={packageName} />);
      const { launcher, dialog } = await openEditor(mode);

      if (dismiss === "Escape") fireEvent.keyDown(dialog, { key: "Escape" });
      else fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

      await waitFor(() => expect(dialog.isConnected).toBe(false));
      await waitFor(() => expect(document.activeElement).toBe(launcher));
      expect(publish).not.toHaveBeenCalled();
    },
  );
});

it("returns focus to Add when the editor's original Edit launcher was removed", async () => {
  getDefinition.mockResolvedValue(definition);
  const page = render(<ManagedMcpTools packageName={packageName} />);
  const { launcher, dialog } = await openEditor("Edit");
  page.rerender(<ManagedMcpTools packageName="@other/unrelated" />);
  expect(launcher.isConnected).toBe(false);

  fireEvent.keyDown(dialog, { key: "Escape" });

  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add MCP integration" }),
    ),
  );
});

it("does not reclaim focus from another control after the editor closes", async () => {
  getDefinition.mockResolvedValue(definition);
  render(
    <>
      <button type="button">Another control</button>
      <ManagedMcpTools packageName={packageName} />
    </>,
  );
  const { dialog } = await openEditor("Edit");

  fireEvent.keyDown(dialog, { key: "Escape" });
  const other = screen.getByRole("button", { name: "Another control" });
  other.focus();
  // Radix defers its unmount autofocus callback to a timer.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  expect(document.activeElement).toBe(other);
});
