import { type TemplateResult, html, nothing } from "lit-html";
import { contractUrl } from "../../client/network.ts";
import deployment from "../../deployments/testnet.json";
import { MONTHS, installments } from "./compare.ts";
import { money, rate, shortAddress, toNumber, units } from "./format.ts";
import {
  type Busy,
  type LoanView,
  MAX_PAYMENT,
  MIN_PAYMENT,
  PRINCIPAL,
  type Person,
  RATE_A,
  RATE_B,
  type Step,
  type Story,
} from "./story.ts";

const REPOSITORY = "https://github.com/eduruizhipolito/mudi-loans";
const ORDER: Step[] = ["start", "open", "pay", "offer", "closed"];

const PROGRESS: Record<Busy, string> = {
  funding: "Creating three test accounts…",
  preparing: "Preparing the transaction…",
  signing: "Signing…",
  sending: "Sending to Stellar testnet…",
  checking: "Asking the contract…",
};

export interface Actions {
  pay: (event: SubmitEvent) => void;
}

export function page(story: Story, actions: Actions): TemplateResult {
  return html`
    <a class="skip" href="#story">Skip to the demo</a>
    <header class="masthead">
      <span class="wordmark" translate="no">Mudi</span>
      <span class="tag">Testnet demo. Test units, not real money.</span>
    </header>
    <main>
      <section class="intro">
        <h1>Leave your loan without asking your lender</h1>
        <p>
          Ana owes money at ${rate(RATE_A)} a year and finds a lender at ${rate(RATE_B)}. Her
          balance lives in a Stellar contract, so the new lender can pay it and take over in one
          transaction. Play all three people and see it happen.
        </p>
      </section>
      <div class="board">
        <ol class="story" id="story">
          ${step(story, "open", "Lender A lends to Ana", openStep(story))}
          ${step(story, "pay", "Ana pays part of it", payStep(story, actions))}
          ${step(story, "offer", "Lender B offers a better rate", offerStep(story))}
          ${step(story, "closed", "The old loan is closed", closedStep(story))}
        </ol>
        <aside class="side" aria-label="Loan and receipts">
          ${loanCard(story)} ${receipts(story)}
        </aside>
      </div>
    </main>
    ${footer(story)}
  `;
}

function step(story: Story, name: Step, title: string, body: TemplateResult) {
  const active = story.step === name || (story.step === "start" && name === "open");
  const done = ORDER.indexOf(story.step) > ORDER.indexOf(name);
  return html`
    <li class="step" data-state=${active ? "active" : done ? "done" : "later"}
      aria-current=${active ? "step" : nothing}>
      <h2 tabindex="-1">${title}${done ? html` <span class="done">Done</span>` : nothing}</h2>
      ${active ? html`<div class="body">${body} ${status(story)}</div>` : nothing}
    </li>
  `;
}

function status(story: Story) {
  const { busy, notice } = story;
  return html`
    <div class="status" role="status">
      ${busy ? html`<p class="progress">${PROGRESS[busy]}</p>` : nothing}
      ${notice && !busy
        ? html`<div class="notice" data-tone=${notice.tone}>
            <strong>${notice.title}</strong>
            <p>${notice.detail}</p>
            ${notice.url ? explorerLink(notice.url) : nothing}
          </div>`
        : nothing}
    </div>
  `;
}

function openStep(story: Story) {
  if (story.step === "start") {
    return html`
      <p>
        The demo creates three accounts with test funds. Their keys stay in this tab, so reloading
        starts over.
      </p>
      ${button(story, "Create the test accounts", story.begin)}
    `;
  }
  return html`
    ${review([
      ["Lender A sends", units(PRINCIPAL)],
      ["Ana receives", units(PRINCIPAL)],
      ["Yearly rate", `${rate(RATE_A)} nominal, simple interest`],
      ["Lender A agrees", "Any lender may pay this balance and take over, without asking again"],
    ])}
    ${button(story, "Sign as Lender A and Ana", story.openLoan)}
  `;
}

function payStep(story: Story, actions: Actions) {
  return html`
    <p>
      Interest is added every ${deployment.periodSeconds} seconds here, so you can watch the balance
      grow. In real use it would be once a day. A payment covers interest first.
    </p>
    <form @submit=${actions.pay} novalidate>
      <label for="amount">Ana pays Lender A, in units</label>
      <input id="amount" name="amount" type="number" inputmode="decimal" autocomplete="off"
        min=${MIN_PAYMENT} max=${MAX_PAYMENT} step="0.01" value="1000"
        aria-describedby="amount-help" />
      <p class="help" id="amount-help">
        From ${MIN_PAYMENT} to ${money(MAX_PAYMENT)}, so there is a balance left to refinance.
      </p>
      <button class="primary" ?disabled=${Boolean(story.busy)}>Sign the payment as Ana</button>
    </form>
  `;
}

function offerStep(story: Story) {
  const { current } = story;
  if (!current) return html``;
  const balance = toNumber(current.payoff);
  const stay = installments(balance, RATE_A);
  const move = installments(balance, RATE_B);
  return html`
    <table>
      <caption>
        Paying ${money(balance)} in ${MONTHS} equal monthly payments
      </caption>
      <thead>
        <tr>
          <td></td>
          <th scope="col">Lender A, ${rate(RATE_A)}</th>
          <th scope="col">Lender B, ${rate(RATE_B)}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Each month</th>
          <td>${money(stay.monthly)}</td>
          <td>${money(move.monthly)}</td>
        </tr>
        <tr>
          <th scope="row">Total interest</th>
          <td>${money(stay.interest)}</td>
          <td>${money(move.interest)}</td>
        </tr>
      </tbody>
    </table>
    <p class="saving">Ana would pay ${money(stay.interest - move.interest)} less interest.</p>
    <p class="help">
      A calculated example with daily interest, no fees and no insurance. The contract does not
      enforce a monthly schedule.
    </p>
    ${review([
      ["Lender B sends to Lender A", units(current.payoff)],
      ["Ana owes Lender B", `${units(current.payoff)} at ${rate(RATE_B)}`],
      ["Loan with Lender A", "Paid in full and closed"],
      ["Lender A signs", "Nothing"],
    ])}
    ${button(story, "Sign as Ana and Lender B", story.acceptOffer)}
  `;
}

function closedStep(story: Story) {
  const { previous, current } = story;
  if (!previous || !current) return html``;
  const tried = story.receipts.some(({ url }) => !url);
  return html`
    <p>
      Lender A was paid in full and signed nothing. Loan ${previous.id} is closed, and loan
      ${current.id} with Lender B points back to it.
    </p>
    ${tried
      ? html`<p>
          The contract refused the payment to the old loan, so Ana cannot pay the wrong lender by
          mistake. That is the whole story.
        </p>`
      : html`<p>What if someone still tries to use the old loan?</p>
          ${button(story, "Try to pay the old loan", story.tryOldLoan)}`}
  `;
}

function button(story: Story, label: string, action: () => void) {
  return html`<button class="primary" type="button" ?disabled=${Boolean(story.busy)}
    @click=${action}>${label}</button>`;
}

function review(rows: [string, string][]) {
  return html`<dl class="review">
    ${rows.map(([term, detail]) => html`<div><dt>${term}</dt><dd>${detail}</dd></div>`)}
  </dl>`;
}

function loanCard(story: Story) {
  const { current, previous } = story;
  if (!current) {
    return html`<section class="loan empty"><h2>Ana’s loan</h2>
      <p>No loan yet. The first step opens it.</p></section>`;
  }
  const holder = holderOf(story, current);
  return html`
    <section class="loan" data-holder=${holder}>
      <h2>Ana owes ${NAMES[holder]}</h2>
      <p class="balance">${money(toNumber(current.payoff))}<span> units</span></p>
      <dl>
        <div><dt>Yearly rate</dt><dd>${rate(current.loan.rateBps)}</dd></div>
        <div><dt>Loan number</dt><dd>${current.id}</dd></div>
        ${previous
          ? html`<div><dt>Replaced</dt><dd>Loan ${previous.id}, now ${units(previous.payoff)}</dd></div>`
          : nothing}
      </dl>
    </section>
  `;
}

const NAMES: Record<Person, string> = { ana: "Ana", lenderA: "Lender A", lenderB: "Lender B" };

function holderOf(story: Story, { loan }: LoanView): Person {
  return loan.lender === story.address("lenderB") ? "lenderB" : "lenderA";
}

function receipts(story: Story) {
  if (story.receipts.length === 0) return nothing;
  return html`
    <section class="receipts">
      <h2>Receipts</h2>
      <ol>
        ${story.receipts.map(
          ({ title, detail, url }) => html`<li>
            <strong>${title}</strong>
            <p>${detail}</p>
            ${url ? explorerLink(url) : nothing}
          </li>`,
        )}
      </ol>
    </section>
  `;
}

function explorerLink(url: string) {
  return html`<a href=${url} target="_blank" rel="noopener">See the transaction</a>`;
}

function footer(story: Story) {
  const people = (["ana", "lenderA", "lenderB"] as const).flatMap((person) => {
    const address = story.address(person);
    return address ? [{ name: NAMES[person], address }] : [];
  });
  return html`
    <footer>
      <p>
        Mudi does not lend, assess borrowers or hold funds. Unaudited: do not use it with real money.
      </p>
      <p>
        <a href=${contractUrl(deployment.contractId)} target="_blank" rel="noopener"
          >Contract <span translate="no">${shortAddress(deployment.contractId)}</span></a
        >
        <a href=${REPOSITORY} target="_blank" rel="noopener">Source code</a>
      </p>
      ${people.length
        ? html`<p class="help">
            Test accounts:
            ${people.map(
              ({ name, address }) =>
                html`<span>${name} <span translate="no">${shortAddress(address)}</span></span> `,
            )}
          </p>`
        : nothing}
    </footer>
  `;
}
