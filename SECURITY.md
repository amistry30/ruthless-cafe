# Security

**Found a security problem?** Please [report it privately on GitHub](https://github.com/amistry30/ruthless-cafe/security/advisories/new) rather than in a public issue. Only the latest release gets fixes.

What the cafe is meant to guarantee:

- **It answers only to your own computer.** Other computers can't reach it, and other websites open in your browser can't read from it or start anything.
- **The audit browser reaches only public websites.** It can't open anything on your computer or home network, and it never submits real forms, pays or sends messages.
- **The AI visitors can't touch your computer.** They have no command line and no file access. The one that fixes code works on a copy, and you approve its changes.
- **It never sees your Claude login.** It starts the Claude Code you installed, which handles signing in itself.
- **An API key stays put.** If you choose to pay with one, it's saved only on your computer, handed only to your Claude Code, and never sent back to the page.

Anything that breaks one of these is worth reporting. The details are under [Security and safe testing](README.md#security-and-safe-testing).
