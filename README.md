# Yoyo

**An unofficial frontend for T3 Code.** English · [简体中文](./README_CN.md)

Yoyo is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. It is an unofficial fork based on the T3 Code source code.

When coding agents work on several projects at once, their questions are spread over many conversations. Yoyo adds one page to the T3 Code desktop app that collects what needs you and shows how far everything else is.

![The hub shows one question of a project with three possible answers, one of them recommended](./docs/user/images/yoyo/hub.webp)

## What it adds

- **Hub.** The open questions of all your projects, one at a time. Pick an answer or write your own.
- **Groups.** How far each task is, from the plan to the delivery. Tasks that need you come first.
- **Review.** What was decided for you while you were away, and why.
- **Retry.** Let several models do a round again, compare the results and adopt one.
- **Models.** Which model plans, builds, tests and reviews.
- **Six themes**, each in light and dark.

Everything else works as in T3 Code. Yoyo replaces only the interface of the desktop app, and you can switch back at any time.

## Requirements

- macOS
- T3 Code desktop app 0.1.18
- Node <!-- yoyo-bundle:node-range -->22.16 or newer in version 22, 23.11 or newer in version 23, or 24.10 and later<!-- /yoyo-bundle:node-range -->
- Python 3.9 or newer
- Git

## Install

1. Get the frontend.

   <!-- yoyo-bundle:directory-install -->

   Download the archive from [Releases](https://github.com/kenxcomp/yoyo-t3-frontend/releases) and unpack it to a folder that you keep.

   <!-- /yoyo-bundle:directory-install -->

2. In T3 Code, choose **View → Use Custom Frontend…**, select the folder that contains `index.html`, then choose **Trust and Use**.

3. Choose **Yoyo** at the bottom of the sidebar. The page shows a command. Copy it and run it once in a terminal. If the frontend is in the standard folder of t3extensions, it is this one:

   <!-- yoyo-bundle:install-command -->

   ```sh
   sh ~/.t3-extensions/active/yoyo-package/setup install
   ```

   <!-- /yoyo-bundle:install-command -->

   It installs a small helper and, if you don't have them yet, the Yoyo skills for your agents. It downloads nothing.

4. Go back to the page. macOS asks whether this window may use Yoyo. Choose **Allow** if the dialog and the page show the same code.

The [Yoyo guide](./docs/user/yoyo.md) explains each part of the page.

## Update

Get the new version the same way as the first one, then run the command from the page again:

<!-- yoyo-bundle:update-command -->

```sh
sh ~/.t3-extensions/active/yoyo-package/setup install
```

<!-- /yoyo-bundle:update-command -->

Each release is made for one version of T3 Code. If T3 Code updates first, switch back with **View → Restore Bundled Frontend** until a matching release is out.

## Remove

<!-- yoyo-bundle:restore-order -->

1. Remove the helper and the skills that Yoyo installed:

   <!-- yoyo-bundle:uninstall-command -->

   ```sh
   sh ~/.local/share/yoyo-t3-frontend/setup uninstall
   ```

   <!-- /yoyo-bundle:uninstall-command -->

2. In T3 Code, choose **View → Restore Bundled Frontend**.
3. Delete the folder of the frontend.

<!-- /yoyo-bundle:restore-order -->

Your Yoyo records and settings stay in `~/.config/t3-workflow`.

## What it can access

**Install it only if you trust this repository.** Like every custom frontend, Yoyo runs with the permissions of the T3 Code window. It can read your conversations, reach your connected machines and run commands.

- **The helper** runs on your Mac under your account and starts when you log in. It connects the page to your Yoyo records and accepts connections only from this Mac.
- **macOS asks for each window**, because another program could pretend to be the page. The code proves that the request comes from the window in front of you. The keys are kept only in memory, so a reloaded window asks again.
- **T3 Code's own usage data** is separate. See [product usage data](./docs/user/telemetry.md) for what it contains and how to turn it off.

## More pictures

![The groups page shows a task that waits for a decision, two tasks in progress and three finished tasks](./docs/user/images/yoyo/groups.webp)

![The retry page shows the results of three models, with the first one selected](./docs/user/images/yoyo/retry.webp)

## Problems and questions

Report problems in the [issues of this repository](https://github.com/kenxcomp/yoyo-t3-frontend/issues), not to the makers of T3 Code. If the window stays blank or shows an error, choose **View → Restore Bundled Frontend**. That menu belongs to the desktop app and always works.

For T3 Code itself, see its [documentation](./docs/README.md). To build this frontend from source, see [custom frontends](./docs/user/custom-frontends.md).

## License and credits

Yoyo is made from the source code of [T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools, Inc. Both the original and the changes are under the [MIT License](./LICENSE), and [NOTICE.md](./NOTICE.md) says what comes from where.

The license covers the source code only. T3 Code, its name, logos and icons belong to T3 Tools, Inc., see [TRADEMARK.md](./TRADEMARK.md).
