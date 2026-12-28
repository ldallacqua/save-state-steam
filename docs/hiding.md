# How hiding games works

[Português](hiding.pt-BR.md)

For people who connected a Save State account. Without one, see [Without Save State](#without-save-state).

## At a glance

**Private means "I don't want others to see this". Archived means "I don't want this in my library anymore".**

| | Private or adult | Archived |
| --- | --- | --- |
| Out of the Library | Only while you are hiding | Always |
| Panic button and Ctrl+Shift+A | Hide and show them | Change nothing |
| In Steam's **Hidden** | Only while you are hiding, and only with **Hide on other devices** on | Always |
| How it comes back | Show the games | Take it out of the archive on Save State |

A game that is both follows the archived rule: it is always in Hidden.

## Why is this game in Hidden?

Stop at the first "yes".

| | Is the game… | Then | It leaves when you… |
| --- | --- | --- | --- |
| 1 | archived on Save State? | That is why | take it out of the archive on Save State |
| 2 | adult or private, with games being hidden now and **Hide on other devices** on? | The extension put it there | show the games |
| 3 | neither? | You hid it by hand | take it out of Hidden in Steam |

## What you do, and what happens

What happens on one side happens on the other.

| You do this | In Steam | On Save State |
| --- | --- | --- |
| Press the panic button, or turn **Hide private games** on in either place | Private and adult games disappear | They disappear too, everywhere you are signed in |
| Press Ctrl+Shift+A, or turn the setting off in either place | They come back. Archived games don't | They come back too |
| Mark a game as private in Steam | It disappears while you are hiding | It becomes private: others stop seeing it |
| Unmark that game in Steam | It comes back, unless it is adult | It becomes public, if Steam made it private |
| Make a game private on Save State | It disappears while you are hiding | It is private, and only Save State makes it public |
| Make a game public on Save State | It is no longer hidden | It is public |
| Archive a game on Save State | It goes to Hidden | It is archived |
| Take a game out of the archive on Save State | It leaves Hidden | It is back in the library |
| Use **Hide this game** in Steam | It goes to Hidden | It is archived |
| Take an archived game out of Hidden in Steam | It goes back to Hidden by itself | It stays archived |

The extension checks what changed on Save State at most once a minute, while Steam is in view. **Sync now** does it at once. Showing games from Steam reaches the site on your next visit.

## Cases that confuse

- **An adult game you hide becomes private on Save State.** Hiding says you don't want it seen, and that includes people who visit your page.
- **An adult game can stay in view.** If hiding made it private and you made it public on Save State, it is no longer hidden in Steam either.
- **A demo, or a game that is not on Save State, is hidden just the same.** The extension keeps a note, and if you add the game one day it comes in private or archived.
- **An adult or private game you had hidden by hand before connecting is not archived.** It becomes private, since that is the likelier reason. After connecting, **Hide this game** on that PC archives any game that is on Save State.
- **A PC that was offline doesn't show what you hid later.** If its "show" arrives late, the newer "hide" stands, and the setting says so.
- **Hide when Steam starts holds on that PC only.** It doesn't change the account or put anything in Hidden.
- **In the Store, only adult games disappear.** Private and archived games are about your library.
- **No screen says that games are hidden.** Only the setting explains what it does.

## Why it works this way

| Decision | Reason |
| --- | --- |
| Archived games go to Hidden | Steam has no archive. Hidden is the only way to take a game out of the Library on every device. |
| Only Save State takes a game out of the archive | If showing games, or a click in Steam, took them out of Hidden, archived games would come back without being asked to. |
| Hiding and showing hold everywhere | A state for each device left the question "where did I hide it?". Now there is one answer. |
| Between a late "show" and a newer "hide", hiding wins | Showing by mistake what someone hid is the worst error possible here. |
| Steam makes public only what Steam made private | What you made private on Save State was your choice there. |
| Nothing on screen says games are hidden | Someone using your PC shouldn't even know there is something to look for. |
| Everything is written down in the account | It is how we know what to bring back. |

## What is written down

| Note | What for |
| --- | --- |
| Whether games are hidden, and when they were last hidden | One state for every place |
| Whether you or Steam made each game private | Unmarking in Steam undoes only what Steam did |
| What the extension put in Hidden, and whether for being private or archived | Showing games takes out the private ones and leaves the archived. Any connected PC takes out what another put in |

A game you hid by hand is never listed as one the extension put there for being private, so showing games leaves it alone.

## Without Save State

The panic button, the shortcut and the settings work the same, on that PC only. There is no archive: what you hide by hand in Steam stays hidden, and the extension leaves it alone. With **Hide on other devices** on, only the PC that put a game in Hidden takes it out.

How the code does it: [Architecture](architecture.md#hide-on-other-devices).
