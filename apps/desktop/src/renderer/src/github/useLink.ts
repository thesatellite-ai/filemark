import { useEffect, useState } from "react";
import type { GithubCallAnswer } from "../../../shared/requests/github";
import { bridge } from "../bridge";
import { messageOf } from "../projectDraft";

/** What main understands of a link while it is typed. Null while it is empty. */
export function useLink(link: string): GithubCallAnswer["read"] | null {
  const [read, setRead] = useState<GithubCallAnswer["read"] | null>(null);
  useEffect(() => {
    let stale = false;
    if (!link.trim()) return setRead(null);
    bridge.github({ cmd: "read", link }).then(
      (answer) => !stale && setRead(answer),
      (err: unknown) => !stale && setRead({ ok: false, problem: messageOf(err) }),
    );
    return () => {
      stale = true;
    };
  }, [link]);
  return read;
}
