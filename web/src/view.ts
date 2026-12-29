import { type TemplateResult, html, nothing } from "lit-html";
import { contractUrl } from "../../client/network.ts";
import deployment from "../../deployments/testnet.json";
import { ana, bank, office, shop } from "./art.ts";
import { MONTHS, installments } from "./compare.ts";
import { amount, money, rate, shortAddress, toNumber } from "./format.ts";
import {
  type Activity,
  type Busy,
  EXTRA_LOAN,
  LIMIT_B,
  type LenderName,
  type Loan,
  MAX_OFFER,
  MIN_LEFT,
  type NamedOffer,
  OFFER_DAYS,
  PRINCIPAL,
  type PastLoan,
  RATE_A,
  RATE_B,
  SET_ASIDE,
  type Story,
  type View,
  payoffLimit,
  switchFee,
} from "./story.ts";

const FEE = rate(deployment.feeBps);
const REPOSITORY = "https://github.com/eduruizhipolito/mudi-loans";

const PROGRESS: Record<Busy, string> = {
  funding: "Creating test accounts. This takes about ten seconds…",
  publishing: "Setting the money aside and publishing. This can take half a minute…",
  withdrawing: "Withdrawing the money…",
  cancelling: "Cancelling the offer…",
  preparing: "Preparing the transaction…",
  signing: "Waiting for the signatures…",
  sending: "Signed. Waiting for Stellar to confirm…",
  checking: "Asking the network…",
};

const LOOK: Record<LenderName, { tone: string; picture: TemplateResult }> = {
  "Lender A": { tone: "a", picture: bank },
  "Lender B": { tone: "b", picture: shop },
  "Lender C": { tone: "c", picture: office },
};

export interface Actions {
  pay: (event: SubmitEvent) => void;
  publish: (event: SubmitEvent) => void;
  closeDialog: (event: Event) => void;
  restart: () => void;
}

export function page(story: Story, actions: Actions): TemplateResult {
  return html`
    <header class=${story.started ? "" : "large"}>
      <span class="wordmark" translate="no"><img src="./icon.svg" alt="" width="36" height="36" />mudi</span>
      ${story.started ? switcher(story) : nothing}
      <span class="quiet">Stellar testnet. Test units, not real money.</span>
    </header>
    ${story.started
      ? html`<main class="app">${story.view === "ana" ? anaView(story, actions) : lenderView(story, actions)}</main>
          ${dialog(story, actions) ?? status(story)}`
      : cover(story)}
    ${footer(story, actions)}
  `;
}

/* Cover */

function cover(story: Story) {
  return html`
    <section class="stage" aria-hidden="true">
      <div class="field a"></div>
      <div class="field b"></div>
      <div class="person">${bank}<strong>Lender A</strong><span>Charges ${rate(RATE_A)}</span></div>
      <div class="person ana">${ana}<strong>Ana</strong><span>Owes ${amount(PRINCIPAL)}</span></div>
      <div class="person on-blue">${shop}<strong>Lender B</strong><span>Offers ${rate(RATE_B)}</span></div>
    </section>
    <main class="cover">
      <h1 tabindex="-1">Leave your loan without asking your lender</h1>
      <div class="stack">
        <p>
          On Mudi your balance lives in a Stellar contract. A lender with a better rate can pay it
          off and take over in one transaction.
        </p>
        ${button(story, "Open Ana’s account", story.begin)} ${status(story)}
      </div>
    </main>
  `;
}

/* The top bar: whose account is on screen. */

function switcher(story: Story) {
  const tab = (view: View, name: string, picture: TemplateResult) => html`
    <button type="button" aria-pressed=${story.view === view} @click=${() => story.show(view)}>
      <span class="avatar" data-tone=${view === "ana" ? "ana" : "b"}>${picture}</span>${name}
    </button>
  `;
  return html`<nav class="switcher" aria-label="Whose account you see">
    ${tab("ana", "Ana", ana)} ${tab("lenderB", "Lender B", shop)}
  </nav>`;
}

/* Ana's account */

function anaView(story: Story, actions: Actions) {
  const { loan } = story;
  if (!loan) return firstLoan(story);
  return html`
    <div class="stack">
      ${loanPanel(story, loan, actions)}
      ${help([
        "The balance grows with interest. In this demo that happens every minute instead of once a day.",
        "Every payment carries the loan’s number, so the lender knows what it is for.",
        "When Lender A made the loan, it accepted that any lender you choose may pay the full balance and take over. That is why it does not sign when you leave.",
        "The accounts are new, and their keys stay in this tab. Reloading starts over.",
      ])}
    </div>
    <div class="stack">
      ${offersPanel(story, loan)} ${pastLoans(story)} ${activity(story.activity)}
    </div>
  `;
}

function firstLoan(story: Story) {
  return html`
    <section class="loan" data-tone="a">
      <div class="lender">${avatar("Lender A")}<h1 tabindex="-1">Lender A approved your loan</h1></div>
      <p class="balance">${amount(PRINCIPAL)}</p>
      <p>${rate(RATE_A)} a year, simple interest</p>
      ${button(story, "Sign and get the money", story.openLoan)}
    </section>
    <div class="stack">
      <h2>You can leave whenever you want</h2>
      <p>
        By making this loan, Lender A accepts that any lender you choose may pay it off and take
        over. It gets its full balance and half of a ${FEE} fee that the new lender pays.
      </p>
    </div>
  `;
}

function loanPanel(story: Story, loan: Loan, actions: Actions) {
  const max = toNumber(loan.outstanding - MIN_LEFT);
  return html`
    <section class="loan" data-tone=${LOOK[loan.lender].tone}>
      <div class="lender">
        ${avatar(loan.lender)}
        <h1 tabindex="-1">Your loan with ${keep(loan.lender)}</h1>
      </div>
      <p class="balance">${amount(loan.payoff)}</p>
      <dl class="figures">
        <div><dt>Rate</dt><dd>${rate(loan.rateBps)} a year</dd></div>
        <div>
          <dt>Over ${MONTHS} months</dt>
          <dd>${money(plan(loan, loan.rateBps).monthly)} a month</dd>
        </div>
        <div><dt>Loan number</dt><dd>${loan.id}</dd></div>
      </dl>
      ${max < 1
        ? html`<p>This demo keeps ${amount(MIN_LEFT)} unpaid, so there is a loan to move.</p>`
        : html`<form @submit=${actions.pay} novalidate>
            <label for="amount">Make a payment</label>
            <div class="line">
              <input id="amount" type="number" inputmode="decimal" autocomplete="off" min="1"
                max=${max.toFixed(2)} step="0.01" value="1000" aria-describedby="amount-help" />
              <button class="primary" ?disabled=${Boolean(story.busy)}>Pay</button>
            </div>
            <p class="hint" id="amount-help">From 1.00 to ${money(max)} in this demo</p>
          </form>`}
    </section>
  `;
}

function offersPanel(story: Story, loan: Loan) {
  const offers = story.offers.filter(({ from }) => from !== loan.lender);
  return html`
    <section>
      <h2>Offers for you</h2>
      ${offers.length === 0
        ? html`<p>
            No offers yet. Any lender can see your balance and offer to take over your loan at a
            better rate. New offers appear here.
          </p>`
        : html`<ul class="rows">${offers.map((offer, place) => offerRow(story, loan, offer, place === 0))}</ul>
            <p class="quiet">
              The money is already set aside. Interest compares ${MONTHS} equal monthly payments at
              nominal rates, without insurance. It is a calculated example, and the contract does
              not enforce a schedule.
            </p>`}
    </section>
  `;
}

function offerRow(story: Story, loan: Loan, offer: NamedOffer, best: boolean) {
  const saving = plan(loan, loan.rateBps).interest - plan(loan, offer.rateBps).interest;
  return html`<li class="offer">
    ${avatar(offer.from)}
    <div>
      <strong>${offer.from}</strong>
      <span>${saving > 0 ? `${money(saving)} less interest` : "No savings for you"}</span>
    </div>
    <strong class="rate">${rate(offer.rateBps)}</strong>
    <button class=${best ? "primary" : "secondary"} type="button" ?disabled=${Boolean(story.busy)}
      aria-label=${`Review ${offer.from}’s offer`} @click=${() => story.review(offer)}>
      Review
    </button>
  </li>`;
}

function pastLoans(story: Story) {
  if (story.pastLoans.length === 0) return nothing;
  const row = (past: PastLoan) => html`<li>
    ${avatar(past.lender)}
    <div>
      <strong>Loan ${past.id} with ${keep(past.lender)}</strong>
      <span role="status">
        ${past.refused
          ? "Refused: this loan is closed. No money moved, so there is no transaction."
          : "Paid in full and closed"}
      </span>
    </div>
    ${past.refused
      ? nothing
      : html`<button class="secondary" type="button" ?disabled=${Boolean(story.busy)}
          @click=${() => story.tryPastLoan(past)}>Try to pay it</button>`}
  </li>`;
  return html`<section><h2>Past loans</h2><ul class="rows">${story.pastLoans.map(row)}</ul></section>`;
}

/* Reviewing an offer, signing it and seeing what it did */

function dialog(story: Story, actions: Actions) {
  const { reviewing, switched, loan } = story;
  if (story.view !== "ana" || !loan || !(reviewing || switched)) return undefined;
  return html`<dialog aria-labelledby="dialog-title" @cancel=${actions.closeDialog}>
    ${switched ? switchedContent(story) : reviewing ? reviewContent(story, loan, reviewing) : nothing}
  </dialog>`;
}

function reviewContent(story: Story, loan: Loan, offer: NamedOffer) {
  const fee = switchFee(loan.payoff);
  const now = plan(loan, loan.rateBps);
  const next = plan(loan, offer.rateBps);
  return html`
    <h2 id="dialog-title" tabindex="-1">Move your loan to ${keep(offer.from)}</h2>
    ${handover(loan.lender, offer.from, `${rate(loan.rateBps)}`, `${rate(offer.rateBps)}`)}
    ${facts([
      [`${offer.from} pays`, `${amount(loan.payoff + fee.toLender)} to ${loan.lender}: your full balance plus ${amount(fee.toLender)}, half of the ${FEE} fee`],
      ["Mudi gets", `${amount(fee.toMudi)}, the other half, also from ${offer.from}`],
      ["You pay today", "Nothing"],
      ["You will owe", `${amount(loan.payoff)} to ${offer.from}`],
      ["Per month", `${money(next.monthly)} instead of ${money(now.monthly)}, over ${MONTHS} months`],
    ])}
    <p class="quiet">
      Only your signature is needed. It all happens together or not at all, and it stops if the
      balance goes above ${amount(payoffLimit(loan))}.
    </p>
    ${status(story)}
    <div class="actions">
      ${button(story, "Sign and switch", story.acceptOffer)}
      <button class="secondary" type="button" ?disabled=${Boolean(story.busy)}
        @click=${() => story.review(undefined)}>Not now</button>
    </div>
  `;
}

function switchedContent(story: Story) {
  const { switched } = story;
  if (!switched) return nothing;
  const { from, to, payoff, fee, rateBps, url } = switched;
  return html`
    <h2 id="dialog-title" tabindex="-1">You left ${keep(from)}</h2>
    ${handover(from, to, "Paid in full", rate(rateBps))}
    ${facts([
      [`${from} got`, `${amount(payoff)} it was owed, plus ${amount(fee.toLender)} from the fee`],
      ["Mudi got", amount(fee.toMudi)],
      ["You paid", "Nothing"],
      ["You owe", `${amount(payoff)} to ${to}`],
      ["Signatures", `Yours. ${to} signed when it published its offer, and ${from} did not have to sign`],
    ])}
    <p>${explorerLink(url, "See the transaction")}</p>
    <div class="actions">
      <button class="primary" type="button" @click=${() => story.review(undefined)}>Go to my loan</button>
    </div>
  `;
}

const handover = (from: LenderName, to: LenderName, before: string, after: string) => html`
  <div class="handover">
    <div data-tone=${LOOK[from].tone}>${LOOK[from].picture}<span>${from}</span><strong>${before}</strong></div>
    <div data-tone=${LOOK[to].tone}>${LOOK[to].picture}<span>${to}</span><strong>${after}</strong></div>
  </div>
`;

/* Lender B's account */

function lenderView(story: Story, actions: Actions) {
  return html`
    <div class="stack">
      <section class="loan" data-tone="b">
        <div class="lender">${avatar("Lender B")}<h1 tabindex="-1">Lender B</h1></div>
        <p>Ready to withdraw</p>
        <p class="balance">${amount(story.availableToB)}</p>
        ${story.availableToB > 0n ? button(story, "Withdraw", story.withdrawFromB) : nothing}
        <label for="limit">Daily limit</label>
        <meter id="limit" min="0" max=${toNumber(LIMIT_B)} value=${toNumber(story.spentByB)}></meter>
        <p class="hint">${amount(story.spentByB)} of ${amount(LIMIT_B)} used today</p>
      </section>
      ${help([
        "Lender B uses a smart account. The key it lends with can pay out up to its daily limit, and money set aside for offers counts.",
        `An offer sets ${amount(SET_ASIDE)} aside in Lender B’s own contract: enough for a balance of up to ${amount(MAX_OFFER)} and the ${FEE} fee. What the switch does not use can be withdrawn.`,
        "Lender B does not need to be online when the borrower accepts.",
      ])}
    </div>
    <div class="stack">
      ${borrowerPanel(story, actions)}
      ${activity(story.activity.filter(({ detail }) => detail.includes("Lender B")))}
    </div>
  `;
}

function borrowerPanel(story: Story, actions: Actions) {
  const { loan, offerFromB } = story;
  const mine = loan?.lender === "Lender B";
  return html`
    <section class="stack">
      <h2>${mine ? "Your borrowers" : "Loans open to offers"}</h2>
      ${loan
        ? html`<ul class="rows"><li>
            <span class="avatar" data-tone="ana">${ana}</span>
            <div>
              <strong>Ana owes ${amount(loan.payoff)}</strong>
              <span>Loan ${loan.id}, ${mine ? "with you" : `with ${loan.lender}`}</span>
            </div>
            <strong class="rate">${rate(loan.rateBps)}</strong>
          </li></ul>`
        : html`<p>No loans yet. Ana’s will appear here when she signs it.</p>`}
      ${offerFromB ? openOffer(story, offerFromB, loan) : loan && !mine ? offerForm(story, loan, actions) : nothing}
      ${story.spentByB > 0n ? secondLoan(story) : nothing}
    </section>
  `;
}

function offerForm(story: Story, loan: Loan, actions: Actions) {
  const max = loan.rateBps / 100 - 1;
  return html`<form @submit=${actions.publish} novalidate>
    <label for="rate">Your rate for Ana, % a year</label>
    <div class="line">
      <input id="rate" type="number" inputmode="decimal" autocomplete="off" min="1" max=${max}
        step="0.01" value=${RATE_B / 100} aria-describedby="rate-help" />
      <button class="primary" ?disabled=${Boolean(story.busy)}>Sign and publish offer</button>
    </div>
    <p class="hint" id="rate-help">
      From 1 to ${max}. Sets ${amount(SET_ASIDE)} aside, and stays open for ${OFFER_DAYS} days.
    </p>
  </form>`;
}

function openOffer(story: Story, offer: NonNullable<Story["offerFromB"]>, loan: Loan | undefined) {
  const live = loan?.id === offer.loanId;
  return html`<div class="notice good">
    <strong>${live ? `Your offer at ${rate(offer.rateBps)} is open.` : "This loan moved to another lender."}</strong>
    ${live
      ? `Ana can accept it until ${day(offer.expiresAt)}, without waiting for you.`
      : "Cancel your offer to get the money back."}
    <button class="secondary" type="button" ?disabled=${Boolean(story.busy)}
      @click=${story.cancelFromB}>Cancel offer</button>
  </div>`;
}

function secondLoan(story: Story) {
  if (story.limitRefused) {
    return html`<div class="notice" role="alert">
      <strong>Your own account refused.</strong>
      Lending ${amount(EXTRA_LOAN)} more would go over its limit of ${amount(LIMIT_B)} a day. Mudi
      did not decide this. No money moved.
    </div>`;
  }
  return html`<div>
    <button class="secondary flush" type="button" ?disabled=${Boolean(story.busy)}
      @click=${story.lendMoreFromB}>Lend Ana ${amount(EXTRA_LOAN)} more</button>
  </div>`;
}

/* Pieces shared by both accounts */

function activity(list: Activity[]) {
  if (list.length === 0) return nothing;
  return html`<section>
    <h2>Activity</h2>
    <ol class="rows">
      ${list.map(
        ({ title, detail, url, at }) => html`<li>
          <time datetime=${at.toISOString()}>${clock(at)}</time>
          <div><strong>${title}</strong><span>${detail}</span></div>
          ${explorerLink(url, "Receipt", `Receipt: ${title}`)}
        </li>`,
      )}
    </ol>
  </section>`;
}

function status(story: Story) {
  const { busy, notice, sentUrl } = story;
  return html`<div class="status" role="status">
    ${busy
      ? html`<p class="working">
          ${PROGRESS[busy]} ${sentUrl ? explorerLink(sentUrl, "See the transaction") : nothing}
        </p>`
      : notice
        ? html`<div class="notice">
            <strong>${notice.title}.</strong> ${notice.detail}
            ${notice.url ? explorerLink(notice.url, "See the transaction") : nothing}
            <button class="link" type="button" @click=${story.dismiss}>Close</button>
          </div>`
        : nothing}
  </div>`;
}

const help = (points: string[]) => html`<details>
  <summary>How this works</summary>
  <ul>${points.map((point) => html`<li>${point}</li>`)}</ul>
</details>`;

const avatar = (name: LenderName) =>
  html`<span class="avatar" data-tone=${LOOK[name].tone}>${LOOK[name].picture}</span>`;

function button(story: Story, label: string, action: () => void) {
  return html`<button class="primary" type="button" ?disabled=${Boolean(story.busy)}
    @click=${action}>${label}</button>`;
}

const facts = (rows: [string, string][]) => html`<dl class="facts">
  ${rows.map(([term, detail]) => html`<dt>${term}</dt><dd>${detail}</dd>`)}
</dl>`;

const plan = (loan: Loan, rateBps: number) => installments(toNumber(loan.payoff), rateBps);

/** Keeps a lender's name on one line. */
const keep = (name: string) => name.replace(" ", "\u00a0");

const clock = (at: Date) =>
  at.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

const day = (seconds: bigint) =>
  new Date(Number(seconds) * 1_000).toLocaleDateString("en-US", { month: "long", day: "numeric" });

const explorerLink = (url: string, label: string, full = label) =>
  html`<a href=${url} target="_blank" rel="noopener" aria-label=${full}>${label}</a>`;

function footer(story: Story, actions: Actions) {
  const who = [["Loans contract", deployment.contractId] as const, ...story.addresses];
  return html`
    <footer class="quiet">
      <span>Unaudited demo.</span>
      <a href=${REPOSITORY} target="_blank" rel="noopener">Source code</a>
      ${who.map(([name, address]) =>
        address.startsWith("C")
          ? html`<a href=${contractUrl(address)} target="_blank" rel="noopener"
              >${name} <span translate="no">${shortAddress(address)}</span></a>`
          : html`<span>${name} <span translate="no">${shortAddress(address)}</span></span>`,
      )}
      ${story.started
        ? html`<button class="link" type="button" @click=${actions.restart}>Start over</button>`
        : nothing}
    </footer>
  `;
}
