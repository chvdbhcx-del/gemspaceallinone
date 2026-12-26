<p align="right"><a href="README.md">Русский</a> · <b>English</b></p>

<p align="center"><img src="desktop/icons/128x128.png" width="96" alt=""></p>

<h1 align="center">Hivo Space</h1>

<p align="center"><b>All your Gem Space accounts in one window.</b><br>
5, 10, 50 accounts: all chats in one list, an Inbox, auto-replies and auto-repeat, a separate proxy for each account, statuses, templates and broadcasts.</p>

<p align="center">
<a href="https://github.com/chvdbhcx-del/gemspaceallinone/releases/latest"><img src="https://img.shields.io/github/v/release/chvdbhcx-del/gemspaceallinone?label=version&color=e5484d&labelColor=3a3f47" alt="Version"></a>
<img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4?labelColor=3a3f47" alt="Windows 10 and 11">
<img src="https://img.shields.io/badge/Android-8%2B-3ddc84?labelColor=3a3f47" alt="Android 8+">
<img src="https://img.shields.io/badge/iPhone-Safari-999999?labelColor=3a3f47" alt="iPhone, Safari">
<img src="https://img.shields.io/badge/license-MIT-6e7681?labelColor=3a3f47" alt="License: MIT">
</p>

<p align="center">
<a href="#download"><b>Download: Windows, Android, iPhone</b></a>
</p>

<p align="center">
<a href="#who-it-is-for">Who it is for</a> · <a href="#what-hivo-space-adds-to-gem-space">Features</a> · <a href="#versions">Versions</a> · <a href="#limitations">Limitations</a> · <a href="#privacy">Privacy</a> · <a href="#license">License</a>
</p>

## Download

The links always lead to the latest build.

| | What | File | Version |
|---|---|---|---|
| **Windows** | Windows 10/11 | [Download](https://github.com/chvdbhcx-del/gemspaceallinone/releases/latest/download/Gemspace-setup.exe) | ![version](https://img.shields.io/github/v/release/chvdbhcx-del/gemspaceallinone?label=&color=e5484d) |
| **Android** | Android 8+ | [Download](https://github.com/chvdbhcx-del/gemspaceallinone/releases/latest/download/Gemspace.apk) | ![version](https://img.shields.io/github/v/release/chvdbhcx-del/gemspaceallinone?label=&color=e5484d) |
| **iPhone** | iPhone and iPad, Safari | [Open](https://hovi-space.pages.dev/hovi/) | always up to date |

- **Windows** — if SmartScreen complains: "More info" → "Run anyway". It installs into the user folder, no administrator rights needed.
- **Android** — allow installation from unknown sources. Several accounts need Android System WebView 128 or newer (it updates through Google Play). On an older version, one account works.
- **iPhone** — open the link in Safari → "Share" → "Add to Home Screen". After that, Hivo Space opens like a regular app, full screen.

From then on, all versions update themselves. Older builds: [all releases](https://github.com/chvdbhcx-del/gemspaceallinone/releases).

<p align="center"><img src="docs/screens/desktop-main.png" width="100%" alt="Hivo Space on Windows: the Hivo rail on the left, an open Gem Space account"></p>

<p align="center"><img src="docs/screens/grid-desktop-main.png" width="100%" alt="Windows: Inbox, All chats, Broadcast, Auto-replies"></p>

<p align="center"><img src="docs/screens/grid-phone-main.png" width="100%" alt="Phone: Android All chats and Inbox, iPhone All chats and Broadcast"></p>

<sub>Screenshots are in demo mode, accounts and chats are made up. A demo copy of the Gem Space web version with made-up chats stands in for Gem Space. In the app, the real one opens there. Desktop: 1440×900 window, dark theme. Phone: 390×844 screen. Updated 20.12.2026.</sub>

## Who it is for

People who run several Gem Space accounts at once: sales and support, shops, agencies, community managers. Instead of several browsers, several phones and constant logging out and in, there is one app where all accounts sit side by side and each is already signed in.

Inside, the regular Gem Space web version opens, [web.gemspace.com](https://web.gemspace.com/): chats, files, voice messages and calls work as in a browser. Hivo Space does not change it. It keeps several copies of it side by side, each with its own separate storage, and adds its own items to its menu. You sign in as usual: through the Telegram bot or with a QR code.

## What Hivo Space adds to Gem Space

Everything that the Gem Space web version does not have, in one list. Where a feature is not in every version, the brackets say which ones have it: **Windows**, **Android**, **iPhone**. No note means all versions.

### Many accounts

- **All accounts in one window.** An account strip: the profile photo from Gem Space (or a colored circle with initials), a label and an unread counter. Switching is instant, with no reload and no new sign-in. On Windows, `Ctrl+1…9` opens an account by its number and `Ctrl+Tab` cycles through them.
- **Three strip views.** Windows: "Normal", "List" with search and filters, and "Grid" for 34 accounts without scrolling. iPhone: "Strip on top", "Strip at the bottom" and "List" of accounts, like a chat list. You switch it in settings, and it applies at once.
- **Account search** by name, Latin letters included: `Ctrl+K` on Windows, the search bar in the "List" view on iPhone. You reorder accounts by dragging (Windows) or with "Left / Right" in the menu.
- **"All chats"**: chats of all accounts in one list, the latest on top. Each avatar carries an account tag. At the top there is a search and filters: "Unread", "Reminders", and by accounts, labels and statuses. A tap opens the chat in its account.
- **Sorting "All chats"** by your own rules: pinned, unread, by status, with labels (Windows).
- **"Inbox"**: new messages of all accounts in one feed, showing the account, the sender and the text. A tap opens that chat.
- **"All" and "Personal" folders** above the Gem Space chat list in every account, as in Telegram. "Personal" shows only one-to-one chats, without groups and channels.
- **Sleep mode**: only the most recently opened accounts are loaded (8 on Windows, 4 on Android, 3 on iPhone, adjustable). The rest sleep and take no memory, but they remember chats and counters. Sleeping accounts wake up in turn for a short time and fetch what is new. The open account and the ones marked "Do not sleep" never sleep.
- **Accounts do not get in each other's way**: each has its own storage and its own sign-in, as if they were different browsers. A frozen account reloads by itself while the others keep working (Windows, Android).

### Proxy

- **A separate proxy for each account**, SOCKS5 or HTTP, with a login and password or without: `socks5://login:password@host:port`, `http://…` or `host:port:login:password` (Windows, iPhone). On Windows also WireGuard: a `.conf` config right in the proxy field.
- **VPN and proxy pool** (Windows): load many WireGuard configs or a proxy list, each account in the pool gets its own exit, shared with no one, and changes it after the set number of days, as in Hivo WA and Hivo Max.
- **A shared proxy for all accounts** at the top, while a single account has its own or "No proxy" (iPhone).
- **A check on save**: Hivo Space opens both the Gem Space page and its message server through the proxy. It shows the response time or a clear reason for the error: wrong password, the proxy does not respond, it does not let you reach the Gem Space server.
- **Changing a proxy does not sign you out of the account**: the sign-in stays on the device. If a proxy dies, a "!" lights up on the account tile, and a hint offers to replace the proxy.
- Calls go directly: a regular proxy does not carry voice. Messages and everything else go through the proxy.

On Android there is one proxy for all accounts: SOCKS5 or HTTP, with a login and password or without. The system WebView does not allow a separate proxy for each account.

<p align="center"><img src="docs/screens/desktop-proxy.png" width="100%" alt="A new account with a proxy: the check says that the proxy opens the Gem Space page but does not let you reach its server, with an &quot;Add anyway&quot; button"></p>

### Notifications and counters

- **Notifications with the account name**: "Support · Irina", also from accounts that are not open right now. A tap opens the right account and chat. You can hide the message text in notifications (Windows, Android; on iPhone, as a banner while the app is open).
- **A total counter** of unread messages in the window title and the tray (Windows), in the notification shade (Android), on the "All chats" tile (iPhone).
- **"Personal messages only"** for one account or for all at once: the counter, the red dot, notifications and the feed come only from personal chats, without groups and channels.

### Working with clients

All of this is built right into the Gem Space menu: right-click on a chat (long press on a phone) or the "⋮" of an open chat. It is stored only on your side and does not reach Gem Space.

- **Statuses**: "Open", "Waiting for client", "Done" and your own, each with its own color. They show in the chat row, and you can filter the list by them.
- **Labels**: "Clients", "Awaiting payment" and any of your own, on the chats in "All chats", with a filter by labels.
- **Reminders**: in half an hour, in an hour, tomorrow at 9:00 or at a time you pick. At that time you get "Reminder · account" with the chat name and the note.
- **Notes** about the person you talk to: "wholesaler, 10% discount", "call after 15:00". List search looks in them too.
- **Reply templates**: the lightning button next to the message field inserts ready text, and `{name}` is replaced with the name from the chat. A template is only inserted, and you send it yourself.
- **Drafts** (Windows): a round button above all programs, shared by all accounts. A click opens notes and ready texts sorted by topic; point at a note to copy it, put it into the open chat, edit or delete it, and files can be kept there too. Drag the button and the window anywhere, press Esc to close, turn the button off in the settings. The drafts window speaks English and Russian: it takes the language Gem Space itself uses. The right-click menu of the button has "Show only in Hivo Space", which keeps the drafts off other programs. "Esc always closes drafts" works also while you type in a chat of Hivo Space. Right click a message in a chat and choose "В черновик" to keep its text, photo or file in the topic "From chats", marked with the account and the chat it came from. Right click a note and choose "Select" (or Ctrl+click) to mark several and give them one account, put them into the chat or delete them. Paste photos and files with Ctrl+V; those added together stay one note and open together in Gem Space's own sending window, up to 9 photos in one album.
- **Leave group, leave channel, delete chat** — in all groups, with confirmation. If you are the owner and the group has other members, Hivo Space deletes nothing and suggests handing over the rights first.

<p align="center"><img src="docs/screens/desktop-leave.png" width="100%" alt="Right-click on a group in the Gem Space list: the Hivo Space items &quot;Reply with a template&quot;, &quot;Status&quot;, &quot;Remind&quot;, &quot;Note…&quot; and a red &quot;Leave group&quot; at the end"></p>

### Auto-replies and auto-repeat

The same modules as in [Hivo WA](https://github.com/chvdbhcx-del/whatsaihelper) and [Hivo Max](https://github.com/chvdbhcx-del/maxpatcher), in the "Auto-replies" section (a button on the rail). Everything is off by default.

- **Auto-reply outside working hours**: at night a private message gets your ready text once, if you are away from the computer.
- **AI replies**: AI answers private messages from your knowledge base with your own key and hands difficult questions over to you.
- **Auto-repeat**: if a broadcast message got no reply, after the set time it goes to the chat once more — the same message or your reminder text. Once per chat.

They work from the page notifications while Hivo Space is running (on iPhone, while it is open).

### Broadcasts

- **A broadcast** of one text to selected chats of all accounts: by labels, by unread, or with checkmarks. `{name}` is replaced with the name from the chat.
- **A broadcast by phone number**: paste a list of numbers or a file, Hivo Space checks which of them have a Gem Space account and writes to those found. The check goes one number at a time with pauses and leaves nobody in the contacts; a number is never written to twice. Gem Space has a daily limit on new chats: once it is reached, that account's remaining numbers are skipped.
- **"Forward without name"** in the message menu, like "hide sender" in Telegram: the message goes to the selected chats of the account as a new message, without "Forwarded from". Up to 10 messages at once, photos and files without re-uploading.
- **It protects the account from a ban**: a random pause of 25–70 seconds (never less than 20), a 3–6 minute break after every 10 messages, no more than 30 per hour and 50 per day per account (up to 150). The limits are shared by broadcasts and forwarding. After a restriction from Gem Space or three errors in a row, sending stops. The progress and a "Stop" button are visible at the top.

**Risk:** the [Gem Space terms](https://gemspace.com/terms-of-use) (clause 6.3) forbid automatic messages and mass mailings, and an account may be blocked for them. Hivo Space warns you about this before the first broadcast. Write to people who expect your messages, and do not set short pauses.

### Conveniences

- **Backup**: accounts (names, colors, proxies, order), settings, labels, statuses, notes, reminders and templates go into one file and back, including between Windows, Android and iPhone. Account sign-ins do not go into the file.
- **"Sign-in report"** in settings: if signing in to an account fails, this file shows which step it stopped on. It holds only addresses, server responses and error codes, with no conversations and no passwords.
- **Animations**: Gem Space windows and menus open from the point of the tap, new messages and chats slide in, deleted ones fade out. With the system "reduce motion" setting on, there are none.
- **iPhone-style controls** (iPhone): bottom sheets close with a swipe down, a long press opens the menu, a swipe from the edge goes back, a banner swipes away upward.
- **Background work**: the close button minimizes to the tray (Windows), and the "Hivo Space is online" icon keeps the system from unloading the app (Android).
- **Automatic updates**: Windows verifies the installer signature with the Hivo Space key, Android installs the APK over the old one with the same signature, iPhone always opens the latest version. Accounts and sign-ins are kept during updates.

## Versions

### Windows

One window on Tauri 2: the Hivo rail on the left (Inbox, All chats, Broadcast, Auto-replies, accounts), "All chats" next to it, the open account on the right. Microphone and camera are set per account. Each account is its own copy of the Gem Space web version in WebView2 with its own profile. Accounts without a proxy share one browser (which takes 2.7 times less memory), and accounts with a proxy each get their own.

<p align="center"><img src="docs/screens/desktop-list.png" width="49%" alt="The List view: a wide column with account names, search, filters and groups"> <img src="docs/screens/desktop-grid.png" width="49%" alt="The Grid view: 34 accounts as photos in two columns"></p>

<p align="center"><img src="docs/screens/desktop-folders.png" width="100%" alt="Above the Gem Space chat list: the &quot;All&quot; and &quot;Personal&quot; tabs, &quot;Personal&quot; is open"></p>

<p align="center"><img src="docs/screens/grid-desktop-accounts.png" width="100%" alt="A new account with a proxy, the account menu, a notification with the account name, settings"></p>

### Android

An app written in Kotlin: a strip on top with Inbox, All chats, Broadcast, Auto-replies, then the accounts (each button can be hidden in settings). Each account has its own WebView profile. It works in the background, and notifications arrive from accounts that are not open as well.

<p align="center"><img src="docs/screens/grid-phone-android.png" width="100%" alt="Android: accounts on top, all chats, inbox, a new account, the account menu, notifications, settings, first launch"></p>

### iPhone

A web app on the Home Screen, without the App Store: [hovi-space.pages.dev](https://hovi-space.pages.dev/hovi/). It does the same as Windows and Android, plus a shared proxy for all accounts, and it is built for iPhone controls. Each account keeps its sign-in separately, right on the phone.

iOS limitations: in the background, Safari freezes web apps, and Gem Space has no web notifications. So notifications and counters work only while Hivo Space is open. You hear a call only while the app is on screen.

<p align="center"><img src="docs/screens/grid-phone-iphone.png" width="100%" alt="iPhone: accounts on top, all chats, the chat menu, inbox, the List view, the account menu, a broadcast, a proxy"></p>

## Limitations

Gem Space has no open client and no public API. So "All chats" knows only what the chat list on the page shows (usually a few dozen of the latest chats), and a broadcast works through the page itself, like a person. There is no search across the messages of all accounts, no ghost mode and no call log: they need access to the protocol, which Gem Space does not give. There are no delayed or scheduled recurring broadcasts. Clause 5.1 of the Gem Space terms forbids modifying its apps, so Hivo Space does not touch them.

## Privacy

- Hivo Space sends your data nowhere. Sign-ins, labels, notes and templates are stored only on your device.
- On Windows and Android, messages go directly between the Gem Space web version and the Gem Space servers. On iPhone, they pass through the Hivo Space server on Cloudflare ([web/worker.js](web/worker.js)): this is how the iPhone browser lets several accounts and proxies work. The server only passes requests on and stores nothing.
- Before the Gem Space page, Hivo Space adds a small script ([Windows](desktop/src/inject.js), [Android](android/app/src/main/assets/inject.js), [iPhone](web/hovi/inject.js)) and the shared scripts from [shared/](shared). They pass notifications to the system and the feed, read the chat list for "All chats" and add the Hivo Space items to the menu. They write and send only in a broadcast and a forward that you started yourself, and a template is only inserted into the field.
- Deleting an account in Hivo Space erases its data on the device. The Gem Space account itself stays, and you can sign in to it again.

## The Hivo family

All Hivo clients share one look: a honeycomb hexagon with the messenger’s symbol.

<table><tr>
<td align="center" width="25%"><a href="https://github.com/chvdbhcx-del/hivogram-builds"><img src="docs/brand/hivogram.png" width="72" alt="Hivogram"><br><b>Hivogram</b></a><br><sub>Telegram client</sub></td>
<td align="center" width="25%"><a href="#"><img src="docs/brand/hovi.png" width="72" alt="Hivo Space"><br><b>Hivo Space</b></a><br><sub>GemSpace client · <b>this one</b></sub></td>
<td align="center" width="25%"><a href="https://github.com/chvdbhcx-del/maxpatcher"><img src="docs/brand/hivomax.png" width="72" alt="Hivo Max"><br><b>Hivo Max</b></a><br><sub>Max client</sub></td>
<td align="center" width="25%"><a href="https://github.com/chvdbhcx-del/whatsaihelper"><img src="docs/brand/hivowa.png" width="72" alt="Hivo WA"><br><b>Hivo WA</b></a><br><sub>WhatsApp client</sub></td>
</tr></table>

## License

MIT. Gem Space is a trademark of its owners, and Hivo Space is not affiliated with them.
