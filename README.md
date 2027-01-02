# Duo Rail Plus

Customize the iPhone Duo side strip, see weekly quota at a glance and tap a ring for the pace graph. Disable the original Duo Rail before enabling Plus. The two plugins share the same screen space. Export your buttons in Duo Rail and import them in Plus to reuse your layout.

## Set up your rail

In Settings → Plugins → Duo Rail Plus, open **Buttons** to arrange shortcuts, icons, menus and actions independently for folded and unfolded screens. Start with Back, New thread, Expand and More. Remove every button on a display for a rings-only layout.

Hold **More** for a moment and slide to a recent thread. Lift on the highlighted title to open it, or lift outside to cancel. Hold near the top or bottom edge to scroll one thread at a time. Threads that need you come first, then unread ones, then the rest by latest activity. **Long-hold popup rows** sets how many threads appear at once (1–20, default 5), limited by screen space. The regular menu keeps its own count. Both lists show **Needs you**, **Working**, or **Unread** next to the thread title. Tap the three dots for the regular menu and the **Duo Rail Plus settings** gear.

Under **Buttons**, edit any shortcut on either display. Set **Long press** to **Recent threads** (default), **Show sidebar**, or **Off**. Expand and Restore share the same settings. **Hold Back to show the sidebar** changes the default for Back. A quick tap still runs the button’s usual action.

**Thread status dot** defaults to automatic, which shows it only on the three-dots button. Choose **On** or **Off** to override it. **Show thread status dot on in-chat Expand** separately controls Expand and Restore in the chat, and is on by default. Amber means another visible thread needs you and takes priority over green for unread. **Long hold time (ms)** controls all buttons. It defaults to 250 ms and accepts whole numbers from 100 to 2000.

For each display, put usage above or below the shortcuts, or hide it. Adjust button and ring sizes, gaps, bottom margin and camera clearance. A long ring list scrolls. The optional scroll lane lets you drag the free strip to scroll the thread.

bb shows larger text and icons on the folded display. To keep them the same, set **Text and icon size** to **Folded size on both** or **Unfolded size on both**. With the unfolded size, rows and buttons stay easy to tap when folded. The default keeps bb’s sizes. This applies only on an iPhone Duo, and Pinch Zoom still works on top.

## Usage and pace

Install and enable **Weekly Usage** for saved history. Plus falls back to **Usage Tracker** for current readings. Without either plugin, shortcuts still work. Provider plans and access requirements apply.

In **Usage indicators**, check the providers you want, use the arrows to arrange them from top to bottom, then choose **Save**. Hiding a provider here or in its popup only affects Duo Rail Plus. You can hide reset countdowns and pace marks separately.

Green means usage is under pace or up to 5 percentage points ahead. Yellow covers more than 5 through 10 points ahead. Red means more than 10 points ahead. Tap a swatch to pick a color or enter a six-digit hex value. A dotted Antigravity segment estimates the missing interval from the weekly reset to the first reading. Estimates stay out of recorded history.

If a provider reports a 5-hour limit, a thin arc inside its ring shows how much is left: yellow at 25% or less, red at 10% or less. The popup adds the percentage and the reset time.

In the OpenCode popup, choose **Monthly** for the billing cycle graph, daily budget and projection. Plus estimates the start by counting back one calendar month from the reported reset. It saves monthly readings on this device while the rail is active. Dotted segments mark estimates, including the time before the first reading.

## Chat expansion

Expand is on both displays by default. To add it to a custom layout, open **Buttons**, choose **Add button**, then select **Expand chat** as the action. You can also add **Toggle sidebar**. Reorder or remove them like any other shortcut. Sidebar opens and closes bb’s sidebar independently of expansion.

Choose **Chat layout** to change what appears when you open bb. **Rail with my buttons** uses your saved layout. **Rail with Expand button** adds Expand if you haven't placed it yourself. **Full-width chat** keeps chat expanded while you type. Turn on **Always show Expand beside scroll arrows** to add another Expand shortcut there while the rail is visible. This is off by default. Tap **Restore side rail** beside the scroll arrows to bring back the rail. Without an arrow row, Restore appears above the composer or floats if the composer is hidden. On Settings and plugin pages it sits in the bottom corner, and hides while you type there. Each device remembers your last Expand or Restore, even after bb restarts. Changing **Chat layout** resets it.

![Weekly pace and usage rings](screenshots/weekly-pace.png)

## Buttons

Settings → Plugins → Duo Rail Plus → **Buttons**. Pick **Folded** or **Unfolded**, then add, remove and reorder
buttons. A new button opens ready to edit; give it a symbol and an action, and a name if you like (read
out by VoiceOver). Until you type a name of your own, a button is named after what you pick: the thread,
the project, the sidebar page, the thread-menu action or the command. **Save** stores the layout in Duo Rail Plus's own storage
on the bb server, so every device you use bb on follows it. **Copy the … buttons** copies the other
display's list; **Back to the default buttons** restores Back, New thread, Expand and More.

The symbol shows right of the name. Press it to pick another from the 181 bb draws: bb's New thread
glyph and every icon bb's own app has, in a small popover (a sheet on a phone). Type in its search box to
narrow the grid by name; each symbol says its name on hover and to VoiceOver. The grid opens on the
button's current symbol, highlighted, and closes when you pick one. A symbol a button already has that bb
no longer draws stays listed and selected, named as such, until you pick another.


A button can:

| Action | What it does |
| --- | --- |
| Go back, Go forward | The page's history, as the browser's buttons would. |
| New thread | bb's New thread screen, in a project you pick or bb's own choice. |
| Recent threads | A menu of your threads (1 to 10): those that need you, then unread ones, then the most recent. |
| Open a thread | One thread you pick. |
| Open a project | One project you pick. |
| Open bb's Settings | bb's Settings at the section you pick (General, Appearance, Machines, Devices, Plugins, …), or Duo Rail Plus's own settings, where these buttons are set. Needs bb 0.51; Devices needs bb 0.52 with device sign-in on. |
| Archive the open thread | Archives the thread you are looking at, the way bb's thread menu does: bb asks first when its settings say to, and offers Undo. Greyed out where no thread is open. Needs bb 0.51. |
| Open a sidebar page | A page from bb's sidebar: another plugin's, such as Terminals, or bb's own, such as Search threads, Skills or Automations. The editor lists the pages your sidebar has, and a new button is named after the page. If the page is gone when you press the button (its plugin removed or turned off), the button says so in a notice and stays where you are. |
| Thread menu action | An action from bb's thread menu, bb's own (Pin, Mark as read, Archive, Copy link, …) or another plugin's, on the thread you are looking at, even one bb's sidebar does not list, such as a side chat (on bb 0.51; earlier, only threads the sidebar lists). Greyed out where no thread is open. An action with choices opens them as a menu. |
| Run a bb command | `bb <words…>` on the bb server's machine. The editor lists every command there is, each installed plugin's commands and subcommands and bb's own, and narrows the list as you type; add arguments after the one you pick. Its last lines come back as a notice. It is stopped after a minute, on the bb server's machine, even if the page closes first. |
| Open a URL | A web address opens in bb's browser, as your bb settings say; an app link asks first. |
| Reload bb | Reloads the page. |
| Menu | A menu of its own items, each any of the above. More is one. |



### The Duo Rail Plus item in the sidebar's footer

Duo Rail Plus adds an item to bb's sidebar footer: a phone symbol named **Duo Rail Plus**. bb lets a plugin open its
sidebar pages only from inside the sidebar, so the rail and the editor go through this item. When a button
opens a page, or the editor lists them, the item opens for a moment (under half a second while plugins' pages
are still loading) and closes again; you need not
touch it, and it works with the sidebar drawer closed or the sidebar collapsed. You can hide it: right-click
it (touch and hold on a phone) and choose **Hide from footer**. Sidebar-page buttons keep working
when it is hidden. If bb's sidebar does not answer within two seconds, the button says so in a notice.


**Export** copies both displays' buttons to the clipboard as text; **Import…** takes such a text from
another bb (Save keeps it). The server refuses a layout the rail could not draw, and says why.

The scroll indicator sits along the left edge of the rail. It hides with the weekly usage rings
while the keyboard is open. You can still swipe in the scroll lane. Navigation buttons
stay available, tightening their spacing if needed. If the buttons still won't fit above the
keyboard, swipe along the button column to reach the other shortcuts.

### Not offered

The editor does not offer bb's command palette or keyboard shortcuts. **Toggle sidebar** uses bb's own sidebar trigger when available.

Deleting a thread is left out on purpose: Archive can be undone, and Delete cannot.

## Scroll from the strip

Off unless you turn on **Scroll from the strip** in the settings. Then the strip, from the top of the screen
down to just above the top button, is a scroll lane: drag a finger there and the thread moves with it, as
it does under your finger, and keeps going for a moment after a flick. Stop and hold before lifting and it
stays where you stopped. A double tap in the lane jumps to the newest message. The track and position
marker appear while the thread scrolls and fade together when it stops.

The lane runs behind the clock and the status icons too, since a bigger target is easier to find without
looking; the camera gap limits only the buttons. A touch on the Dynamic Island itself goes to the system.
Each button you add shortens the lane, and it is not drawn when less than 64 points are left above the
buttons.

It scrolls the thread even when a thread's side pane, such as Files, sits between the thread and the
strip. For that it relies on two things bb does today but does not promise plugins: it finds the thread by
the `data-page-scroll-viewport` attribute bb puts on it, and it announces each step to bb as a wheel event,
because bb otherwise pulls a running thread back to its newest message. If bb drops the attribute, the lane
falls back to whatever scrolls beside the strip at the finger's height, which may be that side pane.

## Space for the camera

Two settings, one per display, in the same place: **Space for the camera, folded** (default 175 points)
and **unfolded** (default 120). The buttons stand at the bottom of the strip whatever these say; each is
how far below the top of the screen the column may reach, and the rail hides when its buttons would reach
higher. These are measured guesses: raise one to keep the buttons and usage rings clear of a taller
island; lower it to make room for more buttons.

A Live Activity makes the Dynamic Island grow down the strip. If the bb app reports how far, the rings and
buttons move out of its way and back again; when room runs out, the rings
scroll or go away, and the buttons shrink to 44 points and then scroll. bb's released iOS app does not report it yet
([get-bb/bb#8277](https://github.com/get-bb/bb/issues/8277)), and nothing else a page can read changes, so
until it does, raise the setting to leave room. **Show debug numbers** shows `app none` when the app does
not report it.

## Debug numbers

For now, the rail can also show small text above its top button: which display it
thinks it is on, the camera gap in use, where the bb app says the island ends, the four safe-area insets the page reads, the window's size, the
visual viewport's size and offset, the screen's size and its pixel ratio. They update live, on every
resize, rotation, scroll of the visual viewport and return to bb, and twice a second besides, because an
inset can change without any event. No inset or size changes with what the
Dynamic Island shows, a Live Activity or only the clock. They are off; turn on **Show debug numbers** on
the plugin's settings page to see them.


## When it shows

The rail shows when the page has a safe-area inset of at least 44 points on exactly one side, none on the
other, and no top inset, whatever layout bb chose. That is the Duo's signature on both displays: right 84
(or about 85 unfolded), top 0 (left on a mirrored device). An ordinary iPhone has a top inset in portrait
and an inset on both sides in landscape; a desktop, an iPad and Split View have no side strip. bb's compact
(phone) layout, which the cover screen gets, means the folded buttons; bb's wide layout, which the unfolded
display gets, means the unfolded ones. The rail reads the insets the way bb's own layout does, from CSS
`env(safe-area-inset-*)`.

It also stays out of bb's way. bb keeps its page out of the strip on both layouts, so the rail covers none
of bb's interface and moves none of it, and only its buttons take taps. A thread's side pane, which on
the cover screen fills the screen, keeps out of the strip too, and the rail stays over it. bb's sheets,
dialogs, menus and toasts sit above the rail, and it fades out while one of them covers a button. It also
fades out while bb's sidebar drawer puts bb's page or its tap-to-close layer in the strip, so taps there
close the drawer: with the strip on the right, the drawer slides the page sideways into it. On a mirrored
device, with the strip on the left, the drawer's own padding keeps the strip empty, and the rail may stay
showing there over the open drawer.

## Source and licenses

Based on [Duo Rail 0.5.0](https://github.com/gpambrozio/bb-plugins/tree/duo-rail/v0.5.0/duo-rail) by Gustavo Ambrozio (MIT, see LICENSE). Plus integrates and modifies chat expansion, usage rings and graphs from [gsxdsm’s Duo Rail](https://github.com/gsxdsm/bb-plugin-duo-rail) under Apache 2.0 (see LICENSE-APACHE).

Run `npm ci`, `npm run typecheck`, `npm test` and `bb plugin build .` to verify a checkout.
