# Security reporting

Do not publish sensitive reports, exploit details, access tokens, engine identities, private logs or workspace backups in public issues. Use the repository Security tab's private reporting option if available. If unavailable, ask the maintainer for a private channel without disclosing the substance of the issue. A dedicated channel still needs owner verification.

Include the affected build, OS, engine family, synthetic reproduction, observed impact and whether the result depends on a particular workspace or credential store. Replace all real credentials and customer data. Review diagnostic exports before sharing.

Treat wrong-target changes, secret disclosure, unapproved privileged access, confirmed data loss and failed recovery as release blockers. Preserve the original data, pause rollout and verify the fix and recovery steps on a disposable copy before resuming. No release currently carries a support guarantee under this plan.
