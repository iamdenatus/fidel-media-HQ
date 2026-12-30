# Application investigations

The runner opens a real web or desktop app, runs written tests, walks its menus, and produces a bundle
(`investigation.json`, screenshots, recordings) that you import in **Research Centre**.

## Run one
- On GitHub: Actions, "Investigate application", Run workflow, plan `obsidian`. Download the `evidence` artifact, unzip it once, and import `evidence.zip`.
- On a computer: `npm ci && node runner/investigate.mjs runner/plans/obsidian.json --app /path/to/obsidian` (needs ffmpeg for recordings).

Database: run `supabase/migrations/0004_investigations.sql` once before the first import.

## Evidence labels
| Label | Meaning |
|---|---|
| tested | Every step passed, a check succeeded, and there is a screenshot |
| seen | Visible in the interface, not exercised |
| documented | Stated by the developer, with a link |
| demonstration | Seen in someone's demonstration, with a link |
| unverified | Failed, blocked or not attempted |

A passed test is only as good as its check. Look at the screenshot before approving. (While building this,
one check matched "Merge file with…" when "Merge 2 notes" was meant, and only the screenshot showed it.)

## Safety
- Web runs block every request that writes (POST, PUT, DELETE) and navigation to hosts outside `allowHosts`.
  So web apps can be read but forms are not submitted.
- Buttons labelled pay, buy, send, post, delete, log in, install and similar (English and Kiswahili) are refused.
  This is a label list, not a guarantee: desktop apps must only be run on a throwaway profile and files, which the runner creates.
- Password fields are never filled. There is no login support.

## Writing a plan
Copy `runner/plans/obsidian.json` (desktop) or `tests/fixtures/web-plan.json` (web).
Steps: `goto, click, clickIfVisible, press, type, select, window, closeWindows, scrollTo, wait, shot, expectVisible, expectHidden, expectText, expectFile, expectNoFile`.

## Not covered
- **Android-only apps** (My Halotel, NMB, CRDB mobile): no driver is built. It needs an Android emulator or a
  dedicated test phone, and an authorised test account from the provider. Many banking apps refuse emulators.
- The runner does not decide by itself what to test. It explores menus automatically; feature tests are written in the plan.
- Comparing competitors needs each competitor investigated too.
