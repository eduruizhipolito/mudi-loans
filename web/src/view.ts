import { type TemplateResult, html, nothing } from "lit-html";
import { contractUrl } from "../../client/network.ts";
import deployment from "../../deployments/testnet.json";
import { ana, bank, shop } from "./art.ts";
import { MONTHS, installments } from "./compare.ts";
import { amount, money, rate, shortAddress, toNumber } from "./format.ts";
import {
  type Busy,
  EXTRA_LOAN,
  LIMIT_B,
  MAX_OFFER,
  MAX_PAYMENT,
  MIN_PAYMENT,
  OFFER_DAYS,
  PRINCIPAL,
  RATE_A,
  RATE_B,
  RATE_C,
  SET_ASIDE,
  type Story,
  payoffLimit,
  switchFee,
} from "./story.ts";

const FEE = rate(deployment.feeBps);
const REPOSITORY = "https://github.com/eduruizhipolito/mudi-loans";

const PROGRESS: Record<Busy, string> = {
  funding: "Creating the accounts of Ana and Lender A…",
  offering: "Two lenders are setting their money aside for Ana. This can take half a minute…",
  preparing: "Preparing the transaction…",
  signing: "Waiting for the signatures…",
  sending: "Signed. Sending the payment and waiting for Stellar to confirm…",
  checking: "Asking the contract…",
};

export interface Actions {
  pay: (event: SubmitEvent) => void;
  restart: () => void;
}

interface Scene {
  main: TemplateResult;
  side: TemplateResult | typeof nothing;
}

export function page(story: Story, actions: Actions): TemplateResult {
  const { main, side } = scene(story, actions);
  return html`
    <header>
      <span class="wordmark" translate="no">mudi</span>
      <span class="quiet">Stellar testnet. Amounts are test units. Do not use real money.</span>
    </header>
    ${stage(story)}
    <main>
      <div class="column">${main} ${status(story)}</div>
      <div class="column">${side} ${receipts(story)}</div>
    </main>
    ${footer(story)}
  `;
}

/* The stage: who Ana owes, and money on its way. */

/** Where each person stands, as a share of the stage's width. */
const PLACE = { lenderA: "17%", ana: "50%", lenderB: "83%" };

function stage(story: Story) {
  const { current, previous, step } = story;
  const { from, to, value } = transfer(story);
  const sending = story.busy === "sending";
  const lines = captions(story);
  return html`
    <section
      class="stage"
      aria-label="Who Ana owes"
      data-owes=${previous ? "b" : current ? "a" : "none"}
    >
      <div class="field a"></div>
      <div class="field b"></div>
      <div class="person">${bank}<strong>Lender A</strong><span>${lines.a}</span></div>
      <div class="person ana">${ana}<strong>Ana</strong><span>${lines.ana}</span></div>
      <div class="person on-blue">${shop}<strong>Lender B</strong><span>${lines.b}</span></div>
      <svg class="ropes" aria-hidden="true" viewBox="0 0 600 400" preserveAspectRatio="none">
        <path class="rope to-a" d="M100 232Q195 330 278 268" />
        <path class="rope to-b edge" d="M322 268Q405 330 521 240" />
        <path class="rope to-b" d="M322 268Q405 330 521 240" />
      </svg>
      ${step === "closed"
        ? nothing
        : html`<div
            class="track"
            aria-hidden="true"
            ?data-moving=${sending}
            style="transform: translateX(${sending ? PLACE[to] : PLACE[from]})"
          >
            <span class="coin">${amount(value)}</span>
          </div>`}
    </section>
  `;
}

function transfer(story: Story) {
  switch (story.step) {
    case "pay":
      return { from: "ana", to: "lenderA", value: story.payment } as const;
    case "offer":
    case "review":
      return { from: "lenderB", to: "lenderA", value: paidToA(story.current?.payoff ?? 0n) } as const;
    default:
      return { from: "lenderA", to: "ana", value: PRINCIPAL } as const;
  }
}

/** Lender A gets the balance and half of the fee. */
const paidToA = (payoff: bigint) => payoff + switchFee(payoff).toLender;

function captions(story: Story) {
  const { current, previous, step } = story;
  if (!current) {
    return {
      a: `Lends ${amount(PRINCIPAL)} at ${rate(RATE_A)}`,
      ana: `Needs ${amount(PRINCIPAL)}`,
      b: "Not in the story yet",
    };
  }
  const owed = amount(current.payoff);
  if (previous) {
    return {
      a: `Paid in full, plus ${amount(story.fee.toLender)}`,
      ana: `${money(monthly(story, RATE_B))} a month over ${MONTHS} months`,
      b: `Ana owes ${owed} at ${rate(RATE_B)}`,
    };
  }
  const deciding = step === "offer" || step === "review";
  return {
    a: `Ana owes ${owed} at ${rate(RATE_A)}`,
    ana: deciding
      ? `${money(monthly(story, RATE_A))} a month over ${MONTHS} months`
      : `Received ${amount(PRINCIPAL)}`,
    b: deciding && story.offers.length > 0 ? `Offers ${rate(RATE_B)} for the same ${owed}` : "Getting ready",
  };
}

const monthly = (story: Story, bps: number) =>
  installments(toNumber(story.current?.payoff ?? 0n), bps).monthly;

/* What the person reads and does at each step. */

function scene(story: Story, actions: Actions): Scene {
  switch (story.step) {
    case "start":
      return startScene(story);
    case "open":
      return openScene(story);
    case "pay":
      return payScene(story, actions);
    case "offer":
      return offerScene(story);
    case "review":
      return story.busy ? switchingScene(story) : reviewScene(story);
    case "closed":
      return closedScene(story, actions);
  }
}

function startScene(story: Story): Scene {
  return {
    main: html`
      ${heading("Leave your loan without asking your lender")}
      <p>
        Ana’s balance lives in a Stellar contract. A lender with a better rate can pay it and take
        over in one transaction. You play Ana and the lenders.
      </p>
      ${button(story, "Create the test accounts", story.begin)}
    `,
    side: html`
      <h2>What you will do</h2>
      <ol class="plan">
        <li>Lend ${amount(PRINCIPAL)} to Ana as Lender A</li>
        <li>Pay part of it as Ana</li>
        <li>Compare the offers of two lenders, and accept the best one with Ana’s signature alone</li>
        <li>Try to pay the old loan, and to borrow more than Lender B’s limit</li>
      </ol>
      <p class="quiet">
        The accounts are new and hold test funds. Their keys stay in this tab, so reloading starts
        over.
      </p>
    `,
  };
}

function openScene(story: Story): Scene {
  return {
    main: html`
      ${heading(`Lender A lends Ana ${amount(PRINCIPAL)}`)}
      <p>The money goes straight to Ana. Mudi does not keep any of it.</p>
      ${button(story, "Sign and open the loan", story.openLoan)}
    `,
    side: facts([
      ["Payment", html`<strong>Lender A pays Ana ${amount(PRINCIPAL)}</strong>`],
      ["Rate", `${rate(RATE_A)} a year, nominal, simple interest`],
      ["Rule", `Any lender Ana chooses may pay this balance and take over. Lender A accepts it now, and would get half of a ${FEE} fee`],
      ["Lender A", "Uses a smart account. The contract checks its signature like any other"],
      ["Signatures", "Lender A and Ana"],
    ]),
  };
}

function payScene(story: Story, actions: Actions): Scene {
  return {
    main: html`
      ${heading("Ana pays part of the loan")}
      <form @submit=${actions.pay} novalidate>
        <label for="amount">Amount for Lender A</label>
        <input id="amount" name="amount" type="number" inputmode="decimal" autocomplete="off"
          min=${MIN_PAYMENT} max=${MAX_PAYMENT} step="0.01" value="1000"
          aria-describedby="amount-help" />
        <p class="quiet" id="amount-help">
          From ${MIN_PAYMENT} to ${money(MAX_PAYMENT)}, so there is a balance left to move.
        </p>
        <button class="primary" ?disabled=${Boolean(story.busy)}>Sign and pay</button>
      </form>
    `,
    side: html`
      <h2>Ana owes ${amount(story.current?.payoff ?? 0n)} now</h2>
      <p>
        Interest is added every ${deployment.periodSeconds} seconds in this demo, so you can watch
        it grow. In real use it would be once a day. A payment covers interest first.
      </p>
      <p>
        The payment carries the number of this loan, ${story.current?.id}. A lender with many loans
        can tell what each payment is for.
      </p>
    `,
  };
}

function offerScene(story: Story): Scene {
  if (story.offers.length === 0) return waitingScene(story);
  const balance = toNumber(story.current?.payoff ?? 0n);
  const stay = installments(balance, RATE_A).interest;
  const move = installments(balance, RATE_B).interest;
  const other = installments(balance, RATE_C).interest;
  const hasC = story.offers.some(({ rateBps }) => rateBps === RATE_C);
  return {
    main: html`
      ${heading(hasC ? "Two lenders compete for Ana’s loan" : "Lender B has an offer for Ana’s loan")}
      <p>
        ${hasC ? `Lender B offers ${rate(RATE_B)} and Lender C offers ${rate(RATE_C)}.` : `Lender B offers ${rate(RATE_B)}.`}
        The money is already set aside, so Ana can accept for ${OFFER_DAYS} days without waiting for
        anyone. Lender A does not have to approve it.
      </p>
      ${button(story, "Review Lender B’s offer", story.review)}
    `,
    side: html`
      <h2>Total interest over ${MONTHS} equal monthly payments</h2>
      <dl class="bars">
        <dt>Lender A</dt>
        <dd class="a">${money(stay)}</dd>
        ${hasC
          ? html`<dt>Lender C</dt>
              <dd class="c" style="width: ${(100 * other) / stay}%">${money(other)}</dd>`
          : nothing}
        <dt>Lender B</dt>
        <dd class="b" style="width: ${(100 * move) / stay}%">${money(move)}</dd>
      </dl>
      <p>
        <strong>${money(stay - move)} less interest with Lender B.</strong> Calculated example at nominal annual
        rates, without insurance. Lender B pays the ${FEE} fee for the switch, not Ana. The contract does not enforce a monthly schedule.
      </p>
    `,
  };
}

function waitingScene(story: Story): Scene {
  return {
    main: html`
      ${heading("Ana’s loan is open to offers")}
      <p>
        Any lender can see the balance and offer to take it over. Each one keeps the money for its
        offer in its own contract.
      </p>
      ${story.busy ? nothing : button(story, "Look for offers again", story.lookForOffers)}
    `,
    side: nothing,
  };
}

function reviewScene(story: Story): Scene {
  const { current } = story;
  if (!current) return offerScene(story);
  const owed = amount(current.payoff);
  const fee = switchFee(current.payoff);
  return {
    main: html`
      ${heading("Check it before Ana signs")}
      <p>
        Everything happens together or not at all. Ana pays nothing today. If Lender A’s account
        refused the money, Mudi would keep it for Lender A and Ana could still leave.
      </p>
      <div class="actions">
        ${button(story, "Sign and switch", story.acceptOffer)}
        <button class="secondary" type="button" @click=${story.backToOffer}>Back</button>
      </div>
    `,
    side: facts([
      ["Signatures", html`<strong>Only Ana’s.</strong> Lender B signed when it published the offer`],
      ["Payment", html`<strong>Lender B pays off the ${owed} Ana owes Lender A</strong>`],
      [
        "Fee",
        `Lender B also pays ${FEE}: ${amount(fee.toLender)} to Lender A and ${amount(fee.toMudi)} to Mudi. Ana pays none of it`,
      ],
      ["Old loan", "Closed, with nothing left to pay"],
      ["New loan", `Ana owes Lender B ${owed} at ${rate(RATE_B)}. Its offer contract collects what she pays`],
      [
        "Lender B",
        `Set ${amount(SET_ASIDE)} aside, for a balance of up to ${amount(MAX_OFFER)} and the fee. It gets back what this does not use`,
      ],
      ["Monthly", `${money(monthly(story, RATE_B))} instead of ${money(monthly(story, RATE_A))}`],
      [
        "Safety limit",
        `One more period of interest is accepted. Above ${amount(payoffLimit(current))}, it stops and no money moves`,
      ],
    ]),
  };
}

function switchingScene(story: Story): Scene {
  return {
    main: heading("Switching lenders"),
    side: signatures(story.busy === "sending"),
  };
}

function closedScene(story: Story, actions: Actions): Scene {
  return {
    main: html`
      ${heading("Ana now owes Lender B, not Lender A")}
      <p>
        Loan ${story.previous?.id} closed and loan ${story.current?.id} opened in the same
        transaction. Lender B paid for all of it:
      </p>
      ${facts([
        ["Lender A", `${amount(story.paidOff)} it was owed, plus ${amount(story.fee.toLender)} from the fee`],
        ["Mudi", `${amount(story.fee.toMudi)}, the other half of the ${FEE} fee`],
        ["Ana", "No fee. She owes the same balance at a lower rate"],
      ])}
      ${story.oldLoanRefused
        ? html`<div class="notice" role="alert">
            <strong>Rejected. No money moved.</strong>
            Loan ${story.previous?.id} is closed. The check before sending stopped the payment, so
            there is no transaction.
          </div>`
        : button(story, "Try to pay the old loan", story.tryOldLoan)}
      <button class="secondary flush" type="button" @click=${actions.restart}>Start over</button>
    `,
    side: html`
      ${signatures(true)}
      ${extraLoan(story)}
    `,
  };
}

function extraLoan(story: Story) {
  switch (story.extraLoan) {
    case "refused":
      return html`<div class="notice" role="alert">
        <strong>Lender B’s own account refused.</strong>
        It is a smart account and already set ${amount(SET_ASIDE)} aside today, so
        ${amount(EXTRA_LOAN)} more would go over its limit of ${amount(LIMIT_B)}. Mudi did not decide this. No money moved.
      </div>`;
    case "opened":
      return html`<div class="notice" role="alert">
        <strong>Lender B lent ${amount(EXTRA_LOAN)} more.</strong>
        A day has passed since its offer, so its limit of ${amount(LIMIT_B)} was available again.
      </div>`;
    default:
      return button(story, `Ask Lender B for ${amount(EXTRA_LOAN)} more`, story.askForMore);
  }
}

/* Pieces shared by the steps. */

/** Keeps "Lender A" and "Lender B" on one line. */
const heading = (text: string) =>
  html`<h1 tabindex="-1">${text.replaceAll("Lender ", "Lender\u00a0")}</h1>`;

function button(story: Story, label: string, action: () => void) {
  return html`<button class="primary" type="button" ?disabled=${Boolean(story.busy)}
    @click=${action}>${label}</button>`;
}

function facts(rows: [string, string | TemplateResult][]) {
  return html`<dl class="facts">
    ${rows.map(([term, detail]) => html`<dt>${term}</dt><dd>${detail}</dd>`)}
  </dl>`;
}

function signatures(signed: boolean) {
  const state = html`<strong>${signed ? "Signed" : "Waiting"}</strong>`;
  return html`
    <h2>Who signed the switch</h2>
    ${facts([
      ["Ana", state],
      ["Lender B", html`<strong>Not needed now.</strong> It signed when it published its offer.`],
      ["Lender A", html`<strong>Not needed.</strong> It accepted this rule when it opened the loan.`],
    ])}
  `;
}

function status({ busy, notice, sentUrl }: Story) {
  return html`
    <div class="status" role="status">
      ${busy
        ? html`<p>${PROGRESS[busy]} ${sentUrl ? explorerLink(sentUrl) : nothing}</p>`
        : nothing}
      ${notice && !busy
        ? html`<div class="notice">
            <strong>${notice.title}.</strong> ${notice.detail}
            ${notice.url ? explorerLink(notice.url) : nothing}
          </div>`
        : nothing}
    </div>
  `;
}

function receipts({ receipts: list }: Story) {
  if (list.length === 0) return nothing;
  return html`
    <details>
      <summary>Receipts (${list.length})</summary>
      <ol class="receipts">
        ${list.map(
          ({ title, detail, url }) =>
            html`<li><strong>${title}.</strong> ${detail}. ${explorerLink(url)}</li>`,
        )}
      </ol>
    </details>
  `;
}

const explorerLink = (url: string) =>
  html`<a href=${url} target="_blank" rel="noopener">See the transaction</a>`;

const smartAccountLink = (name: string, address: string) =>
  html`<a href=${contractUrl(address)} target="_blank" rel="noopener"
    >${name} <span translate="no">${shortAddress(address)}</span></a
  >`;

function footer(story: Story) {
  const ana = story.address("ana");
  const lenderA = story.address("lenderA");
  const lenderB = story.address("lenderB");
  return html`
    <footer class="quiet">
      <span>Unaudited demo.</span>
      <a href=${contractUrl(deployment.contractId)} target="_blank" rel="noopener"
        >Contract <span translate="no">${shortAddress(deployment.contractId)}</span></a
      >
      <a href=${REPOSITORY} target="_blank" rel="noopener">Source code</a>
      ${ana ? html`<span>Ana <span translate="no">${shortAddress(ana)}</span></span>` : nothing}
      ${lenderA ? smartAccountLink("Lender A", lenderA) : nothing}
      ${lenderB ? smartAccountLink("Lender B", lenderB) : nothing}
    </footer>
  `;
}
