/** What the command palette can show: a list to pick from, or a line to fill in. */
export type Page = ListPage | PromptPage;

export interface ListPage {
  placeholder: string;
  empty?: string;
  load(): Choice[] | Promise<Choice[]>;
}

export interface PromptPage {
  /** What the text is for. */
  prompt: string;
  value: string;
  submit(text: string): void;
}

export interface Choice {
  id: string;
  title: string;
  /** Heading above it while nothing is typed. */
  group?: string;
  detail?: string;
  /** Also found by these words. */
  keywords?: string[];
  /** Short note at the right, such as "open". */
  mark?: string;
  keys?: string[];
  /** Selected when the list opens. */
  preselect?: boolean;
  /** Stays at the end of the list whatever is typed. */
  always?: boolean;
  /** Called when it is picked, before `run` or `page`. */
  picked?(): void;
  run?(): void | Promise<void>;
  /** Picking it leads to another page. */
  page?(): Page;
}
