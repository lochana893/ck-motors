/** True on the Android app or any phone-sized screen. Used to skip desktop-only behaviour
 *  such as auto-focusing a field (which would pop up the on-screen keyboard). */
export function isPhone(): boolean {
  return document.documentElement.dataset.platform === "android" || window.matchMedia("(max-width: 767px)").matches;
}

export function isAndroidApp(): boolean {
  return document.documentElement.dataset.platform === "android";
}

/** "phone" in the Android app, "computer" on Windows. */
export function deviceWord(): string {
  return isAndroidApp() ? "phone" : "computer";
}
