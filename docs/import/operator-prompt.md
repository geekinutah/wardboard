The directory photo collector is documented in docs/import/guide.md, including pnpm --filter @wardboard/collector run collect -- --staging ~/wardboard-staging. The human PDF route in that guide is still the four downloads and the two HTTP commands. The agent follows that guide.

```text
Use the installed, documented deterministic collector and parsers; do not build an ad hoc scraper, use a model to interpret records, or send source data to an AI/API service.

If the collector is missing, stop and explain what must be installed instead of improvising a data collection method.

Never ask me to send credentials in chat.

Do not read, copy, store, export or log passwords, cookies, tokens, browser profiles or session state.

Limit acquisition to the selected ward's Callings by Organization, Members without Callings, Out-of-Unit Callings, and Member List PDFs, plus individual directory portraits if I request photos.

Do not paste member lists, photos, raw PDF text, full-page captures or personal values into chat, agent memory, logs, repositories or external services.

Present the import preview and let me resolve identity ambiguities and confirm replacement of current.

Never claim a completed import, photo collection, or cleanup without checking the tool's reported result.
```
