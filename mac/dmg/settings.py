# The disk image's window, read by dmgbuild (scripts/build-mac-app.sh). dmgbuild writes Finder's
# view settings directly, so this needs no Finder scripting and works on a build server.
# Positions are the centres of the icons and match background.html.
import os

root = defines["root"]  # noqa: F821 (set by dmgbuild)
app = defines["app"]  # noqa: F821

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
icon = os.path.join(app, "Contents/Resources/AppIcon.icns")

background = os.path.join(root, "mac/dmg/background.png")  # @2x is picked up beside it
default_view = "icon-view"
window_rect = ((240, 180), (660, 440))
icon_size = 112
text_size = 13
icon_locations = {
    os.path.basename(app): (172, 268),
    "Applications": (488, 268),
}
