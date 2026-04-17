# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| 1.x.x | Yes |
| < 1.0.0 | No |

## Reporting a Vulnerability

Please report security vulnerabilities privately by email:

- **security@ytvault.dev**

Include:

- Steps to reproduce
- Impact assessment
- Proof-of-concept (if available)
- Suggested mitigation (optional)

Do not disclose the issue publicly until a fix is available.

## Response Process

- Initial acknowledgement: within 72 hours
- Triage and severity classification: within 7 days
- Target fix window: based on severity and exploitability
- Public disclosure: after fix release and coordination with reporter

## Security Controls in This Project

- Manifest V3 with isolated content script world
- Closed Shadow DOM for injected UI
- CSP with no inline scripts or remote script execution
- Localhost-only helper binding (`127.0.0.1:9863`)
- Strict video ID validation and `spawn()` with argument arrays
- Concurrent download limits and origin checks for helper routes
