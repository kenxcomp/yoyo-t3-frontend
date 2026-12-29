# Yoyo companion

The Yoyo page is part of this fork's custom frontend. Its data comes from the Yoyo bridge, a local
Python service with its own fixed contract. The companion
([`apps/yoyo-companion`](../../apps/yoyo-companion)) stands between them.

## Why a companion

The bridge gives its address and bearer to whoever can read a private folder, and leases through a
Unix socket. A renderer can do neither, and the installed desktop app and server have no method for
it. A custom frontend can't change them. So a process of the same macOS user reads the folder,
starts the bridge and hands one window its own credentials.

## Trust model

- **All windows and other content share the origin `t3code://app`.** An origin check therefore
  keeps web pages out, but it does not tell windows apart. Each renderer has its own key and its own
  approval by the user, and credentials are encrypted for that key.
- **The page trusts the companion through the frontend folder.** The companion writes its port and
  public key beside `index.html`, and the page pins that key. Whoever can write there can already
  replace the page's code, so the file adds no trust. The marker `yoyo-frontend.json` in the build
  proves that the folder is ours to write into. A development server has no such folder and is not
  supported.
- **Malware of the same macOS user is out of scope.** It can read the bridge's folder directly.

## Why keys live only in memory

Neither side stores a private key, so no secret waits on disk and nothing can be copied from one
window's storage into another. The price is a new approval after a reload or a restart of the
companion. A restart of the bridge needs none, because the pairing belongs to the companion.

The direction is fixed: the page learns the companion's key from the folder, and the companion
learns the page's key only through an approved socket. The confirmation code covers both keys and
values that the renderer sees only after it has committed to its keys. A renderer can't search for a
key that gives a wanted code.

## Why the companion's ticks drive lease and hello

Chromium slows the timers of hidden windows, but not socket messages. If the page kept its lease with
its own timer, a covered window would lose it. So the companion sends a signed tick, and the page's
answer renews the lease and sends the hello. A frozen or closed page can't answer, and its lease ends
by itself. A lease must never be renewed without that answer: it is the only proof that a window is
still there.

## Why no dialog without a click

Reconnecting is automatic, asking the user is not. Only the first start of a session and **Ask
again** may open the native dialog. Otherwise a companion that crashes in a loop would train the user
to approve without looking. After a refusal, a timeout or a new companion key the page waits.
