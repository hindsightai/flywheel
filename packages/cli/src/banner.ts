import pc from "picocolors";

/** One line at the top of a command, so the version is in every pasted transcript. No ASCII art, no emoji. */
export function printBanner(version: string, say: (line: string) => void = (l) => console.log(l)): void {
  say(pc.bold(`hindsight-os v${version}`));
}
