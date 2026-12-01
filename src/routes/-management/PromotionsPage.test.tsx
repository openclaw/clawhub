import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromotionsPage } from "./PromotionsPage";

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

    const edit = screen.getByRole("button", { name: "Edit" });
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

  it("preserves timestamp precision when editing a promotion", () => {
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        onCreate={vi.fn()}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const startsInput = screen.getByLabelText("Starts *") as HTMLInputElement;
    const endsInput = screen.getByLabelText("Ends *") as HTMLInputElement;
    expect(startsInput.value).toBe("2026-07-04T12:34:56.789");
    expect(endsInput.value).toBe("2026-07-05T13:45:12.345");
    expect(startsInput.step).toBe("0.001");
    expect(endsInput.step).toBe("0.001");
  });

  it("brings the draft validation alert into view on every invalid submission", async () => {
    const onCreate = vi.fn().mockResolvedValue(true);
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

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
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

  it("round-trips escaped model delimiters without corrupting aliases", async () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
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

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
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

  it("loads additional permanent history pages", () => {
    const onLoadMore = vi.fn();
    render(
      <PromotionsPage
        promotions={[makePromotion()]}
        pageStatus="CanLoadMore"
        onCreate={vi.fn()}
        onLoadMore={onLoadMore}
        onUpdate={vi.fn()}
        onSetStatus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(onLoadMore).toHaveBeenCalledOnce();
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

    expect(screen.queryByRole("button", { name: "Activate" })).toBeNull();
  });
});
