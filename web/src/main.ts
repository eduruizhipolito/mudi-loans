import "@fontsource-variable/onest/wght.css";
import { render } from "lit-html";
import "./style.css";
import { Story } from "./story.ts";
import { page } from "./view.ts";

const REFRESH_MS = 6_000;

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("The page has no #app element");

const story = new Story(draw);
const actions = { pay, publish, closeDialog, restart: () => location.reload() };
let shownScreen = screen();
let shownDialog = "";

function draw() {
  if (!app) return;
  render(page(story, actions), app);

  const dialog = app.querySelector("dialog");
  if (dialog && !dialog.open) dialog.showModal();
  const title = dialog?.querySelector<HTMLElement>("h2");
  const now = title?.textContent ?? "";
  if (now !== shownDialog) {
    shownDialog = now;
    if (title) title.focus();
    else focusHeading();
  }

  if (screen() !== shownScreen) {
    shownScreen = screen();
    if (!dialog) focusHeading();
    scrollTo({ top: 0 });
  }
}

/** The account on screen, and whether it has a loan yet. */
function screen() {
  return [story.started, story.view, Boolean(story.loan)].join();
}

function focusHeading() {
  app?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

function closeDialog(event: Event) {
  // The page decides when it closes, so it stays while a transaction is on its way.
  event.preventDefault();
  story.review(undefined);
}

function pay(event: SubmitEvent) {
  const value = read(event, "#amount");
  // Whole cents, then the 7 decimals the contract uses.
  if (value !== undefined) void story.pay(BigInt(Math.round(value * 100)) * 100_000n);
}

function publish(event: SubmitEvent) {
  const value = read(event, "#rate");
  if (value !== undefined) void story.publishFromB(Math.round(value * 100));
}

/** The number in a field, or nothing if it is outside the field's limits. */
function read(event: SubmitEvent, field: string): number | undefined {
  event.preventDefault();
  const input = app?.querySelector<HTMLInputElement>(field);
  if (!input) return undefined;
  const value = input.valueAsNumber;
  const valid = value >= Number(input.min) && value <= Number(input.max);
  input.setAttribute("aria-invalid", String(!valid));
  if (valid) return value;
  input.focus();
  return undefined;
}

draw();
setInterval(() => {
  if (!document.hidden) void story.refresh();
}, REFRESH_MS);
