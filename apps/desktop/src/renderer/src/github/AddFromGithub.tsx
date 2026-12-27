import { useEffect, useState } from "react";
import { NativeSelect } from "@/options/OptionsApp";
import { Button } from "@/components/ui/button";
import type { GithubAccounts } from "../../../shared/requests/github";
import { bridge } from "../bridge";
import { messageOf } from "../projectDraft";
import { useWindow } from "../windowState";
import { useLink } from "./useLink";

const FIELD = "border-input bg-background focus:ring-ring h-7 w-full rounded-md border px-2 outline-none focus:ring-1";

/** A link, what it was understood as, and Enter. The files then come in the background. */
export function AddFromGithub({ link: given = "" }: { link?: string }) {
  const [link, setLink] = useState(given);
  const [account, setAccount] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const close = useWindow((s) => s.closeOverlay);
  const read = useLink(link);

  // Asked in the background: gh takes a moment, and most links need no choice.
  useEffect(() => {
    void bridge.github({ cmd: "accounts" }).then(
      (a) => setNames(accountNames(a)),
      () => setNames([]),
    );
  }, []);

  const submit = async (): Promise<void> => {
    if (!link.trim()) return;
    try {
      await bridge.github({ cmd: "add", link, ...(account && { account }) });
      close();
    } catch (err) {
      setProblem(messageOf(err));
    }
  };

  const wrong = problem ?? (read && !read.ok ? read.problem : null);
  return (
    <form
      className="flex flex-col gap-3 p-4 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 aria-hidden className="text-sm font-semibold">
        Add from GitHub
      </h2>
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Link to a repository, a folder or a file</span>
        <input
          autoFocus
          value={link}
          spellCheck={false}
          placeholder="https://github.com/owner/repo/tree/main/docs"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setLink(e.target.value);
            setProblem(null);
          }}
          className={FIELD}
        />
      </label>
      {wrong ? (
        <p role="alert" className="text-destructive text-xs">
          {wrong}
        </p>
      ) : (
        <p className="text-muted-foreground text-xs break-words" data-github-link>
          {read?.ok ? (
            <>
              <span className="text-foreground font-medium">{read.title}</span> · {read.what}
            </>
          ) : (
            "Filemark keeps its own copy. Your files and your git settings are not touched."
          )}
        </p>
      )}
      {names.length > 1 && (
        <label className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground text-xs">Account</span>
          <NativeSelect value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account">
            <option value="">Find the one that works</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" size="sm" className="h-7 text-xs" disabled={!read?.ok}>
          Add
        </Button>
      </div>
    </form>
  );
}

export const accountNames = (a: GithubAccounts): string[] => [...new Set(a.hosts.flatMap((h) => h.accounts.map((x) => x.name)))].sort();
