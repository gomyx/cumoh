# cumoh design notes

These design notes explain why cumoh keeps its peer stats report sorted, small and free of runtime dependencies.

Covers peer stats for version strings. Out of scope: everything else.

- Reproducible output, ordered findings.
- Offline, no packages beyond the standard library.
- Build metadata after + is ignored for precedence, so this case is handled explicitly.
