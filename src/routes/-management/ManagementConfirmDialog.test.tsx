import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { ManagementConfirmDialog } from "./ManagementConfirmDialog";

function Harness({
  onConfirm,
  afterClose,
}: {
  onConfirm: (reason: string | undefined) => void;
  afterClose?: "remove-opener" | "open-other" | "hide-opener";
}) {
  const [request, setRequest] =
    useState<ComponentProps<typeof ManagementConfirmDialog>["request"]>(null);
  const [closed, setClosed] = useState(false);

  return (
    <>
      {!(closed && afterClose === "remove-opener") ? (
        <button
          type="button"
          aria-hidden={closed && afterClose === "hide-opener" ? true : undefined}
          onClick={(event) =>
            setRequest({
              title: "Hide sample skill?",
              body: "For this test only.",
              confirmLabel: "Hide skill",
              reason: { label: "Reason" },
              opener: event.currentTarget,
              onConfirm,
            })
          }
        >
          Open confirmation
        </button>
      ) : null}
      <ManagementConfirmDialog
        request={request}
        onClose={() => {
          setRequest(null);
          setClosed(true);
        }}
      />
      <Dialog open={closed && afterClose === "open-other"}>
        <DialogContent>
          <DialogTitle>Another dialog</DialogTitle>
          <DialogDescription>Owns its own focus.</DialogDescription>
          <button type="button">Continue here</button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function openConfirm(
  onConfirm: (reason: string | undefined) => void,
  afterClose?: ComponentProps<typeof Harness>["afterClose"],
) {
  render(<Harness onConfirm={onConfirm} afterClose={afterClose} />);
  const opener = screen.getByRole("button", { name: "Open confirmation" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Hide sample skill?" });
  return { opener, dialog, cancel: within(dialog).getByRole("button", { name: "Cancel" }) };
}

describe("ManagementConfirmDialog", () => {
  it.each(["Escape", "Cancel"])(
    "restores the exact opener on %s without submitting",
    async (dismissal) => {
      const onConfirm = vi.fn();
      const { opener, dialog, cancel } = openConfirm(onConfirm);
      const reason = within(dialog).getByRole("textbox", { name: "Reason" });
      expect(document.activeElement).toBe(reason);
      fireEvent.change(reason, { target: { value: "Unsaved draft" } });

      if (dismissal === "Escape") fireEvent.keyDown(reason, { key: "Escape" });
      else fireEvent.click(cancel);

      await waitFor(() => expect(document.activeElement).toBe(opener));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onConfirm).not.toHaveBeenCalled();
    },
  );

  it("does not refocus an opener it no longer owns", async () => {
    const { opener, cancel } = openConfirm(vi.fn(), "remove-opener");
    const focus = vi.spyOn(opener, "focus");
    fireEvent.click(cancel);
    await waitFor(() => expect(opener.isConnected).toBe(false));
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not focus a connected opener hidden during cancellation", async () => {
    const { opener, dialog, cancel } = openConfirm(vi.fn(), "hide-opener");
    const focus = vi.spyOn(opener, "focus");
    const closeAutoFocus = new Promise<void>((resolve) => {
      dialog.addEventListener("focusScope.autoFocusOnUnmount", () => resolve(), { once: true });
    });
    fireEvent.click(cancel);

    await closeAutoFocus;
    expect(opener.isConnected).toBe(true);
    expect(opener.getAttribute("aria-hidden")).toBe("true");
    expect(document.activeElement).toBe(document.body);
    expect(focus).not.toHaveBeenCalled();
  });

  it("does not take focus from a dialog opened during cancellation", async () => {
    const { opener, cancel } = openConfirm(vi.fn(), "open-other");
    const focus = vi.spyOn(opener, "focus");
    fireEvent.click(cancel);
    const next = await screen.findByRole("button", { name: "Continue here" });
    await waitFor(() => expect(document.activeElement).toBe(next));
    expect(focus).not.toHaveBeenCalled();
  });
});
