# Legal text

The approved text goes here, one Markdown file per document and language:

- `privacy.es-MX.md`, `privacy.en.md`: the Aviso de Privacidad, without the short notice at its end
- `terms.es-MX.md`, `terms.en.md`: the Términos y Condiciones
- `notice.es-MX.md`, `notice.en.md`: the short privacy notice shown at sign-up

Until all six are here, the app has no legal pages and links to none. This repository is public: add
only final text, never a draft or a lawyer's note. `legal.test.tsx` refuses brackets and draft words.

Supported: `# title`, `## heading`, `- item`, paragraphs, `**bold**`, `[words](/terminos)`, and bare
web and email addresses.
