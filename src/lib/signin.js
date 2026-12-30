// "Sign in with Google" and friends: which one you last pressed on each site. Site and button
// name only, in this browser only.
export const PROVIDER_KEY = "signInWith";
export const PROVIDERS = ["Google", "Apple", "Facebook", "Microsoft", "GitHub", "LinkedIn", "X", "Amazon", "Slack", "Discord", "GitLab", "PayPal", "Yahoo"];

export function recordProvider(map, host, provider, now = Date.now()) {
  const next = { ...map, [host]: { provider, at: now } };
  const keys = Object.keys(next);
  if (keys.length > 500) keys.sort((a, b) => next[a].at - next[b].at).slice(0, keys.length - 500).forEach((k) => delete next[k]);
  return next;
}
