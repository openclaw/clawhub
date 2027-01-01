import { vi } from "vitest";

export function mockSystemLanguage(language: string) {
  const { localeCompare } = String.prototype;
  vi.spyOn(String.prototype, "localeCompare").mockImplementation(function (
    this: string,
    that: string,
    locales?: Intl.LocalesArgument,
    options?: Intl.CollatorOptions,
  ) {
    return localeCompare.call(this, that, locales ?? language, options);
  });
}
