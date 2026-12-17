import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { homedir, userInfo } from "node:os";

/** A child process cannot export PATH into its parent. Persist the bin directory for new terminals. */
export function addLauncherToPath(bin: string, env: NodeJS.ProcessEnv, say: (line: string) => void): void {
  const home = env.HOME ?? homedir();
  const shell = basename(env.SHELL || userInfo().shell || "sh");
  const quoted = "'" + bin.replaceAll("'", "'\\''") + "'";
  let files: string[];
  let command: string;
  if (shell === "fish") {
    files = [join(env.XDG_CONFIG_HOME || join(home, ".config"), "fish", "conf.d", "flywheel.fish")];
    command = "fish_add_path --path " + "'" + bin.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
  } else {
    command = `export PATH=${quoted}:"$PATH"`;
    if (shell === "bash") {
      const login = [".bash_profile", ".bash_login", ".profile"].map(name => join(home, name));
      files = [join(home, ".bashrc"), login.find(file => existsSync(file)) ?? login[2]!];
    } else if (shell === "zsh") {
      files = [join(env.ZDOTDIR || home, ".zshrc")];
    } else if (["sh", "dash", "ksh"].includes(shell)) {
      files = [join(home, ".profile")];
    } else {
      say(`Flywheel is installed at ${join(bin, "flywheel")}. Add ${bin} to PATH in your ${shell} startup file.`);
      return;
    }
  }
  const line = shell === "fish" ? command : `case ":$PATH:" in *:${quoted}:*) ;; *) ${command} ;; esac`;
  for (const file of files) {
    if (existsSync(file) && readFileSync(file, "utf8").split("\n").includes(line)) continue;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `\n# Flywheel CLI\n${line}\n`, { mode: 0o600 });
  }
  if (!(env.PATH ?? "").split(":").includes(bin)) say(`Open a new terminal to use flywheel, or run this here: ${command}`);
}
