/**
 * A cron expression in the words a person reads.
 *
 * The catalog states when a strategy's work starts. A solution writes that as a cron, because the scheduler
 * takes a cron, and "15 8 * * *" on a page somebody is deciding from is not an answer.
 *
 * Only the shapes the solutions actually use are translated: every day, named days, and a day of the month.
 * Anything else answers null, and the screen leaves the line out rather than printing the expression.
 */
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function describeCron(expression: string): string | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [, , dayOfMonth, month, dayOfWeek] = parts as [string, string, string, string, string];

  // A day of the week, one or several: "Every Thursday", "Every Monday, Wednesday and Friday".
  if (dayOfWeek !== "*" && dayOfMonth === "*") {
    const names = dayOfWeek
      .split(",")
      .map((value) => DAYS[Number(value) % 7])
      .filter((name): name is (typeof DAYS)[number] => name !== undefined);
    if (names.length === 0) return null;
    if (names.length === 1) return `Every ${names[0]}`;
    return `Every ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }

  // A day of the month: "Monthly, on the 1st".
  if (dayOfMonth !== "*" && !dayOfMonth.includes(",")) {
    const day = Number(dayOfMonth);
    if (!Number.isFinite(day)) return null;
    return `Monthly, on the ${day}${ordinal(day)}`;
  }

  if (dayOfMonth === "*" && dayOfWeek === "*" && month === "*") return "Every day";
  return null;
}

function ordinal(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) return "th";
  if (day % 10 === 1) return "st";
  if (day % 10 === 2) return "nd";
  if (day % 10 === 3) return "rd";
  return "th";
}
