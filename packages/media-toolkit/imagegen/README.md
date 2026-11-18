# imagegen

Generates a raster image with GPT Luna (gpt-6-luna, through the Codex CLI) or
Gemini, for agents of any model. In a runner the command is `imagegen` (on
PATH from `/opt/agent-business/tools/bin`).

```bash
imagegen luna --aspect 1:1 --out draft.png "A flat green leaf on off-white, no text"
imagegen luna --ref sketch.png --out redraw.png "Redraw the sketch as ..."   # reference images (repeatable)
imagegen luna --verbatim --out sprite.png < prompt.txt                      # prompt passed to the image tool unchanged
imagegen gemini --aspect 16:9 --out frame.png < prompt.txt
imagegen gemini --model gemini-3-pro-image --size 2K --out poster.png "..."
imagegen status                                                             # which backends are ready
```

Every image gets a record: `<out>.json` next to it (backend, model, prompt,
aspect, reference files with their SHA-256, size, seconds, Codex thread or
Gemini model version and token use) and the same record in a PNG `iTXt`
chunk named `imagegen`. Exit codes: 0 ok, 1 generation failed (the message
says what the backend answered), 2 the backend is not set up.

## Backends

| | luna | gemini |
|---|---|---|
| Model | `gpt-6-luna` image tool | `gemini-3.1-flash-image` (default), `gemini-3-pro-image` |
| Runs through | `codex exec`, one turn that only calls the image tool | Gemini API `generateContent` |
| Cost | the ChatGPT plan's usage | billed per image to the Google AI Studio account |
| Time | about 20 to 30 s | depends on the model |
| Sizes | `--aspect`; output about 1254 px square, 1672x940 at 16:9 | `--aspect`, `--size 1K/2K/4K` |

### luna

`codex exec` runs with `--ephemeral --ignore-user-config --disable hooks
--sandbox read-only` and `HINDSIGHT_DISABLED=true`, so the call saves no
memory and runs no commands. `--verbatim` tells the Codex agent to pass the prompt to its image tool
word for word, for tools that build their prompt from a template (the Media Network's `pixel-art`): when
the agent rewrote a pixel-art prompt in its own words, the result drifted into a detailed illustration
about half the time. Codex writes the image to
`$CODEX_HOME/generated_images/<thread>/`; imagegen copies it to `--out` and
deletes the folder.

The login it uses: `IMAGEGEN_CODEX_HOME` if set, else the run's `CODEX_HOME`
when it holds `auth.json` (a `codex_local` agent's run, which Paperclip gives
a login), else `~/.codex`. A Claude agent on a runner needs the runner's own
Codex login in `/home/node/.codex`, which the board creates once per runner:

```bash
ssh -t DEPLOY_USER@SERVER_IP docker exec -it runner-media codex login --device-auth
```

Open the URL it prints, enter the code, and sign in to the ChatGPT account.
The login is stored in the runner's home volume
(`/DATA/AppData/runners/media/home/.codex/auth.json`) and survives image
upgrades. Until it exists, `imagegen luna` exits 2 with these instructions.

### gemini

The key comes from `GEMINI_API_KEY`, else from the business vault entry
`Google AI Studio - Gemini API` (`IMAGEGEN_GEMINI_VAULT_ENTRY` to change the
name), read with `vault get-password` at call time, so it never shows in an
agent's context. The Media vault has the entry. A Google account without
billing has no image quota: the call then exits 2 and says so.

Prompts and reference images are sent to OpenAI or Google. Never pass a
document, screenshot, or photo that holds account details or personal data.

Tests: `python3 tools/imagegen/test_imagegen.py`.
