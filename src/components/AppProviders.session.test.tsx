/* @vitest-environment jsdom */
import { ConvexAuthProvider, useAuthToken } from "@convex-dev/auth/react";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ConvexReactClient } from "convex/react";
import { afterEach, expect, it, vi } from "vitest";
import { AuthCodeHandler } from "./AppProviders";

vi.mock("../convex/client", () => ({ convex: {} }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function Session() {
  const token = useAuthToken();
  return <output>{token ?? "signed out"}</output>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it.each([
  { name: "denial", lateTokens: null },
  {
    name: "token rotation",
    lateTokens: { token: "obsolete-access", refreshToken: "obsolete-refresh" },
  },
])("ignores an obsolete $name after an organization OAuth return", async ({ lateTokens }) => {
  // These are synthetic token pairs, never accepted by any backend. Only the
  // WebSocket call and the HTTP refresh response are faked; persistence and
  // code handling are the production providers.
  const address = "http://127.0.0.1:3210";
  const ns = address.replace(/[^a-zA-Z0-9]/g, "");
  const key = (name: string) => `__convexAuth${name}_${ns}`;
  const previous = { token: "old-session", refreshToken: "old-refresh" };
  const replacement = { token: "new-session", refreshToken: "new-refresh" };
  localStorage.setItem(key("JWT"), previous.token);
  localStorage.setItem(key("RefreshToken"), previous.refreshToken);
  localStorage.setItem(key("OAuthVerifier"), "synthetic-verifier");
  const path = "/settings?view=organizations&ownerHandle=fixture-org";
  window.history.replaceState(null, "", path + "&code=01234567");

  const redemption = deferred<{ tokens: typeof replacement }>();
  const refresh = deferred<Response>();
  const http = vi.fn(() => refresh.promise);
  vi.stubGlobal("fetch", http);
  let refreshing: Promise<string | null> | undefined;
  const client = {
    address,
    action: vi.fn(() => redemption.promise),
    // Mirror Convex's startup: confirm the cached access token and force a
    // refresh. Hold the HTTP response until after the code has been redeemed.
    setAuth(
      fetchToken: (args: { forceRefreshToken: boolean }) => Promise<string | null>,
      onChange: (ok: boolean) => void,
    ) {
      onChange(true);
      refreshing = fetchToken({ forceRefreshToken: true });
    },
    clearAuth: vi.fn(),
  };
  const mount = () =>
    render(
      <ConvexAuthProvider client={client as unknown as ConvexReactClient} shouldHandleCode={false}>
        <AuthCodeHandler />
        <Session />
      </ConvexAuthProvider>,
    );
  const first = mount();
  await waitFor(() => expect(http).toHaveBeenCalledTimes(1));
  expect(client.action).toHaveBeenCalledWith("auth:signIn", {
    params: { code: "01234567" },
    provider: undefined,
    verifier: "synthetic-verifier",
  });
  await act(async () => redemption.resolve({ tokens: replacement }));
  expect(screen.getByText(replacement.token)).toBeTruthy();
  expect(location.pathname + location.search).toBe(path);
  await act(async () => {
    refresh.resolve(Response.json({ status: "success", value: { tokens: lateTokens } }));
    await refreshing;
  });
  expect(screen.getByText(replacement.token)).toBeTruthy();
  expect(localStorage.getItem(key("RefreshToken"))).toBe(replacement.refreshToken);
  first.unmount();
  // A fresh provider gets no code and shares only the persisted session.
  // A rejection of *its own* current refresh token must still sign it out.
  const currentRefresh = deferred<Response>();
  http.mockImplementation(() => currentRefresh.promise);
  mount();
  await screen.findByText(replacement.token);
  await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
  await act(async () => {
    currentRefresh.resolve(Response.json({ status: "success", value: { tokens: null } }));
    await refreshing;
  });
  expect(screen.getByText("signed out")).toBeTruthy();
  expect(localStorage.getItem(key("RefreshToken"))).toBeNull();
});
