/** What the command palette can show: a list to pick from, or a line to fill in. */
export type Page = ListPage | PromptPage;

export interface ListPage {
  placeholder: string;
  empty?: string;
  /** One quiet line under the input. */
  note?(): string | undefined;
  load(): Choice[] | Promise<Choice[]>;
  /** Hands what is typed to another list, by its first letters (">" for
   *  commands). Undefined: this list filters it. */
  route?(query: string): Routed | undefined;
}

/** Another list, and what is left of the typed text for it. */
export interface Routed {
  page: ListPage;
  query: string;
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
  /** A file's name: its type's icon shows before the title. */
  fileIcon?: string;
  keys?: string[];
  /** One line under the list about the marked entry. */
  explain?: string;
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
