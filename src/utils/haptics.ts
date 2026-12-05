// A light tap on iPhone. Safari has no vibration API, but since iOS 18 toggling a native switch control
// plays the system's selection haptic, also from a home-screen web app. Elsewhere this does nothing.

let label: HTMLLabelElement | null = null;

const isTouchPhone = () =>
  typeof window !== "undefined" && window.matchMedia("(pointer: coarse) and (max-width: 767px)").matches;

export function haptic() {
  if (!isTouchPhone()) return;
  try {
    if (!label) {
      label = document.createElement("label");
      label.setAttribute("aria-hidden", "true");
      label.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9999px";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.tabIndex = -1;
      label.appendChild(input);
      document.body.appendChild(label);
    }
    label.click();
  } catch {
    /* No haptics on this device. */
  }
}
