// Sign in with Google through Firebase, swap the ID token for our own session cookie, then forget the token.
const go = document.getElementById("go");
const msg = document.getElementById("msg");
const say = (t, bad) => { msg.textContent = t; msg.className = `msg ${bad ? "st-bad" : "muted"}`; };

const cfg = await fetch("/api/auth/config").then((r) => r.json()).catch(() => null);
if (!cfg?.ready) {
  say("Sign-in isn't set up on the server yet. Add the Firebase settings and ADMIN_EMAILS to .env.", true);
} else {
  const fb = await import("/vendor/firebase-auth.js");
  const app = fb.initializeApp(cfg.firebase);
  const auth = fb.getAuth(app);
  await fb.setPersistence(auth, fb.inMemoryPersistence); // nothing about the Google sign-in stays in this browser
  const provider = new fb.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  go.disabled = false;
  go.addEventListener("click", async () => {
    go.disabled = true; say("Waiting for Google…");
    try {
      const { user } = await fb.signInWithPopup(auth, provider);
      const idToken = await user.getIdToken(true);
      await fb.signOut(auth);
      const r = await fetch("/api/auth/session", { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Keyhitch-Admin": "1" }, body: JSON.stringify({ idToken }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(out.error || "Sign-in failed.");
      const next = new URLSearchParams(location.search).get("next");
      location.replace(next && /^\/[a-z]*$/.test(next) ? next : "/");
    } catch (e) {
      const closed = /popup-closed|cancelled-popup/.test(e?.code || "");
      say(closed ? "The Google window closed before you finished." : e.message || "Sign-in failed.", !closed);
      go.disabled = false;
    }
  });
}
