# Write-Off

Our MGMT 301 project: an RPG Maker XP game that also runs in the browser.

**Play in the browser:** https://domcuratola.github.io/writeoffdemo/
(live once GitHub Pages is switched on for this repo, see "One-time setup").

    game/       the RPG Maker XP project (open game/Game.rxproj)
    tools/      convert.py: turns game/ into data for the web player
    web/        the web player (plain HTML + JavaScript, no build step)

## Working on the game

1. Clone this repo (GitHub Desktop is the easiest way) and open
   `game/Game.rxproj` in RPG Maker XP.
2. Build as usual: maps, events, common events, switches, variables.
3. Save in RPG Maker, then commit and push the changed files in `game/`.

Every push to `main` rebuilds the web version automatically. About a minute
later the link above shows the new build. The run page under the **Actions**
tab has a "Conversion report" that lists anything the web player could not
reproduce. Check it after a push that uses something new.

Two people editing the same map or the same database tab at once will
conflict, because RPG Maker's files cannot be merged. Pull before you start
and say in the group chat what you are working on.

## One-time setup (repo owner)

Settings → Pages → Build and deployment → Source: **GitHub Actions**.
Then Actions → "Publish web build" → Run workflow.

## Play on Windows

Code → Download ZIP, extract, and run `game/Game.exe`. This needs the RPG
Maker XP run-time package (RTP) installed, because the window frame and menu
sounds come from it.

## Preview the web build on your own computer

```bash
python3 tools/convert.py game --title "Write-Off"
```

```bash
python3 -m http.server 8000 --directory web
```

Then open http://localhost:8000. Needs Python 3 and nothing else.

Controls: arrow keys or WASD to move, Enter or Space to talk and confirm,
Esc for the menu. Clicking or tapping advances text and picks choices.
Phones and tablets get an on-screen pad.

## What the web player supports

Everything the demo uses so far: text and choices (with `\C[n]`, `\V[n]`,
`\N[n]`), switches, variables, self switches, conditional branches, labels,
loops, common events (called, autorun and parallel), player transfer, event
location, move routes, wait for move's completion, screen tone, flash and
shake, pictures (show, move, rotate, erase), BGM / BGS / ME / SE, the timer,
event pages with all their conditions and triggers, tile priorities and
passability, and the `PathFinder.find / request / dyn_find / dyn_request`
script calls.

Not supported, and listed in the conversion report if the game starts using
them: battles, shops, items, gold, party changes, name input, number input,
animations, weather, fog, panoramas, autotiles, picture colour tone, and any
other Ruby script call or custom script.

Differences from the Windows build:

- Esc opens a small pause menu (Save, To Title, Cancel) instead of RPG
  Maker's item and equipment menu. There is one save slot, stored in the
  browser.
- The window frame, the menu sounds and the knock sound `041-Knock02` are
  drawn and synthesized by the player, because the originals come from the
  RTP and are not in `game/`. To use real files, import them into the project
  with RPG Maker's Materialbase and push; sounds are picked up automatically.
- `.ogg` sounds do not play in Safari versions before 18.4. Re-export them as
  `.mp3` if that matters.

## Credits

The path finding follows "Lagless Path Finder" by Blizzard (Boris Mikić),
which the RPG Maker project uses and which is licensed under the BSD License
2.0. Splash screen behaviour follows KuickSplasher by Kyonides Arkanthes.
