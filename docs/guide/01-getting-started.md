# 1. Getting started

## Install

Download SketchCraft from the
[latest release](https://github.com/jasonsutter87/sketchcraft/releases/latest).
It's free.

| Your computer | Download | First time you open it |
| --- | --- | --- |
| **Mac** (Apple silicon or Intel) | the `.dmg`; drag SketchCraft to Applications | macOS asks if you trust it: **System Settings › Privacy & Security › Open Anyway** |
| **Windows 10 or 11** | the setup `.exe` or `.msi` | if Windows shows "Windows protected your PC": **More info › Run anyway** |
| **Windows, no installer** | the **portable ZIP**: unzip anywhere, open `SketchCraft.exe` | same as above |
| **Linux** (x64 or arm64) | `.AppImage` (any distro), `.deb` or `.rpm`; pick `amd64` / `x86_64` for most PCs, `aarch64` / `arm64` for ARM machines | nothing special |

On a Mac you can also use [Homebrew](https://brew.sh): `brew install --cask jasonsutter87/sketchcraft/sketchcraft`
installs the app, and `brew install jasonsutter87/sketchcraft/sketchcraft-cli` the command-line version (Apple silicon
only). The tap is updated from each release automatically.

The website's **Try it** page runs SketchCraft in a browser tab with nothing to install. It has no plugin downloads and
no Blender, and it reads only the files you open.

Those first-time prompts appear because SketchCraft isn't signed by Apple or
Microsoft yet; they only ask once.

## Updates

From version 0.3.3, SketchCraft updates itself. A few seconds after it opens,
it checks for a new version and shows a card: **Update and restart**. Updates
are checked before they install. **Help › Check for updates…** looks right
away, and the bottom of the File menu shows the version you have.

## Your first model

![Draw a rectangle, pull it up, type exact sizes](../demos/first-model.gif)

SketchCraft opens with **Select**, so a stray click picks something instead of
starting a drawing.

1. Press **R** (Rectangle), click one corner on the ground, then the other.
2. Press **P** (Push/Pull), click the face, move up, click.
3. Want exact sizes? Right after drawing, just type: `5,4` then Enter makes
   the rectangle 5 × 4 m; `3` then Enter makes the pull 3 m. The **Value**
   box in the corner shows what you type.
4. **⌘Z** (Ctrl+Z on Windows and Linux) undoes anything.

New models start with a **person** at the origin, for a sense of size. Pick a
different figure, or none, under **Document › Scale figure** in the right
panel.

## Finding your way around

| | |
| --- | --- |
| **Menu bar** (top left) | **File**, **Edit**, **View**, **Camera**, **Draw**, **Tools**, **Window** and **Help**. **Window** opens the panels (see below) |
| **Workspace tabs** (top) | **Model**, **Arch**, **Design**, **Previz** and **Layout**: each arranges the tools and panels for one job (see [Themes and workspaces](07-themes.md#workspaces)) |
| **Tool bar** | the drawing and editing tools. Tools that don't fit sit behind **+N more** (type to find one). The paint color sits beside the **Paint Bucket** |
| **View bar** | Iso, Top, Front, Right, Fit, and the previous and next view; **4 Views**; X-Ray, Back Edges, Shadows, Live, Edges, Parallel; Notes, Help; **Sketch** (the [Scratchpad](#the-scratchpad)); Plan |
| **Axis gizmo** (top right of the model) | drag to orbit; click an axis to look along it (Z is the top view) |
| **Left panel** | Outliner (everything in the model), Library (doors, trees, cars, people…), Views (saved scenes). The **Model** tab starts without it, to give the model the room: **View › Left panel** brings it back |
| **Right panel** | in **Model**, the **Channel Box**, **Attributes** and **Outliner** tabs (see below); in the other workspaces, the settings for that job |
| **Value box** | type exact sizes while a tool runs |
| **Shift+S** | search every command by name |
| **?** | every keyboard shortcut |
| **Learn** | short lessons that watch you do each step, and demos to watch |

![The Window menu](images/window-menu.jpg)

**The Window menu** brings up the panels and settings: **Outliner**, **Library**, **Views and scenes**, **Entity info**,
**UV editor**, **Scratchpad**, **Graph Editor**, **Dope Sheet**, **Display settings…**, then **Settings…** (**⌘,**),
**Themes…**, **Customize shortcuts…**, **3D mouse…** and **Manage plugins…**. A panel that doesn't apply to the
workspace you are in (the Library in Layout, say) is greyed out. **Settings…** holds the things you set once: **Language**,
**Units**, the **Theme** (it opens **Themes…**), how a selection looks (colour, edge width, face tint), the model's
**Background** and **Face style**, **Autosave**, and buttons for **Customize workspace…**, **Mouse & trackpad…** and
**Customize shortcuts…**. Changes apply at once.

The **Help** menu has **Welcome…** (the start page, with your recent files and the starter models), **Learn center**,
**Keyboard shortcuts**, **Search commands…** (**⇧S**), **Report a bug…** and **About SketchCraft** (the version and who
wrote it).

![The Channel Box shows the picked group's position, turn and size](images/channel-box.jpg)

**Channel Box.** In **Model**, pick a group or component and the right panel's **Channel Box** tab lists its
**Translate**, **Rotate** and **Scale** (X, Y and Z), its **Visibility**, and its **Material**, **Tag**, **Size**, **Pivot**
and **Locked**. Type a number and press Enter (Tab goes to the next field). The **Attributes** tab has the same thing as a
form: **Name**, **Tag**, **Position**, **Size**, **Turn by** and **Flip**, with **Make component**, **Hide** and **Delete**
and a folded **Paint and textures**. With nothing picked, the Channel Box
says so and offers **Display settings…**.

**Make room.** Drag the inner edge of a side panel (the Outliner, the right panel, a sidebar) to make it
wider or narrower; the arrow keys do it too when the edge has focus, and a double-click puts it back. SketchCraft
remembers the width. On the tool bar, drag the small handle on its edge for a second row of tools (or a third), so
fewer sit behind **+N more**; a double-click shows every tool, and another goes back to one row.

**Getting around the model:** on a trackpad, two-finger swipe orbits,
Shift+swipe pans, pinch zooms. With a mouse, middle-drag orbits, right-drag
pans, the wheel zooms. **⇧Z** fits everything in view.

**A 3D mouse (3Dconnexion SpaceMouse)** orbits, pans and zooms too, in the desktop app on macOS, Windows and Linux.
Push or lift the cap to pan, push it away or pull it back to zoom, tilt it forward and back to orbit up and down, and
twist it to turn the model around. Without a 3D mouse nothing changes.

**On Windows with 3Dconnexion's driver (3DxWare)**, SketchCraft connects to the driver the way SketchUp does. Keep the
driver running; both programs can be open, and the one with focus gets the mouse.

- Speed, axis directions, lock horizon, keys and the radial menu are set in 3Dconnexion's settings program. The Fit,
  Top, Front, Right and ISO keys go to those views. Numbered keys and the radial menu run the SketchCraft commands you
  assign to them there, listed under SketchUp's names.
- **Window › 3D mouse…** has SketchCraft's own two choices. **Rotate around** is **Under the cursor** (the default),
  **Centre of the screen** or **Selection**. **Show the rotation point** draws that point while the model turns. The
  speed, dead zone, lock and flip controls are greyed out, because the driver owns them.
- With lock horizon off the view can roll. The next orbit with the ordinary mouse levels it again.
- To troubleshoot, set `SKETCHCRAFT_NAVLIB_THREADS=multi` (default `single`) or `SKETCHCRAFT_NAVLIB_FOCUS=off` (default `on`) before starting.

**Without 3DxWare, and on macOS and Linux**, SketchCraft reads the device itself; plug it in and it works.
**Window › 3D mouse…** has the settings: speed, how far the cap must move first (the dead zone), "strongest movement
only" so a straight push stays straight, a lock for rotation or for pan, and a flip for each direction if the camera
moves the wrong way for you.

- On a SpaceMouse Enterprise the **Fit**, **Top**, **Front**, **Right** and **ISO** keys do what they say, and **Lock**
  turns the rotation lock on or off. On other models the left button fits everything in view and the right button goes
  to the iso view.
- On Linux, run `spacenavd` (the app uses it when it is there) or give your user access to the device's `hidraw` file.
- It is the desktop app only: a browser tab does not read it.

## Four views

![Four views: Top, Perspective, Front and Right](../demos/four-views.gif)

**4 Views** on the view bar (or **Camera › Four views**) shows Top, Perspective, Front and Right side by side, the way
Maya and Blender do. Click a pane to work in it; the pane you are in has an outline. A line you start in Top can be
finished in Front. Top, Front and Right pan and zoom but don't orbit. Each pane keeps its own camera, and **Fit** and the
standard views (Iso, Top, Front, Right) act on the pane you are in: press **Front** in the Top pane and it becomes the
Front pane; press **Iso** and it orbits in perspective. Each pane is named in its corner. Click **4 Views** again to go
back to one view, which is the pane you were in. SketchCraft remembers your choice for next time.

## The Scratchpad

![The Scratchpad beside the model](images/scratchpad.jpg)

A place to draw an idea out by hand while the model stays in view. **Sketch** on the view bar (or **Window ›
Scratchpad**) opens it as a panel beside the model; the same button, or its **×**, closes it.

Draw on the white page with the **Pen**, in one of six colours (ink, red, green, blue and so on) and four line widths, or
rub out with the **Eraser**. **Undo stroke** takes back the last line and **Clear** wipes the page. **Export PNG** and
**Export SVG** save it as a picture. Sketches are temporary: they last until you close the model, and they never count as a change to it, so nothing asks about
them when you close. Tick **Save sketches with the model** to keep them in the file; then they come back when you reopen it,
and a stroke drawn since your last save counts as an unsaved change.

In a **Build with friends** room everyone draws on the same page, each person in their own colour. **Clear** takes out only
your own lines; the host's clears everyone's. Someone who joins late gets the page with the model.

Next: [Drawing](02-drawing.md)
