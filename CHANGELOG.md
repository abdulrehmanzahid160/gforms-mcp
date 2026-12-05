# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - Unreleased

First release.

### Added

- MCP tools: `inspect_form`, `get_profile` (plus the `profile://current` resource), `save_profile_field`, `prepare_submission`, `confirm_submission`, `cancel_submission`.
- Parser for Google Forms' embedded `FB_PUBLIC_LOAD_DATA_`: short answer, paragraph, multiple choice, checkboxes, dropdown, linear scale, rating, multiple-choice and checkbox grids, date, time and duration, with file upload flagged as needs-human. Handles sections, "go to section based on answer" branching and email collection.
- Fast mode: submits through `/formResponse` without a browser for public forms.
- Browser mode: fills the live form in a dedicated Chrome profile, screenshots each page and stops before Submit. Used for sign-in-only forms, verified-email forms and file uploads.
- CLI: `login`, `init-profile`, `doctor`.
- Guardrails: two-step prepare/confirm, single-use 10-minute drafts, a 24-hour repeat-submission warning (form id and timestamp only), no CAPTCHA solving, no bulk submission.
- CI (lint, typecheck, tests, stdio smoke test) and a daily live format check that opens an issue when parsing breaks.
