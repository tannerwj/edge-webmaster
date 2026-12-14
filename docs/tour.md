# A day with your website agents

These screenshots show synthetic websites and answers in a disposable workspace running version 0.20.0. The examples illustrate decisions you and your agents can make with the product. [Set up your first website](start.md).

## Decide which site needs attention

Open **Sites**. Each card shows a reason to investigate, the date of the evidence and a link into the work. In the sample below Northwind has a search alert and eight open findings. Before asking for a rewrite, check the alert. The clicks in this example are unchanged. The configured threshold is what triggered it.

![Sites page with portfolio filters, dated findings, per-site provider links and open work](tour/portfolio.png)

Give a coordinator read access to the intended websites. Ask it to start with `sites.inbox({})`, follow the cursors and use the suggested reads to check the strongest evidence. A separate [one-website grant](sites.md#set-up-access) lets a specialist work only on its assigned site.

## Inspect a recommendation that went to someone else

In **AI visibility → Studies**, open a study and choose **Recommendation gaps**. Here, a brand fell from 10 recommendations in 10 answers to 10 in 11. One answer cited the site and recommended Sparrow. Removing the day of that answer can erase the apparent decline.

![Study detail showing one citation without a recommendation and the range of changes when excluding one day](tour/gaps.png)

Open **Inspect example** and **Compare a recommendation**. Check the exact text and the sources behind both choices. Ask an agent to identify a supportable difference in the product, price or evidence. If the pattern repeats, use the [answer map](sites.md#map-questions-to-pages-and-firsthand-evidence) to identify the best page to improve. Repeat the same study to measure the result.

## Rehearse a change before publishing

In **Pages → Explore internal navigation**, try retiring a category. Here, even after adding a link to the order page, one other page loses its route from the homepage. The agent can test another link against the same inventory before editing any code.

![Navigation simulation with a retired category, a proposed link, one lost route and changes in page dependencies](tour/map-impact.png)

Use the site's [build or crawler observations](builds.md) for a release preview. Have its deployment agent verify the live URLs afterward. Record deployment IDs so a later session can see what happened.

## Review the work from a phone

| Owner inbox | Proof submitted by an agent | Release retest |
| --- | --- | --- |
| ![One blocked owner decision](tour/inbox-owner.png) | ![Evidence from a failed touch interaction](tour/task-review-phone.png) | ![Two resolved findings and one new structured data issue](tour/release-phone.png) |
| Check the decision and open the next read. | Reproduce the behavior before accepting the task. | Verify the new issue after confirming earlier fixes. |

The [priority inbox](sites.md#start-with-the-priority-inbox) separates decisions from investigations. Agent claims expire, each handoff has a revision and a review can send work back. A site writer can prepare a [submission](sites.md#review-a-submission) for the owner to check. Spending on an answer engine requires a separate approval.
