# The Modal environment

A Modal environment is a Modal account you already have. Each command gets a sandbox, made from an image you
name, inside a Modal App this product creates on first use. Nothing is installed on your own machines, and
nothing is installed in your Modal workspace beyond the App and the sandboxes themselves.

Everything below is the whole of what the product needs from Modal. There is no second page.

## 1. What to do in the morning

1. Make a token. Either `modal token new` from a terminal that has the Modal CLI, or the dashboard's
   **Settings → API tokens → New token**. Both give you two halves: a **token id** (it begins `ak-`) and a
   **token secret** (it begins `as-`).
2. In this product, open **Environments → New → Sandbox → Modal**.
3. Paste the token id into **Token ID** and the token secret into **Token secret**. You can instead pick a key
   the vault already holds, if someone put one there earlier.
4. Leave **App name** (`hindsight-os`) and **Image** (`node:24`) as they are unless you have a reason.
5. Press **Probe**, and read the sentence it gives back.

A pasted value is written to this company's vault under `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` — keys
derived from the provider and the field, never typed by you — and is never shown again, by this page or by any
endpoint. What the environment stores is the key, not the value. Rotate a token by pasting a new one; nothing
else has to change.

The probe makes a sandbox, has it print one word, and terminates it. It costs one sandbox start. If the token
pair is wrong, or the App cannot be made, or the image cannot be pulled, the probe says so in Modal's own
words under **What the provider said**, verbatim and unparsed.

## 2. The image

The default is `node:24`. Whatever you choose needs, on its `PATH`:

- `sh` — every command is handed to `sh -c` as one self-contained script
- whatever the command itself needs

**No login profile is sourced.** The script does not read `/etc/profile`, `~/.profile`, `~/.bash_profile`,
`~/.bashrc` or `~/.zprofile` before your command. An image is expected to ship a `PATH` that already works; a
runtime that repairs someone else's environment hides the fact that it was wrong. If something is not found,
the fix is in the image.

The working directory is `/workspace` by default and is set on the sandbox itself, so your command starts
there without anything being created first.

## 3. Every command starts its own sandbox, and nothing is left running

This is the one design decision on this page worth reading twice.

Modal sandboxes can outlive a single command, and a product that kept one between commands would save the
start-up each time. This one does not keep them. The Modal Node SDK at `0.11.1` gives no way to ask whether a
sandbox is still alive: the only handle it offers, `client.sandboxes.fromId(id)`, builds a local object and
makes no call to Modal at all. A kept sandbox that had hit its lifetime, or that someone terminated in the
dashboard, would be picked up again as a handle to nothing — and every command after that would fail, with
nothing in the product able to notice or recover.

So the product does not claim a capability it cannot keep. The environment page shows **reusable leases** as
unsupported for Modal, which is the truth and not a limitation of the page.

**What it costs**: one sandbox start per command, which on Modal is seconds rather than minutes.
**What you get back**: nothing is left billing between commands, and there is no state to go stale. When the
workspace model arrives — the thing that makes a kept sandbox worth having — the question gets asked again,
with the API needed to answer it honestly.

Two numbers bound a sandbox either way. **Sandbox lifetime** (one hour by default, at most a full day) is how
long Modal will keep it before reclaiming it itself, and **Default command ceiling** (five minutes) is what one
command gets when the caller names nothing. Both are whole numbers of milliseconds in multiples of 1000,
because Modal counts in whole seconds; a ceiling of 1500 ms is sent as 2000 ms rather than cut short.

## 4. What this environment does not contain

Read this before deciding that a Modal environment is a boundary.

- **No egress control.** This page offers no `blockNetwork` toggle and no CIDR allowlist, although Modal has
  both. They are controls over a boundary this product has not built yet: nothing inside the sandbox calls back
  into this product, so there is no traffic to allow and no address worth naming — and the probe makes no
  outbound call, so it would answer green with a setting that killed every later command. The sandbox's network
  is Modal's default and your account's business. Egress controls arrive with the in-sandbox bridge.
- **No persistent workspace.** Each command gets its own sandbox, so nothing written during one is there for
  the next.
- **No custom image templates, no interactive setup, no login terminal.** The provider declares all three as
  unsupported, so the operator's surface does not offer a button for them.
- **No coding CLI.** Nothing in this release puts `claude` or `codex` on the `PATH` of a sandbox, which is why
  those two harnesses declare `local` only and the environment selector will not offer them a Modal
  environment. A `process` harness runs here today; the rest arrive with the agent-runtime images.

**Isolating a sandbox from the rest of your account is Modal's model and your account settings, and nothing
here verifies it.** A control that looks like a boundary and is not one is worse than no control, which is why
there are no fields here pretending otherwise.

## 5. Finding what this product made

Every sandbox is tagged, so the dashboard and the CLI can always show you which are this product's:

| tag | value |
|---|---|
| `hindsight-os-company` | the company's id |
| `hindsight-os-environment` | the environment's id |
| `hindsight-os-run` | the run's id, when there is one |

Tags are set on the create call itself, so there is no window in which an untagged sandbox exists.

A sandbox is terminated when the work that made it finishes. If the server is restarted mid-command, the lease
row survives and a sweep retries the teardown; a teardown Modal keeps refusing ends up on the environment page
with Modal's own words on it, and the sandbox lifetime above is the last backstop.
