"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { TaskComment, TaskInteraction, ThreadItem } from "@hindsight-os/shared";
import { Markdown } from "@/components/markdown";
import { useCompany } from "@/components/company-context";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { cn, RelativeTime } from "@hindsight-os/ui";
import styles from "./chief-home.module.css";

/** Only what was said. Activity rows belong to the task page; a conversation shows the words. */
export function spokenTurns(items: ThreadItem[]): TaskComment[] {
  return items.flatMap((item) => (item.type === "comment" ? [item.comment] : []));
}

/**
 * A turn in the conversation: something she said, or something she asked with the answers already written.
 *
 * Interactions used to be dropped here, on the reasoning that a conversation shows the words. The effect was
 * that the Chief enumerated four choices as indented lines of prose and the Boss retyped his answer into a one
 * line box, twice in ten minutes, while `ask_user_questions` and `InteractionCard` both already existed. A
 * question whose options she has already written down is a control, not a paragraph.
 *
 * Activity rows stay out. They are not speech and they are not a question.
 */
export type Turn = { kind: "said"; at: string; id: string; comment: TaskComment } | { kind: "asked"; at: string; id: string; interaction: TaskInteraction };

export function conversationTurns(items: ThreadItem[]): Turn[] {
  const turns = items.flatMap<Turn>((item) =>
    item.type === "comment"
      ? [{ kind: "said", at: item.comment.createdAt, id: item.comment.id, comment: item.comment }]
      : item.type === "interaction"
        ? [{ kind: "asked", at: item.interaction.createdAt, id: item.interaction.id, interaction: item.interaction }]
        : [],
  );
  return turns.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The typewriter's pace, the prototype's: two characters every twelve milliseconds. */
export const TYPE_CHARS = 2;
export const TYPE_MS = 12;
/** However long the line, it is all there within this; a page of text is not a minute of waiting. */
export const MAX_TYPE_MS = 4_000;

/**
 * The nearest thing that actually scrolls. The log is a plain column, so this is the app's own main column.
 *
 * Found rather than named: the conversation is rendered on the home and inside the onboarding process, and a
 * test renders it on its own. Whatever holds it, the newest words end up on screen.
 */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/**
 * Brings the newest words into view. Nothing else on the page moves.
 *
 * To the words, not to the foot of the page. A board she puts on the desk runs to thousands of pixels, so
 * scrolling to the end left the line that introduced it, and anything typed after it, above the top edge. The
 * newest words go near the top of the view, or the page scrolls as far as it goes, whichever is the shorter
 * move.
 */
export function scrollToEnd(element: HTMLElement | null): void {
  if (!element) return;
  const scroller = scrollerOf(element);
  if (!scroller) return;
  // Clear of the stepper and the card's own top edge, so the line is not flush against them.
  const margin = 24;
  const top = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - margin;
  const to = Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
  scroller.scrollTo({ top: to, behavior: prefersStill() ? "auto" : "smooth" });
}

/** True when the reader asked for no motion: words then appear whole and the caret does not blink. */
export function prefersStill(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Types `text` out while `active`, `TYPE_CHARS` at a time every `TYPE_MS`; `finish` shows it whole at once. Inactive, or
 * under prefers-reduced-motion, the whole text is there from the first render.
 */
export function useTypewriter(text: string, active: boolean): { shown: string; done: boolean; finish: () => void } {
  const [count, setCount] = useState(() => (active && !prefersStill() ? 0 : text.length));
  const startedAt = useRef<number | null>(null);
  const done = count >= text.length;
  /*
   * How far in she is, from the clock rather than from a count of ticks.
   *
   * A timer is throttled to about once a second in a tab nobody is looking at, so a line that landed while the
   * person was elsewhere came back revealing two characters a second: a long message then sits there with the
   * caret blinking for a quarter of an hour, which reads as the Chief being stuck mid-sentence. Frames do not
   * run at all in a hidden tab, so when the person comes back the first one reads the elapsed time and the line
   * is simply there. A long message is also no slower than a short one by more than `MAX_TYPE_MS`.
   */
  useEffect(() => {
    if (done) return;
    startedAt.current ??= performance.now();
    const perMs = Math.max(TYPE_CHARS / TYPE_MS, text.length / MAX_TYPE_MS);
    let frame = requestAnimationFrame(function tick() {
      setCount(Math.min(text.length, Math.ceil((performance.now() - (startedAt.current ?? 0)) * perMs)));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [done, text.length]);
  return { shown: done ? text : text.slice(0, count), done, finish: () => setCount(text.length) };
}

/**
 * The conversation task's thread as the game's log: the Chief's lines on the left under her name, the Boss's on the
 * right under "You". A line of hers that arrives while the page is open is spoken — typed out with a caret, whole on
 * a click — and never one that was already there when the page opened, nor one the Boss just streamed live
 * (`speakNew` is false then). `children` is the live line, rendered after the settled ones inside the same log.
 *
 * `desk` is what she has put down: the board, the accounts she is waiting on, what she found. It goes straight
 * after her newest line, so an answer the Boss types to it lands underneath it, where the newest thing said
 * belongs. It used to sit at the end of the log whatever had been said since, which put every reply above a
 * board taller than the box and read as the message vanishing.
 */
export function Transcript({ items, companyId, chiefName, speakNew = true, desk, children }: { items: ThreadItem[]; companyId: string; chiefName: string; speakNew?: boolean | undefined; desk?: React.ReactNode; children?: React.ReactNode }) {
  const t = useTranslations("chief");
  const entries = conversationTurns(items);
  // The typewriter speaks her words; a question she asked arrives whole, because a form that types itself in
  // cannot be answered until it stops.
  const turns = spokenTurns(items);
  // Which ids were on screen before this render, and which line is being spoken. Derived during render so the new
  // line mounts already typing; the first render seeds the set and speaks nothing.
  const [known, setKnown] = useState<{ seen: ReadonlySet<string>; speaking: string | null }>(() => ({ seen: new Set(turns.map((turn) => turn.id)), speaking: null }));
  const newest = turns[turns.length - 1];
  if (turns.some((turn) => !known.seen.has(turn.id))) {
    const seen = new Set(known.seen);
    for (const turn of turns) seen.add(turn.id);
    const spoken = newest && speakNew && newest.author?.kind !== "user" && !known.seen.has(newest.id) ? newest.id : known.speaking;
    setKnown({ seen, speaking: spoken });
  }
  const endRef = useRef<HTMLLIElement>(null);
  // A new turn, from either side, brings the latest words on screen.
  useEffect(() => scrollToEnd(endRef.current), [turns.length]);
  // After her newest line. Null when she has not spoken yet, and the desk goes at the end of the list instead.
  const lastOfHers = turns.map((turn) => turn.author?.kind !== "user").lastIndexOf(true);
  const deskAfter = lastOfHers === -1 ? null : lastOfHers;
  const deskNode = desk ? (
    <div className={styles.deskRow} data-testid="desk">
      {desk}
    </div>
  ) : null;

  return (
    <div className={styles.log} data-log data-testid="log" aria-live="polite" aria-relevant="additions">
      {turns.length === 0 ? (
        <>
          <p className={styles.hush}>{t("empty", { name: chiefName })}</p>
          {deskNode}
        </>
      ) : (
        <ol aria-label={t("transcript", { name: chiefName })}>
          {entries.map((entry, index) => (
            <Fragment key={entry.id}>
              <li ref={index === entries.length - 1 ? endRef : null}>
                {entry.kind === "said" ? (
                  <Line comment={entry.comment} chiefName={chiefName} speaking={entry.id === known.speaking} onSpoken={() => setKnown((k) => (k.speaking === entry.id ? { ...k, speaking: null } : k))} />
                ) : (
                  <div className={styles.askRow} data-testid="chief-question">
                    <InteractionCard interaction={entry.interaction} companyId={companyId} />
                  </div>
                )}
              </li>
              {entry.kind === "said" && turns.indexOf(entry.comment) === deskAfter ? <li>{deskNode}</li> : null}
            </Fragment>
          ))}
          {deskAfter === null ? <li>{deskNode}</li> : null}
        </ol>
      )}
      {children}
    </div>
  );
}

/** One line of the log. A comment with no author is the Chief's: nobody else speaks on her task. */
function Line({ comment, chiefName, speaking, onSpoken }: { comment: TaskComment; chiefName: string; speaking: boolean; onSpoken: () => void }) {
  const t = useTranslations("chief");
  const company = useCompany();
  const mine = comment.author?.kind === "user";
  const speaker = mine ? t("you") : chiefName;
  const { shown, done, finish } = useTypewriter(comment.body, speaking);
  const typing = speaking && !done;
  const sayRef = useRef<HTMLDivElement>(null);
  // The words grow; the log follows them down. Once they are all there, the line is settled.
  useEffect(() => {
    if (!speaking) return;
    scrollToEnd(sayRef.current);
    if (done) onSpoken();
  }, [speaking, done, shown.length, onSpoken]);
  return (
    <article aria-label={speaker} data-side={mine ? "right" : "left"} data-speaking={typing || undefined} className={cn(styles.line, mine && styles.boss, typing && styles.speaking)} onClick={typing ? finish : undefined}>
      {/*
        When it was said, beside who said it.
        A conversation with no clock on it gives the Boss no way to tell a Chief who answered a second ago from one
        that has been waiting on him for twenty minutes, and no way to see how long his own reply took.
      */}
      <div className={styles.who}>
        {speaker}
        <RelativeTime at={comment.createdAt} ago className={styles.said} />
      </div>
      {/* Assistive tech hears the whole line once when it lands; the typed fragments are for eyes only. */}
      {typing ? <span className="sr-only">{comment.body}</span> : null}
      {/*
        While she types, the words are plain: half a bullet or an unclosed bold would flicker as it arrives.
        Once the line has landed it renders as markdown, so a short list or a bold word reads the way she meant.
      */}
      <div ref={sayRef} className={styles.say} aria-hidden={typing || undefined}>
        {typing ? (
          <>
            {shown}
            <span className={styles.cursor} aria-hidden="true" />
          </>
        ) : (
          <Markdown className="gap-2" slug={company.slug}>{comment.body}</Markdown>
        )}
      </div>
    </article>
  );
}
