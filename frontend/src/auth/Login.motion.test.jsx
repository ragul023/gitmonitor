import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../context/authContext";
import Login from "./Login";

function mockMotionPreference(initialPreference) {
  let reduced = initialPreference;
  const change = new EventTarget();
  vi.stubGlobal("matchMedia", (query) => ({
    media: query,
    get matches() { return query.includes("no-preference") ? !reduced : reduced; },
    addEventListener: (...args) => change.addEventListener(...args),
    removeEventListener: (...args) => change.removeEventListener(...args),
    addListener: (listener) => change.addEventListener("change", listener),
    removeListener: (listener) => change.removeEventListener("change", listener),
  }));
  return (nextPreference) => {
    reduced = nextPreference;
    change.dispatchEvent(new Event("change"));
  };
}

function renderLogin() {
  const { container } = render(
    <AuthContext.Provider value={{ setAuthSession: vi.fn() }}>
      <MemoryRouter><Login /></MemoryRouter>
    </AuthContext.Provider>,
  );
  return container.querySelector(".auth-brand");
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Login motion preference", () => {
  it("shows its content immediately when reduced motion is already on", () => {
    mockMotionPreference(true);
    const brand = renderLogin();
    expect(brand.style.opacity).toBe("");
    expect(brand.style.transform).toBe("");
  });

  it("restores visible content when reduced motion is enabled during the entrance", () => {
    const setReduced = mockMotionPreference(false);
    const brand = renderLogin();
    expect(brand.style.opacity).toBe("0");
    act(() => setReduced(true));
    expect(brand.style.opacity).toBe("");
    expect(brand.style.transform).toBe("");
  });
});
