import { browserSaver, setImageSaver } from "@filemark/core";
import { READ_PICTURE, type PictureReply } from "@/lib/pictureMessage";

/** GitHub's raw pages and others forbid every download on them, and the browser
 *  says nothing when it blocks one. Such a page has no origin of its own. */
const forbidsDownloads = (): boolean => location.protocol !== "file:" && window.origin === "null";

/** Saving images while the viewer sits in someone else's page. */
export function setInjectedSaver(): void {
  setImageSaver({
    ...browserSaver,
    async save(files, about) {
      if (forbidsDownloads()) throw new Error("This site does not allow downloads from its page. Save the file, open it in Filemark and export there.");
      return browserSaver.save(files, about);
    },
    async readPicture(src) {
      const reply = (await chrome.runtime.sendMessage({ type: READ_PICTURE, url: src })) as PictureReply | undefined;
      if (!reply || "error" in reply) throw new Error(reply?.error ?? "no answer");
      const [head, data] = reply.dataUrl.split(",") as [string, string];
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return new Blob([bytes], { type: /^data:([^;]+)/.exec(head)![1] });
    },
  });
}
