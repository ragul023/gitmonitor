import { gsap } from "gsap";

export function withMotion(setup, scope) {
  if (typeof window.matchMedia !== "function") {
    const context = gsap.context(setup, scope);
    return () => context.revert();
  }

  const media = gsap.matchMedia(scope);
  media.add("(prefers-reduced-motion: no-preference)", setup);
  return () => media.revert();
}
