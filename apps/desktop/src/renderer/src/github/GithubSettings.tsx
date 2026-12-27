import { FolderGit2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useSettings, type GithubSettings } from "@/app/settings";
import { Button } from "@/components/ui/button";
import { Row, SectionHeading, Toggle } from "@/options/OptionsApp";
import { GITHUB, isAccount, isHost, isOwner, readNames, readPairs, writePairs } from "../../../shared/githubLink";
import type { GithubAccounts } from "../../../shared/requests/github";
import { attempt, bridge } from "../bridge";
import { accountNames } from "./AddFromGithub";

const FIELD = "border-input bg-background focus:ring-ring h-7 min-w-0 rounded-md border px-2 text-[12px] outline-none focus:ring-1";

/** Settings › GitHub. Names of accounts only: Filemark keeps no token. */
export function GithubSettingsSection() {
  const s = useSettings((st) => st.settings.github);
  const patch = useSettings((st) => st.patch);
  const set = (delta: Partial<GithubSettings>): void => void patch({ github: { ...s, ...delta } });
  const [found, setFound] = useState<GithubAccounts | null>(null);
  // Another host can have other accounts.
  useEffect(() => void attempt(bridge.github({ cmd: "accounts" })).then((a) => setFound(a ?? null)), [s.hosts]);

  const chosen = readPairs(s.accounts);
  const names = found ? accountNames(found) : [];
  const remembered = Object.entries(found?.remembered ?? {}).filter(([owner]) => !(owner in chosen));
  return (
    <section data-settings-github>
      <SectionHeading icon={FolderGit2} title="GitHub" subtitle="Folders that come from a link to GitHub." />
      <div className="space-y-5">
        <Row label="Update by itself" hint="Folders from GitHub are brought up to date when their project opens, at most every ten minutes. A copy you changed is left alone.">
          <Toggle checked={s.autoUpdate} onChange={(v) => set({ autoUpdate: v })} label={s.autoUpdate ? "On" : "Off"} />
        </Row>

        <div className="space-y-2">
          <div>
            <h3 className="text-foreground text-[13px] font-medium">Accounts</h3>
            <p className="text-muted-foreground text-xs">
              {found === null
                ? "Looking for the accounts signed in with gh…"
                : names.length > 0
                  ? `Signed in with gh: ${names.join(", ")}. Filemark finds the one that can read a repository. Set one here to always use it for an owner.`
                  : (found.problem ?? "No account is signed in with gh. Public repositories work without one; for private ones run gh auth login in a terminal.")}
            </p>
          </div>
          <ul className="space-y-1 text-[12px]">
            {Object.entries(chosen).map(([owner, account]) => (
              <li key={owner} className="flex items-center gap-2">
                <span className="min-w-0 truncate">
                  <b>{owner}</b> uses {account}
                </span>
                <button
                  type="button"
                  title={`Stop using ${account} for ${owner}`}
                  aria-label={`Stop using ${account} for ${owner}`}
                  onClick={() => set({ accounts: writePairs(Object.fromEntries(Object.entries(chosen).filter(([o]) => o !== owner))) })}
                  className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-6 shrink-0 items-center justify-center rounded-sm"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
            {remembered.map(([owner, account]) => (
              <li key={owner} className="text-muted-foreground">
                {owner}: {account} worked last time
              </li>
            ))}
          </ul>
          <AddAccount names={names} onAdd={(owner, account) => set({ accounts: writePairs({ ...chosen, [owner.toLowerCase()]: account }) })} />
        </div>

        <Row label="Other GitHub hosts" hint="Your company's GitHub Enterprise, such as git.example.com. Several with commas. Links to any other host are refused.">
          <Hosts key={s.hosts} value={s.hosts} onSave={(hosts) => set({ hosts })} />
        </Row>
      </div>
    </section>
  );
}

function AddAccount({ names, onAdd }: { names: string[]; onAdd: (owner: string, account: string) => void }) {
  const [owner, setOwner] = useState("");
  const [account, setAccount] = useState("");
  const good = isOwner(owner.trim()) && isAccount(account.trim());
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!good) return;
        onAdd(owner.trim(), account.trim());
        setOwner("");
        setAccount("");
      }}
    >
      <input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Owner, as in the link" aria-label="Owner" spellCheck={false} className={`${FIELD} w-40`} />
      <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Account" aria-label="Account" list="fm-github-accounts" spellCheck={false} className={`${FIELD} w-32`} />
      <datalist id="fm-github-accounts">
        {names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <Button type="submit" size="sm" variant="outline" className="h-7 text-xs" disabled={!good}>
        Set
      </Button>
    </form>
  );
}

/** Saved when it is left or on Enter, and only when every name can be a host. */
function Hosts({ value, onSave }: { value: string; onSave: (hosts: string) => void }) {
  const [text, setText] = useState(value);
  const names = [...new Set(readNames(text.toLowerCase()))].filter((h) => h !== GITHUB).sort();
  const good = names.every((h) => isHost(h) && h.includes("."));
  const save = (): void => {
    if (good && names.join(", ") !== value) onSave(names.join(", "));
  };
  return (
    <div className="flex flex-col gap-1">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
        placeholder="None"
        aria-label="Other GitHub hosts"
        aria-invalid={!good}
        spellCheck={false}
        className={`${FIELD} w-52`}
      />
      {!good && <span className="text-destructive text-[11px]">Only names of hosts, without https:// or a path.</span>}
    </div>
  );
}
