import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource-variable/bricolage-grotesque/wght.css";
import { render } from "lit-html";
import "./style.css";
import { MAX_PAYMENT, MIN_PAYMENT, Story } from "./story.ts";
import { page } from "./view.ts";

const REFRESH_MS = 6_000;

const app = document.querySelector<HTMLElement>("#app");
if (!app) throw new Error("The page has no #app element");

const story = new Story(draw);
let shownStep = story.step;

function draw() {
  if (!app) return;
  render(page(story, { pay }), app);
  if (story.step !== shownStep) {
    shownStep = story.step;
    const heading = app.querySelector<HTMLElement>('[aria-current="step"] h2');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "nearest" });
  }
}

function pay(event: SubmitEvent) {
  event.preventDefault();
  const input = document.querySelector<HTMLInputElement>("#amount");
  if (!input) return;
  const amount = input.valueAsNumber;
  const valid = amount >= MIN_PAYMENT && amount <= MAX_PAYMENT;
  input.toggleAttribute("aria-invalid", !valid);
  if (!valid) {
    input.focus();
    return;
  }
  // Whole cents, then the 7 decimals the contract uses.
  void story.pay(BigInt(Math.round(amount * 100)) * 100_000n);
}

draw();
setInterval(() => {
  if (!document.hidden) void story.refresh();
}, REFRESH_MS);
