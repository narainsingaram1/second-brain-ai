/**
 * The computer's or phone's own notifications, for when Synapse isn't the window being looked at. The desktop app gets
 * the same browser API from its notification plugin. Every call is safe where notifications don't exist.
 */
const supported = () => typeof window !== "undefined" && "Notification" in window;
export const canAskForNotifications = () => supported() && Notification.permission === "default";
export const notificationsOn = () => supported() && Notification.permission === "granted";
export async function askForNotifications(): Promise<boolean> {
  if (!supported()) return false;
  try { return (await Notification.requestPermission()) === "granted"; } catch { return false; }
}

/** Shows one. `tag` keeps the same reminder from stacking up across tabs. */
export async function notify(title: string, body: string, tag: string, onOpen: () => void): Promise<void> {
  if (!notificationsOn()) return;
  try {
    // Phones only allow notifications that go through the service worker.
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker?.active) return await worker.showNotification(title, { body, tag, icon: "/favicon.png" });
  } catch { /* Try the plain way. */ }
  try {
    const shown = new Notification(title, { body, tag, icon: "/favicon.png" });
    shown.onclick = () => { window.focus(); onOpen(); shown.close(); };
  } catch { /* The card inside the app is still there. */ }
}
