# How hiding games works

[Português](hiding.pt-BR.md)

**Hide** sends every adult game, and every game you marked private in Steam, to your account's **Hidden** collection. **Show** takes them all out, except the ones in your **Ignored** collection.

| The game is | Hide | Show |
| --- | --- | --- |
| Adult, by Steam's own content marks | Goes to Hidden | Comes back |
| Private (**Manage → Mark as Private** in Steam) | Goes to Hidden | Comes back |
| Adult or private, **and in Ignored** | Goes to Hidden | **Stays in Hidden** |
| Anything else | Nothing happens | Nothing happens |

## Hide and show

- **Hide:** the panic button (the crossed-out eye at the top of the Library), or **Hide private games** in the extension settings.
- **Show:** **Ctrl+Shift+A** in the Library or the Store, or turn the setting off.

On this PC the games disappear at once, before Steam updates Hidden. Adult games also leave the Store, the wishlist and the bell's sale notices, on PCs with the extension. Private games you own don't.

## Games that never come back on their own

Steam doesn't record why a game is in Hidden. If you hide an adult demo by hand because you're done with it, the extension can't tell it from a game it put there, and Show would bring it back.

So the choice is yours to write down, in a place Steam already saves:

1. In Steam, create a collection named **Ignored**. Capital letters don't matter.
2. Add the games that should stay in Hidden.

The extension never takes those games out. To get one back, open **View → Hidden Games** in Steam and remove it from Hidden yourself. If the game is adult or private, also take it out of Ignored, or the next Hide keeps it there again.

Ignored alone doesn't hide a game. An ordinary game in Ignored goes to Hidden only if you hide it.

## Two PCs, or a PC and a handheld

There is no server and nothing to connect. Hidden, Ignored, the private marks and the adult marks all live in your Steam account, so each PC reads the same answer.

- Hide or show on one PC, and the others with the extension follow in moments, or the next time Steam opens there.
- Devices without the extension only see Hidden. The games leave their Library too, but not their Store.
- A PC recognizes the change when more than half of those games enter or leave Hidden. Changing half of them or fewer by hand doesn't flip the rest.

Use the same version on every PC. Version 0.4 keeps its own list and doesn't know about Ignored.

## Questions

**An adult game didn't go to Hidden.** Steam doesn't mark it as adult. Mark it private in Steam: right-click it, then **Manage → Mark as Private**.

**I unmarked a private game.** It comes out of Hidden by itself while games are hidden, unless it's adult or in Ignored.

**I took a game out of Hidden by hand, and it went back.** While games are hidden, every adult and private game belongs there. Show the games, or unmark it.

**Does Hide when Steam starts reach my other devices?** Yes. It hides every time Steam opens on that PC, even if another one had shown the games.

**I want to uninstall the extension.** Show the games first. Otherwise they stay in Hidden, and you take them out in Steam.

**Are non-Steam games covered?** Usually not. The extension covers only what Steam marks as adult or private.

## Why it works this way

- **Hidden is the only thing that reaches every device.** A filter in the extension stops at the PC it runs on.
- **No server.** Everything needed is already in the Steam account. An earlier version synced with Save State, and two services with different ideas of private, archived and hidden needed too many rules.
- **Ignored instead of a list of our own.** A list on one PC is missing on the other, and it can be lost. A collection syncs, and you can see and edit it in Steam.

For the code, read [Architecture](architecture.md#hidden-collection).
