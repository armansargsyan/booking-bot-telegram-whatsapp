import { settle } from '../auth/testing/settle';

function present<T extends HTMLElement>(el: T | null): T {
  if (!el) throw new Error('element not found');
  return el;
}

/** DOM helpers for page specs (dialogs render in the overlay, so `document`). */

export function one(
  selector: string,
  root: ParentNode = document,
): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

export function all(
  selector: string,
  root: ParentNode = document,
): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector));
}

/** The visible text, with a space between separate text nodes. */
export function text(el: Element | null | undefined): string {
  if (!el) return '';
  const parts: string[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export async function click(el: HTMLElement | null): Promise<void> {
  present(el).click();
  await settle();
}

/** Types into an input as the owner would (input, then leaving the field). */
export async function type(
  el: HTMLElement | null,
  value: string,
): Promise<void> {
  const input = present(el) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('blur'));
  await settle();
}

/** Picks an option of a native select. */
export async function choose(
  el: HTMLElement | null,
  value: string,
): Promise<void> {
  const select = present(el) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

/** Submits a form through its submit button. */
export async function submitForm(form: HTMLElement | null): Promise<void> {
  present(
    present(form).querySelector<HTMLButtonElement>('button[type="submit"]'),
  ).click();
  await settle();
}
