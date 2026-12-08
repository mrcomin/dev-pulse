/**
 * Sliding highlight for segmented controls (.seg): one pill moves under the active button
 * instead of each button switching its own background. Without JS, the buttons keep their
 * own highlight (see .seg:not(.has-pill) in the CSS).
 */
const pills = new WeakMap();

function activeButton(seg) {
  return seg.querySelector('button[aria-selected="true"], button[aria-checked="true"]');
}

function place(seg, animate) {
  const pill = pills.get(seg);
  const btn = activeButton(seg);
  if (!pill) return;
  if (!btn || btn.offsetParent === null) {
    pill.classList.remove("is-on");
    return;
  }
  if (!animate) pill.classList.add("no-anim");
  pill.style.setProperty("width", `${btn.offsetWidth}px`);
  pill.style.setProperty("height", `${btn.offsetHeight}px`);
  pill.style.setProperty("transform", `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`);
  // If nothing was highlighted before (e.g. coming back from the quality page), appear in place.
  if (!pill.classList.contains("is-on")) pill.classList.add("no-anim", "is-on");
  if (pill.classList.contains("no-anim")) {
    void pill.offsetWidth; // apply the position before re-enabling the transition
    pill.classList.remove("no-anim");
  }
}

/** Call after the aria-selected / aria-checked state changes. */
export function syncSegs() {
  document.querySelectorAll(".seg").forEach((seg) => {
    if (!pills.has(seg)) {
      const pill = document.createElement("span");
      pill.className = "seg-pill no-anim";
      pill.setAttribute("aria-hidden", "true");
      seg.prepend(pill);
      seg.classList.add("has-pill");
      pills.set(seg, pill);
      if ("ResizeObserver" in window) new ResizeObserver(() => place(seg, false)).observe(seg);
      place(seg, false);
      return;
    }
    place(seg, true);
  });
}
