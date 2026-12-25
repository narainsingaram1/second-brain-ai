import { ManagedRoot } from "./components/ManagedRoot";
import { AppSkeleton } from "./components/AppSkeleton";
import { localManagedUser, managedAuthConfigured, managedAuthEnabled, verifiedManagedUser } from "./services/managedAuth";
import { readStartupCache } from "./services/startupCache";
import "./chat.css";
import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import "./redesign.css";
import "./pages.css";
import "./forms.css";
import "./iris-shell.css";
import "./iris-pages.css";
import "./mobile.css";
import { applyRememberedTheme } from "./utils/startupMemory";

const App = lazy(() => import("./App"));

applyRememberedTheme();

// Start the account check and the read of this device's cached workspace before React renders; the sign-in
// gate and the app reuse both instead of starting them later.
if (managedAuthEnabled && managedAuthConfigured) {
  verifiedManagedUser().catch(() => {});
  localManagedUser().then(user => {
    if (!user) return null;
    void import("./App");
    return readStartupCache(user.id);
  }).catch(() => {});
} else if (!managedAuthEnabled) {
  void import("./App");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {/* Account builds sign in first, in the browser and in the desktop app alike: without a session the app has no records to load. */}
    {managedAuthEnabled ? <ManagedRoot /> : <Suspense fallback={<AppSkeleton />}><App /></Suspense>}
  </React.StrictMode>,
);

// Opens without a connection next time (web builds only; the desktop app is already on the computer).
if (import.meta.env.PROD && "serviceWorker" in navigator && !("__TAURI_INTERNALS__" in window))
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => { /* Only offline opening is lost. */ }); });
