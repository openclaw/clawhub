import { fireEvent, screen, within } from "@testing-library/react";
import { expect } from "vitest";

export function expectHeaderInstall(href: string) {
  // Query the whole page first so a second install surface cannot pass unnoticed.
  const link = screen.getByRole("link", { name: "Install in OpenClaw" });
  const trigger = screen.getByRole("button", { name: "More install options" });
  const split = link.closest(".catalog-detail__header-action .openclaw-install-split");
  expect(split?.contains(trigger)).toBe(true);
  expect(link.getAttribute("href")).toBe(href);
  expect(screen.queryByRole("article", { name: "Install" })).toBeNull();
  return trigger;
}

export function openInstallCommand(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  return within(screen.getByRole("menu")).getByRole("menuitem", { name: "Copy CLI command" });
}
