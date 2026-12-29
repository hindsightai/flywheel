# The choices each video records

The work product of a video has a field for each choice a channel may want to compare. The plan says which choices this channel compares now. A video records those, so the team can compare the numbers by each one. The server copies them onto each reading. A field the plan does not compare may stay empty.

| Field | Who sets it | When |
|---|---|---|
| `topic` | the Producer, in the brief | at the script |
| `hook` | the Editor | at the script |
| `story-format` | the Editor | at the script |
| `duration-seconds` | the Editor | at the build |
| `look` | the Editor | at the build |
| `narrator-voice` | the Editor, from `build/short-facts.txt` | at the build |
| `music` | the Editor: the score's mood | at the build |
| `editor-model` | the Editor: the model it runs on | at the build |
| `thumbnail-style` | the Editor | when the video has a thumbnail |

Set each one with `update_work_product`. Use a short value from the list the Producer keeps in the plan for each field, so videos group cleanly. A new value goes on the list first. A missing or wrong value is a note in a review, and the Editor fixes it. It never blocks a review on its own.

The Publisher records each number it reads in Studio with `record_reading`, on the video's work product. Then `read_progress` with `choice` gives the median of each number for each value of that choice, with its sample size. `list_experiments` gives the medians of a running test.
