// Bundles the parts of the Firebase JS SDK the sign-in page uses into public/vendor/firebase-auth.js,
// so the page loads no script from a CDN. Run after changing the firebase version: npm run build:firebase
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const { version } = (await import("firebase/package.json", { with: { type: "json" } })).default;
await build({
  stdin: { contents: `export { initializeApp } from "firebase/app";
export { getAuth, GoogleAuthProvider, signInWithPopup, signOut, setPersistence, inMemoryPersistence } from "firebase/auth";`,
    resolveDir: here("."), loader: "js" },
  bundle: true, format: "esm", minify: true, target: "es2022", legalComments: "eof",
  banner: { js: `/* Firebase JS SDK ${version} (app + auth), Apache-2.0. Built by scripts/build-firebase.mjs */` },
  outfile: here("../public/vendor/firebase-auth.js"),
});
console.log(`public/vendor/firebase-auth.js built from firebase ${version}`);
