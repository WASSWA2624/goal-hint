# Update the Slips link preview title

**Status** — Planned

Update `bestSlips.metadataTitle` in `next-js/src/i18n/messages/en.ts` for `https://goalhint.com/en/slips`. Change `Best Slips — Daily football prediction slips | Goal Hint` to `Slips — Daily football prediction slips | Goal Hint`. The existing `bestSlipsMetadata` and `pageMetadata` helpers should continue to use this message for the HTML, Open Graph, and Twitter titles. Preserve the description, image, canonical URL, robots policy, and existing UI and product naming.

- Update the exact title assertion in `next-js/tests/seo-metadata.test.mjs` and verify that `<title>`, `og:title`, and `twitter:title` match the new title and the canonical URL still points to `/en/slips`.
- Replace the old title in `next-js/docs/seo-discovery.md`, preserve historical audit records, and check `implementation-docs/` and update any affected topics before completing the change.
- After deployment, check the title in a fresh WhatsApp link preview. WhatsApp may cache previews generated before deployment.
