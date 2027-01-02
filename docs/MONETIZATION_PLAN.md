# FriendCheck — Website Monetization Plan

**Status:** Strategic direction documented; monetization implementation is not approved or active by this document alone.  
**Working branch:** `Development`  
**Product authority:** User  
**Product source:** [PRODUCT_SPEC.md](../PRODUCT_SPEC.md)  
**Current project state:** [PROJECT_STATUS.md](PROJECT_STATUS.md)

## 1. Purpose

The long-term goal is to make the Devdas74 project ecosystem financially sustainable and use legitimate website/app revenue to help fund continued development of FriendCheck and LiveStagix.

Monetization must support the product rather than weaken it. FriendCheck's core promise is a quick, mobile-first, low-friction quiz experience. Revenue features must not compromise quiz completion, privacy, security, accessibility, or trust.

This is a staged plan, not a claim that any advertising account, payment system, or revenue stream is already active.

## 2. Monetization channels and status

| Channel                                    | Intended role                                                                                                   | Current status                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Google AdSense — Devdas74-owned websites   | Primary website-advertising route, subject to each site's eligibility and approval                              | Planned; no approval or earnings verified                  |
| Google AdSense — FriendCheck website       | Monetize suitable site traffic once the site has sufficient useful content, policy disclosures, and eligibility | Planned; not implemented or approved                       |
| Google AdMob — a future native Android app | Separate app-advertising route if a native app is built and the economics justify it                            | Future possibility; FriendCheck is currently web/PWA-first |
| FriendCheck Premium creator features       | Optional paid enhancements after real demand is demonstrated                                                    | Hypotheses only; no prices or launch approved              |
| Sponsored quizzes / partnerships           | Later commercial option, with clear sponsorship labelling and creator/user trust protections                    | Later-stage idea; not implemented                          |

AdSense and AdMob are separate products and approval processes. Do not assume that approval for one property or product automatically covers another.

## 3. Website advertising strategy

### 3.1 Sequence

1. Build and improve the websites and their useful, original content.
2. Launch and stabilize the core FriendCheck experience; measure real usage and identify the pages that receive meaningful traffic.
3. Review each site's content quality, navigation, privacy notice, cookie/advertising disclosures, contact/about information, and applicable advertising-program policies.
4. Check current Google eligibility and policy requirements for each exact site/property. Confirm the hosting and domain configuration are supported; do not infer eligibility from a working GitHub Pages or Cloudflare Pages deployment.
5. Apply to the relevant advertising program only when the site is ready. Approval is external and not guaranteed.
6. If approved, introduce restrained placements, test the mobile experience, and monitor performance, policy status, user complaints, and site speed.
7. Expand or adjust placements only when evidence shows that the user experience remains acceptable.

Do not add ad code, SDKs, or placeholders merely to make the site appear monetized before the readiness and approval gates are met.

### 3.2 Placement and experience rules

- Never place ads where they obscure quiz questions, answer choices, the submit action, the score, correct-answer feedback, or essential navigation.
- Never interrupt an active quiz with an interstitial, forced wait, pop-up, or ad-triggered redirect.
- Never make an ad look like a quiz option, system message, download control, or FriendCheck action.
- Do not require an ad interaction to create a quiz, participate, submit, or view results.
- Prefer clearly separated placements on non-critical surfaces, such as suitable informational/content pages or dashboard areas where an ad does not disrupt a task.
- Keep mobile layouts usable; avoid layout shifts, excessive density, sticky overlays that cover content, and placements that cause accidental taps.
- Respect applicable consent, privacy, child-safety, and advertising rules. Do not introduce unnecessary personal-data collection or cross-site tracking.
- If ads materially reduce completion, accessibility, performance, or user trust, reduce or remove the offending placement.

### 3.3 Revenue expectations

Advertising revenue depends on traffic, geography, content, viewability, advertiser demand, policy compliance, and program approval. Do not forecast guaranteed earnings or treat impressions/clicks as a reliable funding commitment. Never encourage users to click ads or generate invalid traffic.

## 4. FriendCheck product monetization — quiz-specific purchases

**Approved product direction (2027-01-02); payment implementation not yet approved.**

FriendCheck will not offer monthly user subscriptions or a user-level Premium account. A creator purchases a specific capability for a specific quiz. Examples may include special visual elements/themes, a larger question allowance, custom presentation features, or a time-limited feature.

The entitlement belongs to the quiz ID. Users do not receive, store, enter, or manage licence keys. Multiple purchased capabilities are represented as separate server-side entitlements and shown as enabled features on that quiz.

### Purchase and publication journey

1. Save the quiz draft server-side before checkout.
2. Create a unique payment order bound to the quiz ID, service, amount and currency.
3. Send the user to the provider checkout.
4. Verify payment using trusted server-side confirmation (signed webhook and/or authenticated provider status lookup). A client-side redirect or success screen is not sufficient.
5. Record the transaction idempotently and attach the entitlement to the quiz.
6. Automatically publish once payment and normal publication validation succeed.

If confirmation is pending or ambiguous, preserve the draft and order, reconcile with the provider, and do not request a second payment while the first order is unresolved. Duplicate webhooks or retries must not duplicate entitlements or charges.

### Recovery and identity

Purchases are not linked to a conventional user account or device. They remain associated with the purchased quiz. QR pairing gives a newly authorized device access to the same Creator Space and therefore to the quiz's recorded entitlements. Losing all authorized devices means the user loses access to the Space; purchase records remain available for financial reconciliation but do not become an account-recovery credential.

### Implementation boundary

No payment provider is selected. Before integration, assess provider fees, India payment support, webhook/status reliability, refunds/disputes, tax/consumer obligations, and compatibility with the current Cloudflare Free/no-card constraint. No account creation, provider terms acceptance, billing activation, paid infrastructure, checkout, or entitlement enforcement is authorized until the user separately approves a concrete provider and cost proposal.

## 5. Sponsored quizzes and partnerships

Sponsored quizzes may be explored only after FriendCheck has a stable audience and a clear moderation/brand-safety process.

Any sponsorship must:

- Be clearly and conspicuously labelled as sponsored.
- Preserve creator control and the ordinary participant experience.
- Not disguise advertising as a neutral quiz or manipulate scores/results.
- Not require participants to disclose unnecessary personal information.
- Have review, rejection, reporting, and removal processes.
- Comply with applicable advertising, consumer-protection, and platform policies.

No sponsored-content marketplace, sponsor dashboard, or commercial partnership system is approved or implemented.

## 6. Privacy, safety, and compliance gates

Before enabling any advertising or paid commercial feature:

- Review the actual data flows and update the privacy notice and relevant disclosures.
- Identify cookies, local storage, analytics, ad identifiers, and third-party scripts introduced by the integration.
- Collect only what is necessary and provide required consent/choice controls for the applicable jurisdictions.
- Review age-related and child-directed-content obligations; do not assume a general audience exemption.
- Confirm the advertising provider's current publisher policies, prohibited-content rules, placement requirements, and account/site approval status.
- Keep secrets and account credentials out of source code, client bundles, URLs, and logs.
- Verify that advertising scripts do not expose creator recovery credentials, private quiz data, answer keys, or participant records.
- Test performance, accessibility, mobile rendering, quiz completion, and error handling before rollout.

Policy and eligibility requirements change. Re-check current primary provider documentation at the time of application and implementation rather than relying on this plan as legal or policy advice.

## 7. Cost and platform guardrails

- Preserve the current Cloudflare Free-first operating model.
- Do not activate billing, purchase paid services, add paid APIs, or provision paid infrastructure without explicit approval.
- Do not add a payment provider or subscription system as part of the current MVP.
- Advertising integrations must be evaluated for their effect on bundle size, third-party requests, privacy, and performance.
- Track unavoidable operating costs and revenue separately. Do not treat gross ad revenue as profit.
- Keep production deployment, DNS changes, and account-level monetization configuration behind their existing approval boundaries.

## 8. Measurement and review

Use privacy-conscious aggregate measurements. Review:

- Useful traffic and returning visitors by site/page.
- Quiz creation starts and completions.
- Published quizzes receiving participants.
- Participant completion and result-page access.
- Page performance and Core Web Vitals.
- Ad impressions/revenue only through approved provider reporting.
- Complaints, accidental taps, accessibility regressions, policy warnings, and user drop-off.

Do not collect identifiable participant-level behavioural data solely to improve ad targeting. Compare the user-experience impact before and after any advertising change.

## 9. Rollout order

1. **Product readiness:** deliver a stable, useful website and improve original content.
2. **Measurement readiness:** establish privacy-conscious aggregate product metrics and a baseline.
3. **Policy readiness:** verify disclosures, consent requirements, hosting/domain compatibility, and current provider eligibility.
4. **Website advertising:** apply for AdSense where eligible; implement restrained placements only after approval.
5. **Evaluate:** review revenue, costs, performance, user feedback, and policy health before expanding.
6. **Premium validation:** interview/observe creators and test demand before choosing features or prices.
7. **Premium implementation:** separate approval and design review; no automatic commitment.
8. **Sponsorship:** consider only after audience, moderation, and disclosure processes are mature.
9. **Native app advertising:** consider AdMob only if a native Android app is actually pursued and the user experience/business case supports it.

The sequence is intentionally evidence-led. Do not skip directly to payment integration or aggressive advertising.

## 10. Decisions, proposals, and non-decisions

### Agreed strategic direction

- Legitimate monetization should eventually help fund continued FriendCheck and LiveStagix development.
- Website advertising is the first monetization route to investigate, with AdSense as the proposed provider subject to eligibility and approval.
- FriendCheck should remain useful without payment; advertising must not obstruct its core quiz flow.
- A future native Android app would use a separately evaluated app-advertising route such as AdMob, not assume website AdSense is sufficient.

### Proposals / hypotheses only

- Exact AdSense properties and application timing.
- Premium feature bundle and any price points, including ₹29 / ₹49 / ₹99.
- Sponsored quizzes and partnerships.
- Any premium/ad-free entitlement model.

### Not implemented or verified

- No AdSense or AdMob approval has been verified.
- No ad placement, ad SDK, advertising account integration, payment provider, checkout, subscription, billing, Premium entitlement, or sponsored-content system is implemented by this plan.
- No monetization revenue is verified.
- Hosting/domain eligibility and current provider-policy compliance have not been established by this documentation.

### Approval boundary

This document records the strategy and research sequence. It does not authorize account creation, accepting provider terms, enabling billing, adding third-party scripts/SDKs, changing privacy/data collection, implementing payments, or deploying monetization code. Those steps require a concrete proposal and approval where they affect accounts, privacy, costs, or production.
