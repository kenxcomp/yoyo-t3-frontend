# Yoyo in T3 Code

Yoyo collects what your projects need from you and shows it on one page inside T3 Code. It needs the T3 Code desktop app 0.1.17 or newer on macOS, and this repository as your [custom frontend](./custom-frontends.md).

Two programs run beside T3 Code on your Mac. The **bridge** belongs to Yoyo and reads its records. The **companion** belongs to this frontend. It starts when you log in and connects the page to the bridge.

## Set it up

1. Follow the [development guide](../operations/00_development.md) to set up Vite+, then build from the root of your checkout.

   ```sh
   vp i
   (cd apps/web && APP_VERSION=0.1.17 vp build)
   (cd apps/yoyo-companion && vp pack)
   ```

   Set `APP_VERSION` to the version of your desktop app.

2. In the desktop app, open **View → Use Custom Frontend…**, choose the full path of `apps/web/dist`, then **Trust and Use**. Choose the folder, not a development server URL. The companion can't work with a development server.

3. Install the companion with the path of the `t3-native-bridge.py` script in your Yoyo installation.

   ```sh
   node apps/yoyo-companion/dist/companion.mjs install --bridge /path/to/t3-native-bridge.py
   ```

   Add `--t3-home PATH` if your T3 Code data is not in `~/.t3`, and `--python PATH` to choose another Python.

4. Choose **Yoyo** at the bottom of the sidebar, or **Open Yoyo** in the command palette.

Run `install` again after you update this frontend, move Yoyo or update Node.

## Approve a window

The first time a window opens Yoyo, macOS asks whether to allow it. The dialog and the page show the same code. Choose **Allow** only if you just opened Yoyo and both codes match. The code tells you that the request comes from the window in front of you and not from another program.

An approval lasts until the window reloads or closes. You also need a new one after the companion restarts. If you refuse or miss the dialog, nothing asks again until you choose **Ask again**.

## Turn on the hub

**Turn on the hub** opens a new conversation with the text already in the message box. Nothing happens until you send it.

## Answer what needs you

The hub shows one open question at a time, with the others listed below it. Pick an answer or write your own, then choose **Reply**. If the project recommends an answer, it is already selected, but nothing is sent before you reply.

Your answer goes to the hub's conversation as a normal message. The page then waits until the hub has recorded it. If that doesn't happen, the page says so and lets you open the conversation or answer again. It never sends an answer twice by itself.

Some steps can't be undone from here, such as a merge. Yoyo then shows your answer once more and sends it only after you choose **Confirm**. You can't confirm while the hub is working on something else.

Some questions can only be answered in their own conversation, for example when you have to compare images. **Open conversation** takes you there.

## Start something new

Choose **New request** and say in a sentence what you want. The hub finds the project for it. If it needs to know more, such as which project or branch to use, the request appears under **Open requests** with the choices.

## Follow your projects

**Groups** shows how far each task is, from the plan to the delivery. A task that needs your decision comes first and leads you to the place where you can answer. Open any task to see its steps, its pull request and its conversation.

If some records can't be read, the page names the project. The rest of the list is still correct.

## Wrap up finished tasks

Finished tasks leave temporary folders and branches behind. Choose the row with the finished tasks to remove them together. Yoyo checks each task first and leaves out those whose work isn't in the target branch yet.

Look at **See what is removed** before you start, and check the tasks that name uncommitted files. The numbers are an upper limit, because every task is checked again and anything uncertain is kept. Two things are not listed: files that Git ignores, and branches that a folder used earlier but no longer has checked out.

The cleanup continues if you leave the page.

## Choose the colors

The **Appearance** button at the top right of the page sets the colors of the whole T3 Code window. Choose light, dark or your system's setting, and one of six Yoyo themes for each.

These are T3 Code's own [appearance settings](./appearance.md), so every other theme, also your own, is in **Settings → Appearance**. If you restore the bundled frontend, T3 Code shows its standard colors in place of a Yoyo theme until you return.

## If the connection is lost

Running tasks continue, and you can still answer questions in their conversations. The page tries again every 30 seconds while it is open. **Show details** names the reason. If the companion is not running, install it again as above.

## Check, disconnect or remove

| Command                                                  | What it does                                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `node apps/yoyo-companion/dist/companion.mjs status`     | Shows whether the companion is running and whether it finds the bridge and the frontend folder |
| `node apps/yoyo-companion/dist/companion.mjs disconnect` | Ends the approval of every window                                                              |
| `node apps/yoyo-companion/dist/companion.mjs uninstall`  | Stops the companion and removes every file that it installed                                   |

To go back to the normal T3 Code interface, choose **View → Restore Bundled Frontend**. This does not remove the companion, so run `uninstall` too if you no longer need it. Your Yoyo records stay.
