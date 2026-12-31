# Legal text

What `/privacidad`, `/terminos` and the sign-up notice say, one Markdown file per text and language:

- `privacy.es-MX.md`, `privacy.en.md`: the Aviso de Privacidad
- `terms.es-MX.md`, `terms.en.md`: the Términos y Condiciones
- `notice.es-MX.md`, `notice.en.md`: the short privacy notice at sign-up

## Changing the text

1. Open the file on GitHub, press the pencil, and edit it. Spanish is the official text: change it first, then the English.
2. Change the date at the top, in the same words: the date on the Spanish terms is saved with each acceptance.
3. Choose "Create a new branch and start a pull request". The checks refuse notes in brackets and draft words.
4. Merge it and deploy as usual. No code changes. GitHub keeps every earlier version and its date.

If the change is important, the text itself promises to tell people first: 30 days before for the terms.

Supported: `# title`, `## heading`, `- item`, paragraphs, `**bold**`, `[words](/terminos)`, and bare
web and email addresses. This repository is public: add only text that is ready to publish.
