import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ManagedMcpDefinition } from "clawhub-schema";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../__tests__/helpers/deferred";
import { ManagedMcpTools } from "./ManagedMcpTools";

const { getDefinition, publish, unpublish } = vi.hoisted(() => ({
  getDefinition: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useAction: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference);
    if (name === "managedMcp:getDefinition") return getDefinition;
    if (name === "managedMcp:publish") return publish;
    if (name === "managedMcp:unpublish") return unpublish;
    throw new Error(`Unexpected action: ${name}`);
  },
}));

const definition: ManagedMcpDefinition = {
  id: "deepwiki",
  name: "DeepWiki",
  company: "Cognition",
  description: "Read public repository documentation.",
  category: "developer-tools",
  version: "1.0.0",
  connection: {
    url: "https://mcp.deepwiki.com/mcp",
    transport: "streamable-http",
    auth: { kind: "none" },
  },
  icon: { pngBase64: "aWNvbg==", license: "MIT", attribution: "OpenClaw" },
};

beforeEach(() => {
  vi.resetAllMocks();
  getDefinition.mockResolvedValue(null);
});

function submitForm() {
  const form = screen.getByRole("button", { name: "Publish version" }).closest("form");
  if (!form) throw new Error("Managed MCP form missing");
  fireEvent.submit(form);
}

describe("ManagedMcpTools", () => {
  it("waits for backend eligibility before offering managed actions", async () => {
    const { promise, resolve } = deferred<ManagedMcpDefinition>();
    getDefinition.mockReturnValue(promise);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    expect(screen.queryByRole("button", { name: "Edit MCP integration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unpublish MCP integration" })).toBeNull();

    await act(async () => resolve(definition));

    expect(screen.getByRole("button", { name: "Edit MCP integration" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpublish MCP integration" })).toBeTruthy();
    expect(getDefinition).toHaveBeenCalledWith({ id: "deepwiki" });
  });

  it.each([null, new Error("Package is not a managed MCP integration")])(
    "does not infer managed eligibility from an @openclaw name (%s)",
    async (result) => {
      if (result instanceof Error) getDefinition.mockRejectedValue(result);
      else getDefinition.mockResolvedValue(result);
      await act(async () => {
        render(<ManagedMcpTools packageName="@openclaw/ordinary-plugin" />);
      });

      expect(screen.queryByRole("button", { name: "Edit MCP integration" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Unpublish MCP integration" })).toBeNull();
      expect(screen.getByRole("button", { name: "Add MCP integration" })).toBeTruthy();
    },
  );

  it("ignores eligibility responses for a previous selection", async () => {
    const { promise, resolve } = deferred<ManagedMcpDefinition>();
    getDefinition.mockReturnValueOnce(promise);
    const page = render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    page.rerender(<ManagedMcpTools packageName="@openclaw/ordinary-plugin" />);
    await act(async () => resolve(definition));
    expect(screen.queryByRole("button", { name: "Edit MCP integration" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unpublish MCP integration" })).toBeNull();
  });

  it("hides verified actions immediately after changing selection", async () => {
    getDefinition.mockResolvedValueOnce(definition);
    const page = render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    await screen.findByRole("button", { name: "Edit MCP integration" });
    page.rerender(<ManagedMcpTools packageName="@another/company" />);
    expect(screen.queryByRole("button", { name: "Edit MCP integration" })).toBeNull();
    expect(getDefinition).toHaveBeenCalledTimes(1);
  });

  it("keeps Edit focused, announces opening, and ignores repeated activation while loading", async () => {
    const read = deferred<ManagedMcpDefinition>();
    getDefinition.mockResolvedValueOnce(definition).mockReturnValueOnce(read.promise);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    const trigger = await screen.findByRole("button", { name: "Edit MCP integration" });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(trigger);

    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute("disabled")).toBe(false);
    expect(trigger.getAttribute("aria-disabled")).toBe("true");
    expect(status.textContent).toBe("Opening MCP editor…");
    expect(getDefinition).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => read.resolve(definition));

    const dialog = screen.getByRole("dialog", { name: "Publish an updated MCP integration" });
    expect(within(dialog).getByLabelText("Integration id")).toHaveProperty("value", definition.id);
    expect(status.textContent).toBe("");
  });

  it.each(["Escape", "Close"])(
    "keeps an edited draft until discard is confirmed after %s",
    async (dismiss) => {
      getDefinition.mockResolvedValue(definition);
      render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
      const editButton = await screen.findByRole("button", { name: "Edit MCP integration" });
      fireEvent.click(editButton);
      const editor = await screen.findByRole("dialog");
      const name = within(editor).getByLabelText("Display name");
      fireEvent.change(name, { target: { value: "Revised documentation" } });
      name.focus();
      if (dismiss === "Escape") fireEvent.keyDown(name, { key: "Escape" });
      else {
        const close = within(editor).getByRole("button", { name: "Close" });
        // A real pointer click focuses Close before its click handler dismisses the editor.
        close.focus();
        fireEvent.click(close);
      }

      const prompt = screen.getByRole("dialog", { name: "Discard unpublished changes?" });
      const keepEditing = within(prompt).getByRole("button", { name: "Keep editing" });
      expect(document.activeElement).toBe(keepEditing);
      fireEvent.click(keepEditing);
      expect(document.activeElement).toBe(name);
      expect(screen.getByLabelText("Display name")).toHaveProperty(
        "value",
        "Revised documentation",
      );
      fireEvent.keyDown(name, { key: "Escape" });
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(editButton);
      const freshEditor = await screen.findByRole("dialog");
      expect(within(freshEditor).getByLabelText("Display name")).toHaveProperty(
        "value",
        definition.name,
      );
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it("closes a reverted draft without asking to discard unchanged fields", () => {
    render(<ManagedMcpTools />);
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    const name = screen.getByLabelText("Display name");
    fireEvent.change(name, { target: { value: "Temporary name" } });
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.keyDown(name, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the form when Escape dismisses the discard question", () => {
    render(<ManagedMcpTools />);
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    const rights = screen.getByRole("checkbox");
    fireEvent.click(rights);
    fireEvent.keyDown(rights, { key: "Escape" });
    const keep = screen.getByRole("button", { name: "Keep editing" });
    fireEvent.keyDown(keep, { key: "Escape" });
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", true);
    expect(publish).not.toHaveBeenCalled();
  });

  it("does not discard a draft while waiting for its submission result", async () => {
    const request = deferred();
    publish.mockReturnValueOnce(request.promise);
    render(<ManagedMcpTools />);
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    const id = screen.getByLabelText("Integration id");
    fireEvent.change(id, { target: { value: "local-docs" } });
    submitForm();
    fireEvent.keyDown(id, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Add MCP integration" })).toBeTruthy();
    await act(async () => request.reject(new Error("Not published")));
    expect(screen.getByRole("alert").textContent).toContain("Not published");
    expect(id).toHaveProperty("value", "local-docs");
  });

  it("clears opening feedback and permits retry after the definition read fails", async () => {
    const read = deferred<ManagedMcpDefinition>();
    getDefinition
      .mockResolvedValueOnce(definition)
      .mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce(definition);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    const trigger = await screen.findByRole("button", { name: "Edit MCP integration" });
    trigger.focus();
    fireEvent.click(trigger);

    await act(async () => read.reject(new Error("Could not load integration")));

    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute("aria-disabled")).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("Could not load integration");

    fireEvent.click(trigger);
    expect(
      await screen.findByRole("dialog", { name: "Publish an updated MCP integration" }),
    ).toBeTruthy();
    expect(getDefinition).toHaveBeenCalledTimes(3);
  });

  it("discards a prior selection's pending edit without interrupting a new edit", async () => {
    const first = deferred<ManagedMcpDefinition>();
    const second = deferred<ManagedMcpDefinition>();
    const other = { ...definition, id: "other-managed" };
    getDefinition
      .mockResolvedValueOnce(definition)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(other)
      .mockReturnValueOnce(second.promise);
    const page = render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));

    page.rerender(<ManagedMcpTools packageName="@openclaw/other-managed" />);
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    await act(async () => first.reject(new Error("Stale edit failure")));

    expect(screen.getByRole("status").textContent).toBe("Opening MCP editor…");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => second.resolve(other));
    expect(screen.getByLabelText("Integration id")).toHaveProperty("value", other.id);
  });

  it("does not replace a new Add draft when a pending edit completes", async () => {
    const read = deferred<ManagedMcpDefinition>();
    getDefinition.mockResolvedValueOnce(definition).mockReturnValueOnce(read.promise);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    const dialog = screen.getByRole("dialog", { name: "Add MCP integration" });
    fireEvent.change(within(dialog).getByLabelText("Integration id"), {
      target: { value: "draft" },
    });

    await act(async () => read.resolve(definition));

    expect(screen.getByRole("dialog", { name: "Add MCP integration" })).toBe(dialog);
    expect(within(dialog).getByLabelText("Integration id")).toHaveProperty("value", "draft");
  });

  it.each(["Cancel", "Escape", "Close"])(
    "starts unpublish on Cancel and returns to the launcher after %s",
    async (dismiss) => {
      getDefinition.mockResolvedValue(definition);
      render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
      const trigger = await screen.findByRole("button", { name: "Unpublish MCP integration" });
      trigger.focus();
      fireEvent.click(trigger);

      const dialog = screen.getByRole("dialog", { name: "Unpublish @openclaw/deepwiki?" });
      const cancel = within(dialog).getByRole("button", { name: "Cancel" });
      expect(document.activeElement).toBe(cancel);
      if (dismiss === "Escape") fireEvent.keyDown(cancel, { key: "Escape" });
      else fireEvent.click(within(dialog).getByRole("button", { name: dismiss }));

      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(unpublish).not.toHaveBeenCalled();
    },
  );

  it("dismisses the confirmation when selection changes and requires a fresh open", async () => {
    const replacement = deferred<ManagedMcpDefinition>();
    const other = { ...definition, id: "other-managed" };
    getDefinition
      .mockResolvedValueOnce(definition)
      .mockReturnValueOnce(replacement.promise)
      .mockResolvedValueOnce(definition)
      .mockResolvedValueOnce(other);
    const page = render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    const original = await screen.findByRole("button", { name: "Unpublish MCP integration" });
    fireEvent.click(original);
    const originalDialog = screen.getByRole("dialog", { name: "Unpublish @openclaw/deepwiki?" });
    expect(document.activeElement).toBe(
      within(originalDialog).getByRole("button", { name: "Cancel" }),
    );

    page.rerender(<ManagedMcpTools packageName="@openclaw/other-managed" />);
    expect(original.isConnected).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Unpublish" })).toBeNull();
    await act(async () => replacement.resolve(other));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Unpublish MCP integration" })).not.toBe(original);
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add MCP integration" }),
      );
    });

    // Returning to the original package without reopening in between must not revive the prompt.
    page.rerender(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    await screen.findByRole("button", { name: "Unpublish MCP integration" });
    expect(screen.queryByRole("dialog")).toBeNull();

    page.rerender(<ManagedMcpTools packageName="@openclaw/other-managed" />);
    const nextLauncher = await screen.findByRole("button", { name: "Unpublish MCP integration" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(nextLauncher);
    const newDialog = screen.getByRole("dialog", { name: "Unpublish @openclaw/other-managed?" });
    const cancel = within(newDialog).getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    await waitFor(() => expect(document.activeElement).toBe(nextLauncher));
    expect(unpublish).not.toHaveBeenCalled();
  });

  it("recovers lost focus inside an unpublish rejection and returns to the launcher on retry success", async () => {
    const { promise, reject } = deferred<{ ok: true }>();
    getDefinition.mockResolvedValue(definition);
    unpublish.mockReturnValueOnce(promise).mockResolvedValueOnce({ ok: true });
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    const trigger = await screen.findByRole("button", { name: "Unpublish MCP integration" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Unpublish @openclaw/deepwiki?" });
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Unpublish" });
    confirm.focus();
    fireEvent.click(confirm);
    expect(confirm.disabled).toBe(true);
    // Simulate Chromium dropping focus when the confirm button is disabled.
    confirm.blur();
    await act(async () => reject(new Error("Publication is still pending.")));

    const alert = within(dialog).getByRole("alert");
    expect(alert.textContent).toBe("Publication is still pending.");
    expect(document.activeElement).toBe(alert);
    expect(unpublish).toHaveBeenCalledExactlyOnceWith({ id: "deepwiki" });
    expect(confirm.disabled).toBe(false);

    fireEvent.click(confirm);
    expect((await screen.findByRole("status")).textContent).toContain("Unpublished.");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(unpublish.mock.calls).toEqual([[{ id: "deepwiki" }], [{ id: "deepwiki" }]]);
  });

  it("preserves chosen in-dialog focus on failure and uses the add button if dismissed while busy", async () => {
    const first = deferred<{ ok: true }>();
    const second = deferred<{ ok: true }>();
    getDefinition.mockResolvedValue(definition);
    unpublish.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Unpublish MCP integration" }));
    const dialog = screen.getByRole("dialog", { name: "Unpublish @openclaw/deepwiki?" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    const confirm = within(dialog).getByRole("button", { name: "Unpublish" });
    fireEvent.click(confirm);
    close.focus();
    await act(async () => first.reject(new Error("Try again.")));
    expect(within(dialog).getByRole("alert").textContent).toBe("Try again.");
    expect(document.activeElement).toBe(close);

    fireEvent.click(confirm);
    fireEvent.keyDown(close, { key: "Escape" });
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add MCP integration" }),
      );
    });
    await act(async () => second.resolve({ ok: true }));
  });

  it("focuses each publish rejection next to the retry button without discarding the draft", async () => {
    const attempts = [deferred(), deferred()];
    const errorMessage = "Version must be a stable semantic version";
    getDefinition.mockResolvedValue(definition);
    for (const { promise } of attempts) publish.mockReturnValueOnce(promise);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Publish an updated MCP integration",
    });
    const version = within(dialog).getByLabelText("Version") as HTMLInputElement;
    fireEvent.change(version, { target: { value: "1.1" } });
    const button = within(dialog).getByRole("button", {
      name: "Publish version",
    }) as HTMLButtonElement;

    let previousAlert: HTMLElement | null = null;
    for (const [index, { reject }] of attempts.entries()) {
      button.focus();
      expect(document.activeElement).toBe(button);
      submitForm();
      expect(publish).toHaveBeenCalledTimes(index + 1);
      expect(publish).toHaveBeenNthCalledWith(index + 1, {
        definition: { ...definition, version: "1.1" },
      });
      expect(button.disabled).toBe(true);
      // While the request is pending, the identical error from the previous attempt must be gone.
      expect(within(dialog).queryByRole("alert")).toBeNull();
      if (previousAlert) expect(previousAlert.isConnected).toBe(false);

      await act(async () => reject(new Error(errorMessage)));

      const alert = within(dialog).getByRole("alert");
      expect(alert).not.toBe(previousAlert);
      expect(alert.textContent).toContain(errorMessage);
      expect(alert.nextElementSibling).toBe(button);
      await waitFor(() => expect(document.activeElement).toBe(alert));
      expect(button.disabled).toBe(false);
      expect(version.value).toBe("1.1");
      previousAlert = alert;
    }
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it("retains a new pending submission receipt without a broken public link", async () => {
    publish.mockResolvedValue({
      ok: true,
      packageId: "packages:deepwiki",
      releaseId: "packageReleases:new",
      attemptId: "publishAttempts:new",
      publicationStatus: "pending",
    });
    render(<ManagedMcpTools />);
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    fireEvent.change(screen.getByLabelText("Integration id"), { target: { value: "deepwiki" } });
    submitForm();

    expect((await screen.findByRole("status")).textContent).toContain("@openclaw/deepwiki@1.0.0");
    expect(screen.getByRole("status").textContent).toContain("pending publication at submission");
    expect(screen.getByText(/Submission receipt/).textContent).toContain("packageReleases:new");
    expect(screen.getByText(/Submission receipt/).textContent).toContain("publishAttempts:new");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("does not link a pending update to the existing published version", async () => {
    getDefinition.mockResolvedValue(definition);
    publish.mockResolvedValue({
      ok: true,
      packageId: "packages:deepwiki",
      releaseId: "packageReleases:update",
      attemptId: "publishAttempts:update",
      publicationStatus: "pending",
    });
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    await screen.findByRole("dialog", { name: "Publish an updated MCP integration" });
    submitForm();

    expect((await screen.findByRole("status")).textContent).toContain("@openclaw/deepwiki@1.0.1");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/Submission receipt/).textContent).toContain("packageReleases:update");
  });

  it("previews a replacement icon, clears inherited rights, and publishes a new version", async () => {
    getDefinition.mockResolvedValue(definition);
    publish.mockResolvedValue({ releaseId: "packageReleases:icon", publicationStatus: "pending" });
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    await screen.findByRole("dialog", { name: "Publish an updated MCP integration" });
    expect(screen.getByRole("img", { name: "Icon for this version" }).getAttribute("src")).toBe(
      `data:image/png;base64,${definition.icon.pngBase64}`,
    );
    fireEvent.change(screen.getByLabelText("Replace icon (PNG, optional)"), {
      target: { files: [new File(["replacement image"], "official.png", { type: "image/png" })] },
    });
    expect((screen.getByLabelText("Icon license or rights") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Icon attribution") as HTMLInputElement).value).toBe("");
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Icon for this version" }).getAttribute("src")).toBe(
        `data:image/png;base64,${btoa("replacement image")}`,
      ),
    );
    for (const [label, value] of [
      ["Icon license or rights", "Provider brand terms"],
      ["Icon attribution", "Cognition"],
      ["Official icon source URL", "https://deepwiki.com/icon.png"],
      ["Icon license or brand terms URL", "https://cognition.ai/terms"],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    submitForm();
    await screen.findByRole("status");
    expect(publish).toHaveBeenCalledExactlyOnceWith({
      definition: {
        ...definition,
        version: "1.0.1",
        icon: {
          pngBase64: btoa("replacement image"),
          license: "Provider brand terms",
          attribution: "Cognition",
          sourceUrl: "https://deepwiki.com/icon.png",
          licenseUrl: "https://cognition.ai/terms",
        },
      },
    });
  });

  it("preserves CLI-authored CIMD identity and scope when updating another field", async () => {
    const authored = {
      ...definition,
      connection: {
        ...definition.connection,
        auth: {
          kind: "oauth",
          scope: "events:read offline_access",
          clientMetadataUrl: "https://client.example.com/oauth/client.json",
        },
      },
    };
    getDefinition.mockResolvedValue(authored);
    publish.mockResolvedValue({ releaseId: "packageReleases:cimd", publicationStatus: "pending" });
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    await screen.findByRole("dialog", { name: "Publish an updated MCP integration" });
    submitForm();
    await screen.findByRole("status");
    expect(publish).toHaveBeenCalledWith({ definition: { ...authored, version: "1.0.1" } });
  });

  it("retains icon provenance when an edit keeps the existing image", async () => {
    const branded = {
      ...definition,
      icon: {
        ...definition.icon,
        license: "Provider brand terms",
        sourceUrl: "https://deepwiki.com/icon.png",
        licenseUrl: "https://cognition.ai/terms",
      },
    };
    getDefinition.mockResolvedValue(branded);
    publish.mockResolvedValue({ releaseId: "packageReleases:icon", publicationStatus: "pending" });
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    await screen.findByRole("dialog", { name: "Publish an updated MCP integration" });
    submitForm();
    await screen.findByRole("status");
    expect(publish).toHaveBeenCalledWith({ definition: { ...branded, version: "1.0.1" } });
  });

  it.each([
    ["SVG", () => new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" })],
    [
      "oversized PNG",
      () => new File([new Uint8Array(512 * 1024 + 1)], "large.png", { type: "image/png" }),
    ],
  ] as const)(
    "rejects unsupported replacement images before submission (%s)",
    async (_label, makeFile) => {
      getDefinition.mockResolvedValue(definition);
      render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
      fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
      await screen.findByRole("dialog", { name: "Publish an updated MCP integration" });
      fireEvent.change(screen.getByLabelText("Replace icon (PNG, optional)"), {
        target: { files: [makeFile()] },
      });
      expect(screen.getByRole("alert").textContent).toContain("PNG icon no larger than 512KB");
      expect(
        (screen.getByRole("button", { name: "Publish version" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      submitForm();
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it("offers a public link only for confirmed publication and clears a previous receipt", async () => {
    publish.mockResolvedValue({
      ok: true,
      packageId: "packages:deepwiki",
      releaseId: "packageReleases:published",
      publicationStatus: "published",
    });
    render(<ManagedMcpTools />);
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    fireEvent.change(screen.getByLabelText("Integration id"), { target: { value: "deepwiki" } });
    submitForm();

    const link = await screen.findByRole("link", { name: "View published package" });
    expect(link.getAttribute("href")).toBe("/openclaw/plugins/deepwiki");
    expect(screen.getByRole("status").textContent).toBe("@openclaw/deepwiki@1.0.0 published.");
    fireEvent.click(screen.getByRole("button", { name: "Add MCP integration" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByText(/Submission receipt/)).toBeNull());
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("protects an icon-only draft after rejection empties the picker, until the original is restored", async () => {
    getDefinition.mockResolvedValue(definition);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    const picker = (await screen.findByLabelText(
      "Replace icon (PNG, optional)",
    )) as HTMLInputElement;
    const acceptedPreview = "data:image/png;base64," + btoa("replacement");
    fireEvent.change(picker, {
      target: { files: [new File(["replacement"], "icon.png", { type: "image/png" })] },
    });
    const preview = await screen.findByAltText("Icon for this version");
    await waitFor(() => expect(preview.getAttribute("src")).toBe(acceptedPreview));
    // Same rights as before: only the accepted image bytes differ from the opening draft.
    fireEvent.change(screen.getByLabelText("Icon license or rights"), {
      target: { value: definition.icon.license },
    });
    fireEvent.change(screen.getByLabelText("Icon attribution"), {
      target: { value: definition.icon.attribution },
    });
    fireEvent.change(picker, {
      target: { files: [new File(["text"], "wrong.txt", { type: "text/plain" })] },
    });
    expect(picker.value).toBe("");
    expect(preview.getAttribute("src")).toBe(acceptedPreview);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(preview.getAttribute("src")).toBe(acceptedPreview);
    fireEvent.click(screen.getByRole("button", { name: "Use original icon" }));
    expect(screen.getByAltText("Icon for this version").getAttribute("src")).toBe(
      "data:image/png;base64," + definition.icon.pngBase64,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(publish).not.toHaveBeenCalled();
  });

  it("keeps the latest picker rejection linked when the retained preview reports a late error", async () => {
    getDefinition.mockResolvedValue(definition);
    render(<ManagedMcpTools packageName="@openclaw/deepwiki" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit MCP integration" }));
    const picker = await screen.findByLabelText("Replace icon (PNG, optional)");
    const original = screen.getByAltText("Icon for this version");
    fireEvent.change(picker, {
      target: { files: [new File(["text"], "wrong.txt", { type: "text/plain" })] },
    });
    const rejection = screen.getByRole("alert");
    fireEvent.error(original);
    expect(rejection.textContent).toContain("no larger than 512KB");
    expect(document.getElementById(picker.getAttribute("aria-describedby") ?? "")).toBe(rejection);
    fireEvent.change(picker, {
      target: { files: [new File(["retry"], "icon.png", { type: "image/png" })] },
    });
    const retry = await screen.findByAltText("Icon for this version");
    await waitFor(() =>
      expect(retry.getAttribute("src")).toBe("data:image/png;base64," + btoa("retry")),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(picker.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.error(retry);
    const failure = screen.getByRole("alert");
    expect(failure.textContent).toContain("image could not be displayed");
    expect(document.getElementById(picker.getAttribute("aria-describedby") ?? "")).toBe(failure);
    expect(publish).not.toHaveBeenCalled();
  });
});
