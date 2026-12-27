import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { hasNativeApproval } from "../services/nativeApproval";
import { vaultCall, type SavedLogin } from "../services/vaultAgent";

/**
 * Saved logins (macOS app only). This window sees sites and partly hidden usernames, like the assistant does;
 * adding, checking and removing happen in the separate Saved logins window, where passwords are typed.
 */
export function SavedLoginsSettings() {
  const [logins, setLogins] = useState<SavedLogin[] | null>(null);
  const [message, setMessage] = useState("");
  const refresh = async () => { try { setLogins(await vaultCall<SavedLogin[]>("vault_list")); } catch (e) { setMessage(String(e)); } };
  useEffect(() => {
    if (!hasNativeApproval()) return;
    void refresh();
    // The vault window changes the list; catch up when the user comes back here.
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  if (!hasNativeApproval()) return null;

  const open = async () => { try { await vaultCall("vault_open"); setMessage(""); } catch (e) { setMessage(String(e)); } };

  return <section className="p-5 rounded-xl border border-line space-y-3" aria-labelledby="saved-logins-heading" data-iris-off="Saved logins: only the user manages these.">
    <div>
      <h4 id="saved-logins-heading" className="text-[14.5px] font-medium text-ink flex items-center gap-2">
        <KeyRound className="w-4 h-4 text-muted" aria-hidden="true" />
        Saved logins
      </h4>
      <p className="text-[13px] text-muted leading-relaxed mt-1">
        Logins are kept only in this Mac's Keychain. The assistant sees the site and a partly hidden username, never a password, and reading a
        password always asks for Touch ID. Signing in with them is coming next; for now the assistant can tell which sites have one.
      </p>
    </div>
    {logins && <ul className="space-y-1.5 max-h-40 overflow-y-auto pt-1 border-t border-line" aria-label="Saved logins">
      {logins.map(l => <li key={l.nickname} className="flex items-center justify-between gap-3 py-1 text-[13px] text-ink">
        <span className="min-w-0 truncate">{l.site.replace(/^https:\/\//, "")}</span>
        <span className="text-muted truncate">{l.username}</span>
      </li>)}
      {!logins.length && <li className="text-xs text-muted">None saved yet.</li>}
    </ul>}
    <button type="button" onClick={() => void open()} className="px-3.5 py-2 rounded-lg border border-line text-xs font-medium hover:bg-raised transition-colors">Manage saved logins</button>
    {message && <p className="text-xs text-muted" role="status">{message}</p>}
  </section>;
}
