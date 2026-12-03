import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { ManagementConfirmDialog, type ManagementConfirmRequest } from "./ManagementConfirmDialog";

function Harness({
  onConfirm,
  afterClose,
  reason = { label: "Reason" },
}: {
  onConfirm: (reason: string | undefined) => void;
  afterClose?: "remove-opener" | "open-other" | "hide-opener";
  reason?: ManagementConfirmRequest["reason"];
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
              reason,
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
  reason?: ManagementConfirmRequest["reason"],
) {
  render(<Harness onConfirm={onConfirm} afterClose={afterClose} reason={reason} />);
  const opener = screen.getByRole("button", { name: "Open confirmation" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Hide sample skill?" });
  return { opener, dialog, cancel: within(dialog).getByRole("button", { name: "Cancel" }) };
}

describe("ManagementConfirmDialog", () => {
  it("keeps a long draft intact and requires correction before confirming", () => {
    const onConfirm = vi.fn();
    const { dialog } = openConfirm(onConfirm, undefined, { label: "Reason", maxLength: 500 });
    const field = within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: "Reason" });
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Hide skill" });
    const atLimit = "a".repeat(500);
    const draft = atLimit + "b";

    // jsdom changes do not enforce native maxlength; Chromium clips a real paste if it is set.
    expect(field.hasAttribute("maxlength")).toBe(false);
    fireEvent.change(field, { target: { value: draft } });
    expect(field.value).toBe(draft);
    const error = within(dialog).getByRole("alert");
    expect(error.textContent).toContain("500 characters");
    expect(field.getAttribute("aria-describedby")).toBe(error.id);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: ` ${atLimit} ` } });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith(atLimit);
  });

  it("allows an empty optional reason", () => {
    const onConfirm = vi.fn();
    const { dialog } = openConfirm(onConfirm, undefined, { label: "Reason", maxLength: 500 });
    fireEvent.click(within(dialog).getByRole("button", { name: "Hide skill" }));
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });

  it("requires nonblank text but adds no limit when the caller has none", () => {
    const onConfirm = vi.fn();
    const { dialog } = openConfirm(onConfirm, undefined, { label: "Reason", required: true });
    const field = within(dialog).getByRole("textbox", { name: "Reason" });
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Hide skill" });
    fireEvent.change(field, { target: { value: "   " } });
    expect(confirm.disabled).toBe(true);
    const draft = "a".repeat(501);
    fireEvent.change(field, { target: { value: draft } });
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith(draft);
  });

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
