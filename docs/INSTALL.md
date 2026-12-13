# CaseFit Installation & Development Guide

## Local Development

```bash
npm install
npm run typecheck
npm test
```

## Forge Deployment (Member 3)

1. Register/link your Forge app ID in `app/forge/manifest.yml`.
2. Build the Custom UI (`npm run build --workspace=@casefit/ui`) and Forge app (`npm run build --workspace=@casefit/forge-app`).
3. Deploy to production (`forge deploy -e production`) and enable external sharing selecting **Jira only** for the primary distribution link.
4. Have a non-contributor site admin test the exact production link on a clean Jira-only site.
5. Test optional Confluence integration separately on a dual-product site.
