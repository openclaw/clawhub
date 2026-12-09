import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { beforeEach, expect, it, vi } from "vitest";
import { FEATURED_EDITORIAL_SLOTS } from "../../../convex/lib/featuredSelections";
import { deferred } from "../../__tests__/helpers/deferred";
import { FeaturedEditorial } from "./FeaturedEditorial";
const { save, current } = vi.hoisted(() => ({ save: vi.fn(), current: { revision: 3 } }));
const editorial = [
  {
    id: "plugin:pending",
    name: "pending",
    displayName: "Pending workflow",
    reason: "Useful discovery",
  },
];
vi.mock("convex/react", () => ({
  useMutation: () => save,
  useQuery: () => ({
    artifactKind: "plugin",
    revision: current.revision,
    editorial,
    published: null,
    reservations: editorial.map((item) => ({
      ...item,
      currentArtifact: null,
      pendingReasons: ["not-in-public-catalog"],
    })),
  }),
}));
beforeEach(() => {
  save.mockReset();
  current.revision = 3;
});
it.each([2, FEATURED_EDITORIAL_SLOTS])(
  "focuses the new Plugin name when adding editorial slot %i without saving",
  (slot) => {
    render(<FeaturedEditorial artifactKind="plugin" />);
    fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
    const add = screen.getByRole("button", { name: "Add editorial choice" });
    for (let index = 2; index <= slot; index++) {
      add.focus();
      fireEvent.click(add);
    }

    const choice = screen.getByRole("group", { name: `Editorial slot ${slot}` });
    expect(document.activeElement).toBe(
      within(choice).getByRole("textbox", { name: "Plugin name" }),
    );
    expect(add.isConnected).toBe(slot < FEATURED_EDITORIAL_SLOTS);
    expect(save).not.toHaveBeenCalled();
  },
);
it("returns focus to Edit after cancelling and discards only the unsaved draft", () => {
  render(<FeaturedEditorial artifactKind="plugin" />);
  fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
  fireEvent.change(screen.getByLabelText("Plugin name"), { target: { value: "unsaved" } });
  const cancel = screen.getByRole("button", { name: "Cancel" });
  cancel.focus();
  fireEvent.click(cancel);

  const edit = screen.getByRole("button", { name: "Edit editorial choices" });
  expect(document.activeElement).toBe(edit);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(edit);
  expect(screen.getByLabelText<HTMLInputElement>("Plugin name").value).toBe("pending");
});

it("shows pending reservations without links and saves editorial data without publishing", async () => {
  save.mockResolvedValue({ revision: 4 });
  render(<FeaturedEditorial artifactKind="plugin" reportRevision={3} />);
  expect(screen.queryByRole("link", { name: "Pending workflow" })).toBeNull();
  expect(screen.getByText(/not-in-public-catalog/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
  fireEvent.change(screen.getByLabelText("Editorial reason"), {
    target: { value: "Revised editorial rationale" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save editorial choices" }));
  await screen.findByText(/Public Featured has not changed/);
  expect(save).toHaveBeenCalledExactlyOnceWith({
    expectedRevision: 3,
    items: [{ ...editorial[0], reason: "Revised editorial rationale" }],
  });
});
it("preserves the editor and visibly refuses a concurrent revision overwrite", async () => {
  const page = render(<FeaturedEditorial artifactKind="plugin" reportRevision={3} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "My unsaved choice" },
  });
  current.revision = 4;
  page.rerender(<FeaturedEditorial artifactKind="plugin" reportRevision={3} />);
  expect((screen.getByLabelText("Display name") as HTMLInputElement).value).toBe(
    "My unsaved choice",
  );
  expect(
    (screen.getByRole("button", { name: "Save editorial choices" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(
    screen
      .getAllByRole("alert")
      .map((item) => item.textContent)
      .join(" "),
  ).toMatch(/saved choices are revision 4/);
  expect(save).not.toHaveBeenCalled();
});
it.each([
  { cleared: 2, names: ["pending", "third"], focusedSlot: 2 },
  { cleared: 3, names: ["pending", "second"], focusedSlot: 2 },
  { cleared: 1, names: [], focusedSlot: null },
])(
  "keeps keyboard focus in the draft after clearing slot $cleared",
  ({ cleared, names, focusedSlot }) => {
    render(<FeaturedEditorial artifactKind="plugin" />);
    fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
    const add = screen.getByRole("button", { name: "Add editorial choice" });
    if (focusedSlot !== null) {
      for (const pluginName of ["second", "third"]) {
        fireEvent.click(add);
        fireEvent.change(screen.getAllByLabelText("Plugin name").at(-1)!, {
          target: { value: pluginName },
        });
      }
    }
    const clear = screen.getByRole("button", { name: `Clear slot ${cleared}` });
    clear.focus();
    fireEvent.click(clear);

    const remaining = screen.queryAllByLabelText<HTMLInputElement>("Plugin name");
    expect(remaining.map((input) => input.value)).toEqual(names);
    expect(document.activeElement).toBe(focusedSlot === null ? add : remaining[focusedSlot - 1]);
    expect(save).not.toHaveBeenCalled();
  },
);
it.each([
  { direction: "down", start: 1, end: 3, names: ["second", "third", "pending"] },
  { direction: "up", start: 3, end: 1, names: ["third", "pending", "second"] },
])("keeps repeated moves $direction on the same choice", ({ direction, start, end, names }) => {
  render(<FeaturedEditorial artifactKind="plugin" />);
  fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
  for (const name of ["second", "third"]) {
    fireEvent.click(screen.getByRole("button", { name: "Add editorial choice" }));
    fireEvent.change(screen.getAllByLabelText("Plugin name").at(-1)!, { target: { value: name } });
  }
  const move = (slot: number) =>
    screen.getByRole("button", { name: `Move slot ${slot} ${direction}` });
  const first = move(start);
  first.focus();
  fireEvent.click(first);
  expect(document.activeElement).toBe(move(2));
  fireEvent.click(document.activeElement!);

  expect(
    screen.getAllByLabelText<HTMLInputElement>("Plugin name").map((input) => input.value),
  ).toEqual(names);
  expect(document.activeElement).toBe(screen.getByRole("group", { name: `Editorial slot ${end}` }));
  expect((move(end) as HTMLButtonElement).disabled).toBe(true);
  expect(save).not.toHaveBeenCalled();
});
it("focuses a readable rejection beside Save and preserves the draft for correction", async () => {
  const { promise, reject } = deferred<{ revision: number }>();
  save.mockReturnValueOnce(promise).mockResolvedValueOnce({ revision: 4 });
  render(<FeaturedEditorial artifactKind="plugin" />);
  fireEvent.click(screen.getByRole("button", { name: "Edit editorial choices" }));
  const name = screen.getByLabelText<HTMLInputElement>("Plugin name");
  const reason = screen.getByLabelText<HTMLTextAreaElement>("Editorial reason");
  const revisedReason = "Keep my revised rationale";
  const submit = screen.getByRole("button", { name: "Save editorial choices" });
  fireEvent.change(name, { target: { value: "duplicate" } });
  fireEvent.change(reason, { target: { value: revisedReason } });
  fireEvent.click(submit);

  // Flush the rejection and its focus effect before reading the alert.
  await act(async () => reject(new ConvexError("Use a unique plugin name in each slot.")));
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe(
    "Could not save editorial choices. Use a unique plugin name in each slot.",
  );
  expect(document.activeElement).toBe(alert);
  expect(alert.parentElement?.contains(submit)).toBe(true);
  expect(name.value).toBe("duplicate");
  expect(reason.value).toBe(revisedReason);

  fireEvent.change(name, { target: { value: "corrected" } });
  fireEvent.click(submit);
  await screen.findByText(/Public Featured has not changed/);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveBeenNthCalledWith(2, {
    expectedRevision: 3,
    items: [{ ...editorial[0], id: "plugin:corrected", name: "corrected", reason: revisedReason }],
  });
});
