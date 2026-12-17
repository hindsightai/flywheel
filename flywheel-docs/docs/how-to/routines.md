---
title: Schedule recurring work with routines
description: Use this when an agent should get the same task on a schedule, or when an outside system should start work by calling a URL.
---

A routine creates one task each time it fires. This page shows how to create, change, pause and delete a routine, and how to read its runs. For how a firing becomes an agent run, see [How Flywheel works](../concepts/how-flywheel-works.md#routines).

## Open the routines

- Press Cmd+K or Ctrl+K, type `Routines` and open the page. It lists every routine in the organization.
- Or open **Team settings** and choose **Routines**. It lists the routines of the team's business functions.

Every business function with a lead has the routine **Plan the schedule**. It runs every day at 07:00 in the function's time zone and belongs to the lead.

## Create a routine

1. On the **Routines** page, click **New routine**.
2. Fill in the dialog:
   - **Name**.
   - **Task title**. Flywheel fills in `{date}`, `{time}` (both in UTC) and `{name}` (the routine's name) at each firing.
   - **What the agent is asked to do**. This text becomes the description of every task.
   - **Every** and a number of hours. The default is 24.
3. Click **Create routine**. The message "Routine created." appears.

The first firing is one interval after you create the routine.

A routine made in this dialog has no owner agent and no business function. Its tasks have no assignee, so no agent runs on them until you assign each task. To give the routine an owner, see [Set the owner agent](#set-the-owner-agent).

## Change what each task says

Open the routine. It has the tabs **Overview**, **Triggers**, **Delivery**, **Runs** and **History**.

On **Overview**:

- Click **Edit instructions** to change the instructions and the **Task title**. Click **Save**.
- Click **Choose skills** to pick the skills that the run of each task reads. A routine with no business function can use organization skills only. See [Give agents skills and documents](skills-and-documents.md).
- Click **Choose documents** to attach documents to each task. This button appears for a routine of a business function built from the catalog, or a routine that has documents already.

## Change when it fires

Open the **Triggers** tab. A routine can have several triggers.

| Trigger | Add it in the web app | When it fires |
| --- | --- | --- |
| Interval | **Add a time**, a number of hours in **Every**, then **Add** | Every N minutes from the last due time. The API accepts 1 to 525,600 minutes. The web app takes whole hours. |
| Cron | Only with the API | Five cron fields in an IANA time zone. The default zone is `UTC`. |
| Public | **Add a web address that starts it** | When a system sends a POST to the trigger's URL with its secret. |

Each trigger has a switch to turn it off, **Test it** and **Remove**. **Test it** records a run that creates no task.

### Cron expressions

The fields are minute, hour, day of month, month and day of week. Each field takes `*`, a number, a range such as `9-17`, a step such as `*/15`, or a comma-separated list of these. Day of week is 0 to 6. Both 0 and 7 mean Sunday. The server rejects `@daily`, `L`, `#` and an expression that never matches a date.

### Public triggers

After you add a public trigger, the page shows the URL after **Post to**, and shows the secret one time. Copy the secret then. **New secret** makes a new secret, and the old secret stops working at once.

The URL is `<FLYWHEEL_PUBLIC_URL>/api/v1/routine-triggers/public/<id>/fire`. Without `FLYWHEEL_PUBLIC_URL`, the base is `http://localhost:4800`. Send the secret in a header:

```bash
curl -X POST "http://localhost:4800/api/v1/routine-triggers/public/<id>/fire" \
  -H "Authorization: Bearer flywheel_rt_..."
```

The header `x-flywheel-routine-secret` also works. The server answers `202` when it accepts the call, and `401` for a wrong secret or a trigger that is off. It allows 60 calls to one URL in a minute.

## Set the skip rules

Open the **Delivery** tab.

**While the last task is still open** decides what a firing does while a task from this routine is open. An open task has the status `todo`, `in_progress`, `in_review` or `blocked`.

| Option | Effect |
| --- | --- |
| **Skip the new one** | The default. One open task at a time. |
| **Make one more, then skip** | Two open tasks at a time. |
| **Make a task every time** | No limit. |

**Times it missed while it was off** applies when you turn the routine back on. **Skip them** is the default. **Make up to 3 of them when it is turned back on** fires the newest 3 missed times.

**Skip when no task of its function changed since the last run** skips a firing when no task of the function changed since the routine's last task. Tasks that the routine made do not count. A routine with no business function cannot use this switch.

Flywheel also skips a firing in these cases:

- The routine is off.
- Its business function is still setting up, or its plan is not accepted yet.
- It belongs to a business function built from the catalog and has no owner.

## Pause, resume and run now

- To pause, click **Pause** at the top of the routine, or turn off its switch on the **Routines** page. **Next run** reads **Schedule paused**.
- To resume, click **Resume**, or turn the switch on.
- To fire once now, click **Run now**. The skip rules still apply. The message reads "It ran." when the routine created a task. Otherwise it gives the reason.

A schedule that is more than 5 minutes past due shows **Late**.

## Read the runs

Click **All runs** on the **Routines** page. It lists the last 100 firings in the organization, newest first. The **Runs** tab of a routine lists the firings of that routine.

Each line shows:

- The outcome: **Made a task**, **Did nothing** or **Could not**. **Could not** means the server failed to create the task.
- What fired it: **On a clock**, **From outside**, **By hand** or **Test**.
- The time.
- The task ID, such as `OPS-14`, when the firing made a task. Click it to open the task.
- The reason for a firing that made nothing, such as "The last one it made (OPS-14) is still open."

To see what the agent did on the task, read [Read an agent run and its cost](read-a-run.md).

## Undo a change

Every change writes a revision. Open the **History** tab. Click **Put this back** on a revision to restore it. The restore is a new revision.

## Set the owner agent

The web app has no field for the owner. The team lead can set the owner of a routine of its business function. You can set it with the API from the computer that runs Flywheel.

1. Get the organization ID: `curl http://localhost:4800/api/v1/companies`.
2. Copy the routine ID from the routine's address, `/c/<slug>/routines/<routine id>/overview`. Copy the agent ID from the agent page's address, `/c/<slug>/agents/<agent id>`.
3. Send the change:

```bash
curl -X PATCH "http://localhost:4800/api/v1/companies/<organization id>/routines/<routine id>" \
  -H "Content-Type: application/json" \
  -d '{"agentId": "<agent id>"}'
```

To change a routine's one schedule to cron, send `{"schedule": {"kind": "cron", "expression": "0 9 * * 1-5", "timeZone": "Europe/London"}}` in the same request.

## Delete a routine

The web app has no delete button. To stop a routine and keep its history, pause it. To delete it, use the API:

```bash
curl -X DELETE "http://localhost:4800/api/v1/companies/<organization id>/routines/<routine id>"
```

The server answers `204`. It refuses to delete **Plan the schedule** with `409`. Turn that routine off instead. The team lead can also delete a routine of its business function, and must give a reason.
