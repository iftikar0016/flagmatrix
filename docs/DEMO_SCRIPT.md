# Demo video script (about 2 minutes)

Before recording:

- Run `npm run seed` to reset the six flags, the two segments and the metric.
- Run `npm run dev` and wait until the shop (5173), the server (4400) and the Studio (5180) are all up.
- Open the Flagsmith dashboard in a second tab on the Development environment.
- Optional: do one throwaway scan first, so Chromium and the Groq model are warm.
- The agent takes one to three minutes per finding. Record straight through and cut the waiting in editing.

## 1. Hook (20 s)

- **Show:** the shop on the phone viewport. Add a mug and pay: it works. In Flagsmith, show the six flags, with the sticky bar on for `mobile_users` and the tall banner A/B test at 50%.
- **Say:** "Every one of these flags was tested before it shipped. Each works alone. Six flags, 144 combinations, two screen sizes. Nobody tests them together."

## 2. Scan (35 s)

- **Show:** in the Studio, paste the URL and press **Scan**.
- **Say:** "FlagMatrix opens the shop in a real browser and forces flag values by intercepting the Flagsmith SDK's own request. It never changes Flagsmith to test."
- **Point at:** the header, "144 combinations → 9 pairwise runs, every pair of flag values covered", and the counter "0 test events sent to Flagsmith", which keeps experiment data clean.
- **Show:** cards streaming in. Two turn red.
- **Say:** "Every flag passes alone. Two pairs don't."

## 3. Findings (30 s)

- **Show:** open F1. Drag the before/after slider: on mobile, the tall promo banner covers the Pay now button. The red box is the banner, the dashed box is the button.
- **Show:** the heatmap. Only one cell of `promo_banner × sticky_checkout_bar` fails.
- **Show:** "Who is affected right now": 12 of 20 sample mobile users get this exact combination from live Flagsmith.
- **Show:** the agent's log. It read the flags through the Flagsmith MCP server, checked the segments, re-ran the app with its fix, and stopped.

## 4. Stop and approve (35 s)

- **Show:** the proposed change, "Segment `mobile_users`: no override → short". This serves the short banner to mobile users only, and the A/B test keeps running everywhere else.
- **Say:** "The agent has no write tool. Only this button changes Flagsmith, and only with exactly this change."
- **Show:** press **Approve**. The status moves from Applying to Re-checking against live Flagsmith to **Verified fixed**, with 12 → 0 affected users and a fresh screenshot of the journey completing.
- **Show:** switch to the Flagsmith tab and refresh. The segment override is there.
- **Show:** back in the Studio, point at **Undo**.
- **Say:** "FlagMatrix: each of your flags works alone. FlagMatrix tests them together."

Optional extra if time allows: F2 is the crash (`new_checkout_form` + `express_pay=one_tap`, a blank checkout page on every screen size). The Experiment check panel shows the metric `checkout_completed` that the shop never sends.
