# Advertising A/B study: Paper Boat Zero Sparkling Coffee

A randomised between-subjects experiment for 30 participants (15 see Advertisement A and 15 see Advertisement B), built for Netlify.

| Page | Who | URL |
|---|---|---|
| Participant study | participants | `https://<your-site>.netlify.app/` |
| Researcher dashboard | research team only | `https://<your-site>.netlify.app/researcher.html` |

- **A** is the original product-focused ad (`public/stimuli/stimulus-1.jpg`).
- **B** is "The Forbidden Sip" (`public/stimuli/stimulus-2.jpg`).
- Both images are byte-identical copies of the supplied files. The file names are deliberately neutral.

---

## Deploy (about 10 minutes)

Shared cross-device storage needs the server function in `netlify/functions/api.mjs`. **Netlify's drag-and-drop deploy does not run functions**, so use one of these two methods.

### Option 1: GitHub + Netlify (recommended)
1. Create a **private** GitHub repository and upload everything in this folder: `netlify.toml`, `package.json`, `netlify/`, `public/`, `tests/` and this README.
2. In Netlify, go to **Add new site → Import an existing project → GitHub** and pick the repo. Leave the build settings as detected (publish directory `public`, no build command).
3. Go to **Site configuration → Environment variables → Add a variable**:
   - Key: `RESEARCHER_KEY`
   - Value: a long random password of at least 8 characters, e.g. `boat-mango-7731-quiet`. This is the dashboard login, so share it only within your team.
4. Go to **Deploys → Trigger deploy → Deploy site**. The redeploy is needed so the function picks up the key.

### Option 2: Netlify CLI
```bash
npm install
npx netlify-cli login
npx netlify-cli init            # create/link a site
npx netlify-cli env:set RESEARCHER_KEY "your-long-key"
npx netlify-cli deploy --prod
```

Storage uses **Netlify Blobs**. It needs no setup or account and is included on the free plan. The data lives in the site's Blobs store `ab-study-paperboat`.

---

## Running the study

1. Open `/researcher.html` and enter `RESEARCHER_KEY`. Check that the badge says **"Shared server storage · all devices"**.
2. **Do a test run first.** Generate the sequence, complete the study once or twice yourself, and check the dashboard and CSV exports.
3. **Reset the study** by typing `DELETE ALL DATA` at the bottom of the dashboard. Then click **Generate allocation sequence**. This creates the real shuffled 15 A + 15 B sequence *before* recruitment.
4. Share the participant link (`/`), never the dashboard link.
5. While the study runs, keep an eye on **Recruitment status**.
   - If someone clearly abandons the study, open *Allocation positions* and click **Void & reissue**.
   - This cancels their code, so a late submission is rejected. Their position goes back to the front of the queue **with the same advertisement**, which keeps the completed groups at 15/15.
6. When the study is done, **Export** the raw dataset CSV, the summary statistics CSV and the JSON backup.

### Running in person on one laptop
After each participant finishes, click the small link **"Researcher: prepare this device for the next participant"** at the bottom of the thank-you screen. Enter the key, and the device resets for the next person.

### Single-device fallback
If the function is not reachable (for example after a drag-and-drop deploy, or when the files are opened locally), the site switches to **single-device mode** and the dashboard says so clearly.

In this mode:
- The researcher sets a passcode on that one device and generates the sequence there.
- Every participant uses that device, with the researcher resetting it between participants.
- Other devices see "not accepting responses on this device".
- All data lives only in that browser's storage, so **export the CSV after every session**.

---

## What is recorded

The raw CSV has one row per participant code, including incomplete and voided codes. It contains:
- The anonymous code, allocation position and treatment.
- Status: `completed` / `incomplete_*` / `void_reissued`.
- Server and client timestamps.
- Target exposure (20,000 ms) and **measured** exposure in ms.
- Time the tab was hidden during exposure, and whether the exposure was interrupted (page reloaded mid-ad, in which case the ad is never shown again).
- Time spent on each page.
- Every answer.

Each rating has two columns:
- `qX` holds a value from 1 to 7, or is blank.
- `qX_status` is `answered` / `declined` / `not_familiar` / `missing`.

Declined answers are **never** scored as zero.

Recall coding is exported three ways: the rule suggestion, the researcher's code, and the final code (the researcher's code where set, otherwise the rule's suggestion).

The summary CSV is in long format. For each rating it gives, by treatment: n, mean, median and sample SD (n − 1), plus the B − A mean difference. It also includes recall category counts and proportions, and Q11 counts. Q4 (purchase intention) is labelled `primary`; everything else is `secondary/exploratory`.

No names, emails, phone numbers, IDs, IP addresses or user-agent strings are stored.

## Design safeguards
- **Balance and concealment.** The allocation sequence is a Fisher–Yates shuffle generated with `crypto.getRandomValues`. Positions are claimed with atomic conditional writes, so simultaneous participants can't take the same position. This was tested with 45 concurrent starts: exactly 30 succeeded, 15/15. The dashboard hides the treatment of positions not yet assigned.
- **Exposure.** The image is fully loaded before the participant can start, and the 20 s timer starts when the image is painted. The ad shows in an identical frame for both conditions, with its original aspect ratio and no cropping. It is removed from the page afterwards and is never re-rendered, even after a reload or Back.
- **Unaided recall.** No brand name appears anywhere before Q1–Q2. Q1–Q2 are locked once the participant continues. Paper Boat is first named in Q6, and the brand-affiliation statement comes on the final debrief screen.
- **Duplicates.** The server accepts only one submission per code, and the code must come with its secret session token. The device also remembers that it has completed the study. *Limitation:* someone who switches browser, uses incognito or uses another device can start again, so control recruitment (for example, share the link with named invitees, or run sessions in person).

## Editing
- Study intro text and an optional contact line: `TEXT` at the top of `public/assets/participant.mjs`.
- Sample size and exposure time: `STUDY` at the top of `public/assets/core.mjs`. The sample size must be even.

## Tests
```bash
npm install
node --test tests/core.test.mjs     # allocation, concurrency, validation, duplicates, reissue, stats, CSV
node tests/server.mjs 8888          # local Netlify stand-in (in-memory storage) at http://localhost:8888
node tests/server.mjs 8889 --no-api # simulate single-device mode
```
