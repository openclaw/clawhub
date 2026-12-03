import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromotionsPage } from "./PromotionsPage";

const EXAMPLE_EDIT = "Edit Free Example models (example-models-launch)";
const EXAMPLE_ACTIVATE = "Activate Free Example models (example-models-launch)";

function makePromotion(overrides: Record<string, unknown> = {}) {
  return {
    _id: "promotions:1",
    _creationTime: 1,
    slug: "example-models-launch",
    title: "Free Example models",
    blurb: "A limited-time free model offer from Example.",
    status: "draft",
    startsAt: new Date(2026, 6, 4, 12, 34, 56, 789).getTime(),
    endsAt: new Date(2026, 6, 5, 13, 45, 12, 345).getTime(),
    models: [{ modelRef: "example-provider/example/model-alpha" }],
    createdByUserId: "users:admin",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } as never;
}

describe("PromotionsPage", () => {
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollIntoView",
  );
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    scrollIntoView.mockClear();
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
  });

  afterEach(() => {
    if (originalScrollIntoView) {
      Object.defineProperty(Element.prototype, "scrollIntoView", originalScrollIntoView);
    } else {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("distinguishes row actions even when promotions share a title", () => {
    const rows = [
      { slug: "spring-us", status: "draft", action: "Activate" },
      { slug: "spring-eu", status: "draft", action: "Activate" },
      { slug: "spring-au", status: "active", action: "End" },
      { slug: "spring-ca", status: "active", action: "End" },
    ] as const;
    const onSetStatus = vi.fn();
    render(
      <PromotionsPage
        promotions={rows.map(({ slug, status }, index) =>
          makePromotion({ _id: `promotions:${index + 1}`, slug, status }),
        )}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onSetStatus={onSetStatus}
      />,
    );

    for (const { slug, action } of rows) {
      expect(
        screen.getByRole("button", { name: `Edit Free Example models (${slug})` }).textContent,
      ).toBe("Edit");
      expect(
        screen.getByRole("button", { name: `${action} Free Example models (${slug})` }).textContent,
      ).toBe(action);
    }

    fireEvent.click(screen.getByRole("button", { name: "Edit Free Example models (spring-eu)" }));
    expect(screen.getByRole("textbox", { name: "Slug *" })).toHaveProperty("value", "spring-eu");
    const activate = screen.getByRole("button", {
      name: "Activate Free Example models (spring-eu)",
    });
    fireEvent.click(activate);
    fireEvent.click(screen.getByRole("button", { name: "End Free Example models (spring-ca)" }));
    expect(onSetStatus.mock.calls).toEqual([
      ["spring-eu", "active", activate],
      ["spring-ca", "ended"],
    ]);
  });

  it("updates the status of an untouched active row as its inclusive window passes", () => {
    vi.useFakeTimers();
    try {
      const startsAt = Date.now() + 1_000;
      const endsAt = startsAt + 2_000;
      const onSetStatus = vi.fn();
      render(
        <PromotionsPage
          promotions={[
            makePromotion({ status: "active", startsAt, endsAt }),
            makePromotion({ _id: "promotions:2", startsAt, endsAt }),
          ]}
          onCreate={vi.fn()}
          onUpdate={vi.fn()}
          onSetStatus={onSetStatus}
        />,
      );
      expect(screen.getByText("active (starts soon)")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(screen.getByText("active")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(2_000);
      });
      expect(screen.getByText("active")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.getByText("active (window over)")).toBeTruthy();
      expect(screen.getByText("draft")).toBeTruthy();
      expect(onSetStatus).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reschedules a distant boundary when the subscription replaces a row", () => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      const startsAt = now + 2_147_483_647 + 500;
      const row = (start: number) =>
        makePromotion({ status: "active", startsAt: start, endsAt: start + 100 });
      const handlers = { onCreate: vi.fn(), onUpdate: vi.fn(), onSetStatus: vi.fn() };
      const { rerender, unmount } = render(
        <PromotionsPage promotions={[row(startsAt)]} {...handlers} />,
      );
      act(() => {
        vi.advanceTimersByTime(2_147_483_647);
      });
      expect(screen.getByText("active (starts soon)")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByText("active")).toBeTruthy();
      rerender(<PromotionsPage promotions={[row(Date.now() + 25)]} {...handlers} />);
      expect(screen.getByText("active (starts soon)")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(25);
      });
      expect(screen.getByText("active")).toBeTruthy();
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves focus to the populated editor every time Edit is chosen", () => {
    const onSetStatus = vi.fn();
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onSetStatus={onSetStatus}
      />,
    );

    const edit = screen.getByRole("button", { name: EXAMPLE_EDIT });
    const heading = screen.getByRole("heading", { name: "Create promotion" });
    const slug = screen.getByRole("textbox", { name: "Slug *" }) as HTMLInputElement;
    const focusedSlugs: string[] = [];
    heading.addEventListener("focus", () => focusedSlugs.push(slug.value));

    for (let attempt = 0; attempt < 2; attempt += 1) {
      edit.focus();
      fireEvent.click(edit);
      expect(document.activeElement).toBe(heading);
      expect(heading.textContent).toBe('Edit "example-models-launch"');
    }

    expect(focusedSlugs).toEqual(["example-models-launch", "example-models-launch"]);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(onSetStatus).not.toHaveBeenCalled();
  });

  it("returns focus to the edited promotion and discards changes on Cancel edit", () => {
    const onCreate = vi.fn();
    const onUpdate = vi.fn();
    const onSetStatus = vi.fn();
    render(
      <PromotionsPage
        promotions={[makePromotion(), makePromotion({ _id: "promotions:2", slug: "spring" })]}
        onCreate={onCreate}
        onUpdate={onUpdate}
        onSetStatus={onSetStatus}
      />,
    );

    const edit = screen.getByRole("button", { name: "Edit Free Example models (spring)" });
    fireEvent.click(edit);
    const title = screen.getByLabelText("Title *");
    fireEvent.change(title, { target: { value: "Unsaved title" } });

    const cancel = screen.getByRole("button", { name: "Cancel edit" });
    cancel.focus();
    fireEvent.click(cancel);

    expect(document.activeElement).toBe(edit);
    expect(screen.queryByRole("button", { name: "Cancel edit" })).toBeNull();
    expect(title).toHaveProperty("value", "");
    expect(onCreate).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onSetStatus).not.toHaveBeenCalled();
  });

  it("focuses the Promotions heading on Cancel edit if the edited row is gone", () => {
    const handlers = { onCreate: vi.fn(), onUpdate: vi.fn(), onSetStatus: vi.fn() };
    const other = makePromotion({ _id: "promotions:2", slug: "spring" });
    const { rerender } = render(
      <PromotionsPage promotions={[makePromotion(), other]} {...handlers} />,
    );

    const edit = screen.getByRole("button", { name: EXAMPLE_EDIT });
    fireEvent.click(edit);
    rerender(<PromotionsPage promotions={[other]} {...handlers} />);
    expect(edit.isConnected).toBe(false);

    const cancel = screen.getByRole("button", { name: "Cancel edit" });
    cancel.focus();
    fireEvent.click(cancel);

    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Promotions" }));
    expect(screen.getByRole("heading", { name: "Create promotion" })).toBeTruthy();
  });

  it("preserves timestamp precision when editing a promotion", () => {
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: EXAMPLE_EDIT }));

    const startsInput = screen.getByLabelText("Starts *") as HTMLInputElement;
    const endsInput = screen.getByLabelText("Ends *") as HTMLInputElement;
    expect(startsInput.value).toBe("2026-07-04T12:34:56.789");
    expect(endsInput.value).toBe("2026-07-05T13:45:12.345");
    expect(startsInput.step).toBe("0.001");
    expect(endsInput.step).toBe("0.001");
  });

  it.each([
    { label: "title only", change: null },
    { label: "start and title", change: "Starts *" },
    { label: "end and title", change: "Ends *" },
  ])("keeps untouched times in the second autumn hour when editing $label", async ({ change }) => {
    vi.stubEnv("TZ", "America/New_York");
    try {
      const startsAt = Date.parse("2026-11-01T01:10:15.125-05:00");
      const endsAt = Date.parse("2026-11-01T01:50:25.375-05:00");
      const onUpdate = vi.fn().mockResolvedValue(undefined);
      render(
        <PromotionsPage
          promotions={[makePromotion({ startsAt, endsAt })]}
          onCreate={vi.fn()}
          onUpdate={onUpdate}
          onSetStatus={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: EXAMPLE_EDIT }));
      expect(screen.getByLabelText("Starts *")).toHaveProperty("value", "2026-11-01T01:10:15.125");
      fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "Revised offer" } });
      if (change) {
        const value = change === "Starts *" ? "2026-11-01T00:30" : "2026-11-01T02:30";
        fireEvent.change(screen.getByLabelText(change), { target: { value } });
      }
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await screen.findByRole("heading", { name: "Create promotion" });
      expect(onUpdate).toHaveBeenCalledExactlyOnceWith(
        "example-models-launch",
        expect.objectContaining({
          title: "Revised offer",
          startsAt: change === "Starts *" ? Date.parse("2026-11-01T00:30-04:00") : startsAt,
          endsAt: change === "Ends *" ? Date.parse("2026-11-01T02:30-05:00") : endsAt,
        }),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("describes the browser time zone for both schedule fields in create and edit mode", () => {
    const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    const expectScheduleDescriptions = () => {
      for (const label of ["Starts *", "Ends *"]) {
        const hintId = screen.getByLabelText(label).getAttribute("aria-describedby");
        expect(hintId).toBeTruthy();
        expect(document.getElementById(hintId ?? "")?.textContent).toBe(
          `Browser time zone: ${browserTimeZone}`,
        );
      }
    };
    expectScheduleDescriptions();
    fireEvent.click(screen.getByRole("button", { name: EXAMPLE_EDIT }));
    expectScheduleDescriptions();
  });

  it("brings the draft validation alert into view on every invalid submission", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(
      <PromotionsPage
        promotions={[]}
        onCreate={onCreate}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    const create = screen.getByRole("button", { name: "Create draft" });
    const title = screen.getByLabelText("Title *");
    const starts = screen.getByLabelText("Starts *");
    const ends = screen.getByLabelText("Ends *");
    const models = screen.getByLabelText("Models *");
    fireEvent.change(title, { target: { value: "Example promotion" } });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      create.focus();
      fireEvent.click(create);
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toBe("Start and end times are required.");
      expect(document.activeElement).toBe(alert);
      expect(alert.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(starts, { target: { value: "2026-07-04T12:00" } });
    fireEvent.change(ends, { target: { value: "2026-07-05T12:00" } });
    fireEvent.change(models, { target: { value: "example-provider/example/model-alpha" } });
    fireEvent.click(create);
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(title).toHaveProperty("value", ""));
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "Example promotion" }),
    );
  });

  it("shows model validation in the edit form and clears it when editing is cancelled", () => {
    const onUpdate = vi.fn();
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        onCreate={vi.fn()}
        onUpdate={onUpdate}
        onSetStatus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: EXAMPLE_EDIT }));
    fireEvent.change(screen.getByLabelText("Models *"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe(
      "At least one model line is required (modelRef | alias | default).",
    );
    expect(document.activeElement).toBe(alert);
    expect(onUpdate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { name: "Create promotion" })).toBeTruthy();
  });

  it("keeps a rejected create draft and focuses the error beside Create draft on each attempt", async () => {
    const reason = "Promotion already exists: spring-launch";
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(
      <PromotionsPage
        promotions={[]}
        onCreate={onCreate}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    const create = screen.getByRole("button", { name: "Create draft" });
    const slug = screen.getByLabelText("Slug *");
    const title = screen.getByLabelText("Title *");
    fireEvent.change(slug, { target: { value: "spring-launch" } });
    fireEvent.change(title, { target: { value: "Spring launch" } });
    fireEvent.change(screen.getByLabelText("Starts *"), { target: { value: "2027-04-14T10:00" } });
    fireEvent.change(screen.getByLabelText("Ends *"), { target: { value: "2027-04-21T10:00" } });
    fireEvent.change(screen.getByLabelText("Models *"), {
      target: { value: "example-provider/example/model-alpha" },
    });

    for (const attempt of [1, 2]) {
      let rejectSave!: (error: Error) => void;
      const pending = new Promise<void>((_, reject) => {
        rejectSave = reject;
      });
      onCreate.mockReturnValueOnce(pending);
      create.focus();
      fireEvent.click(create);
      expect(onCreate).toHaveBeenCalledTimes(attempt);

      // Finding the alert does not guarantee that its focus effect has run.
      await act(async () => {
        rejectSave(new ConvexError(reason));
      });

      const alert = screen.getByRole("alert");
      expect(alert.textContent).toBe(`Could not save this promotion. ${reason}`);
      expect(document.activeElement).toBe(alert);
      expect(scrollIntoView).toHaveBeenCalledTimes(attempt);
      expect(scrollIntoView.mock.contexts.at(-1)).toBe(alert);
      expect(alert.nextElementSibling?.contains(create)).toBe(true);
      expect(slug).toHaveProperty("value", "spring-launch");
      expect(title).toHaveProperty("value", "Spring launch");
    }

    fireEvent.change(slug, { target: { value: "spring-launch-revised" } });
    fireEvent.click(create);
    await waitFor(() => expect(slug).toHaveProperty("value", ""));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onCreate).toHaveBeenCalledTimes(3);
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ slug: "spring-launch-revised" }),
    );
  });

  it("retains the edit target after a late error without stealing focus or exposing internal details", async () => {
    let rejectSave!: (error: Error) => void;
    const pending = new Promise<void>((_, reject) => {
      rejectSave = reject;
    });
    const onUpdate = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(undefined);
    const onSetStatus = vi.fn();
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        onCreate={vi.fn()}
        onUpdate={onUpdate}
        onSetStatus={onSetStatus}
      />,
    );

    const edit = screen.getByRole("button", { name: EXAMPLE_EDIT });
    fireEvent.click(edit);
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" });
    const activate = screen.getByRole<HTMLButtonElement>("button", { name: EXAMPLE_ACTIVATE });
    const slug = screen.getByLabelText("Slug *");
    const title = screen.getByLabelText("Title *");
    fireEvent.change(slug, { target: { value: "spring-launch-revised" } });
    fireEvent.change(title, { target: { value: "Spring launch updated" } });
    fireEvent.click(save);

    expect(save.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(save);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(edit).toHaveProperty("disabled", true);
    expect(activate.disabled).toBe(false);
    activate.focus();
    rejectSave(new Error("Internal failure in promotions.ts"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Could not save this promotion. Try again.");
    expect(document.activeElement).toBe(activate);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(alert.nextElementSibling?.contains(save)).toBe(true);
    expect(save.hasAttribute("aria-disabled")).toBe(false);
    expect(slug).toHaveProperty("value", "spring-launch-revised");
    expect(title).toHaveProperty("value", "Spring launch updated");
    expect(screen.getByRole("heading", { name: 'Edit "example-models-launch"' })).toBeTruthy();

    fireEvent.click(save);
    await screen.findByRole("heading", { name: "Create promotion" });
    expect(onUpdate).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenLastCalledWith(
      "example-models-launch",
      expect.objectContaining({ slug: "spring-launch-revised", title: "Spring launch updated" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onSetStatus).not.toHaveBeenCalled();
  });

  it("shows a safe toast if the editor is gone when a save rejects", async () => {
    const toastError = vi.spyOn(toast, "error").mockReturnValue("error");
    try {
      const onUpdate = vi.fn().mockRejectedValue(new Error("Internal failure in promotions.ts"));
      const { unmount } = render(
        <PromotionsPage
          promotions={[makePromotion()]}
          onCreate={vi.fn()}
          onUpdate={onUpdate}
          onSetStatus={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: EXAMPLE_EDIT }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      unmount();

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledExactlyOnceWith(
          "Could not save this promotion. Try again.",
        ),
      );
    } finally {
      toastError.mockRestore();
    }
  });

  it("round-trips escaped model delimiters without corrupting aliases", async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(
      <PromotionsPage
        promotions={[
          makePromotion({
            models: [
              {
                modelRef: String.raw`example-provider/example\model|alpha`,
                alias: "Turbo | Pro",
              },
            ],
          }),
        ]}
        onCreate={vi.fn()}
        onUpdate={onUpdate}
        onSetStatus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: EXAMPLE_EDIT }));
    expect((screen.getByLabelText("Models *") as HTMLTextAreaElement).value).toBe(
      String.raw`example-provider/example\\model\|alpha | Turbo \| Pro`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(
        "example-models-launch",
        expect.objectContaining({
          models: [
            {
              modelRef: String.raw`example-provider/example\model|alpha`,
              alias: "Turbo | Pro",
            },
          ],
        }),
      ),
    );
  });

  function renderPaginatedPromotions() {
    const initial = makePromotion();
    const callbacks = {
      onCreate: vi.fn(),
      onLoadMore: vi.fn(),
      onUpdate: vi.fn(),
      onSetStatus: vi.fn(),
    };
    const view = (
      pageStatus: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted",
      promotions = pageStatus === "LoadingFirstPage" ? undefined : [initial],
    ) => <PromotionsPage {...callbacks} promotions={promotions} pageStatus={pageStatus} />;
    const { rerender } = render(view("CanLoadMore"));
    const requestPage = () => {
      const button = screen.getByRole("button", { name: "Load more" });
      button.focus();
      fireEvent.click(button);
      rerender(view("LoadingMore"));
      return button;
    };
    return { initial, onLoadMore: callbacks.onLoadMore, requestPage, rerender, view };
  }

  it("keeps focus while loading and continues at the first new result on both pages", () => {
    const { initial, onLoadMore, requestPage, rerender, view } = renderPaginatedPromotions();
    const incoming = makePromotion({ _id: "promotions:2", title: "Newly created draft" });
    const next = makePromotion({ _id: "promotions:3", title: "Next page draft" });
    const last = makePromotion({ _id: "promotions:4", title: "Last page draft" });
    const button = requestPage();

    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Loading more promotions…");
    fireEvent.click(button);
    expect(onLoadMore).toHaveBeenCalledOnce();

    const twoPages = [incoming, initial, next];
    rerender(view("CanLoadMore", twoPages));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Next page draft" }));
    expect(screen.getByRole("status").textContent).toBe("3 promotions shown.");
    expect(screen.getByRole("button", { name: "Load more" })).toBe(button);

    button.focus();
    fireEvent.click(button);
    rerender(view("LoadingMore", twoPages));
    rerender(view("Exhausted", [...twoPages, last]));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Last page draft" }));
    expect(screen.getByRole("status").textContent).toBe("4 promotions shown. No more promotions.");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it("does not steal focus if the user moves away while loading", () => {
    const { initial, requestPage, rerender, view } = renderPaginatedPromotions();
    requestPage();
    const input = screen.getByRole("textbox", { name: "Slug *" });
    input.focus();

    rerender(view("Exhausted", [initial, makePromotion({ _id: "promotions:2" })]));
    expect(document.activeElement).toBe(input);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("2 promotions shown. No more promotions.");
  });

  it("clears a pending request when Convex restarts pagination from the first page", () => {
    const { initial, onLoadMore, rerender, view } = renderPaginatedPromotions();
    const olderDraft = makePromotion({ _id: "promotions:2", title: "Older draft" });
    rerender(view("CanLoadMore", [initial, olderDraft]));
    const button = screen.getByRole("button", { name: "Load more" });
    button.focus();
    fireEvent.click(button);
    rerender(view("LoadingMore", [initial, olderDraft]));

    const summary = screen.getByRole("status");
    rerender(view("LoadingFirstPage"));
    expect(screen.getByText("Loading promotions…")).toBeTruthy();
    expect(screen.getByRole("status")).toBe(summary);
    expect(summary.textContent).toBe("Reloading promotions…");
    rerender(view("CanLoadMore", [initial]));
    expect(screen.getByRole("status")).toBe(summary);
    expect(summary.textContent).toBe("1 promotion shown.");
    const nextButton = screen.getByRole("button", { name: "Load more" });
    expect(nextButton.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Promotions" }));
    fireEvent.click(nextButton);
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it("recovers focus when a cursor reset removes the row action that owns it", () => {
    const { requestPage, rerender, view } = renderPaginatedPromotions();
    requestPage();
    screen.getByRole("button", { name: /^Activate Free Example models/ }).focus();
    const summary = screen.getByRole("status");

    rerender(view("LoadingFirstPage"));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Promotions" }));
    rerender(view("Exhausted"));
    expect(screen.getByRole("status")).toBe(summary);
    expect(summary.textContent).toBe("1 promotion shown. No more promotions.");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("keeps focus on a surviving editor control when pagination restarts", () => {
    const { requestPage, rerender, view } = renderPaginatedPromotions();
    requestPage();
    const input = screen.getByRole("textbox", { name: "Slug *" });
    input.focus();

    rerender(view("LoadingFirstPage"));
    rerender(view("CanLoadMore"));
    expect(document.activeElement).toBe(input);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("focuses the pagination summary if the last request adds no rows", () => {
    const { requestPage, rerender, view } = renderPaginatedPromotions();
    requestPage();

    rerender(view("Exhausted"));
    const summary = screen.getByRole("status");
    expect(document.activeElement).toBe(summary);
    expect(summary.textContent).toBe("1 promotion shown. No more promotions.");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("does not offer to reactivate ended promotions", () => {
    render(
      <PromotionsPage
        promotions={[makePromotion({ status: "ended" })]}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Activate(?: |$)/u })).toBeNull();
  });
});
