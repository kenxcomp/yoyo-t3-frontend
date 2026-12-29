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
- **The installed app hides that origin.** It removes `Origin` from requests of its main frame, so the
  page sends everything to the companion and the bridge through a hidden frame of its own. The
  development app keeps the header, so a change here needs a check in an installed one.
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

## Why a message is sent at most once

An answer in the hub is an ordinary message in a conversation, and an agent acts on it. A second copy
can approve something twice, so no state of the page may lead to one by itself. Two things hold this
together, and neither is enough alone:

- **A derived identity.** The command ID is a hash of what the message is about and the number of the
  attempt. T3 takes a command ID once, so two windows, or a window before and after a reload, can
  only repeat the same command. This also covers the moment in which one window does not yet see what
  another one has written to `localStorage`.
- **A stored row for each attempt**, reserved under a Web Lock before the send. It says which attempt
  is the last one, in which conversation, and whether it has ended. Without it, a second window or a
  reload could count a new attempt. If it can't be written or read, nothing is sent. It holds no text,
  because `localStorage` is shared by all content of `t3code://app`.

A new attempt needs proof that the last one has ended, and then a click. A timeout proves nothing. An
unknown outcome therefore stays unknown until the conversation or the bridge shows more, and **Check
again** repeats the same identity instead of making a new one.

- **The send is always queued.** `auto` steers into running work, and the hub and a lead refuse a
  message that changes their current work.
- **T3's automatic resend stays off.** After a reconnect it would send without a new look at the
  conversation, which can wait for the user or have stopped messages in its queue by then.
- **Another thread or epoch of the hub ends an attempt, another lead does not.** The hub refuses the
  messages for an older epoch. An old lead can have passed the cleanup on before it changed.

## Why one confirmation covers several cleanups

The user confirms a list of tasks once, but the bridge's confirmation belongs to one task and expires
after a minute. So the page keeps what it has shown and asks for each preview again just before that
task is sent. Only an equal preview goes on. A difference stops that task alone, and its lead checks
the same digest once more before it removes anything. The ID of an earlier preview is never used.

## Why a direct write is repeated and never made again

Reviews, retries and models are changed through the bridge itself, without a message to a
conversation. An answer can be lost there too: a timeout or a closed connection says nothing about
whether the change was made. The bridge keeps a record of each operation under its ID, so the page
sends **the same ID with the same body** and gets the first result instead of a second change. A new
ID would be a new change, for example a second retry session with its own worktrees. So nothing but a
new click makes one.

- **The operation belongs to the bridge instance that it was made for.** After a restart of the bridge
  the page only reads the record. "No record" is an answer there, because no request of the page can
  still reach the old instance.
- **On the same instance "no record" is not proof at once.** The request can still be on its way, so it
  counts only when the time limit of the last request is over.
- **A refusal of a repeat can be about the repeat alone.** The bridge refuses an old ID before it looks
  at the records. Then the record decides, and not the refusal.
- **An outcome that nobody knows keeps the module locked** until the user looks again. Another write on
  top of it could undo a change that the page can't show yet.
- **A write goes to the target whose data was on the screen at the click**, and not to the one that is
  selected when it is sent.

A retry plan also has a row in `localStorage`, for the same reason as a message: a reload or a second
window must find the open plan instead of making another one. It is a store of its own, because its row
is about an operation of the bridge and not about a message in T3. A window that finds a row only asks
for the record. A window whose own row is gone must not send again either, but its operation is still
its own, so it asks for that record too and shows how it has ended.

## Why the retry page reads directly before it writes

The revision of the retry data covers the whole store, and a running candidate changes it every few
seconds. With the revision on the screen nearly every click during a retry would be refused. So the
page reads again, compares only **the part that the click is about**, and sends the new revision.
Leaving out the comparison would be wrong: the new revision alone would approve a change that the user
has never seen. Review and models keep the revision on the screen, because they change only when
somebody saves.

A plan, a saved moment and an adoption also use the code of a checkout, so that one must be the folder
where the conversation works now. The bridge learns of a move later than T3, and until then it lists
the old folder. A timer proves nothing, because one slow registration can take longer than any wait, so
the companion passes on the bridge's word that it has registered the new folder. **That word alone is
not enough either:** another window can register an older folder right after it, and then the bridge
lists the conversation there. The page has only a path and the bridge lists only names, and a link or
a subfolder has other names than its checkout. The companion runs on the same Mac, so it says which
checkout the folder really is. Without exactly one listed checkout with these names, and the
conversation in it, the page refuses. So it always refuses two checkouts with equal names. Their
branches or projects would tell them apart most of the time, but both can move from one to the other.

The message that starts a retry goes to a conversation, and that one can have moved to another folder
since the plan. Its candidates were made for the code of the first folder. So the folder is compared
before each send, as a digest, because the path would be readable by all content of `t3code://app`.

## Why the page says what a retry brings back

T3 keeps the request of each round, but not the code from before it. **An unsaved round therefore
repeats its request on the code as it is now. Only a saved moment brings its code back.** Both look
like "try this round again", and the difference is only visible when the results are there. So the page
names it before the start. A moment can only be saved for the newest finished round for the same reason:
a later one has already changed the code.
