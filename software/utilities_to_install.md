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

xdr-boost has no Homebrew cask, so build it from source. The install uses the kritinvij/xdr-boost fork. Upstream levelsio/xdr-boost quits when an external monitor is the main display, but the fork still boosts the built-in XDR screen. The install pins a reviewed commit.

#### Check upstream for updates

Check every month and before each install.

1. Open https://github.com/kritinvij/xdr-boost. The banner shows how far the fork is behind levelsio/xdr-boost.
2. If the fork is behind, read the new upstream commits, then click "Sync fork" and "Update branch". If GitHub reports conflicts, follow "Pull in upstream changes" in the fork README.
3. If the pinned commit below matches the fork's latest commit, skip to the install. Otherwise, replace the pin with the fork's latest commit.
4. Run the install below with an external monitor as the main display. Press Ctrl+Option+Cmd+V and check that the built-in screen gets brighter.
5. If it does, commit the new pin to these dotfiles. If not, put the old pin back and reinstall.

#### Install

```bash
dir="$(mktemp -d)"
git clone https://github.com/kritinvij/xdr-boost "$dir"
git -C "$dir" checkout e84c80f

# Places the icon near the clock, so set it before the app first opens
defaults write local.xdr-boost "NSStatusItem Preferred Position Item-0" -float 1

# Builds XDR Boost.app, copies it to /Applications, and opens it
make -C "$dir" install-app
```

It starts with the boost off. Press Ctrl+Option+Cmd+V to toggle it. On macOS 27 it needs no permissions. On macOS 26 and earlier, allow Input Monitoring for XDR Boost the first time the boost turns on. The app uses it to keep the boost out of screenshots. A reinstall with changed code needs that grant again. It does not start at login.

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
