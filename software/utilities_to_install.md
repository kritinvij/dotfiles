# Software to install on a new Mac

Command-line tools and some apps live in `dev_setup/Brewfile`. Run `brew bundle --file=dev_setup/Brewfile` to install them. The lists below cover everything else.

## Before anything else

| Step | Command or note |
|------|-----------------|
| Xcode command line tools | `xcode-select --install` |
| Homebrew | Install from https://brew.sh, then run the Brewfile |

## Mac utilities

| App | Use |
|-----|-----|
| iTerm | Terminal |
| Raycast | Launcher |
| Flux | Screen color temperature |
| Clipy (https://clipy-app.com) | Clipboard history |
| Caffeine or Amphetamine | Keeps the Mac awake |
| ScreenBrush | Draws on the screen |
| MeetingBar | Shows calendar meetings in the menu bar |
| Glance (https://tryglance.app) | Face unlock for the Mac |
| Respite (https://github.com/aymendn/respite) | Menu bar break reminder with posture and blink nudges |

### xdr-boost (extra screen brightness)

It has no Homebrew cask, so build it from source. The checkout pins the commit that was reviewed.

```bash
dir="$(mktemp -d)"
git clone https://github.com/levelsio/xdr-boost "$dir"
git -C "$dir" checkout f1d938d
make -C "$dir" build

# Wrapped as an app with a bundle ID, so Hidden Bar can keep its icon visible
app="/Applications/XDR Boost.app"  # macOS 27 hides icons of apps elsewhere
mkdir -p "$app/Contents/MacOS"
cp "$dir/.build/xdr-boost" "$app/Contents/MacOS/xdr-boost"
cat > "$app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.xdr-boost</string>
<key>CFBundleName</key><string>XDR Boost</string>
<key>CFBundleExecutable</key><string>xdr-boost</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
EOF
codesign --force -s - "$app"

# Places the icon near the clock
defaults write local.xdr-boost "NSStatusItem Preferred Position Item-0" -float 1
open "$app"
```

It starts with the boost off. Press Ctrl+Option+Cmd+V to toggle it. It does not start at login.

## Productivity and media

| App | Use |
|-----|-----|
| Sublime Text | Editor |
| BusyCal | Calendar |
| Keep Notes | Notes |
| WhatsApp | Messaging |
| Spotify | Music |
| VLC | Video player |
| Steam | Games |

## Command-line extras (not in the Brewfile)

| Tool | Note |
|------|------|
| pip | Comes with Python. `setup_laptop_prereqs.sh` installs Python through pyenv |
| autoexpect | Scripts commands that prompt for a password. See https://stackoverflow.com/questions/4857702/how-to-provide-password-to-a-command-that-prompts-for-one-in-bash |

## Cloud desktop

To open HTML links on a cloud desktop, install `lynx` with `sudo yum -y install lynx`. Or serve the files from your own machine with `python -m http.server`.

## Windows only

Pause Windows updates with https://github.com/Aetherinox/pause-windows-updates.
