# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub: **Security → Report a vulnerability** on this repository
(<https://github.com/Haseeb-MernStack/commune/security/advisories/new>). Our contact details
are also published in [/.well-known/security.txt](https://commune-mu.vercel.app/.well-known/security.txt).
Include what you found, how to reproduce it and the impact. You will get a first answer within
a few days. Please give us reasonable time to fix the problem before disclosing it.

## What to include in a report

- A short description of the vulnerability and its impact.
- Steps to reproduce it, with the affected URL, version or commit if you know it.
- Anything you already tried, and whether any data was accessed (see the safe harbour below).

## How reports are handled

These are the response times we aim for; the maintainer confirms them in review.

1. **Acknowledgement** within 2 business days of your report.
2. **Initial assessment** within 5 business days: we confirm the issue, ask for more
   information, or explain why it is not a vulnerability.
3. **Fix**: we aim to fix confirmed high- or critical-severity issues within 30 days and
   lower-severity issues within 90 days.
4. **Coordinated disclosure**: once the fix is deployed, we publish a GitHub security
   advisory and credit you (see below). Please do not disclose the issue publicly before
   the fix is out.

## Credit

With your permission, we name you in the security advisory and the release notes for the
fix. If you prefer to stay anonymous, tell us in your report.

## Safe harbour

We will not take legal action against good-faith security research on this project, as long
as you report privately (above), do not access, modify or delete other people's data, do
not degrade the service (no denial-of-service testing), and do not use social engineering.
If you are unsure whether something is in scope, ask first.

## Scope

In scope: the API, the web app and this repository's configuration. Out of scope: denial of
service by volume, social engineering, and vulnerabilities in third-party services (report those
to the provider).

## Supported versions

Only the latest `main` branch is supported.

How the project is hardened is described in [docs/SECURITY.md](docs/SECURITY.md).
