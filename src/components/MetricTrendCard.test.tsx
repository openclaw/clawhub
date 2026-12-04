import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MetricTrendCard } from "./MetricTrendCard";

const props = {
  trend: {
    range: "daily" as const,
    days: 3,
    total: 9,
    points: [
      { day: 0, value: 1 },
      { day: 1, value: 3 },
      { day: 2, value: 5 },
    ],
  },
  ariaLabel: "Daily installs over the last 3 days",
  unitLabel: "install" as const,
  hideIdlePeriodLabel: true,
};

describe("daily chart inspection", () => {
  it("exposes a single native day picker with the same readings and marker as the chart", () => {
    const { container } = render(<MetricTrendCard {...props} />);
    const picker = screen.getByRole<HTMLInputElement>("slider");
    const chart = screen.getByRole("img", { name: props.ariaLabel });
    expect(chart.hasAttribute("tabindex")).toBe(false);
    expect([picker.min, picker.max, picker.value]).toEqual(["0", "2", "2"]);
    fireEvent.focus(picker);
    expect(screen.getByText("Jan 3 · 5 installs")).toBeTruthy();
    fireEvent.change(picker, { target: { value: "1" } });
    expect(picker.getAttribute("aria-valuetext")).toBe("Jan 2 · 3 installs");
    expect(screen.getByText("Jan 2 · 3 installs")).toBeTruthy();
    const marker = container.querySelector(".metric-trend-marker-line");
    expect(marker?.getAttribute("x1")).toBe("50");
    expect(marker?.getAttribute("visibility")).toBe("visible");
    fireEvent.mouseMove(chart, { clientX: 0 });
    expect(screen.getByText("Jan 1 · 1 install")).toBeTruthy();
    fireEvent.pointerLeave(chart);
    expect(screen.getByText("Jan 2 · 3 installs")).toBeTruthy();
    fireEvent.blur(picker);
    expect(container.querySelector(".metric-trend-marker-line")).toBe(marker);
    expect(marker?.getAttribute("visibility")).toBe("hidden");
    expect(screen.getByText("3 days").className).toBe("sr-only");
  });

  it("restores the focused day when a range key leaves the value unchanged", () => {
    render(<MetricTrendCard {...props} />);
    const picker = screen.getByRole("slider");
    const chart = screen.getByRole("img");
    fireEvent.focus(picker);
    fireEvent.mouseMove(chart, { clientX: 0 });
    expect(screen.getByText("Jan 1 · 1 install")).toBeTruthy();
    expect(fireEvent.keyDown(picker, { key: "End" })).toBe(true);
    expect(screen.getByText("Jan 3 · 5 installs")).toBeTruthy();
  });

  it("has no empty keyboard stop when there are no readings", () => {
    render(<MetricTrendCard {...props} trend={{ ...props.trend, points: [], total: 0 }} />);
    expect(screen.getByRole("img")).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
  });
});
