# Yoyo in T3 Code

Yoyo collects what your projects need from you and shows it on one page inside T3 Code. It needs the T3 Code desktop app 0.1.18 on macOS, and this frontend as your [custom frontend](./custom-frontends.md).

A small helper runs beside T3 Code on your Mac. It starts when you log in and connects the page to Yoyo's records.

## Set it up

You need Git, Python 3.9 or newer, and Node: 22.16 or newer in version 22, 23.11 or newer in version 23, or 24.10 and later. The setup checks this first and tells you what is missing.

1. Install the Yoyo frontend from [t3extensions.com](https://t3extensions.com), which puts it into `~/.t3-extensions/active`. Or unpack its archive from [Releases](https://github.com/kenxcomp/yoyo-t3-frontend/releases) into a new folder that you keep.

2. In the desktop app, open **View → Use Custom Frontend…**, choose that folder, then **Trust and Use**.

3. Choose **Yoyo** at the bottom of the sidebar, or **Open Yoyo** in the command palette. Copy the command that the page shows and run it once in the Terminal app. It looks like this.

   ```sh
   sh ~/.t3-extensions/active/yoyo-package/setup install --t3-home ~/.t3
   ```

The page connects by itself. If the setup says that skills changed, restart your agent sessions in T3 Code so that your agents find them.

`--t3-home` names the folder of your T3 Code data. Without it, the setup keeps the folder of the last run, or uses `T3CODE_HOME` or `~/.t3`. Add `--python PATH` to choose another Python.

### If you already use Yoyo

The setup finds a Yoyo that you installed yourself in `~/.agents/skills` or `~/.claude/skills`. It uses that one, changes nothing in it and adds no skills. You keep updating it the way you installed it.

If your Yoyo is too old for this frontend, the setup stops, says so and changes nothing. Update your Yoyo first.

A Yoyo that you installed for one project only can't be found. Install it for your whole account before you run the setup, or you get a second one beside it.

### If you set up an earlier version by hand

Run the same command. It replaces the old helper and keeps your settings and records.

## Update

Update the frontend the way you installed it. If you use an archive, unpack it into a new folder and choose that one in T3 Code. Then run the command for that folder again. It also updates the helper and the skills that it installed.

The page shows the command only if the installed helper no longer fits. Finished and running work is kept, and agents that are already running continue with the version that they started with.

Each release is made for one version of T3 Code. If T3 Code updates first, choose **View → Restore Bundled Frontend** until a matching release is out.

## Approve a window

The first time a window opens Yoyo, macOS asks whether to allow it. The dialog and the page show the same code. Choose **Allow** only if you just opened Yoyo and both codes match. The code tells you that the request comes from the window in front of you and not from another program.

An approval lasts until the window reloads or closes. You also need a new one after the helper restarts. If you refuse or miss the dialog, nothing asks again until you choose **Ask again**.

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

## Choose a conversation

**Review**, **Retry** and **Models** are about one project and one conversation at a time. Its name is above the title. Choose it to switch to another one, or to look at a project without a conversation. You can read review and models that way, choose the design method and delete a preset. Every other change needs a conversation.

Some conversations only schedule work in the background. Their settings and reviews belong to the main conversation, and the page leads you there.

## Look through what was decided for you

When autonomous mode works alone, it decides some things in your place. **Review** shows these decisions by category. Open one to see what it chose, what else was possible, and why.

If you agree with a category, mark it as seen and go on to the next. If you don't agree with a decision, copy its correction prompt and paste it into the conversation. Yoyo doesn't change anything by itself.

If you trust the recommended way for a category, turn on **Don't ask again**. It is then used and recorded without a question, for this project or for all of them. **No longer asked** lists these categories and lets you go back to being asked. Merging, deleting and releasing always ask you first.

## Try again with several models

If you don't like a result, go to **Retry**, choose the round where it went wrong, and let up to 12 models do it again. Each one works in its own copy, so your code stays as it is until you adopt a result.

What comes back depends on whether you saved the moment:

- **A round that you didn't save** repeats its request on the code **as it is now**. Changes that came after that round are still in it.
- **A saved moment** brings its code back. Save the newest round before a risky step, because the code of an older round can't be saved any more.

In both cases the new conversations start with a summary of the old one, not with all of it. Images and files from the request are not taken along.

If you want to judge the results without knowing who made them, hide the models before you start. They are revealed after you decide. The list of conversations in T3 Code still shows their names, so don't look there first.

When the results are ready, compare their changes and adopt one. Yoyo shows how many files it merges and where, and asks once more. Changes that you haven't committed stay. If the result doesn't fit, nothing is changed. You can also choose none, and your code stays as it was.

## Choose who does which step

**Models** sets which model plans, builds, tests and reviews. A setting applies to all projects, one project, one project group or a single task. The narrower one wins, and everything it doesn't set comes from the wider ones. Choose where it should apply first, then open a step and pick its model.

Changes wait until you choose **Save**, and the next batch of tasks uses them. Tasks that are already running keep their models. You can go to another page and come back before you save, but closing or reloading the window drops the changes.

If you switch between the same choices often, save them as a preset. Applying a preset also waits for **Save**.

For interface designs you can let two models compete, or use a tool outside of T3 Code. You then get a prompt to take there, and continue with the finished design.

## Choose the colors

The **Appearance** button at the top right of the page sets the colors of the whole T3 Code window. Choose light, dark or your system's setting, and one of six Yoyo themes for each.

These are T3 Code's own [appearance settings](./appearance.md), so every other theme, also your own, is in **Settings → Appearance**. If you restore the bundled frontend, T3 Code shows its standard colors in place of a Yoyo theme until you return.

## If the connection is lost

Running tasks continue, and you can still answer questions in their conversations. The page tries again every 30 seconds while it is open. **Show details** names the reason. If the helper is not running, the details show the command that starts it.

## Check, disconnect or remove

These commands work without the frontend folder.

| Command                                               | What it does                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------- |
| `sh ~/.local/share/yoyo-t3-frontend/setup status`     | Shows what is installed, which Yoyo is used and what is missing  |
| `sh ~/.local/share/yoyo-t3-frontend/setup disconnect` | Ends the approval of every window                                |
| `sh ~/.local/share/yoyo-t3-frontend/setup uninstall`  | Stops the helper and removes everything that the setup installed |

Finish running Yoyo work before you uninstall, because the scripts that it uses are removed too. If you added Yoyo hooks to an agent, remove them first. The setup stops while an agent still uses them, but it can't see hooks inside a single project.

Your Yoyo records and settings stay, and so does a Yoyo that you installed yourself. To go back to the normal T3 Code interface, choose **View → Restore Bundled Frontend** after the uninstall, then delete the folder of the frontend.

## Build it yourself

Follow the [development guide](../operations/00_development.md) to set up Vite+, commit your changes, then build the package from the root of your checkout. Set the version to the one of your desktop app.

```sh
vp i
vp run yoyo:package --app-version 0.1.18
```

Build without a `.env` file in the checkout if you give the archive to others, because the T3 Connect settings in it become part of the page. The archive is in `release/`. Unpack it into a folder and continue as above. A plain build of `apps/web` has the page but not the setup. Use a folder, not a development server URL, because the helper can't work with a development server.
