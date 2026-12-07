/** What goes under the topbar. */
export interface Screen {
  element: HTMLElement;
  /** Releases anything held outside the element. Runs before the screen is replaced. */
  dispose: () => void;
}
