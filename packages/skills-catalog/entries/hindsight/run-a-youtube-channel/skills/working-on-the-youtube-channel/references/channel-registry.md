# The channel registry

One channel, one entry. The registry is the `targets` document of the team. The team reads it to answer "what is this channel, and how fast does it publish".

## What an entry has to answer

- The name and the handle, and the account the videos are uploaded from. The name and the handle match `videos/channel.json` letter for letter.
- The subject: what the channel is about, and who it is for.
- The format: the lengths it publishes at, and whether long videos are part of it.
- The voice: the narration engine, the voice and the style of the narration, and where `channel.json` keeps them.
- The sound: the music's moods and instruments, the effects, and where they live.
- The cadence: how many videos a day or a week.
- The slot times, and the timezone they are in.
- The work in progress cap: how many finished videos may wait before the team stops starting new ones.
- The status: being set up, running, or paused.
- The budget the channel may spend in a period, and on what.
- The payout steps that need the boss (the AdSense payment link, other payout details), each with its status.
- Why: the boss's answer, or the numbers behind the last change.

An entry that cannot answer one of these is not finished. Say which line is missing. Do not guess it.

## The status

- Being set up: the team works through its getting-started steps, up to the first video the boss approves. Nothing is uploaded. The channel may not exist yet.
- Running: the team works at the cadence, and the Publisher uploads.
- Paused: no new script starts, and the Publisher uploads nothing.

To pause the channel, set the status to "paused", with a `Why:` line. Deleting the YouTube channel is the boss's decision. Ask with `request_approval`.

## Who writes it

The team lead writes the registry. Nobody else changes a line of it.

The subject, the format and the cadence come from the boss, who owns the channel. The team lead records what the boss decided. When the boss gave no answer, the team lead proposes one in the plan, and records it when the plan is accepted.

A change the work needs is asked for, with the reason and what the change would let the team do.

## How a change is recorded

One line per change, with the date and who asked for it. An entry that was rewritten without a record leaves the team arguing about what the cadence used to be.

Read the registry before you plan a day. A cap or a status that changed yesterday changes what today's plan may start.

When setting up the channel, the Producer verifies the channel ID in Studio against the boss's chosen channel. Read the installed upload-check definition and use `configure_work_product_evidence` to bind `channelId` in its boundValues before the first upload. Keep the rest of the definition and name the verified channel in the change reason.
