# Keyhitch design system

The single source of truth for how Keyhitch looks. Every screen (popup, inline menu, save bar,
welcome, setup guide, Settings, Legal, landing page, README art, Mac Helper window) follows this
file exactly. If something isn't listed here, don't add it: add it here first.

Changelog
- 2026-12-30: warning bar for lookalike sites and wrong-site pastes.
- 2026-12-17: v1. Type A, Signal palette, inline Option A, hybrid popup, save bar at the bottom, mode follows the system with a manual override in Settings.

## Personality

Quiet, precise, fast, honest, a little industrial.
Reference: Alcove on the Mac (calm surfaces, small precise details, motion that only confirms).
Not: corporate SaaS, a Stripe lookalike, "startup modern", glassmorphism, a dashboard.

## Typography

| Role | Font | Weight | Size / line height | Tracking |
|---|---|---|---|---|
| Display (headings, account name) | Archivo, width 125 (Expanded) | 700 | 104/0.94, 44/1.0, 32/1.0, 19/1.15 | -0.03em |
| Body and UI | IBM Plex Sans | 400 body, 500 labels, 600 buttons | 16/1.55 pages, 13/1.4 tools | -0.005em |
| Codes, keys, hosts, eyebrow labels | IBM Plex Mono | 500, 600 for codes | 11 to 34 | +0.06em codes, +0.08em uppercase labels |

- Fonts are bundled in the extension (woff2, Latin subset). No system fallback is designed for.
- Never use Inter, Geist, SF Pro or any other font. Never use 800 or 900.
- Eyebrow labels: Plex Mono 11px, uppercase, +0.08em, muted colour.

## Colour

Exact values only. Each colour has one role.

| Role | Dark | Light |
|---|---|---|
| bg | #0D0E0B | #F4F3EE |
| surface | #161713 | #FBFAF7 |
| raised | #22241E | #E7E6DF |
| text | #ECEDE6 | #12130F |
| muted text | #A3A69B | #585B51 |
| line | rgba(236,237,230,.10) | rgba(18,19,15,.10) |
| line strong | rgba(236,237,230,.18) | rgba(18,19,15,.20) |
| accent (fills only) | #D7F55B | #D7F55B |
| on accent | #0D0E0B | #12130F |
| accent text and rings | #D7F55B | #4A5A00 |
| status ok | #45C68A | #18784B |
| status warn | #E8A33D | #99600A |
| status danger | #F0605D | #BF2D2D |

- Status colours mean status only (connected, reused, breached, expiring code). Never decoration.
- Chartreuse is a fill, never text on a light background.
- One shadow token: dark `0 0 0 1px rgba(255,255,255,.08), 0 20px 40px rgba(0,0,0,.45)`, light `0 0 0 1px rgba(0,0,0,.08), 0 20px 40px rgba(0,0,0,.10)`. Only floating things (popup, inline menu, save bar, toast) get it.

## Spacing, shape, borders

- Base unit 4px. Scale: 4, 8, 12, 16, 24, 40, 64, 104.
- Radius: 4 buttons, inputs and chips; 6 keys, rows and menus; 8 save bar; 12 popup window. Nothing round except status dots (square 6px) and radio marks.
- Borders are 1px hairlines (line or line strong), drawn as inset box-shadow.

## Density

- Tight in the popup, inline menu and save bar: rows 44px, keys 38px, field 50px.
- Balanced on welcome, setup, Settings and the landing page: sections 88 to 136px apart.

## Motion

- Only transform and opacity. Never `transition: all`. 120 to 240ms, ease or cubic-bezier(.2,.7,.2,1).
- Motion confirms an action (toast, swap, menu open). No hover lift, bounce or parallax.
- Everything stops under prefers-reduced-motion.

## Components

- Primary key: accent fill, on-accent text, 600, shortcut glyph on the right in Plex Mono.
- Secondary key: transparent, 1px line strong, 500.
- Row: 44px, user on line 1 (500), host in Plex Mono 11.5 muted on line 2. Selected row: raised fill. Actions appear on hover or selection only.
- Countdown ring: 26px, 3px stroke, accent text colour, turns warn at 5s.
- Toast: text-colour fill, bg-colour text, 6px square accent dot, 38px.
- Inline menu (Option A): opens under the field on click or focus; whole row fills; footer shows the mark, "Keyhitch" and ↑↓ ↵.
- Save prompt: slim bar along the bottom of the page.
- Warning bar: the save bar's shape along the top of the page, with a 1px danger edge and a 6px danger square. A title, one line of detail, and two buttons; the safe choice is the primary one. The popup repeats it under the search bar with a 3px danger edge.
- Disk image window (mac/dmg): the setup window's light look in both modes, because Finder always writes the icon names in black over a picture. The app and the Applications folder are joined by an accent bar with the logo's arch cut out.
- Logo: two 6x10 blocks joined by a 6x2 bar (pending confirmation).

## Layout rules (pages)

- Left-aligned headlines, never a centred hero.
- No icon-grid feature rows, no testimonial carousels, no three-column footer link lists.
- Vary rhythm: full-bleed bands, a real table, a keycap row, a horizontal timeline, one big statement.
- Real product UI instead of stock imagery; no invented quotes or numbers.

## Do not use

Gradients, glow, glassmorphism, nested cards, pill buttons, blue, indigo or purple accents,
Inter or Geist, layered shadows, hover lifts, emoji, marketing words (elevate, seamless,
next-gen, delve, robust, game-changer), raw hex values outside the tokens file,
bold lead-in labels followed by an explanation ("**Private.** No account..."): write a plain sentence instead.

## Popup behaviour

- Hybrid: the top login for the site (large, code, three keys), then "Also on this site" rows. Typing hides the top block and shows results from every site.
- Top login ranking: a per-site pin wins; then the username already typed on the page; then the login last used on this site (stored locally: site and login id only); then exact host over subdomain; then most recently changed. A tie with no history shows no top block.
- Mode follows the system; Settings has System / Dark / Light.

## Words

- Say **Apple Passwords** for where passwords live; add "(iCloud Keychain)" once on a screen where people may know it by that name. Keyhitch *uses* those passwords; it never "stores", "syncs" or "copies" them, and it is not a second password manager.
- Name actions by what they do: **Fill login**, **Copy password**, **Fill code**, **Show code**, **Change password**. No bare "Fill" or "Code".
- Status says what is wrong and what to do next ("1 reused password", "Can't reach your Mac. Open setup"), never a bare count ("1 to fix").
- Explain a permission or install step in plain language *before* asking for it: what it is, why Chrome needs it, what it can and can't do.
- Settings labels are short and in the first person where natural ("Lock when my Mac locks"). A one-line hint only where the label isn't enough. Options most people never change go under **Advanced**.
- Keep disclosures exact (what is sent, to whom, for how long). Don't claim encryption, storage or permissions the code doesn't have.
